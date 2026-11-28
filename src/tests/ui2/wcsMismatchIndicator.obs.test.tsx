// @vitest-environment jsdom
//
// Architect 11-18 (owner: no prose under rows, "Kill that with Fire"): the yellow
// note under the left column ("This program cuts in G54; G57 is active now.")
// took ~75 px. It becomes an indicator: the program's work-offset button wears
// an amber mark, its tooltip carries the sentence, and Cycle Start writes the
// sentence to the console once. Nothing blocks the run (the program runs as
// written).
import { act, cleanup, render } from '@testing-library/react'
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
const { useUiPrefs } = await import('../../store/uiPrefs')
const { OffsetsPanel } = await import('../../components/machine/OffsetsPanel')
const {
  __resetEstopInterlockForTest, connectMachine, disconnectMachine, getMachineController, loadGcodeTextToolpathProgram, sendMdiLine,
} = await import('../../lib/machine/machineSession')
const { executeOperatorCycleStart } = await import('../../lib/machine/operatorTransport')

const SAID = 'This program cuts in G54; G57 is active now.'
const PROGRAM = 'G21 G90 G54\nG0 X0 Y0 Z5\nG1 Z-1 F300\nG1 X10 F600\nG0 Z5\nM30\n'
const WORDS = { active: 'Active', all: 'All 6', fold: 'Fold', open: 'Open' }
const panel = () => <OffsetsPanel ui2={{ folded: false, onFold() {}, words: WORDS }} />
const consoleRows = () => useMachineControl.getState().consoleLines.filter((l) => l.text === SAID)

describe('the program\'s work offset: an amber mark on its button, the sentence in its tooltip', () => {
  beforeEach(() => {
    mem.clear()
    useUiPrefs.setState({ machineOffsetsCollapsed: true })
    useMachineControl.setState({
      connectionPhase: 'connected', machineState: 'idle', activeWcs: 'G57',
      offsets: { G54: [10, 20, 30], G57: [1, 2, 3] }, programText: PROGRAM, consoleLines: [],
    })
  })
  afterEach(() => cleanup())

  it('G54 program, G57 active: both rows shown, G54\'s button marked, its tooltip the sentence', () => {
    render(panel())
    const label = (wcs: string) => document.querySelector<HTMLElement>(`.control-offsets-label[data-wcs="${wcs}"]`)
    const g54 = label('G54')!
    expect(g54).not.toBeNull()
    expect(g54.className).toContain('control-wcs-program-elsewhere')
    expect(g54.getAttribute('data-tooltip')).toBe(SAID)
    const g57 = label('G57')!
    expect(g57).not.toBeNull()
    expect(g57.className).not.toContain('control-wcs-program-elsewhere')
    // No prose: the indicator has no text of its own.
    expect(g54.textContent).toBe('G54')
  })

  it('they agree, or the program names no offset: no mark, no extra row', () => {
    useMachineControl.setState({ activeWcs: 'G54' })
    const { unmount } = render(panel())
    expect(document.querySelector('.control-wcs-program-elsewhere')).toBeNull()
    expect(document.querySelector('.control-offsets-label[data-wcs="G57"]')).toBeNull()
    unmount()
    useMachineControl.setState({ activeWcs: 'G57', programText: 'G0 X0 Y0\nM30\n' })
    render(panel())
    expect(document.querySelector('.control-wcs-program-elsewhere')).toBeNull()
    expect(document.querySelector('.control-offsets-label[data-wcs="G54"]')).toBeNull()
  })
})

describe('Cycle Start with another work offset active: one console line, the run goes ahead', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    mem.clear()
    useCamStore.getState().newProject()
    const pending = connectMachine('simulator', 115200)
    await vi.advanceTimersByTimeAsync(300)
    await pending
    __resetEstopInterlockForTest()
    getMachineController().home()
    await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
  })
  afterEach(async () => {
    if (getMachineController().connectionPhase() !== 'disconnected') {
      const pending = disconnectMachine()
      await vi.advanceTimersByTimeAsync(300)
      await pending
    }
    vi.useRealTimers()
  })

  it('G54 program, G57 active: Cycle Start says so once and starts', async () => {
    for (const line of ['G10 L2 P1 X-300 Y-300 Z-30', 'G10 L2 P4 X-200 Y-200 Z-30', 'G57']) {
      sendMdiLine(line)
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    }
    expect(useMachineControl.getState().activeWcs).toBe('G57')
    await act(async () => {
      loadGcodeTextToolpathProgram('g54.nc', PROGRAM, { publishListing: true })
      await vi.advanceTimersByTimeAsync(500)
    })
    // The simulator's load reports the file's G54; the bridge's (owner's board) leaves G57 active.
    // Model the board's report: G57 is what the controller says is active at Cycle Start.
    useMachineControl.setState({ consoleLines: [], activeWcs: 'G57' })
    let started = false
    await act(async () => { started = await executeOperatorCycleStart(); await vi.advanceTimersByTimeAsync(200) })
    expect(started, useMachineControl.getState().consoleLines.map((l) => l.text).join('\n')).toBe(true)
    expect(consoleRows().map((l) => l.severity)).toEqual(['warn'])
  })

  it('they agree: no line', async () => {
    for (const line of ['G10 L2 P1 X-300 Y-300 Z-30', 'G54']) {
      sendMdiLine(line)
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
    }
    await act(async () => {
      loadGcodeTextToolpathProgram('g54.nc', PROGRAM, { publishListing: true })
      await vi.advanceTimersByTimeAsync(500)
    })
    useMachineControl.setState({ consoleLines: [] })
    await act(async () => { await executeOperatorCycleStart(); await vi.advanceTimersByTimeAsync(200) })
    expect(useMachineControl.getState().consoleLines.filter((l) => /This program cuts in/.test(l.text))).toEqual([])
  })
})
