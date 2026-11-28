import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
// Owner 2026-11-11: retire the historical screen-word snapshot; keep lookup and interpolation behavior.
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi } from 'vitest'
const { formatDurationHMS, formatComputeMs, formatElapsedSeconds } = await import('../../lib/format')

describe('WO-2326: production message helpers', () => {
  it('preserves durations and decimal formatting', () => {
    expect([0, 45000, 154000, 3780000].map(formatDurationHMS)).toEqual(['0s', '45s', '2m 34s', '1h 03m'])
    expect([NaN, 12, 1234].map(formatComputeMs)).toEqual(['-', '12 ms', '1.2 s'])
    expect(formatElapsedSeconds(12999)).toBe('12s')
  })

  it('keeps every extracted English template identical to main, including interpolation', async () => {
    const { textFor } = await import('../../i18n')
    const t = textFor('console-and-operator-messages')
    const golden = JSON.parse(readFileSync(fixturePath('src/tests/fixtures/WO-3432/main-messages.wo2326.json'), 'utf8')) as { entries: { key: string; value: string }[] }
    for (const item of golden.entries) {
      const args = Object.fromEntries([...item.value.matchAll(/\{\{(\w+)\}\}/g)].map(m => [m[1], `part <&> 1234.5 ${m[1]}`]))
      const expected = item.value.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => args[k])
      // Key names are read from the independently committed main inventory.
      expect(t(item.key as never, args), item.key).toBe(expected)
    }
  })

  it('forwards helper messages through the installed production text lookup', async () => {
    await import('../../store') // production boot installs the helper lookup
    const { i18n } = await import('../../i18n')
    i18n.addResourceBundle('wo2326-test', 'console-and-operator-messages', { format6: 'Elapsed {{value1}}s' })
    try {
      await i18n.changeLanguage('wo2326-test')
      expect(formatComputeMs(1234)).toBe('Elapsed 1.2s')
    } finally {
      await i18n.changeLanguage('en')
      i18n.removeResourceBundle('wo2326-test', 'console-and-operator-messages')
    }
  })

  it('keeps isolated helper imports free of persisted UI writes before store boot', async () => {
    // The first attempt found that eager i18n boot changed isolated-library
    // persistence. Exercise the real imports with a fresh module cache.
    vi.resetModules()
    const write = vi.spyOn(localStorage, 'setItem')
    try {
      const format = await import('../../lib/format')
      const storage = await import('../../lib/storagePersistence')
      expect(format.formatComputeMs(1234)).toBe('1.2 s')
      expect(storage.STORAGE_PERSISTENT_LINE).toBe('Browser storage: persistent')
      const { operatorText } = await import('../../i18n/locales/en/console-and-operator-messages')
      const golden = JSON.parse(readFileSync(fixturePath('src/tests/fixtures/WO-3432/main-messages.wo2326.json'), 'utf8')) as { entries: { key: string; value: string }[] }
      for (const item of golden.entries) {
        const args = Object.fromEntries([...item.value.matchAll(/\{\{(\w+)\}\}/g)].map(m => [m[1], `part <&> $& {{raw}} 1234.5 ${m[1]}`]))
        const expected = item.value.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => args[k])
        expect(operatorText(item.key as never, args), item.key).toBe(expected)
      }
      expect(write).not.toHaveBeenCalled()
    } finally {
      write.mockRestore()
    }
  })
})
