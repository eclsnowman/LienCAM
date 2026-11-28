// @vitest-environment jsdom
//
// M3 B13 round 3 (new-user audit round 3, P1): a program that uses T1 and T2 on a GRBL machine.
// GRBL has no M6, so the post writes the second tool as a "( change tool to T2 )" comment and an
// M0 (src/lib/post/emit.ts emitToolChange, 'pause'). Control read tools from T words in the code
// only, so it learned T1 and never T2: the console said "added T1 to the tool table", the Tool card
// said "USED T1" and the Tools tab listed T1 alone - the 5 mm drill would have run unmeasured.
// Every tool the program calls must reach the tool table, the Tool card and the Tools tab.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import type { MachineConfig, Project } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (key: string) => mem.get(key) ?? null,
    key: (index: number) => [...mem.keys()][index] ?? null,
    removeItem: (key: string) => { mem.delete(key) },
    setItem: (key: string, value: string) => { mem.set(key, String(value)) },
  } as Storage,
  configurable: true,
})

const session = await import('../../lib/machine/machineSession')
const { useMachineControl } = await import('../../store/machineControlStore')
const { useCamStore, controlMachine } = await import('../../store')
const { useMachineToolTable } = await import('../../store/machineToolTableStore')
const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
const { ToolGlance } = await import('../../components/machine/ToolGlance')
const { ToolsProbePanel } = await import('../../components/machine/ToolsProbePanel')
const { programToolCalls } = await import('../../lib/machine/programTools')
const { emitProgram } = await import('../../lib/post/emit')
const { GRBL_CONFIG } = await import('../../lib/post/dialects/grbl')
const { resolveFeedrates } = await import('../../lib/cam/feedrates')
const { resolveSpindle, resolveCoolant } = await import('../../lib/post/resolve')
const { makeTool, makeMachine, makeOp, makeWcs, move } = await import('../post/helpers')
const { connectMachine, disconnectMachine, getMachineController } = session

const NAME = 'Plate-G54.gcode'

/** What the GRBL post writes for a 6 mm flat end mill (T1) then a 5 mm drill (T2). */
function twoToolGrblProgram(): string {
  const machine = makeMachine()
  const operation = (id: string, toolNumber: number, diameter: number, x: number) => {
    const tool = makeTool({ id: `t${toolNumber}`, toolNumber, diameter })
    const op = makeOp({ id, name: id, toolId: tool.id, toolpathMoves: [
      move({ type: 'rapid', x, y: 10, z: 5, role: 'rapid' }),
      move({ type: 'feed', x: x + 10, y: 10, z: -1, feed: 500, role: 'cut' }),
    ] })
    return { op, tool, feeds: resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate), spindle: resolveSpindle(op, tool, machine), coolant: resolveCoolant(tool, machine), moves: op.toolpathMoves ?? [] }
  }
  const { lines } = emitProgram({ machine, setup: { wcs: makeWcs(), operations: [operation('Adaptive', 1, 6, 10), operation('Drill', 2, 5, 40)] } }, GRBL_CONFIG)
  return lines.join('\n')
}

async function settle(ms = 10): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

/** Load -> Open file..., through the rendered Program panel (the operator's file door). */
async function openFile(name: string, text: string): Promise<void> {
  cleanup()
  render(createElement(ProgramPanel))
  act(() => { fireEvent.click(screen.getByTestId('control-load-menu')) })
  act(() => { fireEvent.click(screen.getByTestId('control-open-file')) })
  const input = screen.getByTestId('control-file-input') as HTMLInputElement
  const file = new File([text], name, { type: 'text/plain' })
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } })
    await Promise.resolve()
    await Promise.resolve()
  })
  await settle(50)
}

let originalProject: Project
let originalLibrary: MachineConfig[]

beforeEach(async () => {
  vi.useFakeTimers()
  originalProject = useCamStore.getState().project
  originalLibrary = useCamStore.getState().machineLibrary
  useCamStore.getState().newProject()
  useMachineControl.getState().setProgram(null, null, [], null)
  useMachineControl.setState({ consoleLines: [], singleBlock: false })
  useMachineToolTable.setState({ byMachine: {} })
  const machine = controlMachine(useCamStore.getState())
  useCamStore.getState().setProjectMachine({ ...machine, id: `m3b13-r3-${crypto.randomUUID()}`, toolTable: undefined })
  const pending = connectMachine('simulator')
  await vi.advanceTimersByTimeAsync(300)
  await pending
  session.__resetEstopInterlockForTest()
})

afterEach(async () => {
  cleanup()
  if (getMachineController().connectionPhase() !== 'disconnected') {
    const pending = disconnectMachine()
    await vi.advanceTimersByTimeAsync(300)
    await pending
  }
  useCamStore.setState({ project: originalProject, machineLibrary: originalLibrary })
  useMachineControl.setState({ consoleLines: [], singleBlock: false })
  vi.useRealTimers()
})

describe('M3 B13 round 3: Control learns every tool a GRBL program calls', () => {
  it('the GRBL post writes T2 only as a change-tool comment and an M0 (the case under test)', () => {
    const text = twoToolGrblProgram()
    expect(text).toContain('( change tool to T2 )')
    expect(text).not.toMatch(/^T2\b/m)
  })

  it('reads T1 and T2 from the posted program', () => {
    expect(programToolCalls(twoToolGrblProgram()).map((call) => call.tool)).toEqual([1, 2])
  })

  it('a change-tool comment names a tool; a header or other comment naming a T number does not', () => {
    const text = ['(T7 D=2 - header only)', 'G21', 'T1', 'G0 X0', '( note: T9 is the spare )', 'M5', '( change tool to T3 )', 'M0', 'G0 X5'].join('\n')
    expect(programToolCalls(text).map((call) => call.tool)).toEqual([1, 3])
  })

  it('a change comment naming two tools calls the one it changes to', () => {
    const text = ['G21', 'T1', 'G0 X0', '( tool change from T1 to T4 )', 'M0', 'G0 X5'].join('\n')
    expect(programToolCalls(text).map((call) => call.tool)).toEqual([1, 4])
  })

  it('loading the program puts T1 and T2 in the tool table and says both on the console', async () => {
    await openFile(NAME, twoToolGrblProgram())
    expect(controlMachine(useCamStore.getState()).toolTable?.tools.map((t) => t.tool)).toEqual([1, 2])
    const said = useMachineControl.getState().consoleLines.map((line) => line.text).filter((text) => text.includes('tool table'))
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('T1')
    expect(said[0]).toContain('T2')
  })

  it('the Tool card lists T1 and T2 as used, and the Tools tab has a row for each', async () => {
    await openFile(NAME, twoToolGrblProgram())
    cleanup()
    render(createElement(ToolGlance, { onChangeTool: () => {} }))
    // Owner 11-18: the Tool card lists the program's tools, one row each
    const used = screen.getByTestId('control-tool-glance').textContent ?? ''
    expect(used).toContain('T1')
    expect(used).toContain('T2')
    cleanup()
    render(createElement(ToolsProbePanel))
    expect(screen.queryByTestId('control-tool-row-1')).not.toBeNull()
    expect(screen.queryByTestId('control-tool-row-2')).not.toBeNull()
  })
})
