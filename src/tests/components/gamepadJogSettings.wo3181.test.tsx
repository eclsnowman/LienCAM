// @vitest-environment jsdom
// WO-3259, reshaped by WO-3260: Settings -> Gamepad is one "Set up gamepad..."
// button and a status line; the mapping lives in the Set up gamepad window it
// opens. Discover an observed pad through the injectable snapshot provider,
// teach raw buttons/axes for the six Step directions and a distinct deadman,
// invert, preview with NO motion, Apply. Settings carries no Enable (the JOG
// bar toggle is the on/off). Also: the Jog panel's status line names the pad
// as "Gamepad", in the panel's Continuous mode too.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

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

const { GamepadJogSettings } = await import('../support/newUiSurfaces')
const { JogPanel } = await import('../../components/machine/JogPanel')
const pads = await import('../../lib/machine/gamepadJogInput')
const { useUiPrefs, UI_PREFS_STORAGE_KEY } = await import('../../store/uiPrefs')
const { getMachineController } = await import('../../lib/machine/machineSession')

type GamepadSnapshot = import('../../lib/machine/gamepadJogInput').GamepadSnapshot

// A pad the browser does not name as Xbox or PlayStation: WO-3260 round 3
// draws it generic and names its buttons by position (R1/R2, not RB/RT).
const PAD_ID = 'Desk Pad (STANDARD GAMEPAD)'
let axes = [0, 0, 0, 0]
let pressed = new Set<number>()
let stamp = 0

function snapshot(): GamepadSnapshot {
  return {
    id: PAD_ID,
    index: 2,
    connected: true,
    timestamp: stamp,
    axes: [...axes],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.has(i), value: pressed.has(i) ? 1 : 0 })),
  }
}

const provider = () => [null, null, snapshot()]

async function padTo(change: { axes?: number[]; press?: number[] }): Promise<void> {
  if (change.axes) axes = change.axes
  if (change.press) pressed = new Set(change.press)
  stamp += 1
  await act(async () => { await vi.advanceTimersByTimeAsync(60) })
}

/** Open the window from the Settings row. */
async function openWindow(): Promise<void> {
  fireEvent.click(screen.getByTestId('settings-gamepad-setup'))
  await padTo({})
}

async function capture(slot: string, change: { axes?: number[]; press?: number[] }): Promise<void> {
  fireEvent.click(screen.getByTestId(`gamepad-setup-teach-${slot}`))
  await padTo({})
  await padTo(change)
  await padTo({ axes: [0, 0, 0, 0], press: [] })
}

let motion: ReturnType<typeof vi.spyOn>[] = []

beforeEach(() => {
  vi.useFakeTimers()
  mem.clear()
  axes = [0, 0, 0, 0]
  pressed = new Set()
  useUiPrefs.setState({ gamepadJog: null, machineJogContinuous: false })
  pads.useGamepadJogSession.setState({ enabled: false, phase: 'session-disabled', hold: 'disabled' })
  const ctrl = getMachineController() as unknown as Record<string, (...args: never[]) => unknown>
  motion = ['jog', 'jogCancel', 'jogStartContinuous', 'jogHold', 'jogStop']
    .filter((name) => typeof ctrl[name] === 'function')
    .map((name) => vi.spyOn(ctrl, name as never))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('WO-3259/3260 Settings -> Gamepad -> Set up gamepad window', () => {
  it('Settings shows one button and a status line; the window maps, previews without motion and applies one versioned object (no slot index)', async () => {
    render(<GamepadJogSettings provider={provider} pollMs={20} />)
    expect(screen.getByTestId('settings-gamepad-summary').textContent).toBe('Not set up yet.')
    expect(screen.queryByTestId('gamepad-setup-window')).toBeNull()
    await openWindow()
    expect(screen.getByTestId('gamepad-setup-pad').textContent).toContain(PAD_ID)
    fireEvent.click(screen.getByTestId('gamepad-setup-clear-all'))

    await capture('step-X+', { axes: [0.9, 0, 0, 0] })
    await capture('step-X-', { axes: [-0.9, 0, 0, 0] })
    await capture('step-Y+', { axes: [0, -0.9, 0, 0] })
    await capture('step-Y-', { axes: [0, 0.9, 0, 0] })
    await capture('step-Z+', { press: [4] })
    await capture('step-Z-', { press: [5] })
    await capture('deadman', { press: [7] })
    expect(screen.getByTestId('gamepad-setup-map-step-X+').textContent).toBe('Left stick rightaxis 0 +')
    expect(screen.getByTestId('gamepad-setup-map-step-Y+').textContent).toBe('Left stick upaxis 1 -')
    expect(screen.getByTestId('gamepad-setup-map-step-Z-').textContent).toBe('(R1)button 5')
    expect(screen.getByTestId('gamepad-setup-map-deadman').textContent).toBe('(R2)button 7')

    // Live preview: the dead zone, inversion and the deadman, and nothing moves.
    await padTo({ axes: [0.6, 0, 0, 0], press: [7] })
    expect(screen.getByTestId('gamepad-setup-now').textContent).toBe('NowDeadman held. Would step X+.')
    fireEvent.click(screen.getByTestId('gamepad-setup-invert-X'))
    await padTo({})
    expect(screen.getByTestId('gamepad-setup-now').textContent).toBe('NowDeadman held. Would step X-.')
    await padTo({ axes: [0.15, 0, 0, 0], press: [] })
    expect(screen.getByTestId('gamepad-setup-now').textContent).toBe('NowDeadman released. At rest.')
    await padTo({ axes: [0.9, 0, 0, 0], press: [4] })
    expect(screen.getByTestId('gamepad-setup-now').textContent).toBe('NowDeadman released. Two directions at once - nothing moves.')
    for (const spy of motion) expect(spy).not.toHaveBeenCalled()

    expect(useUiPrefs.getState().gamepadJog).toBeNull()
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    expect(screen.queryByTestId('gamepad-setup-window')).toBeNull()
    const applied = useUiPrefs.getState().gamepadJog!
    expect(pads.readGamepadJogPrefs(applied)).toEqual({ status: 'ok', prefs: applied })
    expect(applied.deviceFingerprint).toBe(pads.gamepadFingerprint(snapshot()))
    expect(applied.inverted).toEqual({ X: true, Y: false, Z: false })
    expect(applied.deadman).toEqual({ kind: 'button', index: 7 })
    expect(JSON.stringify(JSON.parse(mem.get(UI_PREFS_STORAGE_KEY)!).state.gamepadJog)).not.toMatch(/"index":2\b|slot|enabled/)
    expect(screen.getByTestId('settings-gamepad-summary').textContent).toMatch(/^Step 6 of 6 and Continuous 0 of 6 directions mapped/)
    for (const spy of motion) expect(spy).not.toHaveBeenCalled()
  })

  it('shows the mapping again after a reload (a fresh mount reads the stored object)', async () => {
    const view = render(<GamepadJogSettings provider={provider} pollMs={20} />)
    await openWindow()
    fireEvent.click(screen.getByTestId('gamepad-setup-clear-all'))
    await capture('step-X+', { axes: [0.9, 0, 0, 0] })
    await capture('deadman', { press: [7] })
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    view.unmount()
    render(<GamepadJogSettings provider={provider} pollMs={20} />)
    await openWindow()
    expect(screen.getByTestId('gamepad-setup-map-step-X+').textContent).toBe('Left stick rightaxis 0 +')
    expect(screen.getByTestId('gamepad-setup-map-deadman').textContent).toBe('(R2)button 7')
  })

  it('teaching the deadman moves its input from a direction and saves one owner', async () => {
    render(<GamepadJogSettings provider={provider} pollMs={20} />)
    await openWindow()
    fireEvent.click(screen.getByTestId('gamepad-setup-clear-all'))
    await capture('step-Z+', { press: [4] })
    await capture('deadman', { press: [4] })
    // WO-3412 cd8aee4e735: teaching moves the input out of its old row.
    expect(screen.getByTestId('gamepad-setup-map-step-Z+').textContent).toBe('Not mapped')
    expect(screen.getByTestId('gamepad-setup-row-step-Z+').getAttribute('data-stolen')).toBe('1')
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    expect(screen.queryByTestId('gamepad-setup-clash')).toBeNull()
    const saved = pads.readGamepadJogPrefs(useUiPrefs.getState().gamepadJog)
    expect(saved.status).toBe('ok')
    if (saved.status !== 'ok') return
    expect(saved.prefs.mappings['Z+']).toBeNull()
    expect(saved.prefs.deadman).toEqual({ kind: 'button', index: 4 })
    for (const spy of motion) expect(spy).not.toHaveBeenCalled()
  })

  it('an already saved deadman-direction conflict is not applied, and says which', async () => {
    const prefs = pads.emptyGamepadJogPrefs()
    useUiPrefs.setState({ gamepadJog: {
      ...prefs,
      deadman: { kind: 'button', index: 4 },
      mappings: { ...prefs.mappings, 'Z+': { kind: 'button', index: 4 } },
    } })
    const original = useUiPrefs.getState().gamepadJog
    render(<GamepadJogSettings provider={provider} pollMs={20} />)
    await openWindow()
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    expect(screen.getByTestId('gamepad-setup-clash').textContent).toContain('Step Z+')
    expect(useUiPrefs.getState().gamepadJog).toBe(original)
    for (const spy of motion) expect(spy).not.toHaveBeenCalled()
  })

  it('an unknown saved version stays inactive and says so; Apply from the window replaces it', async () => {
    useUiPrefs.setState({ gamepadJog: { ...pads.emptyGamepadJogPrefs(), schemaVersion: 7 as never } })
    render(<GamepadJogSettings provider={provider} pollMs={20} />)
    expect(screen.getByTestId('settings-gamepad-summary').textContent).toMatch(/from another version and are not used/)
    expect(screen.getByTestId('settings-gamepad-summary').getAttribute('role')).toBe('alert')
    await openWindow()
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    expect(pads.readGamepadJogPrefs(useUiPrefs.getState().gamepadJog).status).toBe('ok')
    expect(screen.getByTestId('settings-gamepad-summary').getAttribute('role')).toBeNull()
  })

  it('says so when no pad has been seen', async () => {
    render(<GamepadJogSettings provider={() => []} pollMs={20} />)
    await openWindow()
    expect(screen.getByTestId('gamepad-setup-no-pads')).toBeTruthy()
    expect(screen.getByTestId('gamepad-setup-wake').textContent).toMatch(/Press any button on the gamepad to wake it/)
    expect((screen.getByTestId('gamepad-setup-teach-step-X+') as HTMLButtonElement).disabled).toBe(true)
  })

  it('Settings carries no Enable; the session switch is never written to the stored preferences', async () => {
    render(<GamepadJogSettings provider={provider} pollMs={20} />)
    expect(screen.queryByTestId('gamepad-jog-enable')).toBeNull()
    act(() => { pads.useGamepadJogSession.getState().setEnabled(true) })
    useUiPrefs.getState().setGamepadJog(pads.emptyGamepadJogPrefs())
    expect(mem.get(UI_PREFS_STORAGE_KEY)).not.toMatch(/"enabled"/)
  })
})

describe('WO-3259/3260 the Jog panel names the pad', () => {
  // Owner card Q-SHOW-FULL-GAMEPAD-MESSAGE-IN-JOG-1795483756549:
  // "Just have the Icon as it is now for the gamepad, and say Connected or Disconnected."
  it('shows the connection label while enabled and keeps full session detail in the tooltip', () => {
    useUiPrefs.setState({ machineJogContinuous: true })
    render(<JogPanel />)
    expect(screen.queryByTestId('control-jog-gamepad-status')).toBeNull()
    act(() => { pads.useGamepadJogSession.setState({ enabled: true, phase: 'ready', hold: null }) })
    expect(screen.getByTestId('control-jog-gamepad-status').textContent).toBe('Connected')
    expect(screen.getByTestId('control-jog-gamepad-status').getAttribute('data-tooltip')).toBe('Gamepad: hold the deadman')
    act(() => { pads.useGamepadJogSession.setState({ phase: 'armed', hold: null }) })
    expect(screen.getByTestId('control-jog-gamepad-status').textContent).toBe('Connected')
    expect(screen.getByTestId('control-jog-gamepad-status').getAttribute('data-tooltip')).toBe('Gamepad: armed')
    act(() => { pads.useGamepadJogSession.setState({ phase: 'active-step', hold: null }) })
    expect(screen.getByTestId('control-jog-gamepad-status').textContent).toBe('Connected')
    expect(screen.getByTestId('control-jog-gamepad-status').getAttribute('data-tooltip')).toBe('Gamepad: stepping')
    act(() => { pads.useGamepadJogSession.setState({ phase: 'active-hold', hold: null }) })
    expect(screen.getByTestId('control-jog-gamepad-status').textContent).toBe('Connected')
    expect(screen.getByTestId('control-jog-gamepad-status').getAttribute('data-tooltip')).toBe('Gamepad: moving while held')
    for (const hold of ['no-pad', 'disabled', 'unmapped', 'unreadable'] as const) {
      act(() => { pads.useGamepadJogSession.setState({ phase: 'waiting-neutral', hold }) })
      expect(screen.getByTestId('control-jog-gamepad-status').textContent).toBe('Disconnected')
      expect(screen.getByTestId('control-jog-gamepad-status').getAttribute('data-tooltip'))
        .toBe(pads.gamepadJogStatusLine('waiting-neutral', hold))
    }
    act(() => { pads.useGamepadJogSession.setState({ phase: 'session-disabled', hold: null }) })
    expect(screen.getByTestId('control-jog-gamepad-status').textContent).toBe('Disconnected')
    // Owner 11-24 (P3-21): a page-read lease stop does not disconnect the pad.
    for (const hold of ['away', 'not-eligible', 'stopped', 'invalid', 'stale', null] as const) {
      act(() => { pads.useGamepadJogSession.setState({ phase: 'waiting-neutral', hold }) })
      expect(screen.getByTestId('control-jog-gamepad-status').textContent).toBe('Connected')
    }
    expect(useUiPrefs.getState().machineJogContinuous).toBe(true)
  })
})
