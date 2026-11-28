// @vitest-environment jsdom
//
// A false alarm at the manual tool-change hold (Fable + Architect 11-20, from the M6 replay on
// main 38f9b7fe5). On a machine with no tool-change park, a mid-program M6 is the hold "fit T2,
// set its Z zero, then press CYCLE START". The operator does exactly that - jogs down, zeros Z,
// raises Z - and presses CYCLE START. The path check must re-base on the work offset set at the
// hold instead of reporting "THE MACHINE LEFT THE COMMANDED PATH"; a real departure after the
// hold must still alarm.
//
// The simulator on the UCCNC staged route (the geometry door the hold belongs to), as the
// WO-2810 staged tests drive it. Nothing in pathFidelity is mocked.

import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { MachineStatus } from '../../lib/machine/controller'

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
const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
const { useMachineActions } = await import('../../store/machineActionsStore')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useMachineToolTable } = await import('../../store/machineToolTableStore')
const { executeOperatorCycleStart } = await import('../../lib/machine/operatorTransport')
const {
  __resetEstopInterlockForTest,
  connectMachine,
  disconnectMachine,
  getMachineController,
  loadGcodeTextToolpathProgram,
  pathFidelityReport,
  setPathToleranceMm,
  setSimulatedPart,
  setWorkOffsetValue,
  stagedGeometryProgramPath,
} = await import('../../lib/machine/machineSession')

const MACHINE_ID = 'hold-zero-simulator'
const G54_Z = -60
// The cut after the change runs X0 -> X20 at Y10, Z5.
const PROGRAM = [
  'G90 G94 G17 G21', 'G54', 'T1 M6',
  'G0 X0 Y0 Z15', 'G1 Z5 F600', 'G1 X20 Y0 F600', 'G0 Z15',
  'T2 M6',
  'G0 X0 Y10 Z15', 'G1 Z5 F600', 'G1 X20 Y10 F600', 'G0 Z15', 'M30',
].join('\n')
const CUT_AFTER = { x: 20, y: 10, z: 5 }

async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

const consoleText = () => useMachineControl.getState().consoleLines.map((l) => l.text)

beforeEach(async () => {
  vi.useFakeTimers()
  memory.clear()
  useCamStore.getState().newProject()
  useMachineActions.setState({ byMachine: {}, macroArrangementByMachine: {} })
  useMachineToolTable.setState({ byMachine: {} })
  const machine = useCamStore.getState().project.machine
  // No macro flagged for tool changes: the M6 is main's plain hold.
  useCamStore.getState().setProjectMachine({
    ...machine,
    id: MACHINE_ID,
    name: 'Hold Z zero simulator',
    controller: 'uccnc',
    controllerDefinition: undefined,
    unsentSettings: undefined,
    travel: { x: 800, y: 800, z: 200 },
    rapidRate: 60000,
    homeConvention: {
      x: { homesToward: 'min', machineZeroAt: 'min' },
      y: { homesToward: 'min', machineZeroAt: 'min' },
      z: { homesToward: 'max', homePositionMm: 129.1 },
    },
    macros: [],
  })
  useMachineControl.setState({ activeTool: null, toolChange: null })
  const connected = connectMachine('simulator', 115200)
  await vi.advanceTimersByTimeAsync(300)
  await connected
  setSimulatedPart(null)
  useMachineControl.getState().clearConsole()
  act(() => { __resetEstopInterlockForTest() })
  getMachineController().home()
  await vi.advanceTimersByTimeAsync(2000)
  for (const [axis, mm] of [['X', 100], ['Y', 100], ['Z', G54_Z]] as const) {
    expect(setWorkOffsetValue('G54', axis, mm)).toBe(true)
    await vi.advanceTimersByTimeAsync(50)
  }
  const ctrl = getMachineController() as unknown as { capabilities: { gcodeText: boolean }; wco: Record<string, Record<string, number>>; setWorkOffset: (wcs: string, offset: Record<string, number>) => Promise<unknown> }
  ctrl.capabilities.gcodeText = false
  ctrl.setWorkOffset = async (wcs, offset) => {
    ctrl.wco = { ...ctrl.wco, [wcs]: { ...ctrl.wco[wcs], ...offset } }
    return { ok: true, reason: null, offset: { ...ctrl.wco[wcs] } }
  }
  const tools = useMachineToolTable.getState()
  for (const tool of [1, 2]) tools.recordProbedZ(MACHINE_ID, tool, -42, 1)
  tools.setReference(MACHINE_ID, 1)
  render(createElement(ProgramPanel))
})

afterEach(async () => {
  cleanup()
  const disconnected = disconnectMachine()
  await vi.advanceTimersByTimeAsync(100)
  await disconnected
  vi.useRealTimers()
})

/** The staged move id whose endpoint is `to` (work coordinates). */
function moveIdEndingAt(to: { x: number; y: number; z: number }): number {
  const staged = stagedGeometryProgramPath()
  expect(staged).not.toBeNull()
  const index = staged!.moves.findIndex((move) =>
    Math.abs(move.x - to.x) < 1e-6 && Math.abs(move.y - to.y) < 1e-6 && Math.abs(move.z - to.z) < 1e-6)
  expect(index).toBeGreaterThanOrEqual(0)
  return staged!.moveLines[index]
}

/** Load, run to the T2 hold, play the operator (jog down 7 mm, zero Z, raise 20 mm), CYCLE START,
 *  run to the end. `depart` rewrites the status frames once the second section is staged. */
async function runWithZeroAtHold(depart: boolean) {
  expect(loadGcodeTextToolpathProgram('hold-zero.nc', PROGRAM, { publishListing: true }).ok).toBe(true)
  await advance(3000)
  setPathToleranceMm(0.05)
  await act(async () => { expect(await executeOperatorCycleStart(), consoleText().join('\n')).toBe(true) })
  for (let t = 0; t < 400 && !consoleText().some((l) => l.includes('set its Z zero')); t++) await advance(100)
  expect(consoleText().some((l) => l.includes('set its Z zero'))).toBe(true)
  const ctrl = getMachineController()
  // The operator: jog down onto the part, zero Z, raise clear.
  expect(ctrl.jog('Z', -7, 3000)).toBe(true)
  await advance(1500)
  const zeroAt = ctrl.status().machinePos!.z
  expect(setWorkOffsetValue('G54', 'Z', zeroAt)).toBe(true)
  await advance(500)
  expect(ctrl.jog('Z', 20, 3000)).toBe(true)
  await advance(1500)
  await act(async () => { expect(await executeOperatorCycleStart(), consoleText().join('\n')).toBe(true) })
  if (depart) {
    await advance(200)
    const departId = moveIdEndingAt(CUT_AFTER)
    const real = ctrl.status.bind(ctrl)
    const off = <T extends { y: number } | null | undefined>(p: T): T => (p ? { ...p, y: p.y + 1 } : p) as T
    ctrl.status = (): MachineStatus => {
      const status = real()
      return status.executingMoveId !== departId || status.state !== 'run'
        ? status : { ...status, machinePos: off(status.machinePos), workPos: off(status.workPos) }
    }
  }
  for (let t = 0; t < 600 && useMachineControl.getState().job.phase !== 'complete'; t++) await advance(100)
  expect(useMachineControl.getState().job.phase, consoleText().join('\n')).toBe('complete')
  for (let t = 0; t < 100 && pathFidelityReport() === null; t++) await advance(100)
  return { report: pathFidelityReport(), zeroAt }
}

describe('path check across a Z zero set at the manual tool-change hold', () => {
  it('the operator zeros Z at the hold as told: no path-check alarm', async () => {
    const { report, zeroAt } = await runWithZeroAtHold(false)
    expect(zeroAt).toBeLessThan(G54_Z + 15)
    expect(report, consoleText().join('\n')).not.toBeNull()
    expect(report!.verdict, consoleText().filter((l) => l.startsWith('Path check')).join('\n')).toBe('clean')
    expect(consoleText().some((l) => l.includes('LEFT THE COMMANDED PATH'))).toBe(false)
  }, 120_000)

  it('a real 1 mm departure in the cut after the hold still alarms', async () => {
    const { report } = await runWithZeroAtHold(true)
    expect(report).not.toBeNull()
    expect(report!.verdict).toBe('divergence')
  }, 120_000)
})

// The owner 11-20: every start runs the tool change for its first tool. This file's subject comes after the
// start, so the operator's answer to that change is given here; the change itself is pinned in
// startToolChange.test.tsx.
beforeEach(async () => { (await import('../../lib/machine/machineSession')).__answerStartToolChangesForTest(true) })
