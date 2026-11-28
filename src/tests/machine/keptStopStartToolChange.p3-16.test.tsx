// @vitest-environment jsdom
//
// P3-16: The owner 11-20 (12:26Z, 12:29Z): every tool change does the same thing, the file's first one too,
// and the tool in the spindle at a start is unknown. With the guided change set up the first
// CYCLE START parks, Continue measures and starts; with none it is the manual change stop:
// fit the tool, set its Z zero, CYCLE START. Simulator through the production panel.

import { afterEach, expect, it, vi } from 'vitest'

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

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useMachineToolTable } = await import('../../store/machineToolTableStore')
const {
  __resetEstopInterlockForTest,
  cancelGuidedToolChange,
  connectMachine,
  disconnectMachine,
  getMachineController,
  loadGcodeTextToolpathProgram,
  setWorkOffsetValue,
} = await import('../../lib/machine/machineSession')

const SIM_ID = 'kept-stop-start-tool-change-simulator'
const PARK = { id: 'm6-pad', label: 'Fixed tool probe', x: 60, y: 70, z: -20 }
const SAFE_Z = -2
// Match the simulator's setter contact so remeasuring the reference keeps G54 unchanged.
const SETTER_CONTACT_Z = -40
const PROGRAM = [
  'G21 G90 G54',
  'T1 M6',
  'G0 X10 Y10 Z-1',
  'G1 Z-5 F600',
  'G1 X90 F300',
  'G0 Z-1',
  'M30',
].join('\n')

async function advance(ms: number): Promise<void> {
  const { act } = await import('@testing-library/react')
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

async function setUp(): Promise<void> {
  vi.useFakeTimers()
  mem.clear()
  useCamStore.getState().newProject()
  useMachineControl.setState({ consoleLines: [], parserModal: null, toolChange: null })
  useMachineToolTable.setState({ byMachine: {} })
  const { positionMacroBody } = await import('../../types')
  const { useMachineActions } = await import('../../store/machineActionsStore')
  useMachineActions.setState({ byMachine: {}, macroArrangementByMachine: {} })
  useCamStore.setState((s) => ({ control: { ...s.control, activeMachineId: null } }))
  const machine = useCamStore.getState().project.machine
  useCamStore.getState().setProjectMachine({
    ...machine,
    id: SIM_ID,
    name: 'Start tool change simulator',
    controller: 'uccnc',
    controllerDefinition: undefined,
    unsentSettings: undefined,
    travel: { x: 100, y: 100, z: 100 },
    rapidRate: 60000,
    homeConvention: {
      x: { homesToward: 'min', machineZeroAt: 'min' },
      y: { homesToward: 'min', machineZeroAt: 'min' },
      z: { homesToward: 'max', homePositionMm: 5 },
    },
    macros: [{
      id: PARK.id,
      name: PARK.label,
      body: positionMacroBody({ x: PARK.x, y: PARK.y, z: PARK.z, zFirst: true }),
      usedForToolChange: true,
    }],
    safeZMachine: SAFE_Z,
  } as never)
  const connected = connectMachine('simulator', 115200)
  await vi.advanceTimersByTimeAsync(300)
  await connected
  const { setSimulatedPart } = await import('../../lib/machine/machineSession')
  setSimulatedPart(null)
  // The file door on the bridge has no G-code text route. Model its offset receipt
  // as the existing WO-2239 simulator fixture does; motion remains the simulator's.
  const sim = getMachineController() as unknown as {
    capabilities: { gcodeText: boolean }
    wco: Record<string, Record<string, number>>
    setWorkOffset: (wcs: string, offset: Record<string, number>) => Promise<unknown>
  }
  sim.capabilities.gcodeText = false
  sim.setWorkOffset = async (wcs, offset) => {
    sim.wco = { ...sim.wco, [wcs]: { ...sim.wco[wcs], ...offset } }
    return { ok: true, reason: null, offset: { ...sim.wco[wcs] } }
  }
  useMachineControl.getState().clearConsole()
  __resetEstopInterlockForTest()
  getMachineController().home()
  await vi.advanceTimersByTimeAsync(2000)
  const tools = useMachineToolTable.getState()
  tools.recordProbedZ(SIM_ID, 1, SETTER_CONTACT_Z, 1)
  tools.setReference(SIM_ID, 1)
  tools.setProbeConfig(SIM_ID, { maxTravel: 50 })
  for (const axis of ['X', 'Y', 'Z'] as const) {
    expect(setWorkOffsetValue('G54', axis, 0)).toBe(true)
    await advance(50)
  }
}

afterEach(async () => {
  const { cleanup } = await import('@testing-library/react')
  cleanup()
  cancelGuidedToolChange()
  if (getMachineController().connectionPhase() !== 'disconnected') {
    const pending = disconnectMachine()
    await vi.advanceTimersByTimeAsync(300)
    await pending
  }
  vi.useRealTimers()
})


const consoleText = (): string[] => useMachineControl.getState().consoleLines.map((l) => l.text)

async function load(): Promise<void> {
  const { createElement } = await import('react')
  const { render } = await import('@testing-library/react')
  const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
  render(createElement(ProgramPanel))
  const loaded = loadGcodeTextToolpathProgram('kept-stop.nc', PROGRAM, { publishListing: true })
  expect(loaded.reason ?? null).toBeNull()
  await advance(50)
}

async function until(predicate: () => boolean): Promise<void> {
  for (let t = 0; t < 30000 && !predicate(); t += 50) await advance(50)
  expect(predicate(), consoleText().join(' | ')).toBe(true)
}

it('a typed guided M6 in a kept stop measures once; CYCLE START returns and cuts, as does a plain kept-stop return', async () => {
  await setUp()
  await load()
  const { fireEvent, screen } = await import('@testing-library/react')
  const { executeOperatorCycleStart, executeOperatorFeedHold } = await import('../../lib/machine/operatorTransport')
  const { sendMdiLine } = await import('../../lib/machine/machineSession')
  const ctrl = getMachineController()
  const card = () => useMachineControl.getState().toolChange
  const at = () => ctrl.status().machinePos!
  // A fresh start still fits and measures the opening tool through the production panel.
  expect(await executeOperatorCycleStart(), consoleText().join(' | ')).toBe(false)
  await until(() => card()?.step === 'awaiting-swap')
  expect(card()?.tool).toBe(1)
  fireEvent.click(screen.getByTestId('control-tc-continue'))
  await until(() => card() === null && ctrl.machineState() === 'run' && Math.abs(at().z + 5) < 0.01 && at().y === 10 && at().x > 20)
  expect(executeOperatorFeedHold()).toBe(true)
  await until(() => ctrl.machineState() === 'hold')
  await advance(1500)
  const pausedX = at().x
  expect(sendMdiLine('T1 M6'), consoleText().join(' | ')).toBe(true)
  await until(() => card()?.step === 'awaiting-swap')
  expect(card()?.tool).toBe(1)
  fireEvent.click(screen.getByTestId('control-tc-continue'))
  await until(() => card() === null)
  expect(consoleText().some((l) => l.includes('T1 is fitted and measured. CYCLE START goes back'))).toBe(true)
  const resumeLog = consoleText().length
  expect(await executeOperatorCycleStart(), consoleText().join(' | ')).toBe(true)
  await until(() => card() !== null || (ctrl.machineState() === 'run' && at().z < -4.99 && at().y === 10 && at().x > pausedX + 5))
  expect(card(), consoleText().slice(resumeLog).join(' | ')).toBeNull()
  expect(consoleText().slice(resumeLog).some((l) => l.includes('Fit T1') || l.includes('fit T1'))).toBe(false)
  // With no new M6, moving during the next hold still returns to the kept cut without a start change.
  expect(executeOperatorFeedHold()).toBe(true)
  await until(() => ctrl.machineState() === 'hold')
  await advance(1500)
  expect(ctrl.jog('Y', 5, 600)).toBe(true)
  await until(() => ctrl.machineState() === 'idle' && Math.abs(at().y - 15) < 0.01)
  expect(await executeOperatorCycleStart(), consoleText().join(' | ')).toBe(true)
  await until(() => card() !== null || useMachineControl.getState().job.phase === 'complete')
  expect(card(), consoleText().join(' | ')).toBeNull()
  expect(useMachineControl.getState().job.phase).toBe('complete')
  expect(at()).toMatchObject({ x: expect.closeTo(90, 3), y: expect.closeTo(10, 3), z: expect.closeTo(-1, 3) })
  // An operator's run-from-line is a new start and still owes its opening change.
  const { armProgramFromLine } = await import('../../lib/machine/machineSession')
  const armed = armProgramFromLine(5)
  await advance(500)
  expect(await armed, consoleText().join(' | ')).toMatchObject({ ok: true, from: 'line' })
  await executeOperatorCycleStart()
  await until(() => card()?.step === 'awaiting-swap')
  expect(card()).toMatchObject({ tool: 1, mode: 'toolChange' })
}, 120_000)
