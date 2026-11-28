// @vitest-environment jsdom
//
// The owner 11-26 15:24Z (beta safety): "tool changes without a setter or a accurate tool table WILL
// require offset." Walking the test-drive guide on the GRBL simulator, only the start asked for a
// Z zero: every later tool change (the GRBL post's "( change tool to T2 )" + M0, or an M6 the text
// route holds as an M0) said "fit T2, then press CYCLE START" and resumed on the old tool's zero.
//
// Driven through the production session on the app's simulator (Sample hobby router, GRBL), three
// tools, so every case passes two tool changes:
//  - no setter, no accurate table: CYCLE START is dark at EACH change until a Z zero is set after
//    the program reached it; the zero takes the kept stop and the program carries on from it;
//  - the same file written with M6 (text route, held as an M0): the same, at each change;
//  - a tool table marked accurate, or a tool setter: each change resumes on CYCLE START as before.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'

const memory = new Map<string, string>()
const storage: Storage = {
  get length() { return memory.size },
  clear: () => memory.clear(),
  getItem: (key) => memory.get(key) ?? null,
  key: (index) => [...memory.keys()][index] ?? null,
  removeItem: (key) => { memory.delete(key) },
  setItem: (key, value) => { memory.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useMachineActions, saveParkMachineRecord } = await import('../../store/machineActionsStore')
const {
  __resetEstopInterlockForTest,
  connectMachine,
  disconnectMachine,
  __answerStartToolChangesForTest,
  getMachineController,
  loadGcodeFile,
  runZProbeCycle,
  setSimulatedPart,
  setWorkOffsetValue,
  toolChangeNeedsZZero,
} = await import('../../lib/machine/machineSession')
const operatorTransportModule = await import('../../lib/machine/operatorTransport')
const { currentOperatorTransport, executeOperatorCycleStart } = operatorTransportModule
const { emitProgram } = await import('../../lib/post/emit')
const { GRBL_CONFIG } = await import('../../lib/post/dialects/grbl')
const { resolveFeedrates } = await import('../../lib/cam/feedrates')
const { resolveSpindle, resolveCoolant } = await import('../../lib/post/resolve')
const { makeMachine, makeOp, makeTool, makeWcs, move } = await import('../post/helpers')


const consoleText = () => useMachineControl.getState().consoleLines.map((l) => l.text).join('\n')
/** Machine Z the tool cut at, by the work Y of its pass (each tool cuts its own row). */
const cutMachineZ = new Map<number, number>()
async function advance(ms: number, step = 50): Promise<void> {
  for (let t = 0; t < ms; t += step) {
    await act(async () => { await vi.advanceTimersByTimeAsync(step) })
    const { workPos, machinePos } = getMachineController().status()
    if (workPos && machinePos && workPos.z < -0.99 && workPos.x > 15) cutMachineZ.set(Math.round(workPos.y), machinePos.z)
  }
}
async function runUntil(done: () => boolean, ms = 60000): Promise<void> {
  for (let t = 0; t < ms; t += 50) {
    await advance(50)
    if (done()) return
  }
  throw new Error(`never reached; console:\n${consoleText()}`)
}
const held = () => useMachineControl.getState().machineState === 'hold'
/** Held at the change that fits `tool` (the line names it). */
const atChange = (tool: number) => () => held() && currentOperatorTransport().nextAction.includes(`fit T${tool},`)
const finished = () => useMachineControl.getState().job.phase === 'complete' && useMachineControl.getState().machineState === 'idle'

/** T1, T2, T3 through the shipped GRBL post: two tool changes. */
function postedGrblProgram(): string {
  const machine = makeMachine()
  const op = (id: string, toolNumber: number, y: number) => {
    const moves = [
      move({ type: 'rapid', x: 10, y, z: 5, role: 'rapid' }),
      move({ type: 'feed', x: 10, y, z: -1, feed: 300, role: 'plunge' }),
      move({ type: 'feed', x: 30, y, z: -1, feed: 600, role: 'cut' }),
    ]
    const tool = makeTool({ id: `t${toolNumber}`, toolNumber })
    const operation = makeOp({ id, name: id, toolId: tool.id, toolpathMoves: moves })
    return {
      op: operation, tool, moves,
      feeds: resolveFeedrates(tool, operation.feedrateOverride, machine.rapidRate),
      spindle: resolveSpindle(operation, tool, machine),
      coolant: resolveCoolant(tool, machine),
    }
  }
  return emitProgram({
    machine,
    setup: { wcs: makeWcs(), operations: [op('Rough', 1, 10), op('Finish', 2, 20), op('Chamfer', 3, 30)] },
  }, GRBL_CONFIG).lines.join('\n')
}

/** The Probe work Z0 profile (the plate setting applies only where the machine senses Z0 through one). */
const PLATE = { fastFeed: 600, slowFeed: 60, retract: 2, maxTravel: 60, padThickness: 10 }

/** The same three tools written with M6, as a grblHAL or generic post writes them. */
const M6_PROGRAM = [
  'G90 G94 G17 G21', 'G54', 'T1 M6', 'M3 S12000', 'G0 X10 Y10 Z5', 'G1 Z-1 F300', 'X30 F600', 'G0 Z5', 'M5',
  'T2 M6', 'M3 S12000', 'G0 X10 Y20 Z5', 'G1 Z-1 F300', 'X30 F600', 'G0 Z5', 'M5',
  'T3 M6', 'M3 S12000', 'G0 X10 Y30 Z5', 'G1 Z-1 F300', 'X30 F600', 'G0 Z5', 'M5', 'M30',
].join('\n')

beforeEach(async () => {
  vi.useFakeTimers()
  memory.clear()
  cutMachineZ.clear()
  useCamStore.getState().newProject()
  useMachineActions.setState({ byMachine: {}, macroArrangementByMachine: {} })
  // The start's own tool change is pinned in startToolChange.test.tsx; this file's subject is the
  // changes after it.
  __answerStartToolChangesForTest(true)
})

afterEach(async () => {
  getMachineController().emergencyStop()
  const pending = disconnectMachine()
  await vi.advanceTimersByTimeAsync(100)
  await pending
  vi.useRealTimers()
})

async function connectAndZero(): Promise<void> {
  const pending = connectMachine('simulator', 115200)
  await vi.advanceTimersByTimeAsync(300)
  await pending
  __resetEstopInterlockForTest()
  getMachineController().home()
  await vi.advanceTimersByTimeAsync(3000)
  for (const [axis, mm] of [['X', -300], ['Y', -225], ['Z', -60]] as const) {
    expect(setWorkOffsetValue('G54', axis, mm)).toBe(true)
    await vi.advanceTimersByTimeAsync(50)
  }
  useMachineControl.setState({ consoleLines: [] })
}

async function startToFirstChange(name: string, text: string): Promise<void> {
  expect(loadGcodeFile(name, text, null), consoleText()).toMatchObject({ door: 'text' })
  await advance(300)
  expect(await executeOperatorCycleStart(), consoleText()).toBe(true)
  await runUntil(atChange(2))
  await advance(300)
}

/** At a change on a machine with no setter: dark until the Z zero, then it carries on. */
async function changeOwesZero(tool: number, zeroMm: number): Promise<void> {
  expect(currentOperatorTransport(), consoleText()).toMatchObject({
    action: 'none',
    cycleStartEnabled: false,
    nextAction: `Held for a tool change - fit T${tool}, set its G54 Z zero, then press CYCLE START.`,
  })
  // A press (the screen's, or a pendant's) does nothing: the program stays at the change.
  expect(await executeOperatorCycleStart()).toBe(false)
  await advance(500)
  expect(held()).toBe(true)
  // The touch-off: the zero takes the kept stop, then CYCLE START goes back and carries on.
  expect(setWorkOffsetValue('G54', 'Z', zeroMm)).toBe(true)
  await advance(1500)
  expect(useCamStore.getState().project.machine.toolTableAccurate).toBeUndefined()
  expect(currentOperatorTransport(), consoleText()).toMatchObject({ action: 'start', cycleStartEnabled: true })
  expect(await executeOperatorCycleStart(), consoleText()).toBe(true)
  // One press carries on past the change: it never asks for the same tool again.
  for (let t = 0; t < 30000 && !held() && !finished(); t += 50) {
    await advance(50)
    expect(atChange(tool)(), consoleText()).toBe(false)
  }
  expect(useMachineControl.getState().activeTool).toBe(tool)
}

/** At a change on a machine with a setter or an accurate table: CYCLE START resumes, as before. */
async function changeResumes(tool: number): Promise<void> {
  expect(currentOperatorTransport(), consoleText()).toMatchObject({
    action: 'resume',
    cycleStartEnabled: true,
    nextAction: `Held for a tool change - fit T${tool}, then press CYCLE START.`,
  })
  expect(await executeOperatorCycleStart(), consoleText()).toBe(true)
}

describe('every tool change on a machine with no tool setter and no accurate tool table needs a Z zero', () => {
  it('the GRBL post (comment + M0): T2 and T3 each wait for their own Z zero', async () => {
    await connectAndZero()
    expect(toolChangeNeedsZZero()).toBe(true)
    await startToFirstChange('grbl.gcode', postedGrblProgram())
    // The G54 Z zero set before the run was T1's: it does not answer T2.
    await changeOwesZero(2, -55)
    await runUntil(atChange(3))
    await advance(300)
    // T2's zero does not answer T3.
    await changeOwesZero(3, -50)
    await runUntil(finished)
    // Each tool cut 1 mm below the zero set with it: T1 at -60, T2 at -55, T3 at -50.
    expect(Object.fromEntries(cutMachineZ)).toEqual({ 10: -61, 20: -56, 30: -51 })
    expect(consoleText()).not.toMatch(/LEFT THE COMMANDED PATH/)
  })

  it('a file written with M6 (held as an M0 on the text route): T2 and T3 each wait for their own Z zero', async () => {
    await connectAndZero()
    await startToFirstChange('m6.nc', M6_PROGRAM)
    await changeOwesZero(2, -55)
    await runUntil(atChange(3))
    await advance(300)
    await changeOwesZero(3, -52)
    await runUntil(finished)
  })

  it('the Z plate at the hold: Probe work Z0 runs there and its zero lets CYCLE START carry on', async () => {
    await connectAndZero()
    await startToFirstChange('grbl.gcode', postedGrblProgram())
    expect(currentOperatorTransport()).toMatchObject({ action: 'none', cycleStartEnabled: false })
    // The part under the tool, top at machine Z -70: the touch.
    expect(setSimulatedPart({ origin: { x: -320, y: -240 }, sizeX: 100, sizeY: 100, topZ: -70, height: 20, bowMm: 0, noiseMm: 0 })).toBe(true)
    let probed: Awaited<ReturnType<typeof runZProbeCycle>> | null = null
    void runZProbeCycle('workZero', PLATE).then((result) => { probed = result })
    await runUntil(() => probed !== null, 30000)
    expect(probed, consoleText()).toMatchObject({ ok: true })
    // Work Z0 is at the touch (this machine senses Z0 at the contact, no plate subtracted).
    const status = getMachineController().status()
    expect(status.machinePos!.z - status.workPos!.z, consoleText()).toBeCloseTo(-70, 2)
    await advance(500)
    expect(currentOperatorTransport(), consoleText()).toMatchObject({ action: 'start', cycleStartEnabled: true })
    expect(await executeOperatorCycleStart(), consoleText()).toBe(true)
    for (let t = 0; t < 30000 && !held(); t += 50) {
      await advance(50)
      expect(atChange(2)(), consoleText()).toBe(false)
    }
    expect(atChange(3)(), consoleText()).toBe(true)
  })

  it('a second run of the same program asks again at every change', async () => {
    await connectAndZero()
    await startToFirstChange('grbl.gcode', postedGrblProgram())
    await changeOwesZero(2, -55)
    await runUntil(atChange(3))
    await advance(300)
    await changeOwesZero(3, -50)
    await runUntil(finished)
    expect(await executeOperatorCycleStart(), consoleText()).toBe(true)
    await runUntil(atChange(2))
    await advance(300)
    await changeOwesZero(2, -54)
  })
})

describe('a tool setter, or a tool table marked accurate, keeps the change as it was', () => {
  it('a tool table marked accurate: T2 and T3 resume on CYCLE START', async () => {
    saveParkMachineRecord({ ...useCamStore.getState().project.machine, toolTableAccurate: true })
    await connectAndZero()
    expect(toolChangeNeedsZZero()).toBe(false)
    await startToFirstChange('grbl.gcode', postedGrblProgram())
    await changeResumes(2)
    await runUntil(atChange(3))
    await advance(300)
    await changeResumes(3)
    await runUntil(finished)
  })

  it('a tool setter: T2 and T3 resume on CYCLE START', async () => {
    const machine = useCamStore.getState().project.machine
    saveParkMachineRecord({
      ...machine,
      probing: { ...machine.probing, toolSetter: { x: -20, y: -20, z: -80 } } as typeof machine.probing,
    })
    await connectAndZero()
    expect(toolChangeNeedsZZero()).toBe(false)
    await startToFirstChange('grbl.gcode', postedGrblProgram())
    await changeResumes(2)
    await runUntil(atChange(3))
    await advance(300)
    await changeResumes(3)
    await runUntil(finished)
  })
})
