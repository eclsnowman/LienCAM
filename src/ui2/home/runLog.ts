// Design redo step 6 (Main Home, Control home): the run log. What each machine ran, how long, and
// where a stopped run stopped. It only watches Control's job state (the streamer's phase), the way
// the transport bar reads it, and writes nothing back: a run that ends (finished, failed, or stopped
// by the operator) adds one row on this computer.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { useMachineControl, type MachineJobState } from '../../store/machineControlStore'
import { readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'

export type RunOutcome = 'finished' | 'failed' | 'stopped'

export interface RunLogEntry {
  /** when the run ended (ISO time) */
  readonly endedAt: string
  readonly minutes: number
  readonly machine: string
  readonly project: string
  /** the program's own name (a setup's post names it after the setup) */
  readonly job: string
  readonly outcome: RunOutcome
  /** the last program line the machine acknowledged */
  readonly line: number
}

/** The rows kept: enough for the log and every recent job's last run. */
export const RUN_LOG_ROWS = 40

const RUNNING: ReadonlySet<MachineJobState['phase']> = new Set(['streaming', 'paused'])

function isEntry(value: unknown): value is RunLogEntry {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.endedAt === 'string' && typeof v.minutes === 'number' && typeof v.machine === 'string' &&
    typeof v.project === 'string' && typeof v.job === 'string' && typeof v.line === 'number' &&
    (v.outcome === 'finished' || v.outcome === 'failed' || v.outcome === 'stopped')
}

function load(): RunLogEntry[] {
  try {
    const raw = readRegisteredLocalData('ui2RunLog')
    const parsed: unknown = raw === null ? [] : JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isEntry).slice(0, RUN_LOG_ROWS) : []
  } catch { return [] }
}

let rows: readonly RunLogEntry[] | null = null
const listeners = new Set<() => void>()

export function runLog(): readonly RunLogEntry[] {
  if (rows === null) rows = load()
  return rows
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useRunLog(): readonly RunLogEntry[] {
  return useSyncExternalStore(subscribe, runLog, runLog)
}

/** Adds a row at the top (newest first). */
export function recordRun(entry: RunLogEntry): void {
  rows = [entry, ...runLog()].slice(0, RUN_LOG_ROWS)
  try { writeRegisteredLocalData('ui2RunLog', JSON.stringify(rows)) } catch { /* private window: this run only */ }
  for (const l of [...listeners]) l()
}

/** The row a job's change makes, or null when no run ended. `prev` was running and `next` is not. */
export function runEnded(prev: MachineJobState, next: MachineJobState, now: number,
  where: { machine: string; project: string }): RunLogEntry | null {
  if (!RUNNING.has(prev.phase) || RUNNING.has(next.phase)) return null
  const outcome: RunOutcome = next.phase === 'complete' ? 'finished' : next.phase === 'failed' ? 'failed' : 'stopped'
  const started = prev.startedAt ?? next.startedAt
  const minutes = started === null ? 0 : Math.max(0, Math.round((now - started) / 60000))
  const line = Math.max(next.ackedSourceLine, outcome === 'finished' ? next.ackedSourceLine : prev.ackedSourceLine)
  return {
    endedAt: new Date(now).toISOString(), minutes, machine: where.machine, project: where.project,
    job: prev.name ?? next.name ?? where.project, outcome, line,
  }
}

let watching = false
/** Starts the watcher once per app run (Home's window is mounted at the root of the New UI). */
export function watchRuns(): void {
  if (watching) return
  watching = true
  useMachineControl.subscribe((next, prev) => {
    if (next.job === prev.job) return
    const project = useCamStore.getState().project
    const entry = runEnded(prev.job, next.job, Date.now(), { machine: project.machine.name, project: project.name })
    if (entry) recordRun(entry)
  })
}

/** Tests: a fresh app run with an empty log. */
export function resetRunLogForTest(): void { rows = null }
