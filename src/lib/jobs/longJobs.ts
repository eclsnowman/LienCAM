// WO-3375: the one list of long jobs (a STEP import, toolpath generation, a mesh edit). A route
// that runs something which can take more than about a second starts a job here, updates its
// progress and ends it; the New UI draws every job on the same progress card with its Cancel. The
// route owns what Cancel means: its `cancel` stops the work and puts the project back exactly as
// it was when the job started. A job with no `cancel` shows no Cancel. Nothing here knows the store.

/** A job shorter than this never shows: the card appears only once a job has run this long. */
export const LONG_JOB_SHOW_AFTER_MS = 1000

export interface LongJobInit {
  /** What is running, in the operator's words ("Importing bracket.step"). */
  readonly label: string
  /** What it is doing now ("Step 2 of 4: reading the shape"), if the route knows. */
  readonly detail?: string
  /** Share done, 0..1, when the route knows it; otherwise the card shows the time so far. */
  readonly progress?: number
  /** Stops the work and leaves the project as it was. May be async (it waits for the work to stop). */
  readonly cancel?: () => void | Promise<void>
  /** A visible modeling job takes Esc before its palette can close. */
  readonly cancelOnEscape?: boolean
  /** Clock override (tests). */
  readonly now?: number
}

export interface LongJob {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly progress?: number
  readonly startedAt: number
  readonly cancellable: boolean
  /** Cancel was pressed and the route is stopping the work. */
  readonly cancelling: boolean
}

export interface LongJobHandle {
  readonly id: string
  update(patch: { readonly label?: string; readonly detail?: string; readonly progress?: number }): void
  /** The work finished (or failed, or was cancelled): the job leaves the card. Idempotent. */
  end(): void
}

interface Entry {
  job: LongJob
  cancel?: () => void | Promise<void>
  cancelOnEscape?: boolean
}

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
let snapshot: readonly LongJob[] = []
let nextId = 1

function publish(): void {
  snapshot = [...entries.values()].map(e => e.job)
  for (const listener of listeners) listener()
}

function clamp01(n: number | undefined): number | undefined {
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : undefined
}

export function startLongJob(init: LongJobInit): LongJobHandle {
  const id = `job-${nextId++}`
  const progress = clamp01(init.progress)
  entries.set(id, {
    job: {
      id, label: init.label, startedAt: init.now ?? Date.now(), cancellable: init.cancel !== undefined, cancelling: false,
      ...(init.detail !== undefined ? { detail: init.detail } : {}),
      ...(progress !== undefined ? { progress } : {}),
    },
    ...(init.cancel ? { cancel: init.cancel } : {}),
    cancelOnEscape: init.cancelOnEscape,
  })
  publish()
  return {
    id,
    update(patch) {
      const entry = entries.get(id)
      if (!entry) return
      const progress = 'progress' in patch ? clamp01(patch.progress) : entry.job.progress
      const next: LongJob = {
        ...entry.job,
        ...(patch.label !== undefined ? { label: patch.label } : {}),
        ...('detail' in patch ? { detail: patch.detail } : {}),
        progress,
      }
      if (next.label === entry.job.label && next.detail === entry.job.detail && next.progress === entry.job.progress) return
      entry.job = next
      publish()
    },
    end() {
      if (entries.delete(id)) publish()
    },
  }
}

/** Cancel a job: its route stops the work and restores the project; the job ends when the route
 *  ends it (a cancel that cannot stop at once shows "Stopping" until then). */
export async function cancelLongJob(id: string): Promise<void> {
  const entry = entries.get(id)
  if (!entry?.cancel || entry.job.cancelling) return
  entry.job = { ...entry.job, cancelling: true }
  publish()
  try {
    await entry.cancel()
  } finally {
    if (entries.delete(id)) publish()
  }
}

/** Take Esc for the latest modeling job shown on the shared card.
 * A repeated Esc while it stops must not also close a palette or undo another change. */
export function cancelLongJobOnEscape(now = Date.now()): boolean {
  const entry = [...visibleLongJobs(now)].reverse()
    .map(job => entries.get(job.id))
    .find(e => e?.cancelOnEscape && e.cancel)
  if (!entry) return false
  void cancelLongJob(entry.job.id)
  return true
}

export function longJobs(): readonly LongJob[] {
  return snapshot
}

export function subscribeLongJobs(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The jobs the card shows at `now`: the ones that have run at least LONG_JOB_SHOW_AFTER_MS. */
export function visibleLongJobs(now: number, jobs: readonly LongJob[] = snapshot): readonly LongJob[] {
  return jobs.filter(job => now - job.startedAt >= LONG_JOB_SHOW_AFTER_MS)
}

/** Tests only: forget every job. */
export function resetLongJobs(): void {
  entries.clear()
  publish()
}
