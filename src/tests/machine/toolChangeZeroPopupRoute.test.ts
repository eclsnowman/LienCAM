// @vitest-environment jsdom
//
// The owner 11-26 15:24Z (beta safety): "tool changes without a setter or a accurate tool table WILL
// require offset." In the app on its simulator a plain T1 M6 ... T2 M6 file held at T2 with the
// "Tool change - insert T2 (current: T1)" pop-up and CYCLE START lit: pressing it cut T2 on T1's
// zero. The app's screen asks the transport for its verdict from a store listener in the same update
// that enters the hold, before the session's own listener had numbered that hold, so T2's change was
// recorded as if reached before T1's zero and that zero answered it. This drives the app's route: a
// listener that reads the verdict first, the start answered with the Zero Z button, and at T2 a jog
// down then Zero Z, as an operator touches the new tool off.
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

const { useMachineControl } = await import('../../store/machineControlStore')
// The screen's listener, subscribed before the session's: it reads the verdict on every update.
let readVerdict: (() => unknown) | null = null
useMachineControl.subscribe(() => { readVerdict?.() })
const { useCamStore } = await import('../../store')
const { useMachineActions } = await import('../../store/machineActionsStore')
const {
  __resetEstopInterlockForTest,
  connectMachine,
  disconnectMachine,
  getMachineController,
  loadGcodeFile,
  setWorkOffsetValue,
  toolChangeNeedsZZero,
  zeroWorkAxes,
} = await import('../../lib/machine/machineSession')
const { currentOperatorTransport, executeOperatorCycleStart } = await import('../../lib/machine/operatorTransport')
readVerdict = currentOperatorTransport

/** T1 then T2; `change` is the T2 block. */
const program = (change = 'T2 M6') => [
  'G90 G94 G17 G21', 'G54', 'T1 M6', 'M3 S12000', 'G0 X10 Y10 Z5', 'G1 Z-1 F300', 'X30 F600', 'G0 Z5', 'M5',
  change, 'M3 S12000', 'G0 X10 Y20 Z5', 'G1 Z-1 F300', 'X30 F600', 'G0 Z5', 'M5', 'M30',
].join('\n')

const consoleText = () => useMachineControl.getState().consoleLines.map((l) => l.text).join('\n')
/** Lowest machine Z each tool's row (work Y 10 for T1, 20 for T2) was cut at. */
const cutMachineZ = new Map<number, number>()
async function advance(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 50) {
    await act(async () => { await vi.advanceTimersByTimeAsync(50) })
    const { workPos, machinePos } = getMachineController().status()
    if (workPos && machinePos && workPos.z < -0.5) {
      const row = Math.round(workPos.y)
      cutMachineZ.set(row, Math.min(cutMachineZ.get(row) ?? Infinity, machinePos.z))
    }
  }
}
async function runUntil(done: () => boolean, ms = 60000): Promise<void> {
  for (let t = 0; t < ms; t += 50) {
    await advance(50)
    if (done()) return
  }
  throw new Error(`never reached; console:\n${consoleText()}`)
}
const machine = () => useMachineControl.getState()
const idle = () => machine().machineState === 'idle'
const finished = () => machine().job.phase === 'complete' && idle()

beforeEach(() => {
  vi.useFakeTimers()
  memory.clear()
  cutMachineZ.clear()
  useCamStore.getState().newProject()
  useMachineActions.setState({ byMachine: {}, macroArrangementByMachine: {} })
})

afterEach(async () => {
  getMachineController().emergencyStop()
  const pending = disconnectMachine()
  await vi.advanceTimersByTimeAsync(100)
  await pending
  vi.useRealTimers()
})

/** Connect, answer T1's start with Zero Z, run to T2, check it is dark there, then jog 3 mm down
 *  and Zero Z: CYCLE START lights. Returns the machine Z the T2 hold stood at. */
async function zeroT2AtItsChange(change: string): Promise<number> {
  const pending = connectMachine('simulator', 115200)
  await vi.advanceTimersByTimeAsync(300)
  await pending
  __resetEstopInterlockForTest()
  getMachineController().home()
  await advance(3000)
  for (const [axis, mm] of [['X', -300], ['Y', -225]] as const) {
    expect(setWorkOffsetValue('G54', axis, mm)).toBe(true)
    await advance(50)
  }
  expect(toolChangeNeedsZZero()).toBe(true)
  expect(loadGcodeFile('two-tools.nc', program(change), null), consoleText()).toMatchObject({ door: 'text' })
  await advance(300)

  // The start asks for T1's zero: T1 touched off 60 mm down with Zero Z, then CYCLE START.
  expect(await executeOperatorCycleStart()).toBe(false)
  getMachineController().jog('Z', -60, 3000)
  await runUntil(() => idle() && Math.abs(getMachineController().status().machinePos!.z + 60) < 1e-6)
  zeroWorkAxes(['Z'])
  await advance(1000)
  expect(await executeOperatorCycleStart(), consoleText()).toBe(true)

  // Held at T2: dark, and a press does nothing.
  await runUntil(() => machine().machineState === 'hold' && currentOperatorTransport().nextAction.includes('T2'))
  await advance(300)
  expect(currentOperatorTransport(), consoleText()).toMatchObject({
    cycleStartEnabled: false,
    nextAction: 'Held for a tool change - fit T2, set its G54 Z zero, then press CYCLE START.',
  })
  expect(await executeOperatorCycleStart()).toBe(false)
  await advance(500)
  expect(machine().machineState).toBe('hold')

  // T2 fitted, jogged 3 mm down onto the part (the jog takes the kept stop), Zero Z there.
  const heldZ = getMachineController().status().machinePos!.z
  getMachineController().jog('Z', -3, 600)
  await runUntil(() => idle() && Math.abs(getMachineController().status().machinePos!.z - (heldZ - 3)) < 1e-6)
  expect(currentOperatorTransport().cycleStartEnabled).toBe(false)
  zeroWorkAxes(['Z'])
  await advance(1000)
  expect(currentOperatorTransport(), consoleText()).toMatchObject({ cycleStartEnabled: true })
  return heldZ
}

describe('the app route: a T2 change with no setter waits for T2 own Z zero', () => {
  it('CYCLE START stays dark at T2 until a jog and Zero Z there, then T2 cuts on its own zero', async () => {
    const heldZ = await zeroT2AtItsChange('T2 M6')
    expect(await executeOperatorCycleStart(), consoleText()).toBe(true)
    // One press carries on: T2 is not asked for again.
    await runUntil(() => finished() || (machine().machineState === 'hold' && currentOperatorTransport().cycleStartEnabled))
    expect(finished(), consoleText()).toBe(true)

    // Each tool cut 1 mm below its own zero: T1 at -60, T2 at the hold's Z less 3 mm.
    expect(cutMachineZ.get(10)).toBeCloseTo(-61, 6)
    expect(cutMachineZ.get(20)).toBeCloseTo(heldZ - 4, 6)
    expect(machine().activeTool).toBe(2)
  })

  it('a T2 M6 block that also stops (M0) keeps its stop after the zero', async () => {
    await zeroT2AtItsChange('T2 M6 M0')
    expect(await executeOperatorCycleStart(), consoleText()).toBe(true)
    // The block is the program's own stop too: the return runs it again and holds there.
    await runUntil(() => finished() || machine().machineState === 'hold')
    expect(machine().machineState, consoleText()).toBe('hold')
    expect(cutMachineZ.has(20)).toBe(false)
  })
})
