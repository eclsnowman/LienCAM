// @vitest-environment jsdom
//
// WO-2319: Settings > Language through the real Settings dialog - it lists
// only languages with a catalog, and the choice is the
// one stored in the UI preferences record, so it survives a reload.

import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'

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

const { AVAILABLE_LANGUAGES, languageName } = await import('../../i18n/catalogs')
const { SettingsModal } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')
const { useUiPrefs, UI_PREFS_STORAGE_KEY } = await import('../../store/uiPrefs')

function openSettings() {
  render(<SettingsModal />)
  act(() => { useCamStore.getState().openModal('settings') })
}

function storedLanguage(): unknown {
  return (JSON.parse(memStorage.getItem(UI_PREFS_STORAGE_KEY)!) as { state: { language?: unknown } }).state.language
}

beforeEach(() => { act(() => { useCamStore.getState().closeModal() }) })
afterEach(cleanup)

describe('WO-2319: Settings > Language', () => {
  it('shows the Language section with English chosen', () => {
    openSettings()
    expect(screen.getByTestId('settings2-language').querySelector('select')?.getAttribute('aria-label')).toBe('Interface language')
    expect(screen.getByText('Interface language')).not.toBeNull()
    expect(screen.getByTestId('settings2-language').textContent).toContain('English')
  })

  it('lists every discovered catalog language, with English first', () => {
    openSettings()
    act(() => { fireEvent.click(screen.getByTestId('settings2-language')) })
    const options = within(screen.getByTestId('settings2-language')).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual(AVAILABLE_LANGUAGES.map(languageName))
    expect((options[0] as HTMLOptionElement).value).toBe('en')
  })

  it('discloses machine translation only for available translated catalogs', () => {
    openSettings()
    const notes = {
      de: 'Maschinell übersetzt - Korrekturen willkommen: Hilfe > Problem melden.',
      es: 'Traducción automática - Correcciones bienvenidas: Ayuda > Informar de un problema.',
      fr: 'Traduction automatique - Corrections bienvenues : Aide > Signaler un problème.',
    }
    // Owner 11-09: wording is unchanged; explanations move to field hover help.
    const help = screen.getByTestId('settings2-language-help')
    fireEvent.focus(help)
    const note = screen.getByRole('tooltip').textContent
    fireEvent.blur(help)
    for (const [code, text] of Object.entries(notes)) {
      if (AVAILABLE_LANGUAGES.includes(code)) expect(note, code).toContain(`${languageName(code)}: ${text}`)
      else expect(note, code).not.toContain(text)
    }
    expect(screen.queryAllByTestId(/^settings2-language-note-/)).toHaveLength(0)
  })

  it('stores the choice in the UI preferences record, and refuses a language with no catalog', () => {
    expect(AVAILABLE_LANGUAGES).not.toContain('xx-unavailable')
    act(() => { useUiPrefs.getState().setLanguage('xx-unavailable') })
    expect(useUiPrefs.getState().language).toBe('en')
    openSettings()
    act(() => { fireEvent.click(screen.getByTestId('settings2-language')) })
    act(() => { fireEvent.change(screen.getByTestId('settings2-language').querySelector('select')!, { target: { value: 'en' } }) })
    expect(useUiPrefs.getState().language).toBe('en')
    expect(storedLanguage()).toBe('en')
  })

  it('comes back after a reload; a stored language whose catalog is gone shows English', async () => {
    const blob = JSON.parse(memStorage.getItem(UI_PREFS_STORAGE_KEY)!) as { state: Record<string, unknown> }
    blob.state.language = 'en'
    memStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(blob))
    await act(async () => { await useUiPrefs.persist.rehydrate() })
    expect(useUiPrefs.getState().language).toBe('en')

    blob.state.language = 'xx-retired'
    memStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(blob))
    await act(async () => { await useUiPrefs.persist.rehydrate() })
    expect(useUiPrefs.getState().language).toBe('en')
    openSettings()
    expect(screen.getByTestId('settings2-language').textContent).toContain('English')
    expect(screen.getByTestId('settings2-language').querySelector('select')?.getAttribute('aria-label')).toBe('Interface language')
  })
})
