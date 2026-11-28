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

async function setUp(withSetter = false): Promise<void> {
  vi.useFakeTimers()
  mem.clear()
  useCamStore.getState().newProject()
  useMachineControl.setState({ consoleLines: [], parserModal: null, toolChange: null, activeTool: null })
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
    macros: withSetter ? [{ id: 'p0113-pad', name: 'Fixed tool probe', usedForToolChange: true, body: (await import('../../types')).positionMacroBody({ x: 60, y: 70, z: -20, zFirst: true }) }] : [],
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

it('K: a typed offset and stored Push cannot answer the start; touch-off keeps a nonzero length once', async () => {
  await setUp()
  expect(session.applyToolLengthOffset(7)).toBe(true)
  await advance(100)
  expect(useMachineControl.getState().tlo).toBe(7)
  useMachineControl.getState().setActiveTool(1)
  const text = ['G21 G90 G54', 'T19', 'G43 H19', ...CUT, 'M30', ''].join('\n')
  expect(loadGcodeFile('typed-start.nc', text, null)).toMatchObject({ door: 'program', ok: true })
  await advance(50)
  startMachineJob()
  await advance(100)
  const before = machineZ()
  const { createElement } = await import('react')
  const { render, fireEvent, screen } = await import('@testing-library/react')
  const { OffsetsPanel } = await import('../../components/machine/OffsetsPanel')
  const { useUiPrefs } = await import('../../store/uiPrefs')
  useUiPrefs.setState({ machineOffsetsCollapsed: false })
  render(createElement(OffsetsPanel))
  const cell = screen.getByTestId('control-offset-g54-z')
  fireEvent.change(cell, { target: { value: '-12' } })
  fireEvent.blur(cell)
  await advance(100)
  expect(useMachineControl.getState().offsets.G54[2]).toBe(-12)
  startMachineJob()
  await advance(200)
  expect(useMachineControl.getState().job.phase, consoleText()).toBe('ready')
  expect(machineZ()).toBe(before)
  const { pushStoredWorkOffset } = await import('../../components/machine/OffsetsWorkspace')
  expect(pushStoredWorkOffset('G54', { offset: { z: -13 }, syncState: 'not-sent' } as never)).toBe(true)
  await advance(100)
  startMachineJob()
  await advance(200)
  expect(useMachineControl.getState().job.phase, consoleText()).toBe('ready')
  expect(machineZ()).toBe(before)
  expect(useMachineControl.getState().tlo).toBe(7)
  expect(consoleText()).toContain('written as typed')
  // A new load drops the unanswered start, and the actual DRO zero supplies its answer.
  const result = await runAfterTouchOff(text, 'touch-off-start.nc')
  expect(useMachineControl.getState().offsets.G54[2]).toBeCloseTo(result.zeroZ - 7, 6)
  expect(result.cutZ, consoleText()).toEqual([result.zeroZ - 5])
}, 120_000)

it('K: at a G54 to G55 plain M6 hold, typing cannot resume; Zero Z writes only incoming Z', async () => {
  await setUp()
  expect(session.applyToolLengthOffset(7)).toBe(true)
  await advance(100)
  for (const axis of ['X', 'Y', 'Z'] as const) {
    expect(setWorkOffsetValue('G55', axis, 0)).toBe(true)
    await advance(50)
  }
  const text = ['G21 G90 G54', 'T1 M6', 'G43 H1', 'G0 X10 Y10 Z-1', 'G0 Z-0.5',
    'T19 M6', 'G55', 'G43 H19', 'G0 X40 Y10 Z-1', 'G1 Z-5 F300', 'G1 X60 F600', 'G0 Z-1', 'M30'].join('\n')
  expect(loadGcodeFile('incoming-frame.nc', text, null)).toMatchObject({ door: 'program', ok: true })
  await advance(50)
  startMachineJob()
  await advance(100)
  expect(zeroWorkAxes(['Z']).ok).toBe(true)
  await advance(100)
  expect(startMachineJob(), consoleText()).toBe(true)
  for (let t = 0; t < 60000 && session.activeToolChangeHold() === null; t += 50) await advance(50)
  expect(session.activeToolChangeHold()?.wcs, consoleText()).toBe('G55')
  expect(useMachineControl.getState().activeWcs).toBe('G54')
  const g54 = [...useMachineControl.getState().offsets.G54]
  expect(setWorkOffsetValue('G55', 'Z', -15, undefined, { typed: true })).toBe(true)
  await advance(100)
  expect(getMachineController().resumeJob(), consoleText()).toBe(false)
  const zero = machineZ()
  expect(zeroWorkAxes(['Z']).ok, consoleText()).toBe(true)
  // The receipt, rather than the request, is what answers the hold.
  expect(getMachineController().resumeJob()).toBe(false)
  await advance(100)
  expect(useMachineControl.getState().offsets.G54).toEqual(g54)
  expect(useMachineControl.getState().offsets.G55.slice(0, 3)).toEqual([0, 0, zero - 7])
  expect(getMachineController().resumeJob(), consoleText()).toBe(true)
  const cut: number[] = []
  for (let t = 0; t < 60000; t += 50) {
    await advance(50)
    const pos = getMachineController().status().machinePos!
    if (pos.x > 42 && pos.x < 58) cut.push(Number(pos.z.toFixed(6)))
    if (useMachineControl.getState().job.phase === 'complete') break
  }
  expect(useMachineControl.getState().job.phase, consoleText()).toBe('complete')
  expect([...new Set(cut)]).toEqual([Number((zero - 5).toFixed(6))])
}, 120_000)

it('J controls: reconnect/refit discard the old answer, and a setter measures the zero tool before changing length', async () => {
  await setUp()
  const text = ['G21 G90 G54', 'G43 H19', ...CUT, 'M30'].join('\n')
  const first = await runAfterTouchOff(text, 'bare-first.nc')
  expect(first.cutZ).toEqual([first.zeroZ - 5])
  const disconnected = disconnectMachine()
  await advance(300)
  await disconnected
  const connected = connectMachine('simulator', 115200)
  await advance(300)
  await connected
  __resetEstopInterlockForTest()
  getMachineController().home()
  await advance(2000)
  expect(loadGcodeFile('bare-reconnect.nc', text, null)).toMatchObject({ door: 'program', ok: true })
  await advance(100)
  const before = machineZ()
  startMachineJob()
  await advance(100)
  startMachineJob()
  await advance(100)
  expect(machineZ()).toBe(before)
  expect(useMachineControl.getState().job.phase, consoleText()).toBe('ready')
  const next = await runAfterTouchOff(text, 'bare-after-reconnect.nc')
  expect(next.cutZ).toEqual([next.zeroZ - 5])
  // Recording another fitted tool invalidates a previous touch-off's authority.
  useMachineControl.getState().setActiveTool(1)
  expect(loadGcodeFile('refit.nc', text, null)).toMatchObject({ door: 'program', ok: true })
  await advance(100)
  startMachineJob()
  await advance(100)
  startMachineJob()
  await advance(100)
  expect(useMachineControl.getState().job.phase, consoleText()).toBe('ready')
  const ended = disconnectMachine()
  await advance(300)
  await ended
  await setUp(true)
  session.setSimulatedPart(null)
  session.setSimulatedToolSetter({ x: 60, y: 70, topZ: -40, diameter: 20 })
  expect(session.applyToolLengthOffset(7)).toBe(true)
  await advance(100)
  // The actual measured tool's touch-off precedes a subsequent setter measure.
  useMachineControl.getState().setActiveTool(19)
  expect(zeroWorkAxes(['Z']).ok).toBe(true)
  await advance(100)
  const zeroOffset = useMachineControl.getState().offsets.G54[2]
  expect(loadGcodeFile('setter-order.nc', ['G21 G90 G54', 'T19 M6', 'G43 H19', ...CUT, 'M30'].join('\n'), null))
    .toMatchObject({ door: 'program', ok: true })
  const { createElement } = await import('react')
  const { render, fireEvent, screen } = await import('@testing-library/react')
  const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
  render(createElement(ProgramPanel))
  await advance(100)
  startMachineJob()
  for (let t = 0; t < 30000 && useMachineControl.getState().toolChange?.step !== 'awaiting-swap'; t += 50) await advance(50)
  expect(useMachineControl.getState().toolChange?.step, consoleText()).toBe('awaiting-swap')
  fireEvent.click(screen.getByTestId('control-tc-continue'))
  const setterCuts: number[] = []
  for (let t = 0; t < 30000; t += 50) {
    await advance(50)
    const pos = getMachineController().status().machinePos!
    if (pos.x > 12 && pos.x < 18 && Math.abs(pos.y - 10) < 1e-6) setterCuts.push(Number(pos.z.toFixed(6)))
    if (useMachineControl.getState().job.phase === 'complete') break
  }
  expect(useMachineControl.getState().offsets.G54[2], consoleText()).toBe(zeroOffset)
  expect(useMachineControl.getState().tlo, consoleText()).toBe(7)
  expect(useMachineControl.getState().job.phase, consoleText()).toBe('complete')
  expect([...new Set(setterCuts)]).toEqual([zeroOffset + 7 - 5])
}, 120_000)

