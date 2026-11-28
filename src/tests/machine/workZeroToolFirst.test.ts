// @vitest-environment jsdom
//
// P4-MACHINE-TLO-FIRST-TOOL (Architect safety order, 11-17). Board run 11-17
// (src/tests/evidence/BOARD-RUN-2026-11-17, run.log S4): the file opened
// "T1 M6", which does not stop, and T1 had never been measured. At the T6 card
// the operator pulled the same cutter 5.0 mm further out; the app applied
// 2.845 mm - T6's difference to the record's reference tool - to every work
// offset Z. Had G54 Z been touched off with T1, T6 would have cut 2.155 mm deep.
//
// The rule now: the length change is measured against the tool the work Z was
// set with (the file's first tool here). That tool was never measured, so the
// card measures it first, before it comes out, then asks for the swap.
//
// Driven through the production ProgramPanel on the simulator, on both routes
// (the UC100's native route holds its length in the saved TLO register; a text
// controller holds it in G43.1). The simulator's flat pad is at machine Z -40:
// T1 touches it there. T6 is 5 mm longer, so a setter top at -35 stands in for
// it while T6 is in the spindle.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { planWorkZeroTool } from '../../lib/machine/workZeroTool'
import type { MachineToolTable } from '../../lib/machine/toolTable'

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
  setSimulatedPart,
  setSimulatedToolSetter,
} = await import('../../lib/machine/machineSession')

const SIM_ID = 'tlo-first-tool-simulator'
const PARK = { id: 'm6-pad', label: 'Fixed tool probe', x: 60, y: 70, z: -20 }
const SAFE_Z = -2
const REF = 19
/** The simulator's pad: T1's contact. */
const T1_Z = -40
/** T6 is the same cutter pulled 5.0 mm further out of the collet. */
const PULLED = 5
const T6_Z = T1_Z + PULLED
/** The record's reference reading that made the board run apply 2.845 mm to T6. */
const REF_Z = T6_Z - 2.845
const CUT_X = [10, 20]
/** Owner 2026-11-17: all six work offsets must remain unchanged. */
const OFFSETS_Z = { G54: -10, G55: -12, G56: -14, G57: -16, G58: -18, G59: -20 } as const

/** The board run's file shape: "T1 M6" at the top (no stop), a cut, then T6. */
const PROGRAM = [
  'G21', 'G90', 'G54', 'T1 M6',
  `G0 X${CUT_X[0]} Y0`, 'G1 Z-1 F6000', 'G4 P0.5', 'G0 Z1',
  'T6 M6',
  `G0 X${CUT_X[1]} Y0`, 'G1 Z-1 F6000', 'G4 P0.5', 'G0 Z1',
  'M30',
].join('\n')

async function advance(ms: number): Promise<void> {
  const { act } = await import('@testing-library/react')
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

const consoleText = () => useMachineControl.getState().consoleLines.map((l) => l.text)

/** The tool physically in the spindle decides where the probe touches. */
function fitTool(tool: number): void {
  expect(setSimulatedToolSetter(tool === 6 ? { x: PARK.x, y: PARK.y, topZ: T6_Z, diameter: 20 } : null)).toBe(true)
}

beforeEach(async () => {
  vi.useFakeTimers()
  mem.clear()
  useCamStore.getState().newProject()
  useMachineControl.setState({ consoleLines: [], parserModal: null, toolChange: null, activeTool: null })
  useMachineToolTable.setState({ byMachine: {} })
  const { positionMacroBody } = await import('../../types')
  const { useMachineActions } = await import('../../store/machineActionsStore')
  useMachineActions.setState({ byMachine: {}, macroArrangementByMachine: {} })
  useCamStore.setState((s) => ({ control: { ...s.control, activeMachineId: null } }))
  const machine = useCamStore.getState().project.machine
  useCamStore.getState().setProjectMachine({
    ...machine,
    id: SIM_ID,
    name: 'TLO first tool simulator',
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
  useMachineControl.getState().clearConsole()
  __resetEstopInterlockForTest()
  getMachineController().home()
  await vi.advanceTimersByTimeAsync(2000)
  setSimulatedPart(null)
  fitTool(1)
  const tools = useMachineToolTable.getState()
  tools.setProbeConfig(SIM_ID, { maxTravel: 50 })
  tools.recordProbedZ(SIM_ID, REF, REF_Z, 1)
  tools.setReference(SIM_ID, REF)
})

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

type Route = 'native' | 'text'

/** The UC100 geometry contract on the simulator: native work-offset receipts. */
function nativeRoute(): void {
  const sim = getMachineController() as unknown as {
    capabilities: { gcodeText: boolean }
    setWorkOffset?: (wcs: string, offset: Record<string, number>) => Promise<unknown>
    wco: Record<string, Record<string, number>>
    parserState: () => { tool: number | null }
  }
  sim.capabilities.gcodeText = false
  const parserState = sim.parserState.bind(sim)
  sim.parserState = () => ({ ...parserState(), tool: null })
  sim.setWorkOffset = async (wcs, offset) => {
    sim.wco = { ...sim.wco, [wcs]: { ...sim.wco[wcs], ...offset } }
    getMachineController().refreshState()
    return { ok: true, reason: null, offset: { ...sim.wco[wcs] } }
  }
}

interface Story {
  /** Each card the operator met: the tool its Continue measures. */
  cards: string[]
  /** The lowest spindle machine Z at each cut. */
  cutZ: number[]
}

/** The operator's CYCLE START. */
async function press(): Promise<void> {
  (await import('../../lib/machine/machineSession')).startMachineJob()
}

/** Load and run the file through the ProgramPanel, answering each card. */
async function runProgram(
  route: Route,
  hooks: { atCard?: (card: NonNullable<ReturnType<typeof useMachineControl.getState>['toolChange']>, n: number) => void } = {},
): Promise<Story> {
  const { createElement } = await import('react')
  const { fireEvent, render, screen } = await import('@testing-library/react')
  const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
  const { loadGcodeTextToolpathProgram, setWorkOffsetValue } = await import('../../lib/machine/machineSession')
  for (const [wcs, z] of Object.entries(OFFSETS_Z) as Array<[keyof typeof OFFSETS_Z, number]>) {
    for (const axis of ['X', 'Y'] as const) {
      expect(setWorkOffsetValue(wcs, axis, 0)).toBe(true)
      await advance(50)
    }
    expect(setWorkOffsetValue(wcs, 'Z', z)).toBe(true)
    await advance(50)
  }
  if (route === 'native') nativeRoute()

  render(createElement(ProgramPanel))
  { const l = loadGcodeTextToolpathProgram('tl-two-tool-AIR.nc', PROGRAM); expect(l.ok, JSON.stringify(l) + consoleText().slice(-6).join('|')).toBe(true) }
  await advance(0)
  // Owner 2026-11-18 F1: native first-tool measurement now precedes the first cut.
  // The owner 11-20: the start runs the file's first tool change, so this press may park for it.
  // The tests below whose subject comes after the start answer it (the switch at the end).
  if (useMachineControl.getState().toolChange === null) await press()

  const cards: string[] = []
  const cutZ = CUT_X.map(() => Number.POSITIVE_INFINITY)
  for (let t = 0; t <= 90000 && useMachineControl.getState().job.phase !== 'complete'; t += 10) {
    await advance(10)
    const tc = useMachineControl.getState().toolChange
    if (tc === null && useMachineControl.getState().job.phase === 'ready') await press()
    if (tc?.step === 'awaiting-swap') {
      await advance(0)
      hooks.atCard?.(tc, cards.length)
      const measures = tc.measureFirst?.tool ?? tc.tool
      cards.push(`${tc.measureFirst ? 'measure first' : 'fit'} T${measures}: ${screen.getByTestId('control-tc-continue').textContent}`)
      // The operator swaps only at the swap card; the measure-first card keeps T1 in.
      if (tc.measureFirst === undefined && tc.tool !== null) fitTool(tc.tool)
      fireEvent.click(screen.getByTestId('control-tc-continue'))
      await advance(10)
      continue
    }
    if (tc !== null) continue
    const at = getMachineController().status().machinePos
    if (!at) continue
    const cut = CUT_X.findIndex((x) => Math.abs(at.x - x) < 1e-6)
    if (cut >= 0) cutZ[cut] = Math.min(cutZ[cut], at.z)
  }
  expect(useMachineControl.getState().job.phase, consoleText().join('\n')).toBe('complete')
  return { cards, cutZ }
}

describe.each(['native', 'text'] as const)('P4-MACHINE-TLO-FIRST-TOOL (%s route): the board run of 11-17, replayed', (route) => {
  it('T1 was never measured: it is measured first, before it comes out, and T6 moves by its 5.00 mm difference to T1', async () => {
    const { cards, cutZ } = await runProgram(route)

    // One card measures T1 with it still in, then the swap card measures T6.
    expect(cards).toEqual([`${route === 'native' ? 'fit' : 'measure first'} T1: Continue - probe T1`, 'fit T6: Continue - probe T6'])
    const lines = consoleText()
    if (route === 'text') expect(lines).toContain('M6 on line 9: moving to "Fixed tool probe". Leave T1 in. Continue measures it first; then fit T6.')
    if (route === 'text') expect(lines).toContain("T1 measured first: contact at machine Z -40.00 mm. T6's length is taken against it.")
    expect(lines, lines.join('\n')).toContain('T6 measured: contact at machine Z -35.00 mm. Tool length offset 5.00 mm applied.' + (route === 'native' ? ' Work offsets unchanged.' : ''))
    // The table was not written for T1 behind the operator's back.
    const { findTool } = await import('../../lib/machine/toolTable')
    if (route === 'text') expect(findTool(useMachineToolTable.getState().tableFor(SIM_ID), 1)).toBeUndefined()
    else {
      const table = useMachineToolTable.getState().tableFor(SIM_ID)
      expect(findTool(table, 1)?.probedMachineZ).toBe(T1_Z)
      expect(table.reference).toBe(1)
      const { ToolsProbePanel } = await import('../../components/machine/ToolsProbePanel')
      const { render, screen } = await import('@testing-library/react')
      const { createElement } = await import('react')
      render(createElement(ToolsProbePanel))
      expect((screen.getByTestId('control-tool-len-1') as HTMLInputElement).value).toBe('-40.00')
      expect(screen.getByTestId('control-tool-ref-1').classList.contains('control-tool-ref-on')).toBe(true)
    }

    // T6's tip reached the same depth as T1's: its spindle Z is 5.00 mm higher.
    expect(cutZ.every(Number.isFinite)).toBe(true)
    expect(cutZ[1] - cutZ[0]).toBeCloseTo(PULLED, 6)
    const offsets = useMachineControl.getState().offsets
    if (route === 'native') {
      // Owner 2026-11-17: work offsets stay fixed; the active TLO holds 5 mm.
      expect(useMachineControl.getState().tlo).toBeCloseTo(PULLED, 6)
      for (const [wcs, z] of Object.entries(OFFSETS_Z) as Array<[keyof typeof OFFSETS_Z, number]>) {
        expect(offsets[wcs]![2], wcs).toBeCloseTo(z, 6)
      }
    } else {
      // The text route carries the length in G43.1; the work offsets stay.
      expect(useMachineControl.getState().tlo).toBeCloseTo(PULLED, 6)
      for (const [wcs, z] of Object.entries(OFFSETS_Z) as Array<[keyof typeof OFFSETS_Z, number]>) {
        expect(offsets[wcs]![2], wcs).toBeCloseTo(z, 6)
      }
    }
  })

  it('T1 already has a reading: no extra measure, and T6 moves by its difference to that reading', async () => {
    useMachineToolTable.getState().recordProbedZ(SIM_ID, 1, T1_Z, 2)
    const { cards, cutZ } = await runProgram(route)
    expect(cards).toEqual(['fit T6: Continue - probe T6'])
    expect(consoleText()).toContain('T6 measured: contact at machine Z -35.00 mm. Tool length offset 5.00 mm applied.' + (route === 'native' ? ' Work offsets unchanged.' : ''))
    expect(cutZ[1] - cutZ[0]).toBeCloseTo(PULLED, 6)
    if (route === 'native') {
      // Changing the table's starred reference cannot change the work-Z tool.
      expect(useCamStore.getState().control.sessionMachine?.geometryToolLength?.workZeroToolMachineZ).toBe(T1_Z)
      useMachineToolTable.getState().setReference(SIM_ID, 6)
      const { sendAppCommandAwait } = await import('../../lib/machine/machineSession')
      expect((await sendAppCommandAwait('G43 H6'))?.ok).toBe(true)
      expect(useMachineControl.getState().tlo).toBeCloseTo(PULLED, 6)
    }
  })
})

// Machine seat, SimUC100 11-18 (the replay of #1277's last case on the register): T6 is left in the
// spindle after a run, the work Z is set again, and the file runs again. It opens with "T1 M6".
// Architect safety ruling 11-18 (the owner's approved M6 routine): an M6 naming a tool other than
// the one in the spindle always stops for the tool-change card, at the program top too - never
// T1's length applied silently while T6 is in. After the swap and measure, T1 cuts at its own length.
describe('The owner 11-20 (native route): the start runs the file\'s T1 M6, whatever the app last recorded in the spindle', () => {
  // Re-pinned: this was "T1 M6 at the top with T6 recorded applies T1's length with no card", held
  // for the owner's card. The owner 11-20 answered it: every M6, the file's first too, is the same tool change.
  it('T6 recorded: the first CYCLE START parks for T1, measures the Z-zero tool first, then T1; T6 then moves by its 5.00 mm difference', async () => {
    const { __answerStartToolChangesForTest } = await import('../../lib/machine/machineSession')
    __answerStartToolChangesForTest(false)
    useMachineControl.getState().setActiveTool(6)
    const { cards, cutZ } = await runProgram('native')
    // The work Z was set this connection with T6 recorded in: that tool is measured first, still in
    // (P4), so T1's length is taken against the tool the Z zero was really set with.
    expect(cards, consoleText().join('\n')).toEqual(['measure first T6: Continue - probe T6', 'fit T1: Continue - probe T1', 'fit T6: Continue - probe T6'])
    const lines = consoleText()
    expect(lines.some((l) => l.includes('T1 on line 4: moving to "Fixed tool probe"')), lines.join('\n')).toBe(true)
    expect(lines.some((l) => l.includes('T1 is fitted and measured'))).toBe(true)
    expect(useMachineControl.getState().activeTool).toBe(6)
    expect(cutZ.every(Number.isFinite)).toBe(true)
    expect(cutZ[1] - cutZ[0]).toBeCloseTo(PULLED, 6)
    for (const [wcs, z] of Object.entries(OFFSETS_Z) as Array<[keyof typeof OFFSETS_Z, number]>) {
      expect(useMachineControl.getState().offsets[wcs]![2], wcs).toBeCloseTo(z, 6)
    }
  })
})

describe('P4-MACHINE-TLO-FIRST-TOOL (text route): the measure-first probe misses', () => {
  it('the card stays on measuring T1, Continue clears the miss and measures again, then the swap goes on', async () => {
    // The first search finds nothing under the park: a small block stands in a
    // far corner instead of the pad (a placed part replaces the pad, WO-416).
    expect(setSimulatedPart({ origin: { x: 85, y: 85 }, sizeX: 10, sizeY: 10, topZ: -60, height: 5 })).toBe(true)
    const messages: string[] = []
    const { cards, cutZ } = await runProgram('text', {
      atCard: (card, n) => {
        messages.push(card.message)
        if (n === 1) expect(setSimulatedPart(null)).toBe(true)
      },
    })
    expect(cards).toEqual([
      'measure first T1: Continue - probe T1',
      'measure first T1: Continue - probe T1',
      'fit T6: Continue - probe T6',
    ])
    expect(messages[0]).toBe('Leave T1 in. Continue measures it first; then fit T6.')
    expect(messages[1]).toMatch(/ Leave T1 in; Continue measures it again\.$/)
    expect(consoleText().filter((l) => l.startsWith('T1 was not measured: '))).toHaveLength(1)
    expect(consoleText()).toContain("T1 measured first: contact at machine Z -40.00 mm. T6's length is taken against it.")
    expect(cutZ[1] - cutZ[0]).toBeCloseTo(PULLED, 6)
    expect(useMachineControl.getState().offsets.G54![2]).toBeCloseTo(OFFSETS_Z.G54, 6)
    expect(useMachineControl.getState().tlo).toBeCloseTo(PULLED, 6)
  })
})

describe('planWorkZeroTool: which tool the work Z belongs to, and how its length is found', () => {
  const table = (rows: Array<[number, number | null]>, reference: number | null = 19): MachineToolTable => ({
    reference,
    tools: rows.map(([tool, z]) => ({ tool, probedMachineZ: z, dia: null, note: '', measuredAt: z === null ? null : 1 })),
  })
  const input = { touchOffTool: null, programFirstTool: null, outgoingTool: null, incomingTool: 6 }

  it("the board run: the file's first tool T1 was never measured and is in the spindle - measure it first", () => {
    expect(planWorkZeroTool(table([[19, -42]]), { ...input, programFirstTool: 1, outgoingTool: 1 }))
      .toEqual({ kind: 'measure-first', tool: 1 })
  })

  it('the tool in the spindle at touch-off wins over the file, and its reading is used', () => {
    expect(planWorkZeroTool(table([[19, -42], [3, -41]]), { ...input, touchOffTool: 3, programFirstTool: 1, outgoingTool: 1 }))
      .toEqual({ kind: 'stored', tool: 3, probedMachineZ: -41 })
  })

  it('the work Z tool is the tool going in and was never measured - its own measure is the baseline', () => {
    expect(planWorkZeroTool(table([[19, -42]]), { ...input, programFirstTool: 6 })).toEqual({ kind: 'incoming', tool: 6 })
  })

  it('the spindle reports no tool (T0): the file\'s first tool, never measured, is measured in the spindle under its own number', () => {
    expect(planWorkZeroTool(table([[19, -42]]), { ...input, programFirstTool: 1, outgoingTool: 0 }))
      .toEqual({ kind: 'measure-first', tool: 1 })
  })

  it('nothing this connection saw names a tool: the starred reference stands', () => {
    expect(planWorkZeroTool(table([[19, -42]]), input)).toEqual({ kind: 'stored', tool: 19, probedMachineZ: -42 })
  })

  it('no reference and nothing named: the incoming measure is the baseline', () => {
    expect(planWorkZeroTool(table([], null), input)).toEqual({ kind: 'incoming', tool: 6 })
  })
})

it('an unmeasured G43 asks for the tool, moves nothing until Continue, then measures and applies it', async () => {
  const { createElement } = await import('react')
  const { fireEvent, render, screen } = await import('@testing-library/react')
  const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
  const { sendMdiLine } = await import('../../lib/machine/machineSession')
  useMachineToolTable.getState().recordProbedZ(SIM_ID, 1, T1_Z, 2)
  useMachineControl.getState().setActiveTool(1)
  nativeRoute()
  const offsets = structuredClone(useMachineControl.getState().offsets)
  const before = getMachineController().status().machinePos
  render(createElement(ProgramPanel))
  expect(sendMdiLine('G43 H6')).toBe(true)
  await advance(0)
  expect(getMachineController().status().machinePos).toEqual(before)
  expect(useMachineControl.getState().toolChange?.message).toContain('Continue measures it')
  fitTool(6)
  fireEvent.click(screen.getByTestId('control-tc-continue'))
  for (let t = 0; t < 90000 && useMachineControl.getState().toolChange !== null; t += 50) await advance(50)
  expect(useMachineControl.getState().toolChange, consoleText().join('\n')).toBeNull()
  expect(useMachineControl.getState().tlo, consoleText().join("\n")).toBeCloseTo(PULLED, 6)
  expect(useMachineControl.getState().offsets).toEqual(offsets)
})

it('M6 with automatic length application disabled changes the tool and preserves the TLO register', async () => {
  const { sendMdiLine } = await import('../../lib/machine/machineSession')
  const cam = useCamStore.getState()
  cam.setProjectMachine({ ...cam.project.machine, toolLengthOnM6: false })
  nativeRoute()
  useMachineToolTable.getState().recordProbedZ(SIM_ID, 6, T6_Z, 2)
  const before = getMachineController().status().machinePos
  expect(sendMdiLine('T6 M6')).toBe(true)
  await advance(100)
  expect(useMachineControl.getState().activeTool, consoleText().join("\n")).toBe(6)
  expect(useMachineControl.getState().tlo ?? 0).toBe(0)
  expect(getMachineController().status().machinePos).toEqual(before)
  expect(useMachineControl.getState().toolChange).toBeNull()
})

it('restores the saved T6 register on a new connection, then G49 clears it without moving or altering WCS', async () => {
  const { applyToolLengthOffset, clearToolLengthOffset, sendAppCommandAwait, setWorkOffsetValue } = await import('../../lib/machine/machineSession')
  nativeRoute()
  expect(setWorkOffsetValue('G54', 'Z', -10)).toBe(true)
  await advance(100)
  useMachineControl.getState().setActiveTool(6)
  expect(applyToolLengthOffset(5)).toBe(true)
  const saved = JSON.parse(JSON.stringify({
    machine: useCamStore.getState().control.sessionMachine,
    offsets: useCamStore.getState().machineWorkOffsets,
  }))
  expect(saved.machine.geometryToolLength?.activeTloMm).toBe(5)
  const disconnected = disconnectMachine()
  await advance(300)
  await disconnected
  useMachineControl.setState({ tlo: null, offsets: {} })
  useCamStore.getState().setProjectMachine(saved.machine)
  useCamStore.setState({ machineWorkOffsets: saved.offsets })
  useCamStore.setState(s => ({ control: { ...s.control, sessionMachine: s.project.machine, appliedMachine: s.project.machine } }))
  const connected = connectMachine('simulator', 115200)
  await advance(300)
  await connected
  nativeRoute()
  __resetEstopInterlockForTest()
  getMachineController().home()
  await advance(2000)
  const before = getMachineController().status()
  expect(before.workPos!.z).toBeCloseTo(before.machinePos!.z + 10 - 5, 6)
  expect(clearToolLengthOffset()).toBe(true)
  const after = getMachineController().status()
  expect(after.machinePos).toEqual(before.machinePos)
  expect(after.workPos!.z - before.workPos!.z).toBeCloseTo(5, 6)
  expect(useMachineControl.getState().offsets.G54![2]).toBe(-10)
  const moved = sendAppCommandAwait('G90 G0 Z0')!
  await advance(2000)
  expect((await moved).ok).toBe(true)
  expect(getMachineController().status().machinePos!.z).toBe(-10)
})

it('sets work Z0 and G10 L20 using machine Z minus the active register', async () => {
  const { applyToolLengthOffset, zeroWorkAxes, sendAppCommandAwait } = await import('../../lib/machine/machineSession')
  nativeRoute()
  expect(applyToolLengthOffset(5)).toBe(true)
  const machineZ = getMachineController().status().machinePos!.z
  expect(zeroWorkAxes(['Z']).ok).toBe(true)
  await advance(300)
  expect(useMachineControl.getState().offsets.G54![2]).toBeCloseTo(machineZ - 5, 6)
  expect(getMachineController().status().workPos!.z).toBeCloseTo(0, 6)
  getMachineController().queryStatus()
  expect(useMachineControl.getState().wpos!.z).toBeCloseTo(0, 6)
  expect((await sendAppCommandAwait('G21 G10 L20 P0 Z3'))?.ok).toBe(true)
  expect(useMachineControl.getState().offsets.G54![2]).toBeCloseTo(machineZ - 5 - 3, 6)
})

it('F1: bare T2 replaces leftover T6 length before cutting; an unknown T2 waits for measurement before motion', async () => {
  const { createElement } = await import('react')
  const { render, screen } = await import('@testing-library/react')
  const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
  const { applyToolLengthOffset, loadGcodeTextToolpathProgram, setWorkOffsetValue } = await import('../../lib/machine/machineSession')
  // Replay the machine-seat coordinates: work -8 + G54 60 + T2 length 3 = MZ 55.
  const disconnected = disconnectMachine()
  await advance(300)
  await disconnected
  const machine = useCamStore.getState().project.machine
  useCamStore.getState().setProjectMachine({ ...machine, controller: 'generic',
    homeConvention: { ...machine.homeConvention!, z: { homesToward: 'max', machineZeroAt: 'min' } },
    safeZMachine: 98,
  })
  useCamStore.setState(s => ({ control: { ...s.control, sessionMachine: s.project.machine, appliedMachine: s.project.machine } }))
  const connected = connectMachine('simulator', 115200)
  await advance(300)
  await connected
  nativeRoute()
  __resetEstopInterlockForTest()
  getMachineController().home()
  await advance(2000)
  expect(setWorkOffsetValue('G54', 'X', 0)).toBe(true)
  await advance(100)
  expect(setWorkOffsetValue('G54', 'Y', 0)).toBe(true)
  await advance(100)
  expect(setWorkOffsetValue('G54', 'Z', 60)).toBe(true)
  await advance(100)
  const tools = useMachineToolTable.getState()
  tools.recordProbedZ(SIM_ID, 1, 48.26, 1)
  tools.setReference(SIM_ID, 1)
  tools.recordProbedZ(SIM_ID, 2, 51.26, 2)
  tools.recordProbedZ(SIM_ID, 6, 53.26, 3)
  useMachineControl.getState().setActiveTool(6)
  // A kept offset/register can predate saved baseline identity. Its measured
  // reference T1 still owns Z0; the next file's T2 must not become that datum.
  useCamStore.getState().persistMachineToolRecord(SIM_ID, { toolTable: tools.tableFor(SIM_ID), geometryToolLength: { activeTloMm: 5, activeTool: 6 } })
  useMachineControl.getState().applyOffset({ label: 'TLO', values: [5] })
  const offsets = structuredClone(useMachineControl.getState().offsets)
  const closed = disconnectMachine()
  await advance(300)
  await closed
  const reopened = connectMachine('simulator', 115200)
  await advance(300)
  await reopened
  nativeRoute()
  __resetEstopInterlockForTest()
  getMachineController().home()
  await advance(2000)
  useMachineControl.getState().setActiveTool(2)
  render(createElement(ProgramPanel))
  const file = 'G21 G90 G54\nT2\nG0 X10 Y0\nG4 P500\nG1 Z-8 F6000\nG4 P0.5\nM30\n'
  const loaded = loadGcodeTextToolpathProgram('F1-bare-T2.nc', file)
  expect(loaded.ok, JSON.stringify(loaded) + consoleText().join('\n')).toBe(true)
  const started = getMachineController().startJob()
  expect(started, consoleText().join('\n')).toBe(true)
  let lowest = Infinity
  let heldZ = Infinity
  for (let t = 0; t < 15000 && useMachineControl.getState().job.phase !== 'complete'; t += 10) {
    await advance(10)
    const at = getMachineController().status().machinePos!
    lowest = Math.min(lowest, at.z)
    if (!Number.isFinite(heldZ) && Math.abs(at.x - 10) < 1e-6) heldZ = at.z
  }
  expect(useMachineControl.getState().job.phase, consoleText().join('\n')).toBe('complete')
  expect(heldZ).toBeCloseTo(100, 6)
  expect(lowest).toBeCloseTo(55, 6)
  expect(useMachineControl.getState().tlo).toBe(3)
  expect(consoleText()).toContain('Tool length 3.00 mm applied (T2). Work offsets unchanged.')
  expect(useMachineControl.getState().offsets).toEqual(offsets)

  // Same F1 file, but no T2 reading. Even Cycle Start cannot release a move.
  tools.updateTool(SIM_ID, 2, { probedMachineZ: null, measuredAt: null })
  expect(applyToolLengthOffset(5)).toBe(true)
  const before = getMachineController().status().machinePos
  expect(loadGcodeTextToolpathProgram('F1-unknown-T2.nc', file).ok).toBe(true)
  await advance(0)
  expect(useMachineControl.getState().toolChange?.tool).toBe(2)
  expect(screen.getByTestId('control-tc-continue').textContent).toBe('Continue - probe T2')
  getMachineController().startJob()
  await advance(1000)
  expect(getMachineController().status().machinePos).toEqual(before)
  expect(useMachineControl.getState().offsets).toEqual(offsets)
  // A card was presented before any motion; do not run a setter outside this fixture's park.
  cancelGuidedToolChange()
})

it('Fable 11-20, geometry route, no setter: T2 recorded, the file opens with T1; the Z zero at the start stop is T1\'s, and T1 cuts at it', async () => {
  const { createElement } = await import('react')
  const { render } = await import('@testing-library/react')
  const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
  const { __answerStartToolChangesForTest, loadGcodeTextToolpathProgram, setWorkOffsetValue, startMachineJob } = await import('../../lib/machine/machineSession')
  __answerStartToolChangesForTest(false)
  // No tool setter: no macro flagged for tool changes, no setter routine.
  const closed = disconnectMachine()
  await advance(300)
  await closed
  const machine = useCamStore.getState().project.machine
  useCamStore.getState().setProjectMachine({ ...machine, macros: [], probing: { ...(machine.probing ?? {}), toolSetter: undefined } } as never)
  useCamStore.setState(s => ({ control: { ...s.control, sessionMachine: s.project.machine, appliedMachine: s.project.machine } }))
  const opened = connectMachine('simulator', 115200)
  await advance(300)
  await opened
  nativeRoute()
  __resetEstopInterlockForTest()
  getMachineController().home()
  await advance(2000)
  setSimulatedPart(null)
  // Both tools have stored lengths, 5 mm apart; T2 is in the spindle as far as the app knows.
  const tools = useMachineToolTable.getState()
  tools.recordProbedZ(SIM_ID, 1, T1_Z, 2)
  tools.recordProbedZ(SIM_ID, 2, T1_Z + PULLED, 3)
  tools.setReference(SIM_ID, 2)
  useMachineControl.getState().setActiveTool(2)
  for (const axis of ['X', 'Y'] as const) {
    expect(setWorkOffsetValue('G54', axis, 0)).toBe(true)
    await advance(50)
  }
  // The Z zero on record was set with T2.
  expect(setWorkOffsetValue('G54', 'Z', -20)).toBe(true)
  await advance(50)
  render(createElement(ProgramPanel))
  const file = ['G21', 'G90', 'G54', 'T1 M6', 'G43 H1', 'G0 X10 Y0 Z5', 'G1 Z-1 F6000', 'G4 P0.5', 'G0 Z5', 'M30'].join('\n')
  expect(loadGcodeTextToolpathProgram('t1-after-t2.nc', file).ok).toBe(true)
  await advance(50)
  startMachineJob()
  await advance(300)
  expect(consoleText(), consoleText().join('\n')).toContain('T1 on line 4: fit T1, set its Z zero, then press CYCLE START.')
  // The operator fits T1 and sets Z zero with it at machine Z -30.
  const ZERO = -30
  // T2's zero does not count for T1: the press waits.
  startMachineJob()
  await advance(300)
  expect(consoleText()).toContain('Set Z zero for T1 in G54, then press CYCLE START.')
  expect(setWorkOffsetValue('G54', 'Z', ZERO)).toBe(true)
  await advance(100)
  startMachineJob()
  let lowest = Infinity
  for (let t = 0; t < 15000 && useMachineControl.getState().job.phase !== 'complete'; t += 10) {
    await advance(10)
    const at = getMachineController().status().machinePos!
    if (Math.abs(at.x - 10) < 1e-6) lowest = Math.min(lowest, at.z)
  }
  expect(useMachineControl.getState().job.phase, consoleText().join('\n')).toBe('complete')
  expect(consoleText()).toContain('T1 fitted.')
  // The cut is 1 mm below the zero set with T1 - not shifted by T1's length difference to T2.
  expect(lowest, consoleText().join('\n')).toBeCloseTo(ZERO - 1, 6)
})

// Tests whose subject comes after the start (a mid-file change, a G43 at load, a readout) answer
// the start's tool change; the start change itself is pinned above and in startToolChange.test.tsx.
beforeEach(async () => { (await import('../../lib/machine/machineSession')).__answerStartToolChangesForTest(true) })
