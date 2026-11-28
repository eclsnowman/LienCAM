// @vitest-environment jsdom
//
// The owner 11-20 (12:26Z, 12:29Z): every tool change does the same thing, the file's first one too,
// and the tool in the spindle at a start is unknown. With the guided change set up the first
// CYCLE START parks, Continue measures and starts; with none it is the manual change stop:
// fit the tool, set its Z zero, CYCLE START. Simulator through the production panel.

import { afterEach, describe, expect, it, vi } from 'vitest'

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
  startMachineJob,
} = await import('../../lib/machine/machineSession')

const SIM_ID = 'start-tool-change-simulator'
const PARK = { id: 'm6-pad', label: 'Fixed tool probe', x: 60, y: 70, z: -20 }
const SAFE_Z = -2
// Where the simulator's setter measure touches off. The reference is recorded
// there too, so T2's length offset is 0: the simulator executes staged XYZ as
// machine coordinates and would not follow a work-Z fold (a simulator gap this
// order does not own), which would read as a 2 mm departure in the next cut.
const SETTER_CONTACT_Z = -40
const PROGRAM = [
  'G21',
  'G90',
  'T1 M6',
  'G0 X10 Y10 Z-1',
  'G1 Z-5 F600',
  'G1 X30 F600',
  'G0 Z-1',
  'T2 M6',
  'G1 X40 Y20 Z-1 F600',
  'G1 Z-5 F600',
  'G1 X60 F600',
  'G0 Z-1',
  'M30',
].join('\n')

async function advance(ms: number): Promise<void> {
  const { act } = await import('@testing-library/react')
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

let withSetter = true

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
    controller: 'grbl',
    controllerDefinition: undefined,
    unsentSettings: undefined,
    travel: { x: 100, y: 100, z: 100 },
    rapidRate: 60000,
    homeConvention: {
      x: { homesToward: 'min', machineZeroAt: 'min' },
      y: { homesToward: 'min', machineZeroAt: 'min' },
      z: { homesToward: 'max', homePositionMm: 5 },
    },
    macros: withSetter === false ? [] : [{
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
  const loaded = loadGcodeTextToolpathProgram('two-tools.nc', PROGRAM)
  expect(loaded.reason ?? null).toBeNull()
  await advance(50)
}

describe('The owner 11-20: every start runs the tool change for its first tool', () => {
  it('with a tool setter: the first CYCLE START parks for T1, Continue measures it and starts the program', async () => {
    withSetter = true
    await setUp()
    await load()
    // The app last recorded T1 in the spindle: that is not trusted at a start.
    useMachineControl.getState().setActiveTool(1)
    const ctrl = getMachineController()
    const { fireEvent, screen } = await import('@testing-library/react')
    startMachineJob()
    for (let t = 0; t <= 20000 && useMachineControl.getState().toolChange?.step !== 'awaiting-swap'; t += 50) await advance(50)
    expect(useMachineControl.getState().toolChange).toMatchObject({ mode: 'toolChange', tool: 1, step: 'awaiting-swap' })
    expect(useMachineControl.getState().job.phase).toBe('ready')
    const parked = ctrl.status().machinePos!
    expect([parked.x, parked.y]).toEqual([PARK.x, PARK.y])
    expect(consoleText().some((l) => l.includes('T1 on line 3: moving to "Fixed tool probe"'))).toBe(true)
    fireEvent.click(screen.getByTestId('control-tc-continue'))
    // Continue measures T1, then the program runs to its own T2 M6 - the same guided change.
    for (let t = 0; t <= 30000; t += 50) {
      const tc = useMachineControl.getState().toolChange
      if (tc?.tool === 2 && tc.step === 'awaiting-swap') break
      await advance(50)
    }
    expect(consoleText().some((l) => l.includes('T1 is fitted and measured') && l.includes('The program starts.'))).toBe(true)
    expect(useMachineControl.getState().toolChange).toMatchObject({ tool: 2, step: 'awaiting-swap' })
    expect(useMachineControl.getState().activeTool).toBe(1)
  }, 120_000)

  it('with no tool setter: the first CYCLE START stops for the manual change, the next press starts', async () => {
    withSetter = false
    await setUp()
    await load()
    useMachineControl.getState().setActiveTool(1)
    const ctrl = getMachineController()
    const before = ctrl.status().machinePos!
    startMachineJob()
    await advance(500)
    expect(useMachineControl.getState().job.phase).toBe('ready')
    expect(ctrl.status().machinePos).toEqual(before)
    expect(useMachineControl.getState().toolChange).toBeNull()
    expect(consoleText()).toContain('T1 on line 3: fit T1, set its Z zero, then press CYCLE START.')
    expect(consoleText().filter((l) => l.startsWith('No tool setter is set up for tool changes')).length).toBe(1)
    // A second press with no Z zero since T1 was recorded waits at the stop, as a mid-program hold does.
    startMachineJob()
    await advance(300)
    expect(consoleText()).toContain('Set Z zero for T1 in G54, then press CYCLE START.')
    expect(consoleText()).not.toContain('T1 fitted.')
    expect(ctrl.status().machinePos).toEqual(before)
    // The operator fits T1 and sets its Z zero - nothing stops that - then presses CYCLE START.
    expect(setWorkOffsetValue('G54', 'Z', -3)).toBe(true)
    await advance(100)
    startMachineJob()
    await advance(200)
    expect(consoleText()).toContain('T1 fitted.')
    for (let t = 0; t <= 30000 && !consoleText().some((l) => l.includes('set its Z zero') && l.includes('T2')); t += 50) await advance(50)
    // The program's own T2 M6 is the same manual hold.
    expect(consoleText().some((l) => l.includes('fit T2, set its Z zero'))).toBe(true)
    // Refused never: no line says the start was refused.
    expect(consoleText().some((l) => /refused/i.test(l))).toBe(false)
  }, 120_000)

  it('with no tool setter, the manual-length line is said once per session, and a program with no tool starts at once', async () => {
    withSetter = false
    await setUp()
    const { loadGcodeTextToolpathProgram: loadText } = await import('../../lib/machine/machineSession')
    const loaded = loadText('no-tool.nc', ['G21', 'G90', 'G0 X10 Y10 Z-1', 'G1 X20 F600', 'M30'].join('\n'))
    expect(loaded.ok).toBe(true)
    await advance(50)
    startMachineJob()
    for (let t = 0; t <= 10000 && useMachineControl.getState().job.phase !== 'complete'; t += 50) await advance(50)
    expect(useMachineControl.getState().job.phase).toBe('complete')
    expect(consoleText().some((l) => l.includes('set its Z zero'))).toBe(false)
  }, 120_000)

  it('T0 (an empty spindle) owes no change: the program starts at once', async () => {
    withSetter = false
    await setUp()
    const { loadGcodeTextToolpathProgram: loadText } = await import('../../lib/machine/machineSession')
    const loaded = loadText('t0.nc', ['G21', 'G90', 'T0 M6', 'G0 X10 Y10 Z-1', 'G1 X20 F600', 'M30'].join('\n'))
    expect(loaded.ok).toBe(true)
    await advance(50)
    startMachineJob()
    for (let t = 0; t <= 10000 && useMachineControl.getState().job.phase !== 'complete'; t += 50) await advance(50)
    expect(consoleText().some((l) => l.includes('fit T0'))).toBe(false)
    expect(useMachineControl.getState().job.phase).toBe('complete')
  }, 120_000)

  it('Stop at the manual stop drops it: the next CYCLE START asks for the change again', async () => {
    withSetter = false
    await setUp()
    await load()
    const ctrl = getMachineController()
    const before = ctrl.status().machinePos!
    startMachineJob()
    await advance(500)
    expect(consoleText()).toContain('T1 on line 3: fit T1, set its Z zero, then press CYCLE START.')
    ctrl.stopJob()
    await advance(300)
    const asked = consoleText().length
    startMachineJob()
    await advance(500)
    const after = consoleText().slice(asked)
    // Not taken as the answer: the stop is said again and nothing moved.
    expect(after).not.toContain('T1 fitted.')
    expect(after).toContain('T1 on line 3: fit T1, set its Z zero, then press CYCLE START.')
    expect(ctrl.status().machinePos).toEqual(before)
  }, 120_000)

  it('no tool setter, the normal order (fit, Z zero, CYCLE START): a Z zero set before the first press counts', async () => {
    withSetter = false
    await setUp()
    await load()
    useMachineControl.getState().setActiveTool(1)
    expect(setWorkOffsetValue('G54', 'Z', -3)).toBe(true)
    await advance(100)
    startMachineJob()
    await advance(300)
    expect(consoleText()).toContain('T1 on line 3: fit T1, set its Z zero, then press CYCLE START.')
    startMachineJob()
    await advance(300)
    expect(consoleText()).toContain('T1 fitted.')
    expect(consoleText()).not.toContain('Set Z zero for T1 in G54, then press CYCLE START.')
  }, 120_000)

  it('no tool setter: a Z zero set before another tool was recorded does not count', async () => {
    withSetter = false
    await setUp()
    await load()
    expect(setWorkOffsetValue('G54', 'Z', -3)).toBe(true)
    await advance(100)
    useMachineControl.getState().setActiveTool(4)
    const ctrl = getMachineController()
    const before = ctrl.status().machinePos!
    startMachineJob()
    await advance(300)
    startMachineJob()
    await advance(300)
    expect(consoleText()).toContain('Set Z zero for T1 in G54, then press CYCLE START.')
    expect(consoleText()).not.toContain('T1 fitted.')
    expect(ctrl.status().machinePos).toEqual(before)
    expect(setWorkOffsetValue('G54', 'Z', -3)).toBe(true)
    await advance(100)
    startMachineJob()
    await advance(300)
    expect(consoleText()).toContain('T1 fitted.')
  }, 120_000)

  it('no tool setter: the second run of the same job, with no new Z zero, runs (Fable 11-20)', async () => {
    withSetter = false
    await setUp()
    useMachineControl.setState({ activeTool: null })
    const { loadGcodeTextToolpathProgram: loadText } = await import('../../lib/machine/machineSession')
    const oneTool = ['G21', 'G90', 'T1 M6', 'G0 X10 Y10 Z-1', 'G1 X20 F600', 'G0 Z-1', 'M30'].join('\n')
    expect(loadText('one-tool.nc', oneTool).ok).toBe(true)
    await advance(50)
    expect(setWorkOffsetValue('G54', 'Z', -3)).toBe(true)
    await advance(100)
    for (const run of [1, 2]) {
      const asked = consoleText().length
      startMachineJob()
      await advance(300)
      startMachineJob()
      for (let t = 0; t <= 10000 && useMachineControl.getState().job.phase !== 'complete'; t += 50) await advance(50)
      const said = consoleText().slice(asked)
      expect(said, `run ${run}: ${said.join(' | ')}`).toContain('T1 fitted.')
      expect(said, `run ${run}`).not.toContain('Set Z zero for T1 in G54, then press CYCLE START.')
      expect(useMachineControl.getState().job.phase, `run ${run}`).toBe('complete')
      if (run === 1) {
        expect(loadText('one-tool.nc', oneTool).ok).toBe(true)
        await advance(50)
      }
    }
  }, 120_000)

  it('no tool setter: the program\'s own T2 M6 records T2, so a second run asks for T1\'s Z zero again (QA 11-27)', async () => {
    withSetter = false
    await setUp()
    await load()
    const { executeOperatorCycleStart } = await import('../../lib/machine/operatorTransport')
    const ctrl = getMachineController()
    expect(setWorkOffsetValue('G54', 'Z', -3)).toBe(true)
    await advance(100)
    await executeOperatorCycleStart()
    await advance(300)
    await executeOperatorCycleStart()
    await advance(200)
    expect(consoleText()).toContain('T1 fitted.')
    for (let t = 0; t <= 30000 && !consoleText().some((l) => l.includes('fit T2, set its Z zero')); t += 50) await advance(50)
    expect(useMachineControl.getState().activeTool).toBe(1)
    // At the program's T2 M6: fit T2, set its Z zero, CYCLE START runs the rest.
    expect(setWorkOffsetValue('G54', 'Z', -5)).toBe(true)
    await advance(100)
    await executeOperatorCycleStart()
    for (let t = 0; t <= 30000 && useMachineControl.getState().job.phase !== 'complete'; t += 50) await advance(50)
    expect(useMachineControl.getState().job.phase, consoleText().slice(-8).join(' | ')).toBe('complete')
    // The readout names the tool that is really in the spindle.
    expect(useMachineControl.getState().activeTool).toBe(2)
    // Run 2 of the same job: T1 goes back in. The zero set with T2 must not count for it.
    expect(loadGcodeTextToolpathProgram('two-tools.nc', PROGRAM).ok).toBe(true)
    await advance(50)
    const asked = consoleText().length
    const before = ctrl.status().machinePos!
    await executeOperatorCycleStart()
    await advance(300)
    await executeOperatorCycleStart()
    await advance(300)
    const said = consoleText().slice(asked)
    expect(said).toContain('Set Z zero for T1 in G54, then press CYCLE START.')
    expect(said).not.toContain('T1 fitted.')
    expect(ctrl.status().machinePos).toEqual(before)
  }, 120_000)

  it('no tool setter: a Z zero set with the tool that comes out does not count for the start\'s tool (Fable 11-20)', async () => {
    withSetter = false
    await setUp()
    await load()
    // Run 1 ended with T2 fitted, recorded and zeroed.
    useMachineControl.getState().setActiveTool(2)
    expect(setWorkOffsetValue('G54', 'Z', -3)).toBe(true)
    await advance(100)
    const ctrl = getMachineController()
    const before = ctrl.status().machinePos!
    startMachineJob()
    await advance(300)
    expect(consoleText()).toContain('T1 on line 3: fit T1, set its Z zero, then press CYCLE START.')
    expect(useMachineControl.getState().activeTool).toBe(1)
    // T1 fitted, no new zero: T2's zero does not count.
    startMachineJob()
    await advance(300)
    expect(consoleText()).toContain('Set Z zero for T1 in G54, then press CYCLE START.')
    expect(consoleText()).not.toContain('T1 fitted.')
    expect(ctrl.status().machinePos).toEqual(before)
    expect(setWorkOffsetValue('G54', 'Z', -4)).toBe(true)
    await advance(100)
    startMachineJob()
    await advance(300)
    expect(consoleText()).toContain('T1 fitted.')
  }, 120_000)
})
