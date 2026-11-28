// @vitest-environment jsdom
//
// P0-113 (plan J, docs/planning/TOOL-OFFSET-PLAN-P0-79.md): on the simulator and GRBL text route, a
// tool-change stop answered with a Z zero set with the fitted tool keeps the length in force for that
// tool. The file's `G43 H<n>` never adds the tool table's row on top of that zero; the board route
// already works this way. Tip = G54 Z + tool offset + program Z, so after a touch-off zero with the
// fitted tool, the cut lands at G54 Z + program Z whatever the table row says.
//
// Setup: the simulator with no tool setter, T19's table row 20 mm SHORTER than the reference and from
// an earlier day. A wrong length on top of the zero would cut 20 mm too deep.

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
const session = await import('../../lib/machine/machineSession')
const {
  __resetEstopInterlockForTest,
  connectMachine,
  disconnectMachine,
  getMachineController,
  loadGcodeFile,
  setWorkOffsetValue,
  startMachineJob,
  zeroWorkAxes,
} = session

const SIM_ID = 'p0113-text-route-simulator'
const REFERENCE_Z = -40
/** T19's row: 20 mm shorter than the reference, measured long ago. */
const T19_ROW_MM = -20
const DAY_AGO = Date.now() - 26 * 3600 * 1000

async function advance(ms: number): Promise<void> {
  const { act } = await import('@testing-library/react')
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

const consoleText = (): string => useMachineControl.getState().consoleLines.map((l) => l.text).join('\n')
const machineZ = (): number => getMachineController().status().machinePos!.z

async function setUp(): Promise<void> {
  vi.useFakeTimers()
  mem.clear()
  useCamStore.getState().newProject()
  useMachineControl.setState({ consoleLines: [], parserModal: null, toolChange: null })
  useMachineToolTable.setState({ byMachine: {} })
  const { useMachineActions } = await import('../../store/machineActionsStore')
  useMachineActions.setState({ byMachine: {}, macroArrangementByMachine: {} })
  useCamStore.setState((s) => ({ control: { ...s.control, activeMachineId: null } }))
  const machine = useCamStore.getState().project.machine
  useCamStore.getState().setProjectMachine({
    ...machine,
    id: SIM_ID,
    name: 'P0-113 simulator',
    controller: 'grbl',
    controllerDefinition: undefined,
    unsentSettings: undefined,
    travel: { x: 100, y: 100, z: 100 },
    rapidRate: 60000,
    homeConvention: {
      x: { homesToward: 'min', machineZeroAt: 'min' },
      y: { homesToward: 'min', machineZeroAt: 'min' },
      z: { homesToward: 'max', homePositionMm: 0 },
    },
    macros: [],
    safeZMachine: -2,
  } as never)
  const connected = connectMachine('simulator', 115200)
  await vi.advanceTimersByTimeAsync(300)
  await connected
  useMachineControl.getState().clearConsole()
  __resetEstopInterlockForTest()
  getMachineController().home()
  await vi.advanceTimersByTimeAsync(2000)
  const tools = useMachineToolTable.getState()
  tools.recordProbedZ(SIM_ID, 1, REFERENCE_Z, DAY_AGO)
  tools.recordProbedZ(SIM_ID, 19, REFERENCE_Z + T19_ROW_MM, DAY_AGO)
  tools.setReference(SIM_ID, 1)
  for (const axis of ['X', 'Y', 'Z'] as const) {
    expect(setWorkOffsetValue('G54', axis, 0)).toBe(true)
    await advance(50)
  }
}

afterEach(async () => {
  const { cleanup } = await import('@testing-library/react')
  cleanup()
  if (getMachineController().connectionPhase() !== 'disconnected') {
    const pending = disconnectMachine()
    await vi.advanceTimersByTimeAsync(300)
    await pending
  }
  vi.useRealTimers()
})

const CUT = ['G0 X10 Y10', 'G0 Z-1', 'G1 Z-5 F300', 'G1 X20 F600', 'G0 Z-1']

/** Start: the stop for T19, a touch-off Z zero with T19 at the stop, CYCLE START; sample the cut. */
async function runAfterTouchOff(text: string, name: string): Promise<{ zeroZ: number; cutZ: number[] }> {
  const loaded = loadGcodeFile(name, text, null)
  expect(loaded.door === 'program' && loaded.ok, consoleText()).toBe(true)
  await advance(50)
  startMachineJob()
  await advance(300)
  expect(consoleText()).toContain('fit T19, set its Z zero, then press CYCLE START.')
  // T19 is fitted; its tip touches the stock top here, and the operator zeroes Z there.
  const zeroZ = machineZ()
  expect(zeroWorkAxes(['Z']).ok, consoleText()).toBe(true)
  await advance(200)
  expect(startMachineJob(), consoleText()).toBe(true)
  const seen: number[] = []
  for (let t = 0; t < 60_000; t += 50) {
    await advance(50)
    const pos = getMachineController().status().machinePos!
    if (pos.x > 12 && pos.x < 18) seen.push(Number(pos.z.toFixed(6)))
    const phase = useMachineControl.getState().job.phase
    if (phase === 'complete' || phase === 'failed') break
  }
  expect(useMachineControl.getState().job.phase, consoleText()).toBe('complete')
  return { zeroZ, cutZ: [...new Set(seen)] }
}

describe('P0-113 J: a stop answered with a Z zero keeps the length in force on the text route', () => {
  it('a file naming T19 with G43 H19: the cut lands at the touch-off zero + program Z', async () => {
    await setUp()
    const text = ['G21 G90', 'G54', 'T19', 'G43 H19', ...CUT, 'M30', ''].join('\n')
    const { zeroZ, cutZ } = await runAfterTouchOff(text, 't19-g43.nc')
    expect(cutZ).toEqual([Number((zeroZ - 5).toFixed(6))])
  }, 120_000)

  it('a bare G43 H19 (no T word): the cut lands at the touch-off zero + program Z', async () => {
    await setUp()
    const text = ['G21 G90', 'G54', 'G43 H19', ...CUT, 'M30', ''].join('\n')
    const { zeroZ, cutZ } = await runAfterTouchOff(text, 'bare-g43.nc')
    expect(cutZ).toEqual([Number((zeroZ - 5).toFixed(6))])
  }, 120_000)

  it('the zero leaves G54 Z as it was: the file is still read again with the length in force', async () => {
    await setUp()
    // G54 Z already holds the stock top where T19 will touch, so the zero writes the same value.
    const z = machineZ()
    expect(setWorkOffsetValue('G54', 'Z', z)).toBe(true)
    await advance(50)
    const text = ['G21 G90', 'G54', 'T19', 'G43 H19', ...CUT, 'M30', ''].join('\n')
    const { zeroZ, cutZ } = await runAfterTouchOff(text, 'same-zero.nc')
    expect(zeroZ).toBeCloseTo(z, 6)
    expect(cutZ).toEqual([Number((zeroZ - 5).toFixed(6))])
    expect(consoleText()).toContain('the tool fitted at the start stop')
  }, 120_000)

  it('a mid-program tool-change hold answered with a Z zero: the next tool cuts at that zero + program Z', async () => {
    await setUp()
    const text = ['G21 G90', 'G54', 'T1 M6', 'G43 H1', 'G0 X10 Y10', 'G0 Z-1', 'G0 Z-0.5',
      'T19 M6', 'G43 H19', 'G0 X40 Y10', 'G0 Z-1', 'G1 Z-5 F300', 'G1 X60 F600', 'G0 Z-1', 'M30', ''].join('\n')
    const loaded = loadGcodeFile('two-tools.nc', text, null)
    expect(loaded.door === 'program' && loaded.ok, consoleText()).toBe(true)
    await advance(50)
    startMachineJob()
    await advance(300)
    expect(zeroWorkAxes(['Z']).ok).toBe(true)
    await advance(200)
    expect(startMachineJob(), consoleText()).toBe(true)
    for (let t = 0; t < 60_000 && !/fit T19|T19.*Z zero/.test(consoleText()); t += 50) await advance(50)
    expect(consoleText()).toMatch(/T19/)
    // T19 is fitted at the hold; its tip touches the stock top here, and Z is zeroed there.
    const zeroZ = machineZ()
    expect(zeroWorkAxes(['Z']).ok, consoleText()).toBe(true)
    await advance(200)
    // CYCLE START at the hold is the transport's resume.
    expect(getMachineController().resumeJob(), consoleText()).toBe(true)
    const seen: number[] = []
    for (let t = 0; t < 60_000; t += 50) {
      await advance(50)
      const pos = getMachineController().status().machinePos!
      if (pos.x > 42 && pos.x < 58) seen.push(Number(pos.z.toFixed(6)))
      const phase = useMachineControl.getState().job.phase
      if (phase === 'complete' || phase === 'failed') break
    }
    expect(useMachineControl.getState().job.phase, consoleText()).toBe('complete')
    expect([...new Set(seen)]).toEqual([Number((zeroZ - 5).toFixed(6))])
  }, 120_000)
})
