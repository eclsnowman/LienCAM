// @vitest-environment jsdom
//
// Architect 11-18 (found in #1306): MDI "T6 M6" fits T6 in the app (the M6
// routine sets the tool in the spindle), but the controller was never sent the
// T word, so its next parser report says T0 - and the store took it silently:
// Position read T0 with T6 in the spindle.
//
// Rule: the tool in the spindle the app set (M6 routine, tool-change card,
// M61) is the authority. A different controller-reported T never silently
// replaces it: the app keeps its tool and the console says so once.
// UCCNC (bridge) reports no tool at all, and LinuxCNC changes tool_in_spindle
// only through its own M6/M61, so this is the GRBL-dialect $G T word (and the
// desk simulator, which answers the same report).
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} satisfies Storage })

const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')
const {
  __resetEstopInterlockForTest, connectMachine, disconnectMachine, getMachineController, sendMdiLine,
} = await import('../../lib/machine/machineSession')

const toolRows = () => useMachineControl.getState().consoleLines.filter((l) => /controller reports T/.test(l.text))
const consoleText = () => useMachineControl.getState().consoleLines.map((l) => `${l.severity}: ${l.text}`).join('\n')

async function settle(ms = 500) { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }

describe('the app\'s tool in the spindle outranks a different controller-reported T', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    mem.clear()
    useCamStore.getState().newProject()
    const pending = connectMachine('simulator', 115200)
    await vi.advanceTimersByTimeAsync(300)
    await pending
    __resetEstopInterlockForTest()
    getMachineController().home()
    await settle(3000)
    useMachineControl.setState({ consoleLines: [] })
  })

  afterEach(async () => {
    if (getMachineController().connectionPhase() !== 'disconnected') {
      const pending = disconnectMachine()
      await vi.advanceTimersByTimeAsync(300)
      await pending
    }
    vi.useRealTimers()
  })

  it('MDI T6 M6, then the controller reports T0: T6 stays, one console line names the mismatch', async () => {
    expect(sendMdiLine('T6 M6'), consoleText()).toBe(true)
    await settle()
    expect(useMachineControl.getState().activeTool, consoleText()).toBe(6)
    // The controller's own parser report: it was never sent T6.
    act(() => { getMachineController().refreshState() })
    await settle()
    expect(useMachineControl.getState().activeTool, consoleText()).toBe(6)
    expect(toolRows().map((l) => [l.severity, l.text])).toEqual([
      ['warn', 'The controller reports T0; T6 stays the tool in the spindle, as fitted here.'],
    ])
    // The same report again says nothing new.
    act(() => { getMachineController().refreshState() })
    await settle()
    expect(toolRows()).toHaveLength(1)
    expect(useMachineControl.getState().activeTool).toBe(6)
  })

  it('no tool set here yet: the controller\'s report is taken as before (WO-2878), with no line', async () => {
    useMachineControl.setState({ activeTool: null })
    act(() => { getMachineController().refreshState() })
    await settle()
    expect(useMachineControl.getState().activeTool).toBe(0)
    expect(toolRows()).toEqual([])
  })
})
