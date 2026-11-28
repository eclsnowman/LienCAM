// @vitest-environment jsdom
// WO-3260: the Set up gamepad window. The drawn controller (Xbox layout)
// lights each part while it is pressed; Step and Continuous are taught side by
// side with one shared deadman; a first setup is filled with the Xbox
// defaults; "press any button to wake it" until a pad is seen; nothing moves.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const { GamepadSetupWindow } = await import('../../components/machine/GamepadSetupWindow')
const pads = await import('../../lib/machine/gamepadJogInput')
const { useUiPrefs } = await import('../../store/uiPrefs')
const { getMachineController } = await import('../../lib/machine/machineSession')
const { dialogOpen } = await import('../../hooks/useControlJogKeys')
const { dialogStack } = await import('../../commands')

type GamepadSnapshot = import('../../lib/machine/gamepadJogInput').GamepadSnapshot

const PAD_ID = 'Xbox 360 Controller (XInput STANDARD GAMEPAD)'
let axes = [0, 0, 0, 0]
let pressed = new Set<number>()
let present = true
let stamp = 0

function snapshot(): GamepadSnapshot {
  return {
    id: PAD_ID,
    index: 0,
    connected: true,
    timestamp: stamp,
    axes: [...axes],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.has(i), value: pressed.has(i) ? 1 : 0 })),
  }
}

const provider = () => (present ? [snapshot()] : [])

async function padTo(change: { axes?: number[]; press?: number[] }): Promise<void> {
  if (change.axes) axes = change.axes
  if (change.press) pressed = new Set(change.press)
  stamp += 1
  await act(async () => { await vi.advanceTimersByTimeAsync(60) })
}

const part = (name: string) => document.querySelector(`[data-pad-part="${name}"]`)!
const litParts = () => Array.from(document.querySelectorAll('[data-pad-part][data-lit="1"]')).map((el) => el.getAttribute('data-pad-part')).sort()

let motion: ReturnType<typeof vi.spyOn>[] = []
let closed = 0

beforeEach(() => {
  vi.useFakeTimers()
  axes = [0, 0, 0, 0]
  pressed = new Set()
  present = true
  closed = 0
  useUiPrefs.setState({ gamepadJog: null })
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

function open() {
  return render(<GamepadSetupWindow onClose={() => { closed++ }} provider={provider} pollMs={20} />)
}

describe('WO-3260 Set up gamepad window', () => {
  it('asks for a press to wake the pad and dims the drawing until one is seen', async () => {
    present = false
    open()
    await padTo({})
    expect(screen.getByTestId('gamepad-setup-wake').textContent)
      // The owner 11-20 one-screen redesign: only the line he must act on; the
      // explanation sentence ("The browser shows no gamepad...") is gone.
      .toBe('Press any button on the gamepad to wake it.')
    present = true
    await padTo({ press: [0] })
    expect(screen.queryByTestId('gamepad-setup-wake')).toBeNull()
    expect(screen.getByTestId('gamepad-setup-pad').textContent).toBe(`${PAD_ID} (slot 0)`)
  })

  it('draws every Xbox-layout part once, and lights exactly what is pressed', async () => {
    open()
    await padTo({})
    for (const name of ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'Guide', 'DUp', 'DDown', 'DLeft', 'DRight', 'LS', 'RS']) {
      expect(document.querySelectorAll(`[data-pad-part="${name}"]`), name).toHaveLength(1)
    }
    expect(litParts()).toEqual([])
    await padTo({ press: [7, 3, 15] })
    expect(litParts()).toEqual(['DRight', 'RT', 'Y'])
    await padTo({ axes: [0, 0, 0, -0.9], press: [4] })
    expect(litParts()).toEqual(['LB', 'RS'])
    // Inside the dead zone a stick is at rest.
    await padTo({ axes: [0.1, 0, 0, 0], press: [] })
    expect(litParts()).toEqual([])
    expect(part('LS').getAttribute('data-lit')).toBe('0')
  })

  it('a first setup is filled with the Xbox defaults: RT deadman, Step on the D-pad and bumpers, Continuous on the sticks', async () => {
    open()
    await padTo({})
    const map = (id: string) => screen.getByTestId(`gamepad-setup-map-${id}`).textContent
    expect(map('deadman')).toBe('(RT)button 7')
    expect(map('step-X+')).toBe('D-pad rightbutton 15')
    expect(map('step-Y-')).toBe('D-pad downbutton 13')
    expect(map('step-Z+')).toBe('(RB)button 5')
    expect(map('step-Z-')).toBe('(LB)button 4')
    expect(map('continuous-X-')).toBe('Left stick leftaxis 0 -')
    expect(map('continuous-Y+')).toBe('Left stick upaxis 1 -')
    expect(map('continuous-Z+')).toBe('Right stick upaxis 3 -')
  })

  it('names what a press would do in each set and lights its row; nothing moves', async () => {
    open()
    await padTo({ press: [7, 12] })
    expect(screen.getByTestId('gamepad-setup-now').textContent).toBe('NowDeadman held. Would step Y+.')
    expect(screen.getByTestId('gamepad-setup-row-step-Y+').getAttribute('data-lit')).toBe('1')
    expect(screen.getByTestId('gamepad-setup-row-deadman').getAttribute('data-lit')).toBe('1')
    await padTo({ axes: [-1, 0, 0, 0], press: [7] })
    expect(screen.getByTestId('gamepad-setup-now').textContent).toBe('NowDeadman held. Would move X- while held (continuous).')
    expect(screen.getByTestId('gamepad-setup-row-continuous-X-').getAttribute('data-lit')).toBe('1')
    expect(screen.getByTestId('gamepad-setup-row-step-Y+').getAttribute('data-lit')).toBe('0')
    await padTo({ axes: [-1, 0, 0, 0], press: [7, 12] })
    expect(screen.getByTestId('gamepad-setup-now').textContent).toBe('NowDeadman held. Two directions at once - nothing moves.')
    for (const spy of motion) expect(spy).not.toHaveBeenCalled()
  })

  it('teaches a Continuous direction; the row shows the teach colour meanwhile; Apply stores both sets', async () => {
    open()
    await padTo({})
    fireEvent.click(screen.getByTestId('gamepad-setup-teach-continuous-Z+'))
    expect(screen.getByTestId('gamepad-setup-map-continuous-Z+').textContent).toBe('Press or move it now...')
    expect(screen.getByTestId('gamepad-setup-now').textContent).toBe('NowTeaching Continuous Z+: press or move the input you want.')
    // The part it was mapped to (the right stick) shows in the teach colour.
    expect(part('RS').getAttribute('data-lit')).toBe('1')
    await padTo({})
    await padTo({ axes: [0, 0, -0.9, 0] })
    await padTo({ axes: [0, 0, 0, 0] })
    expect(screen.getByTestId('gamepad-setup-map-continuous-Z+').textContent).toBe('Right stick leftaxis 2 -')
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    expect(closed).toBe(1)
    const saved = pads.readGamepadJogPrefs(useUiPrefs.getState().gamepadJog)
    expect(saved.status).toBe('ok')
    if (saved.status !== 'ok') return
    expect(saved.prefs.continuous?.['Z+']).toEqual({ kind: 'axis', index: 2, sign: -1 })
    expect(saved.prefs.mappings['X+']).toEqual({ kind: 'button', index: 15 })
    expect(saved.prefs.deviceFingerprint).toBe(pads.gamepadFingerprint(snapshot()))
    for (const spy of motion) expect(spy).not.toHaveBeenCalled()
  })

  it('teaching moves an input between sets, flashes its old row and saves one owner', async () => {
    open()
    await padTo({})
    fireEvent.click(screen.getByTestId('gamepad-setup-teach-continuous-X+'))
    await padTo({})
    await padTo({ press: [15] })
    await padTo({ press: [] })
    // Owner ruling 2026-11-03 (MC card): teaching removes the old assignment.
    expect(screen.getByTestId('gamepad-setup-map-step-X+').textContent).toBe('Not mapped')
    expect(screen.getByTestId('gamepad-setup-row-step-X+').getAttribute('data-stolen')).toBe('1')
    expect(screen.getByTestId('gamepad-setup-map-continuous-X+').textContent).toBe('D-pad rightbutton 15')
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    expect(screen.queryByTestId('gamepad-setup-clash')).toBeNull()
    expect(closed).toBe(1)
    const saved = pads.readGamepadJogPrefs(useUiPrefs.getState().gamepadJog)
    expect(saved.status).toBe('ok')
    if (saved.status !== 'ok') return
    expect(saved.prefs.mappings['X+']).toBeNull()
    expect(saved.prefs.continuous?.['X+']).toEqual({ kind: 'button', index: 15 })
    for (const spy of motion) expect(spy).not.toHaveBeenCalled()
  })

  it('a saved input in both sets is a clash that names both roles and saves nothing', async () => {
    const original = pads.standardGamepadJogPrefs(pads.gamepadFingerprint(snapshot()))
    const duplicate = { ...original, continuous: { ...(original.continuous ?? original.mappings), 'X+': { kind: 'button' as const, index: 15 } } }
    useUiPrefs.setState({ gamepadJog: duplicate })
    open()
    await padTo({})
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    expect(screen.getByTestId('gamepad-setup-clash').textContent)
      .toBe('Step X+ and Continuous X+ use the same input. Teach a different one for one of them.')
    expect(useUiPrefs.getState().gamepadJog).toEqual(duplicate)
    expect(closed).toBe(0)
    for (const spy of motion) expect(spy).not.toHaveBeenCalled()
  })

  it('is a dialog while open (the Control hook drops its arm), and Escape closes it unsaved', async () => {
    open()
    expect(dialogOpen()).toBe(true)
    // 11-04 sync repin (rule 7): Escape reaches the window through the one dialog stack (WO-3282;
    // the shell's single key listener calls handleEscape), so the test presses it there
    expect(dialogStack.top()).toBe('gamepad-setup')
    act(() => { dialogStack.handleEscape() })
    expect(closed).toBe(1)
    expect(useUiPrefs.getState().gamepadJog).toBeNull()
  })

  it('separate speeds per set: the Continuous speed is stored on its own', async () => {
    open()
    await padTo({})
    const input = screen.getByLabelText('Continuous Speed (% of Jog feed)') as HTMLInputElement
    fireEvent.change(input, { target: { value: '40' } })
    fireEvent.blur(input)
    fireEvent.click(screen.getByTestId('gamepad-setup-apply'))
    const saved = useUiPrefs.getState().gamepadJog!
    expect(saved.continuousSpeedScale).toBeCloseTo(0.4, 9)
    expect(saved.speedScale).toBe(1)
  })
})
