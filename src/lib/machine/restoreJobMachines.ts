import { machineControllerDefinition, machineTravel } from '../../types'
// Put the operator's machines back from the jobs that carry them (11-14).
//
// Every saved job keeps a full copy of its machine in project.machine. When a
// machine is missing from the library (a library lost to the pre-#1187
// unclean-exit save, or a job made on another PC), the restore adds it once,
// with the SAME id so the job stays linked to it, and says so in the console.
// It never replaces an entry the library already has, so an edited library
// machine always wins over a job's older copy, and a second run adds nothing.
import { operatorText } from '../../i18n/locales/en/console-and-operator-messages'
import type { MachineConfig } from '../../types'
import { ledgerMachineRecords } from '../../ui2/home/jobLedger'
import { restoreStore } from './restoreStoreBinding'

/** One place saved jobs live: answers project documents, as parsed objects or JSON text. */
export type JobMachineSource = () => Promise<readonly unknown[]>

function jobMachine(job: unknown): MachineConfig | null {
  let doc = job
  if (typeof doc === 'string') {
    try { doc = JSON.parse(doc) } catch { return null }
  }
  if (typeof doc !== 'object' || doc === null) return null
  const machine = (doc as { machine?: unknown }).machine
  if (typeof machine !== 'object' || machine === null) return null
  const m = machine as Partial<MachineConfig>
  if (typeof m.id !== 'string' || m.id === '' || typeof m.name !== 'string' || m.name === '') return null
  if (!machineControllerDefinition(m) && (typeof m.travel !== 'object' || m.travel === null)) {
    // Raw GRBL rows can own all three spans without a definition or flat mirror.
    // Missing or malformed spans still cannot identify a recoverable machine.
    if (m.controller !== 'grbl' && m.controller !== 'grblhal') return null
    const travel = machineTravel({ ...m, controller: m.controller })
    if (![travel.x, travel.y, travel.z].every(v => Number.isFinite(v) && v > 0)) return null
  }
  return machine as MachineConfig
}

/** Reads every source and adds each job machine the library does not have. Returns the
 *  names it added. A source that fails, or a job that does not parse, is skipped. */
export async function restoreJobMachines(
  sources: readonly JobMachineSource[],
  line: (name: string) => string = (name) => operatorText('machinesRestoredFromJobs', { name }),
): Promise<string[]> {
  const found: MachineConfig[] = []
  for (const source of sources) {
    let jobs: readonly unknown[]
    try { jobs = await source() } catch { continue }
    for (const job of jobs) {
      const machine = jobMachine(job)
      if (machine && !found.some(m => m.id === machine.id)) found.push(machine)
    }
  }
  const restored: string[] = []
  for (const machine of found) {
    const state = restoreStore().getState()
    if (state.machineLibrary.some(m => m.id === machine.id)) continue
    // removed on purpose (Machine window > Remove): never put back
    if (state.removedMachineIds.includes(machine.id)) continue
    state.addMachineToLibrary(structuredClone(machine))
    state.addConsoleEvent({
      severity: 'info', source: 'machine',
      message: line(machine.name),
    })
    restored.push(machine.name)
  }
  return restored
}

/** The open project, and the machines the Home job ledger keeps for the recent jobs. */
export function defaultJobMachineSources(): JobMachineSource[] {
  return [
    async () => [restoreStore().getState().project],
    async () => ledgerMachineRecords().map(machine => ({ machine })),
  ]
}

/** DEV ONLY: the machine profiles the dev server serves from .local/restore-machines/
 *  (tools/dev/restoreMachinesSource.mts). A build has no such route. */
export const RESTORE_MACHINES_ROUTE = '/__liencam/restore-machines'

export function devRestoreSource(fetcher: typeof fetch = fetch): JobMachineSource {
  return async () => {
    const response = await fetcher(RESTORE_MACHINES_ROUTE, { cache: 'no-store' })
    if (!response.ok) return []
    const machines: unknown = await response.json()
    return Array.isArray(machines) ? machines.map(machine => ({ machine })) : []
  }
}

/** Adds the dev folder's machines the library lacks, with their ids, through the store's one
 *  machine door (the same addMachineToLibrary that Import profile uses). */
export function restoreDevMachines(source: JobMachineSource = devRestoreSource()): Promise<string[]> {
  return restoreJobMachines([source], (name) => operatorText('machinesRestoredFromFile', { name }))
}

let installed = false
/** Runs the restore once per app start, after the stored state is loaded: a write made
 *  while storage is still being read would save the state from before the load. */
export function installJobMachineRestore(sources: () => readonly JobMachineSource[] = defaultJobMachineSources): void {
  if (installed) return
  installed = true
  const run = () => {
    setTimeout(() => {
      void (async () => {
        if (import.meta.env.DEV) await restoreDevMachines()
        await restoreJobMachines(sources())
      })()
    }, 0)
  }
  const persist = restoreStore().persist
  if (persist.hasHydrated()) run()
  else {
    const stop = persist.onFinishHydration(() => { stop(); run() })
  }
}
