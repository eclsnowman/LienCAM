// @vitest-environment jsdom
//
// QA 11-27 (shop job, finding 4): at a tool change on a machine with no tool setter, a second tool of
// the same length touched off at the old height leaves Work Z reading 0.00. Pressing Z ZERO there
// did nothing on screen: the zero was confirmed and counted, but CYCLE START stayed dark with "Set
// the G54 Z zero for T2 first" because no offset number changed, so the transport never re-read its
// verdict. The operator was stuck at the hold.
//
// Driven through the production session on the app's simulator (Sample hobby router, GRBL) with the
// real CYCLE START button rendered. The gate itself is unchanged: CYCLE START stays dark until the
// operator's own Z zero at the change, and nothing moves on its own.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'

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
const { useMachineActions } = await import('../../store/machineActionsStore')
const {
  __resetEstopInterlockForTest,
  connectMachine,
  disconnectMachine,
  __answerStartToolChangesForTest,
  getMachineController,
  loadGcodeFile,
  setWorkOffsetValue,
  toolChangeNeedsZZero,
  zeroWorkAxes,
} = await import('../../lib/machine/machineSession')
const operatorTransportModule = await import('../../lib/machine/operatorTransport')
const { currentOperatorTransport, executeOperatorCycleStart } = operatorTransportModule
const { ControlTransportBar } = await import('../../components/machine/ControlTransportBar')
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
  cleanup()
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


/** Jog Z by `mm` at the hold (the jog takes the kept stop) and let it finish. */
async function jogZ(mm: number): Promise<void> {
  getMachineController().jog('Z', mm, 1000)
  await advance(3000)
}

const workZ = () => getMachineController().status().workPos!.z
const nextActionSentence = () => screen.getByTestId('control-next-action').getAttribute('data-tooltip') ?? ''
const cycleStartButton = () => screen.getByTestId('control-cyclestart') as HTMLButtonElement

describe('QA 11-27: Z ZERO at a tool change counts when Work Z already reads 0.00', () => {
  it('a same-length tool touched off at the old height: the press lights CYCLE START and the run carries on', async () => {
    await connectAndZero()
    expect(toolChangeNeedsZZero()).toBe(true)
    render(createElement(ControlTransportBar))
    await startToFirstChange('grbl.gcode', postedGrblProgram())
    expect(currentOperatorTransport()).toMatchObject({ action: 'none', cycleStartEnabled: false })
    // Down to the old zero (the jog takes the kept stop): Work Z reads 0.00 before the press.
    await jogZ(-workZ())
    expect(workZ()).toBeCloseTo(0, 3)
    const machineZ = getMachineController().status().machinePos!.z
    // Being at Work Z 0 is not a touch-off: CYCLE START stays dark until the press.
    await advance(500)
    expect(currentOperatorTransport()).toMatchObject({ action: 'none', cycleStartEnabled: false })
    expect(cycleStartButton().disabled).toBe(true)
    expect(nextActionSentence()).toMatch(/T2 tool change - set its G54 Z zero/)
    // The press. The number does not move, and nothing else does either.
    expect(zeroWorkAxes(['Z']).ok).toBe(true)
    await advance(1500)
    expect(workZ()).toBeCloseTo(0, 3)
    expect(getMachineController().status().machinePos!.z).toBe(machineZ)
    expect(currentOperatorTransport(), consoleText()).toMatchObject({ action: 'start', cycleStartEnabled: true })
    // The button on screen agrees: before the fix it stayed dark here.
    expect(cycleStartButton().disabled, consoleText()).toBe(false)
    expect(nextActionSentence()).not.toMatch(/set its G54 Z zero/)
    // One press carries on past the change, cutting T2 at the zero just confirmed.
    expect(await executeOperatorCycleStart(), consoleText()).toBe(true)
    await runUntil(atChange(3))
    expect(useMachineControl.getState().activeTool).toBe(2)
    expect(cutMachineZ.get(20)).toBe(-61)
  })
})
