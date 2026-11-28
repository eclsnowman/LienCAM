// @vitest-environment jsdom
//
// G18 (owner 11-14 16:04Z): "The machine can be where good default live, but the probe screen is
// what WILL be used during the probe when the probe action is called." The machine definition
// holds Maximum search 50, Surface clearance 5 and Search overtravel 5; the probe screen opens on
// them, the operator changes them there for this probe, and the action pressed on that screen is
// handed the screen's values. The machine's defaults are never rewritten by a screen edit. Each
// route is pressed through its own production button; motion is intercepted before anything moves.
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/machine/machineSession', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/machine/machineSession')>()
  return typedMock<typeof import('../../lib/machine/machineSession')>({
    ...actual,
    estopNeedsReset: () => false,
    runZProbeCycle: vi.fn(async () => ({ ok: false, message: 'Intercepted before motion.', probedMachineZ: null })),
    runFeatureProbeCycle: vi.fn(async () => ({ ok: false, message: 'Intercepted before motion.', touches: {}, topMachineZ: null })),
  })
})

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return memory.size },
    clear: () => memory.clear(),
    getItem: (key: string) => memory.get(key) ?? null,
    key: (index: number) => Array.from(memory.keys())[index] ?? null,
    removeItem: (key: string) => { memory.delete(key) },
    setItem: (key: string, value: string) => { memory.set(key, String(value)) },
  } satisfies Storage,
})

const machineSession = await import('../../lib/machine/machineSession')
const { controlMachine, useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useMachineToolTable } = await import('../../store/machineToolTableStore')
const { createDefaultControllerDefinition } = await import('../../types')
const { DEFAULT_MACHINE_PROBE_DEFAULTS, machineProbeOverride, resolveProbeConfig } = await import('../../lib/machine/toolTable')
const { ProbingPanel, __resetProbingSessionForTest } = await import('../../components/machine/ProbingPanel')
const { ToolsProbePanel } = await import('../../components/machine/ToolsProbePanel')

const runZProbeCycle = vi.mocked(machineSession.runZProbeCycle)
const runFeatureProbeCycle = vi.mocked(machineSession.runFeatureProbeCycle)
const state = () => useCamStore.getState()

const input = (testId: string) => screen.getByTestId(testId) as HTMLInputElement
const type = (testId: string, value: string) => {
  fireEvent.change(input(testId), { target: { value } })
  fireEvent.blur(input(testId))
}

/** The machine's probe defaults, as the library record and the connected Control machine hold them. */
function machineDefaults() {
  const pick = (m: Parameters<typeof machineProbeOverride>[0] & { probing?: Parameters<typeof resolveProbeConfig>[0] } | null | undefined) => {
    const c = resolveProbeConfig(m?.probing, machineProbeOverride(m))
    return { maxTravel: c.maxTravel, surfaceClearance: c.surfaceClearance, overtravel: c.overtravel }
  }
  return { library: pick(state().machineLibrary[0]), control: pick(controlMachine(state())) }
}
const DEFAULTS = { maxTravel: 50, surfaceClearance: 5, overtravel: 5 }

async function press(testId: string) {
  const button = screen.getByTestId(testId) as HTMLButtonElement
  expect(button.disabled, button.title).toBe(false)
  await act(async () => { fireEvent.click(button); await Promise.resolve() })
}
const lastZ = () => runZProbeCycle.mock.calls.at(-1)!

beforeEach(() => {
  memory.clear()
  __resetProbingSessionForTest()
  state().newProject()
  useMachineToolTable.setState({ byMachine: {} })
  runZProbeCycle.mockClear()
  runFeatureProbeCycle.mockClear()
  const machine = {
    ...state().project.machine,
    id: 'g18-probe-screen',
    name: 'Bench router',
    controller: 'grbl' as const,
    // Owner 11-24: native probing uses the shared switch-presence accessor.
    controllerDefinition: (() => {
      const definition = createDefaultControllerDefinition()
      definition.axes.forEach((axis, i) => { axis.homePin = { port: 1, pin: i + 1, negate: false } })
      return definition
    })(),
    probing: { ...DEFAULT_MACHINE_PROBE_DEFAULTS, ...DEFAULTS },
  }
  act(() => {
    useCamStore.setState({ machineLibrary: [machine], project: { ...state().project, machine }, machineChoiceRequired: false, activeModal: null })
    state().setControlSessionMachine(machine)
  })
  useMachineControl.setState({
    connectionPhase: 'connected',
    connectionKind: 'serial',
    machineState: 'idle',
    activeWcs: 'G54',
    activeTool: 1,
    homed: true,
    mpos: { x: -50, y: -50, z: -10 },
    settings: { 23: '0', 27: '1', 130: '100', 131: '100', 132: '50' },
    job: { ...useMachineControl.getState().job, phase: 'empty' },
  })
})
afterEach(() => {
  cleanup()
  act(() => { state().setControlSessionMachine(null) })
})

describe('G18: the probe screen owns the search values its action runs', () => {
  it('the Probing screen routine (Edge) opens on the machine defaults and runs what the screen says', async () => {
    render(React.createElement(ProbingPanel))
    fireEvent.click(screen.getByTestId('control-work-probe-routine-edge'))
    expect(Number(input('control-work-probe-max-search').value)).toBe(50)
    expect(Number(input('control-work-probe-overtravel').value)).toBe(5)
    expect(Number(input('control-work-probe-face-distance').value)).toBe(5)
    type('control-work-probe-max-search', '30')
    type('control-work-probe-overtravel', '7')
    type('control-work-probe-face-distance', '4')
    await press('control-probe-run-guided')
    const config = runFeatureProbeCycle.mock.calls.at(-1)![1]
    expect({ maxTravel: config.maxTravel, surfaceClearance: config.surfaceClearance, overtravel: config.overtravel })
      .toEqual({ maxTravel: 30, surfaceClearance: 4, overtravel: 7 })
    expect(machineDefaults()).toEqual({ library: DEFAULTS, control: DEFAULTS })
  })

  it('the Probing screen Work Z0', async () => {
    render(React.createElement(ProbingPanel))
    fireEvent.click(screen.getByTestId('control-work-probe-routine-workZero'))
    type('control-work-probe-max-search', '30')
    type('control-work-probe-z0-clearance', '4')
    await press('control-probe-run-guided')
    expect(lastZ()[0]).toBe('workZero')
    expect({ maxTravel: lastZ()[1].maxTravel, surfaceClearance: lastZ()[1].surfaceClearance }).toEqual({ maxTravel: 30, surfaceClearance: 4 })
    expect(machineDefaults()).toEqual({ library: DEFAULTS, control: DEFAULTS })
  })

  it('the Probing screen tool setter (Tool Z)', async () => {
    render(React.createElement(ProbingPanel))
    fireEvent.click(screen.getByTestId('control-work-probe-routine-toolZ'))
    type('control-work-probe-max-search', '30')
    await press('control-probe-run-guided')
    expect(lastZ()[0]).toBe('measureTool')
    expect(lastZ()[1].maxTravel).toBe(30)
    expect(machineDefaults()).toEqual({ library: DEFAULTS, control: DEFAULTS })
  })

  it('the Tools tab Probe work Z0', async () => {
    render(<ToolsProbePanel />)
    expect(Number(input('control-probe-cfg-travel').value)).toBe(50)
    type('control-probe-cfg-travel', '30')
    await press('control-probe-z0')
    expect(lastZ()[0]).toBe('workZero')
    expect(lastZ()[1].maxTravel).toBe(30)
    expect(machineDefaults()).toEqual({ library: DEFAULTS, control: DEFAULTS })
  })
})
