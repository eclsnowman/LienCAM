// @vitest-environment jsdom
//
// rc1 (S13, Architect 11-14): EVERY probing route runs the one definition's values, connected or
// not. The machine record says Maximum search 50 under a Tools-tab override of 100; the operator
// saves 40 (and overtravel 8) in Machine > Definition > Probing while connected, and each route's
// next run is handed exactly that. Each route is pressed through its own production button; the
// motion call is intercepted before anything moves.
import React from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
const { DEFAULT_MACHINE_PROBE_DEFAULTS, machineProbeOverride } = await import('../../lib/machine/toolTable')
const { MachineWindow, closeMachineWindow, openMachineDefinition } = await import('../../ui2/machine')
const { ProbingPanel, __resetProbingSessionForTest } = await import('../../components/machine/ProbingPanel')
const { ToolsProbePanel } = await import('../../components/machine/ToolsProbePanel')

const runZProbeCycle = vi.mocked(machineSession.runZProbeCycle)
const runFeatureProbeCycle = vi.mocked(machineSession.runFeatureProbeCycle)
const state = () => useCamStore.getState()

const box = (testId: string) => within(screen.getByTestId(testId)).getByRole('textbox') as HTMLInputElement
const type = (testId: string, value: string) => {
  const input = box(testId)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}

/** Connected, then Definition > Probing: Maximum search 40, overtravel 8, Save. */
function saveDefinitionWhileConnected() {
  const base = state().project.machine
  const machine = {
    ...base,
    id: 'rc1-every-route',
    name: 'Bench router',
    controller: 'grbl' as const,
    // Owner 11-24: native probing uses the shared switch-presence accessor.
    controllerDefinition: (() => {
      const definition = createDefaultControllerDefinition()
      definition.axes.forEach((axis, i) => { axis.homePin = { port: 1, pin: i + 1, negate: false } })
      return definition
    })(),
    probing: { ...DEFAULT_MACHINE_PROBE_DEFAULTS, maxTravel: 50, overtravel: 5 },
    probeOverrides: { maxTravel: 100 },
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
  render(<MachineWindow />)
  act(() => { openMachineDefinition('probing') })
  type('machine-def-panel-probing-field-maxTravel', '40')
  type('machine-def-panel-probing-field-overtravel', '8')
  fireEvent.click(screen.getByTestId('machine-def-save'))
  cleanup()
  act(() => { closeMachineWindow() })
  // The connected Control machine (the session snapshot) holds the saved record.
  expect(machineProbeOverride(controlMachine(state()))?.maxTravel).toBe(40)
}

async function press(testId: string) {
  const button = screen.getByTestId(testId) as HTMLButtonElement
  expect(button.disabled, button.title).toBe(false)
  await act(async () => { fireEvent.click(button); await Promise.resolve() })
}

const lastZConfig = () => runZProbeCycle.mock.calls.at(-1)![1]

beforeEach(() => {
  memory.clear()
  __resetProbingSessionForTest()
  act(() => { closeMachineWindow() })
  state().newProject()
  useMachineToolTable.setState({ byMachine: {} })
  runZProbeCycle.mockClear()
  runFeatureProbeCycle.mockClear()
  saveDefinitionWhileConnected()
})
afterEach(() => {
  cleanup()
  act(() => { state().setControlSessionMachine(null) })
})

describe('rc1: every probing route runs the saved definition, connected', () => {
  it('the Probing screen routine (Edge)', async () => {
    render(React.createElement(ProbingPanel))
    fireEvent.click(screen.getByTestId('control-work-probe-routine-edge'))
    await press('control-probe-run-guided')
    const config = runFeatureProbeCycle.mock.calls.at(-1)![1]
    expect({ maxTravel: config.maxTravel, overtravel: config.overtravel }).toEqual({ maxTravel: 40, overtravel: 8 })
  })

  it('the Probing screen Z0', async () => {
    render(React.createElement(ProbingPanel))
    fireEvent.click(screen.getByTestId('control-work-probe-routine-workZero'))
    await press('control-probe-run-guided')
    expect(runZProbeCycle.mock.calls.at(-1)![0]).toBe('workZero')
    expect(lastZConfig().maxTravel).toBe(40)
  })

  it('the Probing screen tool setter (Tool Z)', async () => {
    render(React.createElement(ProbingPanel))
    fireEvent.click(screen.getByTestId('control-work-probe-routine-toolZ'))
    await press('control-probe-run-guided')
    expect(runZProbeCycle.mock.calls.at(-1)![0]).toBe('measureTool')
    expect(lastZConfig().maxTravel).toBe(40)
  })

  it('the Tools tab Probe work Z0', async () => {
    render(<ToolsProbePanel />)
    await press('control-probe-z0')
    expect(runZProbeCycle.mock.calls.at(-1)![0]).toBe('workZero')
    expect(lastZConfig().maxTravel).toBe(40)
  })

  it('the Tools tab tool setter (Measure)', async () => {
    render(<ToolsProbePanel />)
    await press('control-probe-measure')
    expect(runZProbeCycle.mock.calls.at(-1)![0]).toBe('measureTool')
    expect(lastZConfig().maxTravel).toBe(40)
  })
})
