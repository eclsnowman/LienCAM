// @vitest-environment jsdom
// WO-3391 (W3-4): the New UI Settings window no longer mounts the classic Gamepad step section or the
// classic User data panel. Both pages are kit rows driven by the classic hooks, so a capture and
// Apply store the same mapping, and the pages carry no old look (mform rows, modal buttons).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (key: string) => mem.get(key) ?? null,
    key: (index: number) => Array.from(mem.keys())[index] ?? null,
    removeItem: (key: string) => { mem.delete(key) },
    setItem: (key: string, value: string) => { mem.set(key, String(value)) },
  } satisfies Storage,
})

const { SettingsWindow } = await import('../../ui2/settings/SettingsWindow')
const { useCamStore } = await import('../../store')
const { GamepadJogSection } = await import('../../ui2/settings/GamepadJogSection')
const { UserDataSection } = await import('../../ui2/settings/UserDataSection')
const { useUiPrefs } = await import('../../store/uiPrefs')
type GamepadSnapshot = import('../../lib/machine/gamepadJogInput').GamepadSnapshot

const src = path.resolve(__dirname, '../..')
const read = (f: string) => readFileSync(path.join(src, f), 'utf8')

let pressed = new Set<number>()
let stamp = 0
const snapshot = (): GamepadSnapshot => ({
  id: 'Desk Pad (STANDARD GAMEPAD)', index: 0, connected: true, timestamp: stamp, axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.has(i), value: pressed.has(i) ? 1 : 0 })),
})
const provider = () => [snapshot()]
async function press(buttons: number[]): Promise<void> {
  pressed = new Set(buttons); stamp += 1
  await act(async () => { await vi.advanceTimersByTimeAsync(60) })
}

beforeEach(() => { vi.useFakeTimers(); mem.clear(); pressed = new Set(); useUiPrefs.setState({ gamepadJog: null }) })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('WO-3391 Settings pages built from the kit', () => {
  // Repinned (rule 7) by WO-3392: captions are true caps through the caption token now (Architect 11-04),
  // so the collection names turn the token's case off; the ask is the same: they read as row labels.
  it('a stored collection reads at the row label size, not as a caption (#458 review)', () => {
    expect(read('ui2/settings/settings.css')).toMatch(/\[data-testid="user-data-inventory"\] \.kit-section-caption \{ font: 400 var\(--f-body\)[^}]*text-transform: none/)
  })

  it('Settings mounts neither classic panel', () => {
    const pages = read('ui2/settings/pages.tsx')
    expect(pages).not.toMatch(/GamepadJogSettings|UserDataStoragePanel|ui2-settings-legacy/)
    for (const f of ['ui2/settings/GamepadJogSection.tsx', 'ui2/settings/UserDataSection.tsx']) {
      expect(read(f)).not.toMatch(/mform-|modal-btn|<button|<input type="checkbox"/)
    }
  })

  // 11-04 sync of main (WO-3260): Settings carries one Set up gamepad button and a status line; the mapping
  // lives in main's GamepadSetupWindow (its own coverage: gamepadSetupWindow.wo3260), the same window the
  // JOG bar's gear opens, so a capture stores the same mapping from either place.
  it('Gamepad: a kit row whose button opens the Set up gamepad window', async () => {
    render(<GamepadJogSection provider={provider} pollMs={50} />)
    expect(screen.getByTestId('settings-gamepad-jog').getAttribute('data-kit')).toBe('PropRow')
    expect(screen.getByTestId('settings-gamepad-summary').textContent).toBe('Not set up yet.')
    expect(screen.getByTestId('settings-gamepad-setup').getAttribute('data-kind')).toBe('momentary')
    expect(screen.queryByTestId('gamepad-setup-window')).toBeNull()
    fireEvent.click(screen.getByTestId('settings-gamepad-setup'))
    await press([])
    expect(screen.getByTestId('gamepad-setup-window')).not.toBeNull()
    fireEvent.click(screen.getByTestId('gamepad-setup-close'))
    expect(screen.queryByTestId('gamepad-setup-window')).toBeNull()
  })

  it('keeps individual settings in rows, explanations in hover help, and navigation in one glyph family', () => {
    useCamStore.setState({ activeModal: 'settings' })
    render(<SettingsWindow />)
    const win = screen.getByTestId('settings2-window')
    const nav = win.querySelector('.kit-window-nav') as HTMLElement
    const go = (name: string) => fireEvent.click(within(nav).getByRole('button', { name }))
    for (const icon of nav.querySelectorAll('svg')) expect(icon.getAttribute('viewBox')).toBe('0 0 16 16')
    for (const [name, id] of [['Navigation', 'navigation'], ['Nesting', 'nesting'], ['Performance', 'performance']]) {
      go(name)
      expect(screen.getByTestId(`settings2-page-${id}`).querySelector('.kit-section')).toBeNull()
    }
    go('General')
    expect(screen.getByTestId('settings2-splash').closest('[data-kit="PropRow"]')).not.toBeNull()
    const languageHelp = screen.getByTestId('settings2-language-help')
    fireEvent.focus(languageHelp)
    expect(screen.getByRole('tooltip').textContent).toContain('Deutsch:')
    fireEvent.blur(languageHelp)
    expect(screen.getByTestId('settings2-page-general').querySelector('p.ui2-settings-hint')).toBeNull()
    go('Appearance')
    expect(screen.getByTestId('settings2-theme-dark').closest('[data-kit="PropRow"]')).not.toBeNull()
    // Owner 11-10: the theme picture selects the theme, the same as its button.
    const otherTheme = ['light', 'dark'].find(id => screen.getByTestId(`settings2-theme-${id}`).getAttribute('aria-pressed') !== 'true')!
    act(() => { fireEvent.click(screen.getByTestId(`settings2-theme-swatch-${otherTheme}`)) })
    expect(screen.getByTestId(`settings2-theme-${otherTheme}`).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('settings2-scale-auto').closest('[data-kit="PropRow"]')).not.toBeNull()
    expect(screen.getByTestId('settings2-page-appearance').querySelector('p.ui2-settings-hint')).toBeNull()
    go('Shortcuts')
    const shortcuts = screen.getByTestId('settings2-page-shortcuts')
    expect(shortcuts.querySelector('p.ui2-settings-hint')).toBeNull()
    const shortcutHelp = shortcuts.querySelector('h3 .kit-fieldhelp') as HTMLElement
    fireEvent.focus(shortcutHelp)
    expect(screen.getByRole('tooltip').textContent).toBeTruthy()
    fireEvent.blur(shortcutHelp)
  })

  it('User data: the actions are kit buttons above the folded collections', () => {
    render(<UserDataSection />)
    const panel = screen.getByTestId('user-data-storage-panel')
    for (const id of ['user-data-download', 'user-data-inspect', 'user-data-recover']) {
      expect(screen.getByTestId(id).getAttribute('data-kind')).toBe('momentary')
    }
    const order = [...panel.querySelectorAll('[data-testid="user-data-download"], [data-testid="user-data-inventory"]')].map(e => e.getAttribute('data-testid'))
    expect(order).toEqual(['user-data-download', 'user-data-inventory'])
  })
})
