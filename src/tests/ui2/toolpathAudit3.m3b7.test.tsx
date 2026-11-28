// @vitest-environment jsdom
//
// M3 B7, from the round-3 adversarial audit of ui/m2 (P5): after a new Drill computed, the status
// pill stayed on "Computing... (3 operations)" with nothing computing (the line written when a
// compute starts, counting every operation, was never followed when the compute ended with
// operations out of date). It now counts the operations computing and says "Compute pending" when
// the compute ends that way. Generate all pressed during a compute says it then generates the
// operations not up to date (it no longer regenerates every operation).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { Operation, Setup } from '../../types'

const { useCamStore } = await import('../../store')
const { useStatusTransitions } = await import('../../ui2/home/statusLine')
const { OpStrip } = await import('../../ui2/toolpath/OpStrip')
const run = await import('../../ui2/toolpath/generationRun')
const { JobCard } = await import('../../ui2/jobs/JobCard')
const { resetStoreJobs } = await import('../../ui2/jobs/storeJobs')
const { resetLongJobs } = await import('../../lib/jobs/longJobs')

const state = () => useCamStore.getState()
const op = (id: string, extra: Partial<Operation> = {}) =>
  ({ id, name: id.toUpperCase(), type: 'pocket_2d', enabled: true, status: 'ready', toolId: 'none', params: {}, ...extra }) as unknown as Operation
function seedOps(operations: Operation[]): void {
  const s = state()
  useCamStore.setState({
    toolpathBatch: null, consoleEvents: [], activeModal: null,
    project: { ...s.project, setups: [{ ...(s.project.setups[0] ?? {}), id: 's1', name: 'Setup 1', operations } as Setup], activeSetupId: 's1', activeOperationId: null, beds: undefined },
  })
  state().setWorkspace('cam')
  state().setViewerMode('toolpath')
}
function patchOps(patch: Record<string, Partial<Operation>>): void {
  const s = state()
  useCamStore.setState({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: x.operations.map(o => ({ ...o, ...(patch[o.id] ?? {}) })) })) } })
}
const lastLine = () => state().consoleEvents.at(-1)?.message

function Transitions(): null {
  useStatusTransitions()
  return null
}

beforeEach(() => { run.resetGenerationRun() })
afterEach(cleanup)

describe('M3 B7 audit P5: the status pill follows a compute to its end', () => {
  it('counts the operations computing, not every operation', () => {
    seedOps([op('a'), op('b'), op('c', { status: 'pending' })])
    render(<Transitions />)
    act(() => patchOps({ c: { status: 'computing' } }))
    expect(lastLine(), 'one operation computes, not three').toBe('Computing... (1 operation)')
  })

  it('says "Compute pending" when the compute ends with operations out of date', () => {
    seedOps([op('a'), op('b'), op('c', { status: 'pending' })])
    render(<Transitions />)
    act(() => patchOps({ c: { status: 'computing' } }))
    expect(lastLine()).toMatch(/^Computing\.\.\. /)
    act(() => patchOps({ b: { status: 'outdated' }, c: { status: 'outdated' } }))
    expect(lastLine(), 'the "Computing..." line is followed').toBe('Compute pending')
  })

  it('a batch counts its operations', () => {
    seedOps([op('a', { status: 'outdated' }), op('b', { status: 'outdated' }), op('c')])
    render(<Transitions />)
    act(() => {
      useCamStore.setState({ toolpathBatch: { id: 'b1', total: 2, completed: 0 } })
      patchOps({ a: { status: 'computing' } })
    })
    expect(lastLine()).toBe('Computing... (2 operations)')
  })
})

// WO-3375 repin: the note is on the one progress card now (the strip shows no second progress)
describe('M3 B7 audit P5: Generate all during a compute', () => {
  it('says it waits, then generates the operations that are not up to date', () => {
    vi.useFakeTimers()
    try {
      resetStoreJobs(); resetLongJobs()
      seedOps([op('a', { type: 'adaptive_3d', status: 'computing', progress: 0.5 }), op('b', { status: 'outdated' })])
      render(<><OpStrip /><JobCard /></>)
      act(() => run.noteGenerateAllPressed())
      act(() => { patchOps({ a: { progress: 0.6 } }); vi.advanceTimersByTime(1_000) })
      expect(screen.queryByTestId('ui2-job-detail')?.textContent)
        .toBe('Generate all waits for A, then generates the operations that are not up to date')
    } finally { vi.useRealTimers() }
  })
})
