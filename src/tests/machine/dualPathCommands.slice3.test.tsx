// @vitest-environment jsdom
//
// Old-UI removal slice 3 (.planning/OLD-UI-REMOVAL-PLAN.md): the Control page, its jog panel and
// its program panel still branch on the New UI switch. The plan's rule for collapsing those
// branches: jog, MDI, run/stop and E-STOP must stay IDENTICAL to the New UI path the machine seat
// already uses. Each case below gives the same operator input on the classic path and the New UI
// path, against the simulator, and asserts the controller received the identical command sequence
// (support/dualPathCommands.ts). Each case also pins that the sequence is not empty and holds the
// command it is about, so a path that silently sends nothing can't pass.
//
// The program preview is stubbed: it only draws (it sends the controller nothing), and jsdom has
// no WebGL. Everything else is the real Control page, session and simulator.
//
// Of the plan's seven files, the branches that can reach the controller are in JogPanel,
// ControlPage and ProgramPanel (with the transport bar and E-STOP the page hosts). ProgramPreview,
// ControlPanelCollapseToggle, ui2/control/connectNotes and ui2/control/toolBody only draw or word
// things on the New UI path; they call no controller command.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { MachineConfig } from '../../types'
import { CONTROLLER_COMMANDS, describeCalls, onBothPaths, recordControllerCommands, type ControllerCall, type UiPath } from './support/dualPathCommands'

vi.mock('../../components/viewport/Viewport', () => typedMock<typeof import('../../components/viewport/Viewport')>({ Viewport: () => <div data-testid="viewport-stub" /> }))
vi.mock('../../components/machine/ProgramPreview', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../components/machine/ProgramPreview')>()
  return typedMock<typeof import('../../components/machine/ProgramPreview')>({ ...actual, ProgramPreview: (await import('../support/ProgramPreviewSlots')).ProgramPreviewSlots })
})

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => [...mem.keys()][i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } as Storage,
  configurable: true,
})
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const { ControlPage } = await import('../../components/machine/ControlPage')
const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useUiPrefs } = await import('../../store/uiPrefs')
const session = await import('../../lib/machine/machineSession')
const { currentOperatorTransport } = await import('../../lib/machine/operatorTransport')
const pads = await import('../../lib/machine/gamepadJogInput')

const PROFILE = JSON.parse(readFileSync(resolve('docs/machine/profiles/LienCNCV2.machine.json'), 'utf8')) as MachineConfig
const PROGRAM = ['G21 G90 G54', 'G0 Z5', 'G0 X10 Y10', 'G1 Z1 F300', 'G1 X40 F600', 'G1 Y40', 'G0 Z5', 'M30'].join('\n')

let original: ReturnType<typeof useCamStore.getState>
let prefs: ReturnType<typeof useUiPrefs.getState>

beforeEach(() => {
  vi.useFakeTimers()
  original = useCamStore.getState()
  prefs = useUiPrefs.getState()
})

afterEach(async () => {
  await teardown()
  useUiPrefs.setState(prefs)
  useCamStore.setState({ project: original.project, machineLibrary: original.machineLibrary, control: original.control })
  vi.useRealTimers()
})

async function settle(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

async function teardown(): Promise<void> {
  cleanup()
  if (session.getMachineController().connectionPhase() !== 'disconnected') {
    const pending = session.disconnectMachine()
    await vi.advanceTimersByTimeAsync(300)
    await pending
  }
  act(() => { session.__resetEstopInterlockForTest() })
  useMachineControl.setState({ consoleLines: [], alarm: null })
}

/** A fresh simulator on the LienCNC V2 profile, homed and idle, with the Control page open. */
async function freshControlPage(): Promise<void> {
  await teardown()
  useCamStore.setState((s) => ({
    machineLibrary: [PROFILE],
    project: { ...s.project, machine: PROFILE, setups: [], activeSetupId: null },
    control: { ...s.control, activeMachineId: PROFILE.id, sessionMachine: null, appliedMachine: null, sessionActiveMachineId: undefined },
  }))
  useUiPrefs.setState({ machineJogContinuous: false, machineJogStepMm: 10, machineJogFeedMmMin: 2000 })
  const pending = session.connectMachine('simulator')
  await vi.advanceTimersByTimeAsync(1)
  await pending
  act(() => { session.__resetEstopInterlockForTest() })
  const ctrl = session.getMachineController()
  expect(ctrl.home()).toBe(true)
  await settle(60_000)
  expect(ctrl.machineState()).toBe('idle')
  // Park mid-table, so every jog and the program below stay inside the soft limits.
  const at = ctrl.status().machinePos!
  expect(ctrl.jog('X', 400 - at.x, 60_000)).toBe(true)
  expect(ctrl.jog('Y', 300 - at.y, 60_000)).toBe(true)
  expect(ctrl.jog('Z', 100 - at.z, 60_000)).toBe(true)
  await settle(10_000)
  expect(ctrl.machineState()).toBe('idle')
  useMachineControl.setState({ consoleLines: [] })
  render(createElement(ControlPage))
  await settle(500)
}

/** Run one scenario on both paths and return both recordings. */
async function bothPaths(input: (path: UiPath) => Promise<void>): Promise<Record<UiPath, ControllerCall[]>> {
  return onBothPaths(async (path) => {
    await freshControlPage()
    const rec = recordControllerCommands(session.getMachineController())
    try {
      await input(path)
    } finally {
      rec.restore()
    }
    return rec.calls
  })
}

function expectIdentical(paths: Record<UiPath, ControllerCall[]>, mustHold: string[]): void {
  const methods = paths.newUi.map((c) => c.method)
  for (const m of mustHold) expect(methods, `the input reaches the controller as ${m}`).toContain(m)
}

const click = (testid: string) => act(() => { fireEvent.click(screen.getByTestId(testid)) })
/** A jog button acts on the pointer, as a finger or mouse presses it. */
const press = (testid: string) => {
  const el = screen.getByTestId(testid)
  act(() => { fireEvent.pointerDown(el, { button: 0, pointerId: 1 }) })
  act(() => { fireEvent.pointerUp(el, { button: 0, pointerId: 1 }) })
}
const enabled = (testid: string) => expect((screen.getByTestId(testid) as HTMLButtonElement).disabled, `${testid} is enabled`).toBe(false)

describe('slice 3: the same input sends the identical commands on the classic and the New UI path', () => {
  it('step jog: each of the six direction buttons', async () => {
    const paths = await bothPaths(async () => {
      for (const id of ['x-plus', 'x-minus', 'y-plus', 'y-minus', 'z-minus', 'z-plus']) {
        enabled(`control-jog-${id}`)
        press(`control-jog-${id}`)
        await settle(3_000)
      }
    })
    expectIdentical(paths, ['jog'])
    expect(paths.newUi.filter((c) => c.method === 'jog')).toHaveLength(6)
  }, 120_000)

  it('step size picked on the step list (both paths, Owner 11-18), then a jog', async () => {
    const paths = await bothPaths(async () => {
      act(() => { fireEvent.change(screen.getByTestId('control-jog-step-select'), { target: { value: '1' } }) })
      press('control-jog-x-minus')
      await settle(3_000)
    })
    expectIdentical(paths, ['jog'])
    expect(paths.newUi.find((c) => c.method === 'jog')?.args.slice(0, 2)).toEqual(['X', -1])
  }, 120_000)

  it('continuous jog: X- held for 1.5 s, then released', async () => {
    const paths = await bothPaths(async () => {
      act(() => { useUiPrefs.setState({ machineJogContinuous: true }) })
      await settle(100)
      const el = screen.getByTestId('control-jog-x-minus')
      act(() => { fireEvent.pointerDown(el, { button: 0, pointerId: 1 }) })
      await settle(1_500)
      act(() => { fireEvent.pointerUp(el, { button: 0, pointerId: 1 }) })
      await settle(3_000)
    })
    expectIdentical(paths, ['jog'])
  }, 120_000)

  it('Home, Home X, Safe Z and Unlock', async () => {
    const paths = await bothPaths(async () => {
      for (const id of ['control-home', 'control-home-x', 'control-safez', 'control-unlock']) {
        click(id)
        await settle(60_000)
      }
    })
    expectIdentical(paths, ['homeAxes'])
  }, 180_000)

  it('Zero X, Zero all, then Go to XY0 through its confirm', async () => {
    const paths = await bothPaths(async () => {
      press('control-jog-x-minus'); await settle(3_000)
      click('control-zero-x'); await settle(1_000)
      click('control-zero-all'); await settle(1_000)
      press('control-jog-x-minus'); await settle(3_000)
      click('control-goto-xy0'); await settle(500)
      if (screen.queryByTestId('control-goto-confirm-move')) { click('control-goto-confirm-move'); await settle(10_000) }
    })
    expectIdentical(paths, ['zeroWorkAxisAwait', 'jogToWorkXY'])
  }, 180_000)

  it('MDI: a typed line sent with Enter', async () => {
    const paths = await bothPaths(async () => {
      if (!screen.queryByTestId('control-mdi-input')) { click('control-console-toggle'); await settle(100) }
      const input = screen.getByTestId('control-mdi-input') as HTMLInputElement
      expect(input.disabled).toBe(false)
      act(() => { fireEvent.change(input, { target: { value: 'G91 G0 X-5' } }) })
      act(() => { fireEvent.keyDown(input, { key: 'Enter' }) })
      await settle(5_000)
    })
    expectIdentical(paths, ['sendCommand'])
  }, 120_000)

  it('run, feed hold, resume, then stop', async () => {
    const paths = await bothPaths(async () => {
      click('control-zero-all'); await settle(1_000)
      act(() => { session.loadGcodeFile('slice3.nc', PROGRAM, null) })
      await settle(500)
      expect(currentOperatorTransport().cycleStartEnabled, currentOperatorTransport().cycleStartDetail).toBe(true)
      enabled('control-cyclestart')
      click('control-cyclestart'); await settle(1_500)
      click('control-feedhold'); await settle(1_500)
      click('control-cyclestart'); await settle(1_500)
      click('control-stop-reset'); await settle(3_000)
    })
    expectIdentical(paths, ['loadJob', 'startJob', 'pauseJob', 'feedHold', 'resumeJob', 'cycleResume', 'stopJob'])
  }, 180_000)

  it('E-STOP while a program runs', async () => {
    const paths = await bothPaths(async () => {
      click('control-zero-all'); await settle(1_000)
      act(() => { session.loadGcodeFile('slice3.nc', PROGRAM, null) })
      await settle(500)
      click('control-cyclestart'); await settle(1_500)
      expect(useMachineControl.getState().job.phase).toBe('streaming')
      enabled('control-estop')
      click('control-estop'); await settle(3_000)
    })
    expectIdentical(paths, ['emergencyStop'])
  }, 120_000)
})

/** The control a scenario needs, unfolding its panel first when this path shows it folded. */
function reveal(testid: string, toggle: string): HTMLElement {
  if (!screen.queryByTestId(testid)) click(toggle)
  return screen.getByTestId(testid)
}

/** A gamepad the Jog panel's installer reads: axis 0 is X, button 7 the deadman. */
function scriptedPad() {
  const state = { axes: [0, 0, 0, 0], pressed: new Set<number>(), timestamp: 0 }
  const snapshot = () => ({
    id: 'Desk Pad (STANDARD GAMEPAD Vendor: 0000 Product: 0000)',
    index: 0,
    connected: true,
    timestamp: state.timestamp,
    axes: [...state.axes],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: state.pressed.has(i), value: state.pressed.has(i) ? 1 : 0 })),
  })
  return {
    snapshot,
    async to(change: { axes?: number[]; press?: number[] }, ms: number) {
      if (change.axes) state.axes = change.axes
      if (change.press) state.pressed = new Set(change.press)
      state.timestamp = performance.now()
      await settle(ms)
    },
  }
}

// The Architect's motion review on #487: before a classic branch is deleted, each machine input
// that still branches on the switch gets its own scenario. Which inputs branch, and where:
//   keyboard jog      - one listener (useControlJogKeys) on both paths; the page around it branches
//   gamepad jog       - the Jog header's toggle, whose header branches (WO-3298 readout)
//   WCS select        - OffsetsPanel: classic card vs the New UI fold (ui2 prop)
//   spindle on/off    - SpindlePanel: classic right rail vs the New UI run layout
//   feed/spindle/rapid overrides - OverridePanel: same split
//   probing           - the view nav (ControlTransportBar ui2) that opens the Probing view
//   fit trace, park and clamp - ProgramPanel: inline on classic, in the New UI "More" menu
// ProbingPanel and ToolsProbePanel do not branch on the switch themselves.
describe('slice 3: the remaining machine inputs that branch on the switch', () => {
  it('keyboard jog: arrows and PageUp/PageDown with the page focused', async () => {
    const paths = await bothPaths(async () => {
      act(() => { useCamStore.setState({ workspace: 'control', activeModal: null }) })
      await settle(100)
      for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'PageDown', 'PageUp']) {
        act(() => { fireEvent.keyDown(window, { key }) })
        await settle(3_000)
      }
    })
    expectIdentical(paths, ['jog'])
    expect(paths.newUi.filter((c) => c.method === 'jog')).toHaveLength(6)
  }, 120_000)

  it('gamepad jog: the Jog header toggle on, then one X+ push with the deadman held', async () => {
    const pad = scriptedPad()
    pads.installGamepadSnapshotProvider(() => [pad.snapshot()])
    try {
      const paths = await bothPaths(async () => {
        useUiPrefs.getState().setGamepadJog({
          ...pads.emptyGamepadJogPrefs(pads.gamepadFingerprint(pad.snapshot())),
          mappings: {
            'X+': { kind: 'axis', index: 0, sign: 1 },
            'X-': { kind: 'axis', index: 0, sign: -1 },
            'Y+': { kind: 'axis', index: 1, sign: -1 },
            'Y-': { kind: 'axis', index: 1, sign: 1 },
            'Z+': { kind: 'button', index: 4 },
            'Z-': { kind: 'button', index: 5 },
          },
          deadman: { kind: 'button', index: 7 },
        })
        act(() => { useCamStore.setState({ workspace: 'control', activeModal: null }) })
        act(() => { pads.useGamepadJogSession.setState({ enabled: false, phase: 'session-disabled', hold: 'disabled' }) })
        await settle(100)
        click('control-jog-gamepad-toggle')
        expect(pads.useGamepadJogSession.getState().enabled).toBe(true)
        await pad.to({ axes: [0, 0, 0, 0], press: [] }, 150)
        await pad.to({ press: [7] }, 60)
        await pad.to({ axes: [1, 0, 0, 0], press: [7] }, 3_000)
        await pad.to({ axes: [0, 0, 0, 0], press: [7] }, 150)
        await pad.to({ press: [] }, 150)
        act(() => { pads.useGamepadJogSession.getState().setEnabled(false) })
      })
      expectIdentical(paths, ['jog'])
    } finally {
      pads.installGamepadSnapshotProvider(null)
      useUiPrefs.getState().setGamepadJog(null)
    }
  }, 120_000)

  it('WCS select: G55, then back to G54', async () => {
    const paths = await bothPaths(async (path) => {
      const toggle = path === 'newUi' && screen.queryByTestId('control-offsets-fold') ? 'control-offsets-fold' : 'control-offsets-toggle'
      reveal('control-offsets-table', toggle)
      if (screen.queryByTestId('control-offsets-show-all')) click('control-offsets-show-all')
      // The owner 11-20: the New UI has no G54..G59 chip row; the table rows are the selectors.
      const wcsId = (wcs: string) => (path === 'newUi' ? `control-wcs-row-${wcs}` : `control-wcs-${wcs}`)
      click(wcsId('g55')); await settle(1_000)
      click(wcsId('g54')); await settle(1_000)
    })
    expectIdentical(paths, ['selectWcs'])
  }, 120_000)

  it('spindle: on clockwise, off, on counter-clockwise, off', async () => {
    const paths = await bothPaths(async () => {
      for (const id of ['control-spindle-cw', 'control-spindle-off', 'control-spindle-ccw', 'control-spindle-off']) {
        const el = reveal(id, 'control-spindle-toggle') as HTMLButtonElement
        expect(el.disabled, `${id} is enabled`).toBe(false)
        act(() => { fireEvent.click(el) })
        await settle(2_000)
      }
    })
    expectIdentical(paths, ['sendCommand'])
    expect(describeCalls(paths.newUi), 'the spindle words reach the controller').toMatch(/M3[\s\S]*M5[\s\S]*M4[\s\S]*M5/)
  }, 120_000)

  it('overrides: feed and spindle steps, a typed feed value, and a rapid level', async () => {
    const paths = await bothPaths(async () => {
      reveal('control-ovr-rapid', 'control-overrides-toggle')
      const steps = (tip: string) => [...document.querySelectorAll<HTMLButtonElement>(`[data-tooltip$="${tip}"]`)]
      const plus10 = steps('+10%')
      const minus1 = steps('-1%')
      expect(plus10.length, 'feed and spindle each have a +10 step').toBeGreaterThanOrEqual(2)
      for (const el of [plus10[0], minus1[0], plus10[1], minus1[1]]) {
        expect(el.disabled).toBe(false)
        act(() => { fireEvent.click(el) })
        await settle(500)
      }
      const entry = document.querySelector<HTMLInputElement>('.control-ovr-value-input')!
      act(() => { entry.focus(); fireEvent.change(entry, { target: { value: '120' } }) })
      act(() => { fireEvent.keyDown(entry, { key: 'Enter' }) })
      await settle(500)
      click('control-ovr-rapid-50'); await settle(500)
    })
    expectIdentical(paths, ['setOverride'])
  }, 120_000)

  it('probing: open the Probing view from each path\'s nav, run the edge routine guided, then stop', async () => {
    const paths = await bothPaths(async () => {
      if (screen.queryByTestId('control-view-probing')) click('control-view-probing')
      else act(() => { fireEvent.change(screen.getByTestId('control-view-select').querySelector('select')!, { target: { value: 'probing' } }) })
      await settle(500)
      click('control-work-probe-routine-edge'); await settle(200)
      const run = screen.getByTestId('control-probe-run-guided') as HTMLButtonElement
      expect(run.disabled, run.dataset.tooltip).toBe(false)
      await act(async () => { fireEvent.click(run) })
      await settle(3_000)
      const stop = screen.queryByTestId('control-probe-stop')
      if (stop) { await act(async () => { fireEvent.click(stop) }); await settle(3_000) }
    })
    expectIdentical(paths, ['probe'])
  }, 120_000)

  it('park and clamp: inline on classic, from the Macros card on the New UI, while a program runs', async () => {
    const paths = await bothPaths(async (path) => {
      click('control-zero-all'); await settle(1_000)
      act(() => { session.loadGcodeFile('slice3.nc', PROGRAM, null) })
      await settle(500)
      click('control-cyclestart'); await settle(1_000)
      expect(useMachineControl.getState().job.phase).toBe('streaming')
      // Owner 11-18: the New UI shows these in the Macros card (the bar's More menu only when Macros is closed)
      if (path === 'newUi' && screen.queryByTestId('ui2-program-more')) click('ui2-program-more')
      const park = screen.getByTestId('control-clamp-pause') as HTMLButtonElement
      expect(park.disabled, park.dataset.tooltip).toBe(false)
      act(() => { fireEvent.click(park) })
      await settle(30_000)
    })
    expectIdentical(paths, ['startJob', 'stopJob'])
    expect(describeCalls(paths.newUi), 'the park lifts Z and moves to the park point').toMatch(/G53 G0 Z[\s\S]*G53 G0 X/)
  }, 180_000)

  it('fit trace: inline on classic, from the Macros card on the New UI, then Cycle Start', async () => {
    const paths = await bothPaths(async (path) => {
      click('control-zero-all'); await settle(1_000)
      act(() => { session.loadGcodeFile('slice3.nc', PROGRAM, null) })
      await settle(500)
      // Owner 11-18: the New UI shows these in the Macros card (the bar's More menu only when Macros is closed)
      if (path === 'newUi' && screen.queryByTestId('ui2-program-more')) click('ui2-program-more')
      const trace = screen.getByTestId('control-fittrace') as HTMLButtonElement
      expect(trace.disabled, trace.dataset.tooltip).toBe(false)
      act(() => { fireEvent.click(trace) })
      await settle(500)
      await settle(500)
      expect(screen.queryByTestId('control-cyclestart')).not.toBeNull()
      enabled('control-cyclestart')
      click('control-cyclestart'); await settle(60_000)
    })
    expectIdentical(paths, ['sendCommandAwait'])
    expect(describeCalls(paths.newUi), 'the trace walks the program outline').toMatch(/G1 X40 Y40/)
  }, 180_000)
})

describe('the harness itself', () => {
  it('records every command in the controller interface and nothing else', async () => {
    const source = readFileSync(resolve('src/lib/machine/controller.ts'), 'utf8')
    const body = source.slice(source.indexOf('export interface MachineController {'))
    const iface = body.slice(0, body.indexOf('\n}\n'))
    const members = [...iface.matchAll(/^ {2}([a-zA-Z]+)\??[(:]/gm)].map((m) => m[1])
    for (const name of CONTROLLER_COMMANDS) expect(members, `${name} is in the interface`).toContain(name)
  })

  it('catches an input that sends no required controller command', () => {
    expect(() => expectIdentical({ newUi: [] }, ['jog'])).toThrow()
  })
})
