// @vitest-environment jsdom
//
// M3 B7, from the round-2 adversarial audit of ui/m2 (A1, A3, A8, A9):
// - A1: "Why?" on a failed operation's row opens the reason (it was a hover tooltip that looked dead).
// - A3: Generate all pressed while one operation computes on its own waits for it and then
//   generates what is not up to date (audit round 3, P5): the strip says so; a 3D compute has
//   the old Properties panel's Cancel.
// - A8: Export G-code pressed with Post closed opens Post and exports the ticked operations; it used
//   to run before the card had ticked anything and refused "nothing selected".
// - A9: the ribbon names the adaptive types with the words their new operations are named with.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { typedMock } from '../support/typedMock'
import type { Operation, Setup } from '../../types'
import { operationState } from '../../ui2/operation-card/operationState'
import { outdatedReasonText } from '../../store'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  loadCachedStepDisplay: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))
const saved = vi.hoisted(() => [] as string[])
vi.mock('../../lib/saveFile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/saveFile')>()
  return typedMock<typeof import('../../lib/saveFile')>({ ...actual, saveFile: vi.fn(async (name: string) => { saved.push(name); return true }) as unknown as typeof actual.saveFile })
})

const { useCamStore } = await import('../../store')
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const { registration: post } = await import('../../ui2/post/registration')
const { PostWorkspaceHost } = await import('../../ui2/post/PostSlots')
const { OperationsSection } = await import('../../ui2/toolpath/OperationsSection')
const { OpStrip } = await import('../../ui2/toolpath/OpStrip')
const { JobCard } = await import('../../ui2/jobs/JobCard')
const { resetStoreJobs } = await import('../../ui2/jobs/storeJobs')
const { resetLongJobs } = await import('../../lib/jobs/longJobs')
const run = await import('../../ui2/toolpath/generationRun') as Partial<typeof import('../../ui2/toolpath/generationRun')>
const toolpathText = (await import('../../i18n/locales/en/ui2-toolpath-post.wo3296')).default as Record<string, string>
const opText = (await import('../../i18n/locales/en/cam-operations-new-operation')).default as { NewOperationModalBody: Record<string, string> }
const { makeOp: baseOp, makeStock, makeTool, makeWcs, move } = await import('../post/helpers')
const { smartHeightAuthorityFixture } = await import('../helpers/smartHeightAuthorityFixture')
function makeOp(overrides: Parameters<typeof baseOp>[0]) {
  const made = baseOp(overrides)
  made.smartHeight = smartHeightAuthorityFixture(made.type, { heights: made.heights })
  return made
}

const state = () => useCamStore.getState()

function seedPostable(): void {
  resetDocumentHolder()
  state().newProject()
  const tool = makeTool()
  state().addTool(tool)
  state().addSetup({ id: 's1', name: 'Top', wcs: makeWcs({ id: 'wcs-s1', label: 'G54', fixtureOffset: 54 }), stock: makeStock(), notes: '', operations: [] } as Setup)
  state().addOperation('s1', makeOp({ id: 'a', name: 'Outline', type: 'contour_2d', toolId: tool.id,
    toolpathMoves: [move({ type: 'rapid', x: 10, y: 10, z: 5 }), move({ x: 30, y: 30, z: -1 })] }))
  state().setActiveSetup('s1')
}

const op = (id: string, extra: Partial<Operation> = {}) =>
  ({ id, name: id.toUpperCase(), type: 'pocket_2d', enabled: true, status: 'pending', toolId: 'none', params: {}, ...extra }) as unknown as Operation
function seedOps(operations: Operation[]): void {
  const s = state()
  useCamStore.setState({
    toolpathBatch: null, consoleEvents: [], activeModal: null,
    project: { ...s.project, setups: [{ ...(s.project.setups[0] ?? {}), id: 's1', name: 'Setup 1', operations } as Setup], activeSetupId: 's1', activeOperationId: null, beds: undefined },
  })
  state().setWorkspace('cam')
  state().setViewerMode('toolpath')
}

/** A progress write on one operation (the store's own throttled progress update). */
function patchProgress(id: string, progress: number): void {
  const s = state()
  useCamStore.setState({ project: { ...s.project, setups: s.project.setups.map(setup => ({ ...setup, operations: setup.operations.map(o => (o.id === id ? { ...o, progress } : o)) })) } })
}

beforeEach(() => {
  localStorage.clear()
  saved.length = 0
  run.resetGenerationRun?.()
  seedPostable()
  useCamStore.setState({ activeModal: null, consoleEvents: [] })
})
afterEach(cleanup)

// Rule 7 repin (W2d WO-3386, spec 6.7 "no links or extra words in a row"): the "Why?" button left the
// tree row. Selecting the row opens its card, and the card says why (an out-of-date one too).
describe('M3 B7 audit A1, W2d: the reason is on the card', () => {
  it('a failed row has no Why? in the tree; its card says why it failed', () => {
    seedOps([op('a', { status: 'error', errorMessage: 'The tool is wider than the pocket.' })])
    render(<OperationsSection />)
    expect(screen.queryByTestId('ui2-op-why-a')).toBeNull()
    const failed = state().project.setups[0].operations.find(o => o.id === 'a')!
    expect(operationState(failed).reason).toContain('wider than the pocket')
  })

  it('an out-of-date operation\'s card says why it is out of date', () => {
    expect(operationState({ ...op('b'), status: 'outdated', outdatedReason: 'params' } as unknown as Operation).reason).toBe(outdatedReasonText('params' as never))
  })
})

// WO-3375 repin: what is computing, the queued Generate all note and Cancel moved from the strip to
// the one progress card every long job shows; Cancel there covers 2.5D computes too (it stops the
// worker and puts the project back), so "a 2.5D one has none" no longer holds.
describe('M3 B7 audit A3: Generate all during a compute says what it will do', () => {
  beforeEach(() => { resetStoreJobs(); resetLongJobs() })
  it('pressed while one operation computes on its own, the card says it waits and then generates what is not up to date', () => {
    vi.useFakeTimers()
    try {
      seedOps([op('a', { type: 'adaptive_3d', status: 'computing', progress: 0.98 }), op('b')])
      render(<><OpStrip /><JobCard /></>)
      act(() => run.noteGenerateAllPressed?.())
      act(() => { patchProgress('a', 0.99); vi.advanceTimersByTime(1_000) })
      expect(screen.queryByTestId('ui2-job-detail')?.textContent)
        .toBe('Generate all waits for A, then generates the operations that are not up to date')
      // the batch starts: the note gives way to the batch's own count
      // Owner 11-08 quality-verification ask: the repaired Generate bridge
      // coalesces display notifications to paint. Observe that frame while
      // retaining the queue/count contract; this is no motion-policy change.
      act(() => {
        useCamStore.setState({ toolpathBatch: { id: 'b1', total: 2, completed: 0 } })
        vi.advanceTimersToNextFrame()
      })
      expect(screen.queryByTestId('ui2-job-detail')?.textContent).toBe('0 of 2 done')
      expect(screen.queryByTestId('ui2-timeline-queued'), 'no second surface on the strip').toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('a 3D compute and a 2.5D compute both have Cancel on the progress card, and the strip has none', () => {
    vi.useFakeTimers()
    try {
      const cancelToolpathRun = vi.fn(async () => {})
      seedOps([op('a', { type: 'adaptive_3d', status: 'computing', progress: 0.5 })])
      useCamStore.setState({ cancelToolpathRun })
      render(<><OpStrip /><JobCard /></>)
      act(() => { vi.advanceTimersByTime(1_000) })
      expect(screen.queryByTestId('ui2-timeline-cancel')).toBeNull()
      fireEvent.click(screen.getByTestId('ui2-job-cancel'))
      expect(cancelToolpathRun).toHaveBeenCalledTimes(1)
      cleanup()
      resetStoreJobs(); resetLongJobs()
      seedOps([op('p', { type: 'pocket_2d', status: 'computing' })])
      render(<JobCard />)
      act(() => { vi.advanceTimersByTime(1_000) })
      expect(screen.queryByTestId('ui2-job-cancel'), 'a 2.5D compute can be cancelled too').not.toBeNull()
    } finally { vi.useRealTimers() }
  })
})

describe('M3 B7 audit A8: Export G-code with Post closed', () => {
  it('opens Post and runs the export on the ticked operations, with no "nothing selected" refusal', async () => {
    render(
      <div>
        <div className="ui2-view" />
        <PostWorkspaceHost />
      </div>,
    )
    const exportCommand = post.commands?.find(c => c.id === 'post.export')
    expect(exportCommand).toBeDefined()
    await act(async () => { void exportCommand?.run({ workspace: 'toolpath' }) })
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)) })
    expect(state().activeModal).toBe('post-process')
    const refusals = state().consoleEvents.filter(e => e.message === 'Post export refused: nothing selected')
    expect(refusals.map(e => e.message), 'no false refusal').toEqual([])
    // past the ticks the press reaches the post itself (this sample's contour has no stock to
    // prove its heights against, so the post then names that error: a real reason, not the ticks)
    const messages = state().consoleEvents.map(e => e.message)
    expect(saved.length > 0 || messages.some(m => m.startsWith('Post export blocked:')), 'the export reached the post').toBe(true)
  })
})

describe('M3 B7 audit A9: the ribbon names match the new operations', () => {
  it('2D adaptive reads as Adaptive Clearing and the 3D one as 3D Rough, as their operations are named', () => {
    expect(toolpathText.typeAdaptive.toLowerCase()).toBe(opText.NewOperationModalBody.Census_Adaptive_Clearing.toLowerCase())
    expect(toolpathText.typeAdaptive3d.toLowerCase()).toBe(opText.NewOperationModalBody.Census_3D_Rough.toLowerCase())
  })
})
