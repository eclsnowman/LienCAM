// @vitest-environment jsdom
//
// P4-34 (droRenderLoad.live R035-R037): every geometry-route job start re-applies the
// tool length in force. On a machine with no saved record yet that length is 0 with
// no tool, and the start wrote exactly that into the project anyway - a new project
// object, so the whole app re-rendered at Cycle Start and on an MDI line. The register
// is still written at every start; only an UNCHANGED record is no longer re-saved.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null,
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} satisfies Storage })

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useMachineToolTable } = await import('../../store/machineToolTableStore')
const session = await import('../../lib/machine/machineSession')

const SIM_ID = 'p4-34-simulator'

beforeEach(async () => {
  vi.useFakeTimers()
  mem.clear()
  useCamStore.getState().newProject()
  useMachineControl.setState({ consoleLines: [], parserModal: null, toolChange: null, activeTool: null })
  useMachineToolTable.setState({ byMachine: {} })
  useCamStore.setState((s) => ({ control: { ...s.control, activeMachineId: null } }))
  const machine = useCamStore.getState().project.machine
  useCamStore.getState().setProjectMachine({
    ...machine, id: SIM_ID, name: 'P4-34 simulator', controller: 'grbl',
    controllerDefinition: undefined, unsentSettings: undefined, geometryToolLength: undefined,
    travel: { x: 100, y: 100, z: 100 }, rapidRate: 60000,
    homeConvention: {
      x: { homesToward: 'min', machineZeroAt: 'min' },
      y: { homesToward: 'min', machineZeroAt: 'min' },
      z: { homesToward: 'max', homePositionMm: 5 },
    },
  } as never)
  const connected = session.connectMachine('simulator', 115200)
  await vi.advanceTimersByTimeAsync(300)
  await connected
  session.__resetEstopInterlockForTest()
  session.getMachineController().home()
  await vi.advanceTimersByTimeAsync(2000)
  for (const axis of ['X', 'Y', 'Z'] as const) {
    expect(session.setWorkOffsetValue('G54', axis, 0)).toBe(true)
    await vi.advanceTimersByTimeAsync(50)
  }
  // The UC100's native route: lengths live in the app's saved register (geometry route).
  const sim = session.getMachineController() as unknown as { capabilities: { gcodeText: boolean } }
  sim.capabilities.gcodeText = false
})

afterEach(async () => {
  if (session.getMachineController().connectionPhase() !== 'disconnected') {
    const pending = session.disconnectMachine()
    await vi.advanceTimersByTimeAsync(300)
    await pending
  }
  vi.useRealTimers()
})

it('an MDI move on a machine with no saved length leaves the project object alone, and still runs', async () => {
  expect(useCamStore.getState().project.machine.geometryToolLength).toBeUndefined()
  // The bench's state (dro-load-bench, LienCNC V2 profile): no tool reported yet.
  useMachineControl.setState({ activeTool: null })
  const before = useCamStore.getState().project
  const started = vi.spyOn(session.getMachineController(), 'startJob')
  expect(session.sendMdiLine('G91 G1 X5 F1000'), useMachineControl.getState().consoleLines.map((l) => l.text).slice(-6).join(' | ') + ' ' + useMachineControl.getState().machineState).toBe(true)
  await vi.advanceTimersByTimeAsync(3000)
  expect(started, useMachineControl.getState().consoleLines.map((l) => l.text).slice(-6).join(' | ')).toHaveBeenCalled()
  // The length in force is still 0 on the register; nothing new to save.
  expect(useMachineControl.getState().tlo ?? 0).toBe(0)
  expect(useCamStore.getState().project.machine.geometryToolLength).toBeUndefined()
  expect(useCamStore.getState().project).toBe(before)
})

it('a real change to the record is still saved (negative control)', async () => {
  const before = useCamStore.getState().project
  expect(session.sendMdiLine('G43.1 Z2.5')).toBe(true)
  await vi.advanceTimersByTimeAsync(3000)
  const record = useCamStore.getState().project.machine.geometryToolLength
  expect(record?.activeTloMm, JSON.stringify(record)).toBe(2.5)
  expect(useCamStore.getState().project).not.toBe(before)
})
