// @vitest-environment jsdom
//
// WO-3375: every long job shows one progress card with a Cancel that leaves the project as it was.
// Through the production entries: File Open (loadProjectFromFile) of the shipped Full Suite sample
// (its Setup 1 is the NEMA17 plate), the
// store's own Generate (computeOperationToolpath) and Generate all (computeAllToolpaths) on its 2D
// Adaptive Clearing, the store's STEP import (importBrepGeometry), and the New UI's card as the shell
// mounts it. The toolpath worker is held so the job stays running until Cancel is pressed.
import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
  removeItem: (key: string) => memory.delete(key), clear: () => memory.clear(),
} })

const removed = vi.hoisted(() => [] as string[])
vi.mock('../../lib/stepCache', async (importOriginal) => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/stepCache')>({
    ...await importOriginal<typeof import('../../lib/stepCache')>(),
    cacheStep: vi.fn(async () => {}),
    loadCachedStep: vi.fn(async () => null),
    loadCachedStepDisplay: vi.fn(async () => null),
    removeCachedStep: vi.fn(async (id: string) => { removed.push(id) }),
  })
})
// the STEP reader answers when the test says so
const reader = vi.hoisted(() => ({ release: null as null | (() => void), phase: null as null | ((p: string) => void) }))
vi.mock('../../lib/cam/geometry/occt/model/modelClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/cam/geometry/occt/model/modelClient')>()
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/cam/geometry/occt/model/modelClient')>({
    ...actual,
    readStep: vi.fn((_id: string, _bytes: ArrayBuffer, _name: string, onProgress?: (p: string) => void) => new Promise((resolve) => {
      reader.phase = onProgress ?? null
      reader.release = () => resolve({
        mesh: { positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint32Array([0, 1, 2]) },
        faceCount: 1, solidCount: 1, bbox: { min: [0, 0, 0], max: [10, 10, 10] },
      } as unknown as Awaited<ReturnType<typeof actual.readStep>>)
    })) as unknown as typeof actual.readStep,
  })
})

/** A toolpath worker that takes the request and never answers: the job runs until it is cancelled. */
const workers = vi.hoisted(() => ({ made: 0, terminated: 0 }))
class HeldToolpathWorker {
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  constructor() { workers.made++ }
  postMessage(): void { /* held */ }
  terminate(): void { workers.terminated++ }
}

const { useCamStore } = await import('../../store')
const realCompute = useCamStore.getState().computeOperationToolpath
// The card as the shell mounts it. Read through a glob so this file runs (and fails at its
// assertions, not at an import) on a tree that has no card.
const cardModules = import.meta.glob<{ JobCard: ComponentType }>('../../ui2/jobs/JobCard.tsx', { eager: true })
const jobsModules = import.meta.glob<{ resetLongJobs(): void }>('../../lib/jobs/longJobs.ts', { eager: true })
const storeJobsModules = import.meta.glob<{ resetStoreJobs(): void }>('../../ui2/jobs/storeJobs.ts', { eager: true })
const JobCard: ComponentType = Object.values(cardModules)[0]?.JobCard ?? (() => null)
const { resetGenerationRun } = await import('../../ui2/toolpath/generationRun')

const PLATE = readFileSync('Example Projects/Full Suite.camproject', 'utf8')
const saved = JSON.parse(PLATE) as { setups: { id: string; operations: { id: string; name: string }[] }[] }
const SETUP_ID = saved.setups[0].id
const ADAPTIVE_ID = saved.setups[0].operations.find(op => op.name === 'Adaptive Clearing 1')!.id

const state = () => useCamStore.getState()
/** Everything Cancel must leave as it was: the project, byte for byte, and the undo/redo stacks. */
const record = () => {
  const s = state()
  return {
    project: JSON.stringify(s.project),
    stacks: [s.projectHistory, s.projectFuture, s.sketchHistory, s.sketchFuture, s.toolSlicesHistory, s.toolSlicesFuture],
    canUndo: s.canUndo, canRedo: s.canRedo,
  }
}
const computing = () => state().project.setups.flatMap(s => s.operations).filter(op => op.status === 'computing').map(op => op.name)

async function openPlate() {
  const error = console.error
  const errors: unknown[] = []
  console.error = (...args: unknown[]) => { errors.push(args) }
  try { await act(async () => { await state().loadProjectFromFile(PLATE) }) }
  finally { console.error = error }
  if (!state().project.setups.some(s => s.id === SETUP_ID)) throw new Error(`plate did not open: ${JSON.stringify(errors).slice(0, 2000)} ${JSON.stringify(state().projectOpen)} ${JSON.stringify((state() as unknown as {footerNotices?: unknown}).footerNotices ?? null)} ${state().project.setups.map(s => s.id).join(',')} ${JSON.stringify(state().consoleEvents.slice(-3))}`)
}

async function cardShows() {
  await vi.waitFor(() => expect(screen.queryByTestId('ui2-job-card'), 'the progress card shows once the job has run a second').not.toBeNull(),
    { timeout: 4000, interval: 50 })
}

beforeEach(() => {
  vi.stubGlobal('Worker', HeldToolpathWorker)
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  workers.made = 0
  workers.terminated = 0
  removed.length = 0
  reader.release = null
  act(() => useCamStore.setState({ computeOperationToolpath: realCompute, brepImportStatus: null, brepImportError: null }))
  resetGenerationRun()
  for (const m of Object.values(storeJobsModules)) m.resetStoreJobs()
  for (const m of Object.values(jobsModules)) m.resetLongJobs()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('WO-3375: Generate on the NEMA17 plate\'s 2D Adaptive', () => {
  it('shows one progress card, and Cancel stops the worker and leaves the project byte-identical', async () => {
    await openPlate()
    const before = record()
    render(createElement(JobCard))
    let compute!: Promise<void>
    act(() => { compute = state().computeOperationToolpath(SETUP_ID, ADAPTIVE_ID) })
    await vi.waitFor(() => expect(computing()).toEqual(['Adaptive Clearing 1']), { timeout: 20_000, interval: 50 })
    expect(screen.queryByTestId('ui2-job-card'), 'a job under a second shows nothing').toBeNull()
    await cardShows()
    expect(screen.getAllByTestId('ui2-job')).toHaveLength(1)
    expect(screen.getByTestId('ui2-job-label').textContent).toBe('Generating Adaptive Clearing 1')
    expect(screen.getByTestId('ui2-job-elapsed').textContent).toMatch(/^0:0\d$/)

    await act(async () => { fireEvent.click(screen.getByTestId('ui2-job-cancel')); await compute })
    await vi.waitFor(() => expect(screen.queryByTestId('ui2-job-card'), 'the card goes when the job is cancelled').toBeNull(), { timeout: 4000 })
    expect(workers.terminated, 'the worker was stopped').toBe(workers.made)
    expect(computing()).toEqual([])
    const after = record()
    expect(after.project, 'the project is byte-identical to before Generate').toBe(before.project)
    after.stacks.forEach((stack, i) => expect(stack, `undo/redo stack ${i} is as it was`).toBe(before.stacks[i]))
    expect([after.canUndo, after.canRedo]).toEqual([before.canUndo, before.canRedo])
  }, 60_000)

  it('a line drawn while Generate runs survives Cancel, with its undo step, and Undo takes it out', async () => {
    // Cancel rewinds only while nobody pushed an undo step during the run; the operator's edit and
    // both lockstep undo stacks stay (WO-3375 decide-and-log, Architect 11-03)
    await openPlate()
    render(createElement(JobCard))
    let compute!: Promise<void>
    act(() => { compute = state().computeOperationToolpath(SETUP_ID, ADAPTIVE_ID) })
    await vi.waitFor(() => expect(computing()).toEqual(['Adaptive Clearing 1']), { timeout: 20_000, interval: 50 })
    act(() => {
      state().startNewSketch()
      state().addEntity({ id: 'during-run', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 10, y: 0 } } as Parameters<ReturnType<typeof state>['addEntity']>[0])
    })
    const edited = record()
    expect(state().sketchHistory.length, 'the line is one undo step').toBeGreaterThan(0)
    await cardShows()
    await act(async () => { fireEvent.click(screen.getByTestId('ui2-job-cancel')); await compute })
    await vi.waitFor(() => expect(screen.queryByTestId('ui2-job-card')).toBeNull(), { timeout: 4000 })
    expect(workers.terminated, 'the worker was stopped').toBe(workers.made)
    expect(computing()).toEqual([])
    const after = record()
    after.stacks.forEach((stack, i) => expect(stack, `undo/redo stack ${i} is kept`).toBe(edited.stacks[i]))
    expect(state().activeSketch?.entities.some(e => e.id === 'during-run'), 'the line is still in the sketch').toBe(true)
    act(() => { state().undo() })
    expect(state().activeSketch?.entities.some(e => e.id === 'during-run'), 'Undo takes the line back out').toBe(false)
  }, 60_000)

  it('Generate all: Cancel stops the queued operations too, and nothing starts again after it', async () => {
    await openPlate()
    const before = record()
    render(createElement(JobCard))
    let batch!: Promise<void>
    act(() => { batch = state().computeAllToolpaths([SETUP_ID]) })
    await vi.waitFor(() => expect(computing().length).toBeGreaterThan(0), { timeout: 20_000, interval: 50 })
    await cardShows()
    expect(screen.getByTestId('ui2-job-detail').textContent, 'the batch is counted on the card').toMatch(/^0 of \d+ done$/)
    await act(async () => { fireEvent.click(screen.getByTestId('ui2-job-cancel')); await batch })
    await vi.waitFor(() => expect(screen.queryByTestId('ui2-job-card')).toBeNull(), { timeout: 4000 })
    // a follow-up pass or a waiting Generate all would start computing again here
    await act(async () => { await new Promise(r => setTimeout(r, 300)) })
    expect(computing(), 'nothing computes after Cancel').toEqual([])
    expect(state().toolpathBatch).toBeNull()
    const after = record()
    expect(after.project, 'the project is byte-identical to before Generate all').toBe(before.project)
    after.stacks.forEach((stack, i) => expect(stack).toBe(before.stacks[i]))
  }, 60_000)
})

describe('WO-3375: a STEP import', () => {
  it('shows on the same card with its step, and Cancel lands nothing and drops the cached file', async () => {
    act(() => state().newProject())
    const before = record()
    render(createElement(JobCard))
    const file = new File([new Uint8Array([1, 2, 3])], 'bracket.step')
    let importing!: Promise<void>
    act(() => { importing = state().importBrepGeometry(file) })
    await vi.waitFor(() => expect(reader.release).not.toBeNull(), { timeout: 4000 })
    act(() => reader.phase?.('heal'))
    await cardShows()
    expect(screen.getByTestId('ui2-job-label').textContent).toBe('Importing bracket.step')
    expect(screen.getByTestId('ui2-job-detail').textContent).toBe('Step 3 of 4: repairing the surfaces')
    expect(screen.getByTestId('ui2-job-bar').getAttribute('aria-valuenow')).toBe('50')

    act(() => { fireEvent.click(screen.getByTestId('ui2-job-cancel')) })
    await vi.waitFor(() => expect(screen.queryByTestId('ui2-job-card')).toBeNull(), { timeout: 4000 })
    // the reader answers after Cancel: its part is dropped
    await act(async () => { reader.release?.(); await importing })
    expect(state().brepImportStatus).toBeNull()
    expect(state().brepImportError).toBeNull()
    expect(removed, 'the cached STEP bytes are dropped').toHaveLength(1)
    const after = record()
    expect(after.project, 'no part landed').toBe(before.project)
    after.stacks.forEach((stack, i) => expect(stack).toBe(before.stacks[i]))
  }, 60_000)
})
