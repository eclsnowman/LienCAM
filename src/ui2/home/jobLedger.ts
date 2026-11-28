// Design redo step 6 (Main Home): each job's machining state as this computer last saw it, so a
// recent job's card can say "2 setups need recalculating" or "Run stopped at line 4,210" without
// opening the file. Kept by project name (the name the recent list shows), newest first.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'
import { bedsOf, machineOfBed } from '../../lib/project/beds'
import type { MachineConfig } from '../../types'
import { jobSummary, type JobSummary } from './tabHomeModel'

export const LEDGER_ROWS = 24

function isSummary(value: unknown): value is JobSummary {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.name === 'string' && typeof v.beds === 'number' && typeof v.setups === 'number' &&
    Array.isArray(v.machines) && typeof v.needsRecalc === 'number' && typeof v.ready === 'number' &&
    typeof v.ops === 'number' && typeof v.seenAt === 'string'
}

function load(): JobSummary[] {
  try {
    const raw = readRegisteredLocalData('ui2JobLedger')
    const parsed: unknown = raw === null ? [] : JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isSummary).slice(0, LEDGER_ROWS) : []
  } catch { return [] }
}

let rows: readonly JobSummary[] | null = null
const listeners = new Set<() => void>()

export function jobLedger(): readonly JobSummary[] {
  if (rows === null) rows = load()
  return rows
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useJobLedger(): readonly JobSummary[] {
  return useSyncExternalStore(subscribe, jobLedger, jobLedger)
}

/** Same counts as the row already kept (the time it was seen aside)? */
function same(a: JobSummary, b: JobSummary): boolean {
  return a.id === b.id && a.beds === b.beds && a.setups === b.setups && a.needsRecalc === b.needsRecalc && a.ready === b.ready &&
    a.ops === b.ops && a.machines.join('\n') === b.machines.join('\n') &&
    recordIds(a) === recordIds(b)
}

const recordIds = (row: JobSummary): string => (row.machineRecords ?? []).map(m => m.id).join('\n')

/** Each machine is kept once, on the newest row that runs on it: the others drop their copy. */
function withoutRecordsOf(row: JobSummary, ids: ReadonlySet<string>): JobSummary {
  if (!row.machineRecords?.some(m => ids.has(m.id))) return row
  const kept = row.machineRecords.filter(m => !ids.has(m.id))
  const { machineRecords: _dropped, ...rest } = row
  return kept.length > 0 ? { ...rest, machineRecords: kept } : rest
}

/** The machine records the ledger keeps, one per machine id. */
export function ledgerMachineRecords(): MachineConfig[] {
  return jobLedger().flatMap(row => [...(row.machineRecords ?? [])])
}

/** Keeps `summary` as its job's row, at the top. */
export function noteJob(summary: JobSummary): void {
  const current = jobLedger()
  if (current[0]?.name === summary.name && same(current[0], summary)) return
  const ids = new Set((summary.machineRecords ?? []).map(m => m.id))
  rows = [summary, ...current.filter(r => r.name !== summary.name).map(r => withoutRecordsOf(r, ids))].slice(0, LEDGER_ROWS)
  try { writeRegisteredLocalData('ui2JobLedger', JSON.stringify(rows)) } catch { /* private window: this run only */ }
  for (const l of [...listeners]) l()
}

/** A job is worth keeping once it has a setup or a model (an empty new project is not a job yet). */
function noteOpenProject(): void {
  const { project } = useCamStore.getState()
  if (project.setups.length === 0 && !project.modelItems?.length) return
  const machineRecords: MachineConfig[] = []
  for (const machine of [project.machine, ...bedsOf(project).map(bed => machineOfBed(project, bed))]) {
    if (!machineRecords.some(m => m.id === machine.id)) machineRecords.push(machine)
  }
  noteJob({ ...jobSummary(project, new Date()), machineRecords })
}

let watching = false
let timer: ReturnType<typeof setTimeout> | null = null
/** Starts the watcher once per app run: the open project's state is noted a moment after it
 *  changes (edits come in bursts). */
export function watchJobs(): void {
  if (watching) return
  watching = true
  noteOpenProject()
  useCamStore.subscribe((next, prev) => {
    if (next.project === prev.project) return
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => { timer = null; noteOpenProject() }, 1500)
  })
}

/** Tests: a fresh app run with an empty ledger. */
export function resetJobLedgerForTest(): void { rows = null }
