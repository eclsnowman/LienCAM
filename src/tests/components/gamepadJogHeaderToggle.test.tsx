// @vitest-environment jsdom
// The JOG panel header carries one icon toggle for the gamepad (the session
// switch) and, beside it, a gear that opens the Set up gamepad window
// (WO-3260); Settings > Gamepad opens the same window and Apply saves.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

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

const { JogPanel } = await import('../../components/machine/JogPanel')
const { GamepadJogSettings } = await import('../support/newUiSurfaces')
const pads = await import('../../lib/machine/gamepadJogInput')
const { useUiPrefs } = await import('../../store/uiPrefs')

function mappedPrefs() {
  const p = pads.emptyGamepadJogPrefs('x')
  p.deadman = { kind: 'button', index: 7 }
  return p
}

beforeEach(() => {
  mem.clear()
  pads.useGamepadJogSession.setState({ enabled: false, phase: 'session-disabled', hold: 'disabled' })
})
afterEach(() => cleanup())

describe('JOG header gamepad toggle', () => {
  it('flips the session switch and reflects aria-pressed', () => {
    useUiPrefs.setState({ gamepadJog: mappedPrefs() })
    render(<JogPanel />)
    const btn = screen.getByTestId('control-jog-gamepad-toggle') as HTMLButtonElement
    expect(btn.disabled).toBe(false)
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    expect(btn.getAttribute('data-tooltip')).toBe('Gamepad jog off')
    fireEvent.click(btn)
    expect(pads.useGamepadJogSession.getState().enabled).toBe(true)
    expect(screen.getByTestId('control-jog-gamepad-toggle').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('control-jog-gamepad-toggle').getAttribute('data-tooltip')).toBe('Gamepad jog on')
    fireEvent.click(screen.getByTestId('control-jog-gamepad-toggle'))
    expect(pads.useGamepadJogSession.getState().enabled).toBe(false)
  })

  it('is disabled, with the reason as its title, when no mapping is usable', () => {
    useUiPrefs.setState({ gamepadJog: null })
    const view = render(<JogPanel />)
    const btn = screen.getByTestId('control-jog-gamepad-toggle') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(btn.getAttribute('data-tooltip')).toBe('Gamepad: no deadman mapped')
    fireEvent.click(btn)
    expect(pads.useGamepadJogSession.getState().enabled).toBe(false)
    view.unmount()
    useUiPrefs.setState({ gamepadJog: { schemaVersion: 99 } as never })
    render(<JogPanel />)
    expect(screen.getByTestId('control-jog-gamepad-toggle').getAttribute('data-tooltip')).toBe('Gamepad: settings unreadable')
  })
})

describe('JOG header gamepad gear (WO-3260)', () => {
  it('sits beside the toggle in the same header and opens the Set up gamepad window; Cancel closes it unsaved', () => {
    useUiPrefs.setState({ gamepadJog: null })
    render(<JogPanel />)
    const toggle = screen.getByTestId('control-jog-gamepad-toggle')
    const gear = screen.getByTestId('control-jog-gamepad-gear')
    expect(gear.parentElement).toBe(toggle.parentElement)
    expect(toggle.nextElementSibling).toBe(gear)
    expect(gear.getAttribute('aria-label')).toBe('Set up gamepad')
    expect(screen.queryByTestId('gamepad-setup-window')).toBeNull()
    fireEvent.click(gear)
    expect(screen.getByTestId('gamepad-setup-window')).toBeTruthy()
    fireEvent.click(screen.getByTestId('gamepad-setup-cancel'))
    expect(screen.queryByTestId('gamepad-setup-window')).toBeNull()
    expect(useUiPrefs.getState().gamepadJog).toBeNull()
  })
})

describe('Settings > Gamepad Apply', () => {
  it('saves the Xbox defaults from the window and the row says what is mapped', () => {
    useUiPrefs.setState({ gamepadJog: null })
    render(<GamepadJogSettings provider={() => []} pollMs={20} />)
    expect(screen.getByTestId('settings-gamepad-summary').textContent).toBe('Not set up yet.')
    fireEvent.click(screen.getByTestId('settings-gamepad-setup'))
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    expect(screen.queryByTestId('gamepad-setup-window')).toBeNull()
    expect(pads.readGamepadJogPrefs(useUiPrefs.getState().gamepadJog)).toEqual({
      status: 'ok',
      prefs: pads.standardGamepadJogPrefs(null),
    })
    expect(screen.getByTestId('settings-gamepad-summary').textContent).toMatch(/^Step 6 of 6 and Continuous 6 of 6 directions mapped/)
  })
})
