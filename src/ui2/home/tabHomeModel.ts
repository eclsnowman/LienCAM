// Design redo step 6: what the tab homes and Main Home show, read from the project. Pure (same
// project, same answer), so the screens draw and never decide.
import { bedOfSetup, bedsOf, machineOfBed, partLinksOf, setupsOfBed } from '../../lib/project/beds'
import type { MachineConfig, Operation, Project, Setup } from '../../types'
import type { LibraryPart } from '../model/partsLibraryModel'
import { activeBedOf } from '../../lib/project/bedMachines'

export type HomeProject = Pick<Project, 'beds' | 'setups' | 'machine' | 'geometry' | 'workholding' | 'activeBedId'>

/** Where a setup's toolpaths stand. */
export type SetupState = 'no-ops' | 'needs-recalc' | 'errors' | 'ready'

const RECALC: ReadonlySet<Operation['status']> = new Set(['pending', 'outdated', 'computing'])
const ERROR: ReadonlySet<Operation['status']> = new Set(['error', 'unsupported', 'degraded'])

/** The operations that count: a suppressed operation (enabled off) is not posted, so it does not
 *  hold a setup back. */
function liveOps(setup: Setup): Operation[] {
  return setup.operations.filter(op => op.enabled !== false)
}

export function setupState(setup: Setup): SetupState {
  const ops = liveOps(setup)
  if (ops.length === 0) return 'no-ops'
  if (ops.some(op => RECALC.has(op.status))) return 'needs-recalc'
  if (ops.some(op => ERROR.has(op.status))) return 'errors'
  return 'ready'
}

export interface HomeSetupRow {
  readonly id: string
  readonly name: string
  readonly active: boolean
  readonly parts: number
  readonly ops: number
  readonly state: SetupState
}

export interface HomeBedRow {
  readonly id: string
  readonly name: string
  readonly machine: string
  readonly setups: readonly HomeSetupRow[]
}

function setupRow(project: HomeProject & { activeSetupId?: string | null }, setup: Setup): HomeSetupRow {
  return {
    id: setup.id, name: setup.name, active: project.activeSetupId === setup.id,
    parts: partLinksOf(project, setup).length, ops: liveOps(setup).length, state: setupState(setup),
  }
}

/** Every bed with its machine and its setups, in project order (a project with no beds reads as one
 *  bed holding every setup). */
export function bedRows(project: HomeProject & { activeSetupId?: string | null }): HomeBedRow[] {
  const active = activeBedOf({ ...project, id: '', activeSetupId: project.activeSetupId ?? null }).id
  return bedsOf(project).filter(b => !project.activeBedId || b.id === active).map(bed => ({
    id: bed.id, name: bed.name, machine: machineOfBed(project, bed).name,
    setups: setupsOfBed(project, bed).map(s => setupRow(project, s)),
  }))
}

/** The setups in run order, each with its state (Toolpath home). */
export function setupRows(project: HomeProject & { activeSetupId?: string | null }): HomeSetupRow[] {
  return project.setups.map(s => setupRow(project, s))
}

export interface DesignGroup {
  /** the bed, or null for the parts no setup links */
  readonly bed: string | null
  /** the setup's name, or null for the parts no setup links */
  readonly setup: string | null
  readonly setupId: string | null
  readonly parts: readonly LibraryPart[]
}

/** Design home: the parts grouped by bed › setup, then the parts no setup links. A part in two
 *  setups shows in both. `filter` keeps the parts whose name holds it (case does not matter). */
export function designGroups(project: HomeProject, parts: readonly LibraryPart[], filter = ''): DesignGroup[] {
  const words = filter.trim().toLowerCase()
  const shown = words === '' ? parts : parts.filter(p => p.name.toLowerCase().includes(words))
  const groups: DesignGroup[] = []
  for (const setup of project.setups) {
    const inSetup = shown.filter(p => p.usedIn.some(c => c.setupId === setup.id))
    if (inSetup.length === 0) continue
    groups.push({ bed: bedOfSetup(project, setup.id)?.name ?? null, setup: setup.name, setupId: setup.id, parts: inSetup })
  }
  const loose = shown.filter(p => p.usedIn.length === 0)
  if (loose.length > 0) groups.push({ bed: null, setup: null, setupId: null, parts: loose })
  return groups
}

/** A job's machining state, as Main Home's recent cards show it. */
export interface JobSummary {
  readonly name: string
  readonly beds: number
  readonly setups: number
  readonly machines: readonly string[]
  readonly needsRecalc: number
  readonly ready: number
  readonly ops: number
  /** when this computer last saw the job open (ISO time) */
  readonly seenAt: string
  /** the project's id (Recover autosaves finds the job's autosave by it); absent on older rows */
  readonly id?: string
  /** 11-14: the full machine records the job runs on, so a lost machine library can be put
   *  back from the jobs (restoreJobMachines). The ledger keeps each machine on its newest row only. */
  readonly machineRecords?: readonly MachineConfig[]
}

export function jobSummary(project: HomeProject & { name: string; id?: string }, now: Date): JobSummary {
  const beds = bedsOf(project)
  const machines = [...new Set(beds.map(b => machineOfBed(project, b).name))]
  const setups = [...project.setups, ...beds.flatMap(b => b.workspace?.setups ?? [])]
  const states = setups.map(setupState)
  return {
    name: project.name, beds: beds.length, setups: setups.length, machines,
    needsRecalc: states.filter(s => s === 'needs-recalc' || s === 'errors').length,
    ready: states.filter(s => s === 'ready').length,
    ops: setups.reduce((n, s) => n + liveOps(s).length, 0),
    seenAt: now.toISOString(),
    ...(project.id ? { id: project.id } : {}),
  }
}
