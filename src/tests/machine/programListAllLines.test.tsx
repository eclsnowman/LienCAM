// @vitest-environment jsdom
// Owner, 2026-11-07: loaded files must be browsable beyond line 160.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react'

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

const { useMachineControl } = await import('../../store/machineControlStore')
const { ProgramPanel } = await import('../../components/machine/ProgramPanel')
const ROW_H = 18
const VIEW_H = 306
const TOTAL = 20_000
const PROGRAM = Array.from({ length: TOTAL }, (_, i) => `G1 X${i % 50} F300`).join('\n')

beforeAll(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { height: this.classList.contains('gcode-line') ? ROW_H : VIEW_H } as DOMRect
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW_H)
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return Array.from(this.children).reduce((height, child) => height +
      ((child as HTMLElement).classList.contains('gcode-line') ? ROW_H : parseFloat((child as HTMLElement).style.height) || 0), 0)
  })
})
afterAll(() => vi.restoreAllMocks())
beforeEach(() => {
  useMachineControl.setState((s) => ({ programText: PROGRAM, job: {
    ...s.job, phase: 'ready', name: '20000-lines.nc', totalLines: TOTAL,
    sentLines: 0, ackedLines: 0, ackedSourceLine: 0, sentSourceLine: 0,
    startedAt: null, pausedAt: null, error: null, toolChanges: [],
  } }))
})
afterEach(cleanup)

function list() { return screen.getByTestId('control-gcode-list') }
function scrollToLine(line: number) {
  list().scrollTop = Math.min((line - 1) * ROW_H, TOTAL * ROW_H - VIEW_H)
  fireEvent.scroll(list())
}

describe('all program lines are reachable with bounded DOM rows', () => {
  it('represents the full file height and renders line 20000 at the bottom', () => {
    render(<ProgramPanel />)
    expect(list().scrollHeight).toBe(TOTAL * ROW_H)
    scrollToLine(TOTAL)
    expect(screen.getByTestId('control-gcode-line-20000')).toBeTruthy()
    expect(list().querySelectorAll('.gcode-line').length).toBeLessThan(200)
    expect(screen.queryByTestId('control-gcode-line-1')).toBeNull()
    scrollToLine(1)
    expect(screen.getByTestId('control-gcode-line-1')).toBeTruthy()
  })
  it('Run from here on line 15000 sets From line to 15000', () => {
    render(<ProgramPanel />)
    scrollToLine(15000)
    fireEvent.mouseEnter(screen.getByTestId('control-gcode-line-15000'))
    fireEvent.click(screen.getByTestId('control-runfrom-here-15000'))
    expect((screen.getByTestId('control-runfrom-input') as HTMLInputElement).value).toBe('15000')
  })
  it('operator browsing keeps its rendered window when distant running acks arrive', async () => {
    render(<ProgramPanel />)
    // Owner 2026-11-17: follow work yields one frame to the DRO; browsing
    // must still win when that queued work gets its turn.
    await act(async () => {
      useMachineControl.setState((s) => ({ job: {
        ...s.job, phase: 'streaming', ackedSourceLine: 1000, ackedLines: 1000,
      } }))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    })
    expect(screen.getByTestId('control-gcode-line-1000').classList.contains('gcode-line-hl')).toBe(true)
    scrollToLine(15000)
    const top = list().scrollTop
    await act(async () => {
      useMachineControl.setState((s) => ({ job: {
        ...s.job, ackedSourceLine: 1001, ackedLines: 1001,
      } }))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    })
    expect(list().scrollTop).toBe(top)
    expect(screen.getByTestId('control-gcode-line-15000')).toBeTruthy()
    expect(screen.queryByTestId('control-gcode-line-1001')).toBeNull()
  })
  it('typing From line 12000 scrolls that row into the viewport', () => {
    render(<ProgramPanel />)
    fireEvent.change(screen.getByTestId('control-runfrom-input'), { target: { value: '12000' } })
    expect(screen.getByTestId('control-gcode-line-12000')).toBeTruthy()
    const top = (12000 - 1) * ROW_H
    expect(list().scrollTop).toBeGreaterThanOrEqual(top + ROW_H - VIEW_H)
    expect(list().scrollTop).toBeLessThanOrEqual(top)
  })
})
