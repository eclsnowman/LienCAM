// @vitest-environment jsdom
// Owner 2026-11-08 usage sweep C9/C10/C11/C13: current result and clock drive all summaries.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { browserFrame } from '../../ui2/browser/frameState'
import { OperationsSection } from '../../ui2/toolpath/OperationsSection'
import { OpStrip } from '../../ui2/toolpath/OpStrip'
import { ConsolePill } from '../../ui2/home/ConsolePill'
import { ConsoleLog } from '../../ui2/home/ConsoleLog'
import { statusState } from '../../ui2/home/statusLine'
import { PlaybackStrip } from '../../ui2/simulate/PlaybackStrip'
import { Ribbon } from '../../ui2/shell/RibbonBand'
import { resultsSummary } from '../../ui2/simulate/SimulationCard'
import { publishSimActions, publishSimState, resetSimController } from '../../components/simulation/simController'
import { makeOp, makeWcs, makeMachine, makeStock, makeTool } from '../post/helpers'

function seed(partial = true) {
  const tool = makeTool()
  const op = makeOp({ id: 'partial-op', name: 'Parallel', toolId: tool.id, status: 'ready',
    reachShortfall: partial ? { reachedZ: -0.955, askedZ: -1, uncutMm: 11 } : undefined })
  useCamStore.setState(s => ({ project: { ...s.project, machine: makeMachine(), geometry: [], beds: [],
    setups: [{ id: 's1', name: 'Setup 1', wcs: makeWcs(), stock: makeStock(), notes: '', operations: [op] }],
    activeSetupId: 's1', activeOperationId: op.id }, toolLibrary: [tool], consoleEvents: [], consoleReadThroughId: 0 }))
  return op
}

beforeEach(() => { localStorage.clear(); useCamStore.getState().newProject(); browserFrame.reset(); resetSimController() })
afterEach(() => { cleanup(); resetSimController() })

describe('partial generation stays visible', () => {
  it('shows amber in the tree, job count and current status even after playback finishes', () => {
    const op = seed()
    render(<><OperationsSection /><OpStrip /><ConsolePill /></>)
    // Open the setup if the shared browser frame starts folded.
    for (const button of [...document.querySelectorAll<HTMLButtonElement>('.kit-browserrow-toggle[aria-expanded="false"]')]) fireEvent.click(button)
    const row = screen.getByTestId(`ui2-op-${op.id}`)
    expect(row.getAttribute('data-status')).toBe('warn')
    expect(screen.getByTestId('ui2-opstrip-sum').textContent).toContain('1 partial')
    expect(screen.getByTestId('ui2-opstrip-sum').getAttribute('data-all')).toBe('false')
    expect(statusState(useCamStore.getState().project)).toBe('partial')
    expect(screen.getByTestId('ui2-console-pill').getAttribute('data-severity')).toBe('warning')
    act(() => {
      useCamStore.getState().setViewerMode('simulation')
      publishSimState({ idle: false, totalMs: 100, positionMs: 100, ops: [{ id: op.id, name: op.name, startMs: 0, endMs: 100 }] })
    })
    expect(row.getAttribute('data-status')).toBe('warn')
  })

  it('ignores suppressed partials and clears the summary after a complete regeneration', () => {
    const op = seed()
    act(() => useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(setup => ({ ...setup,
      operations: setup.operations.map(o => ({ ...o, enabled: false })) })) } })))
    expect(statusState(useCamStore.getState().project)).toBe('ready')
    act(() => useCamStore.getState().updateOperation('s1', op.id, { enabled: true, status: 'ready', reachShortfall: undefined }))
    expect(statusState(useCamStore.getState().project)).toBe('ready')
  })
})

describe('resolved operation failures become console history', () => {
  it('stops displaying an old compute error once the same operation is ready, retaining history', () => {
    const op = seed(false)
    act(() => useCamStore.getState().updateOperation('s1', op.id, { status: 'error', errorMessage: 'Old M4 failure' }))
    render(<ConsolePill />)
    expect(screen.getByTestId('ui2-console-pill').textContent).toContain('Old M4 failure')
    act(() => useCamStore.getState().updateOperation('s1', op.id, { status: 'ready', errorMessage: undefined }))
    expect(screen.getByTestId('ui2-console-pill').textContent).not.toContain('Old M4 failure')
    expect(useCamStore.getState().consoleEvents.some(e => e.message === 'Old M4 failure')).toBe(true)
    render(<ConsoleLog />)
    expect(screen.getByTestId('ui2-console-timeline').textContent).toContain('Old M4 failure')
  })
})

describe('playback controls share state and selected scope', () => {
  it('shows Pause while running and direct speed choices in the sole playback strip', () => {
    seed(false)
    const setSpeedIdx = vi.fn((speedIdx: number) => publishSimState({ speedIdx }))
    const play = vi.fn(() => publishSimState({ playing: true }))
    const pause = vi.fn(() => publishSimState({ playing: false }))
    publishSimActions({ play, pause, rewind: vi.fn(), skipEnd: vi.fn(), seek: vi.fn(), setSpeedIdx,
      setTrailMode: vi.fn(), setTrailSeconds: vi.fn(), setStockSim: vi.fn() })
    publishSimState({ idle: false, totalMs: 1000 })
    render(<><Ribbon active="simulate" captions /><PlaybackStrip /></>)
    // Owner 2026-11-10: the strip is the one home for playback and speed.
    expect(screen.queryByTestId('ui2-group-sim-playback')).toBeNull()
    expect(screen.queryByTestId('sim-ribbon-speed')).toBeNull()
    fireEvent.click(screen.getByTestId('sim-strip-play'))
    expect(play).toHaveBeenCalledOnce()
    expect(screen.getByTestId('sim-strip-play').getAttribute('aria-label')).toBe('Pause')
    const strip = within(screen.getByTestId('sim-strip-speed')).getByRole('combobox') as HTMLSelectElement
    fireEvent.change(strip, { target: { value: '6' } })
    expect(strip.value).toBe('6')
    fireEvent.change(strip, { target: { value: '0' } })
    expect(strip.value).toBe('0')
    fireEvent.click(screen.getByTestId('sim-strip-play'))
    expect(pause).toHaveBeenCalledOnce()
    expect(screen.getByTestId('sim-strip-play').getAttribute('aria-label')).toBe('Play')
  })

  it.each(['operation', 'setup', 'job'] as const)('names completed %s scope without claiming a larger program', scope => {
    const t = (key: string) => key
    expect(resultsSummary({ idle: false, totalMs: 100, positionMs: 100 }, t, scope)).toBe(
      scope === 'operation' ? 'sumDoneOperation' : scope === 'setup' ? 'sumDoneSetup' : 'sumDoneJob')
    expect(resultsSummary({ idle: false, totalMs: 100, positionMs: 50 }, t, scope)).toBe('sumSoFar')
    expect(resultsSummary({ idle: true, totalMs: 0, positionMs: 0 }, t, scope)).toBe('')
  })
})
