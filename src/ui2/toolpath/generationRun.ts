// M3 B7 round 4: what the job timeline says while toolpaths generate, read from the same store
// fields the classic status bar and Properties use (toolpathBatch's completed / total, an
// operation's status, progress and progressPhase). A run starts when the first operation starts
// computing (Generate, Generate all, a row's Generate) and ends when none is computing and no batch
// is open; its one-line summary then stays until the next selection or the next run.
//
// M3 B7 (audit P5): a new operation computes alone as it is made. With the New UI on, when the run
// that generated a new operation ends, the operations of its setup that are not up to date are
// generated too (Generate all's own batch), so the setup does not sit "Outdated" until the user
// presses Generate all.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { activeBedBatch } from '../../store/bedWorkspace'
import { activeBedOf } from '../../lib/project/bedMachines'
import type { Operation } from '../../types'
import { isNewUiOn } from '../newUiSwitch'

interface GenerationSummary {
  readonly generated: number
  readonly errors: number
  readonly ms: number
}

interface GenerationRun {
  /** while a run is going: when it started (ms, Date.now clock) */
  readonly startedAt: number | null
  /** the run that last finished, until the next selection or run */
  readonly summary: GenerationSummary | null
  /** M3 B7 (audit A3): Generate all was pressed while an operation was computing on its own. The
   *  store waits for that compute, then generates the operations that are not up to date (P5); the
   *  strip says so until that batch starts. */
  readonly queued?: boolean
}

type State = ReturnType<typeof useCamStore.getState>

const isError = (op: Operation): boolean => op.status === 'error' || op.status === 'unsupported'

function computingOps(s: State): Operation[] {
  return s.project.setups.flatMap(setup => setup.operations.filter(op => op.status === 'computing'))
}

/** A run is going while a batch is open or any operation is computing. */
export function generationRunning(s: State): boolean {
  return activeBedBatch(s) !== null || computingOps(s).length > 0
}

/** The operation computing now (the first in run order) and its share done, 0..1 when known. */
export function computingNow(s: State): { op: Operation; progress: number | undefined } | null {
  const op = computingOps(s)[0]
  return op ? { op, progress: typeof op.progress === 'number' ? Math.max(0, Math.min(1, op.progress)) : undefined } : null
}

let run: GenerationRun = { startedAt: null, summary: null }
let seen = new Set<string>()
/** setups where this run generates a new operation (one that was pending, or not there before) */
let newOpSetups = new Set<string>()
/** the finishing batch after a new operation's run is going: its own run starts nothing */
let finishing = false
/** WO-3375: Cancel on the progress card was pressed for this run: when it ends it leaves no
 *  summary and generates nothing more (the project went back to how it was before the run). */
let cancelled = false
let subscribed = false
const listeners = new Set<() => void>()

function set(next: GenerationRun): void {
  run = next
  for (const l of listeners) l()
}

function watch(): void {
  if (subscribed) return
  subscribed = true
  let selection = selectionKey(useCamStore.getState())
  let workspace = workspaceKey(useCamStore.getState())
  const step = (s: State, prev?: State) => {
    const nextWorkspace = workspaceKey(s)
    if (workspace !== nextWorkspace) {
      // Store followers can notify reentrantly during a history restore.
      // Track our own owner before notifying, rather than relying on prev.
      workspace = nextWorkspace
      // Navigation is not a completed run. Forget the old bed's summary and
      // follow-up generation intents before observing this bed's operations.
      resetGenerationRun()
      finishing = false
      selection = selectionKey(s)
    }
    if (prev && workspaceKey(prev) !== nextWorkspace) prev = undefined
    const running = generationRunning(s)
    if (running) {
      for (const op of computingOps(s)) {
        seen.add(op.id)
        if (!finishing && prev && startedNew(prev, op)) newOpSetups.add(setupOf(s, op.id))
      }
      if (run.startedAt === null) set({ startedAt: Date.now(), summary: null })
      else if (run.queued && activeBedBatch(s) !== null) set({ ...run, queued: false })
    } else if (run.startedAt !== null && cancelled) {
      cancelled = false
      seen = new Set()
      newOpSetups = new Set()
      selection = selectionKey(s)
      set({ startedAt: null, summary: null })
      return
    } else if (run.startedAt !== null) {
      const ops = s.project.setups.flatMap(setup => setup.operations).filter(op => seen.has(op.id))
      const summary = { generated: ops.filter(op => op.status === 'ready').length, errors: ops.filter(isError).length, ms: Date.now() - run.startedAt }
      seen = new Set()
      selection = selectionKey(s)
      set({ startedAt: null, summary })
      const setupIds = [...newOpSetups].filter(id => s.project.setups.some(setup => setup.id === id))
      newOpSetups = new Set()
      if (setupIds.length > 0 && !finishing && isNewUiOn()) finishSetups(setupIds)
      return
    }
    // the next action (another selection) clears the last run's summary
    const key = selectionKey(s)
    if (key !== selection) {
      selection = key
      if (run.summary !== null && run.startedAt === null) set({ startedAt: null, summary: null })
    }
  }
  step(useCamStore.getState())
  useCamStore.subscribe(step)
}

/** The operation turned computing from pending, or was not there before: a new one's first run. */
function startedNew(prev: State, op: Operation): boolean {
  const before = prev.project.setups.flatMap(setup => setup.operations).find(o => o.id === op.id)
  return before === undefined || before.status === 'pending'
}

function setupOf(s: State, opId: string): string {
  return s.project.setups.find(setup => setup.operations.some(op => op.id === opId))?.id ?? ''
}

/** Generate what the new operation's run left out of date in its setups, after this store write. */
function finishSetups(setupIds: readonly string[]): void {
  finishing = true
  const workspace = workspaceKey(useCamStore.getState())
  setTimeout(() => {
    if (workspaceKey(useCamStore.getState()) !== workspace) return
    void useCamStore.getState().computeAllToolpaths(setupIds, { staleOnly: true, retryFailed: false })
      .finally(() => { if (workspaceKey(useCamStore.getState()) === workspace) finishing = false })
  }, 0)
}

function workspaceKey(s: State): string {
  return `${s.project.id}/${activeBedOf(s.project).id}`
}

function selectionKey(s: State): string {
  return `${s.project.activeSetupId ?? ''}\u0000${s.project.activeOperationId ?? ''}`
}

function subscribe(listener: () => void): () => void {
  watch()
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getGenerationRun(): GenerationRun {
  watch()
  return run
}

export function useGenerationRun(): GenerationRun {
  return useSyncExternalStore(subscribe, getGenerationRun, getGenerationRun)
}

/** Generate all, saying so in the strip when it has to wait for an operation computing on its own
 *  (a new operation computes as it is made): the store then generates what is not up to date. */
export function noteGenerateAllPressed(): void {
  watch()
  const s = useCamStore.getState()
  if (activeBedBatch(s) === null && computingOps(s).length > 0) set({ ...run, queued: true })
}

/** WO-3375: the run going now was cancelled: it ends with no summary and no follow-up generate. */
export function noteRunCancelled(): void {
  watch()
  if (run.startedAt !== null) cancelled = true
}

/** Tests only: forget the run and the summary. */
export function resetGenerationRun(): void {
  cancelled = false
  seen = new Set()
  newOpSetups = new Set()
  set({ startedAt: null, summary: null })
}
