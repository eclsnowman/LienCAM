// @vitest-environment jsdom
//
// P11-7 (Owner 2026-11-13): first launch follows the system language when a
// locale exists (never overriding a saved choice, falling back to English
// otherwise), and CI lists untranslated keys per locale without failing the
// build.

import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import {
  makeSnapshot,
  missingKeysReport,
  renderMissingKeys,
  reportFreshness,
} from '../../../tools/i18n-freshness.mjs'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

// Simulate a German PC before the preferences store and i18n runtime load.
const prevLanguage = Object.getOwnPropertyDescriptor(navigator, 'language')
const prevLanguages = Object.getOwnPropertyDescriptor(navigator, 'languages')
Object.defineProperty(navigator, 'language', { value: 'de-DE', configurable: true })
Object.defineProperty(navigator, 'languages', { value: ['de-DE', 'de'], configurable: true })

const { useUiPrefs, UI_PREFS_STORAGE_KEY, UI_PREFS_VERSION } = await import('../../store/uiPrefs')
const { i18n, applyLanguage, detectSystemLanguage, textFor } = await import('../../i18n')

afterAll(async () => {
  if (prevLanguage) Object.defineProperty(navigator, 'language', prevLanguage)
  else delete (navigator as { language?: string }).language
  if (prevLanguages) Object.defineProperty(navigator, 'languages', prevLanguages)
  else delete (navigator as { languages?: readonly string[] }).languages
  await applyLanguage('en')
})

describe('P11-7: first-launch system language and CI untranslated-key list', () => {
  it('opens in German on a fresh German PC, preserves a saved choice, and falls back to English for unsupported locales', async () => {
    expect(memStorage.getItem(UI_PREFS_STORAGE_KEY)).toBeNull()
    expect(useUiPrefs.getState().language).toBe('de')
    await waitFor(() => {
      expect(i18n.language).toBe('de')
      expect(document.documentElement.lang).toBe('de')
    })
    expect(textFor('language')('section')).toBe('Sprache')

    // A saved choice is never overridden even though the PC is German.
    memStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify({
      state: { language: 'en' },
      version: UI_PREFS_VERSION,
    }))
    await useUiPrefs.persist.rehydrate()
    expect(useUiPrefs.getState().language).toBe('en')
    await waitFor(() => { expect(i18n.language).toBe('en') })

    memStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify({
      state: { language: 'fr' },
      version: UI_PREFS_VERSION,
    }))
    await useUiPrefs.persist.rehydrate()
    expect(useUiPrefs.getState().language).toBe('fr')
    await waitFor(() => { expect(i18n.language).toBe('fr') })

    // Tag matching: fallback to English when unsupported, first matching preference otherwise.
    expect(detectSystemLanguage(['ja-JP'])).toBe('en')
    expect(detectSystemLanguage(['ja-JP', 'fr-CA', 'en-US'])).toBe('fr')
    expect(detectSystemLanguage(['ES_mx'])).toBe('es')
    expect(detectSystemLanguage(['de-AT'])).toBe('de')
  })

  it('lists missing keys and counts per locale via tools/i18n-freshness.mjs --missing without failing the build', () => {
    const fixture = makeSnapshot(
      { 'ui.save': 'Save', 'ui.open': 'Open', 'ui.close': 'Close' },
      { de: { 'ui.save': 'Speichern', 'ui.open': '   ' }, fr: { 'ui.save': 'Enregistrer', 'ui.open': 'Ouvrir', 'ui.close': 'Fermer' } },
    )
    const missing = missingKeysReport(reportFreshness(fixture))
    expect(missing.counts).toEqual({ de: 2, fr: 0 })
    expect(missing.total).toBe(2)
    expect(missing.missing).toEqual({ de: ['ui.close', 'ui.open'], fr: [] })
    const rendered = renderMissingKeys(missing)
    expect(rendered).toContain('de: 2 missing key(s)\n  ui.close\n  ui.open')
    expect(rendered).toContain('fr: 0 missing key(s)')
    expect(rendered).toContain('Total untranslated keys: 2 across 2 locale(s)')

    const root = resolve(import.meta.dirname, '../../..')
    const cli = spawnSync(
      process.execPath,
      [resolve(root, 'tools/i18n-freshness.mjs'), '--missing'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    expect(cli.stderr).toBe('')
    expect(cli.status).toBe(0)
    expect(cli.stdout).toMatch(/^Untranslated keys per locale \(list only; does not fail the build\)\./)
    for (const locale of ['de', 'es', 'fr']) {
      expect(cli.stdout).toMatch(new RegExp(`^${locale}: \\d+ missing key\\(s\\)$`, 'm'))
    }
    expect(cli.stdout).toMatch(/^Total untranslated keys: \d+ across 3 locale\(s\)$/m)
  }, 60_000)
})
