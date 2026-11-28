// UI M3 (lane A1): edits to a project's beds. A bed has one machine and holds setups in run
// order; every setup is on exactly one bed. A project that has never saved beds reads as one bed
// (src/lib/project/beds.ts bedsOf); the first edit saves that bed, so nothing on it is lost.
//
// Pure: each edit returns the project's new beds array, or null when there is nothing to do.
// The setup slice (src/store/slices/setup.ts) writes the result.
import type { MachineConfig, Project } from '../../types'
import type { Bed } from '../../types/beds'
import { bedsOf } from './beds'

type BedProject = Pick<Project, 'beds' | 'setups' | 'machine' | 'geometry' | 'workholding'>

/** The first free "Bed n" name. */
export function nextBedName(beds: readonly Bed[]): string {
  const taken = new Set(beds.map(b => b.name))
  let n = beds.length + 1
  while (taken.has(`Bed ${n}`)) n++
  return `Bed ${n}`
}

function nextBedId(beds: readonly Bed[]): string {
  const taken = new Set(beds.map(b => b.id))
  let n = beds.length + 1
  while (taken.has(`bed-${n}`)) n++
  return `bed-${n}`
}

/** Add an empty bed at the end. Absent machine = the project's machine. */
export function withBedAdded(project: BedProject, init: { id?: string; name?: string; machine?: MachineConfig } = {}): Bed[] {
  const beds = bedsOf(project)
  const bed: Bed = {
    id: init.id ?? nextBedId(beds),
    name: init.name ?? nextBedName(beds),
    setupIds: [],
    tableItemIds: [],
    ...(init.machine ? { machine: init.machine } : {}),
  }
  return [...beds, bed]
}

/** Remove a bed. Its setups and table gear move to the bed before it (the next one when it is
 *  the first), so no setup is ever left off a bed. The last bed cannot go: null. */
export function withBedRemoved(project: BedProject, bedId: string): Bed[] | null {
  const beds = bedsOf(project)
  const at = beds.findIndex(b => b.id === bedId)
  if (at < 0 || beds.length < 2) return null
  const gone = beds[at]
  const heir = at > 0 ? at - 1 : 1
  return beds.flatMap((b, i) => {
    if (i === at) return []
    if (i !== heir) return [b]
    return [{ ...b, setupIds: [...b.setupIds, ...gone.setupIds], tableItemIds: [...b.tableItemIds, ...gone.tableItemIds] }]
  })
}

export type BedPatch = { name?: string; hidden?: boolean; machine?: MachineConfig | null }

/** Rename a bed, set its eye, or give it its own machine (null = back to the project's). */
export function withBedPatched(project: BedProject, bedId: string, patch: BedPatch): Bed[] | null {
  const beds = bedsOf(project)
  if (!beds.some(b => b.id === bedId)) return null
  return beds.map(b => {
    if (b.id !== bedId) return b
    const next: Bed = { ...b }
    if (patch.name !== undefined && patch.name.trim() !== '') next.name = patch.name.trim()
    if (patch.hidden !== undefined) {
      if (patch.hidden) next.hidden = true
      else delete next.hidden
    }
    if (patch.machine === null) delete next.machine
    else if (patch.machine) next.machine = patch.machine
    return next
  })
}

/** Put a setup on a bed at `index` in its run order (the end when absent), taking it off the
 *  bed it was on. */
export function withSetupOnBed(project: BedProject, setupId: string, bedId: string, index?: number): Bed[] | null {
  const beds = bedsOf(project)
  if (!beds.some(b => b.id === bedId) || !project.setups.some(s => s.id === setupId)) return null
  return beds.map(b => {
    const ids = b.setupIds.filter(id => id !== setupId)
    if (b.id !== bedId) return ids.length === b.setupIds.length ? b : { ...b, setupIds: ids }
    const at = index === undefined ? ids.length : Math.max(0, Math.min(ids.length, index))
    return { ...b, setupIds: [...ids.slice(0, at), setupId, ...ids.slice(at)] }
  })
}

/** Put a piece of table gear on a bed, taking it off the bed it was on. */
export function withTableItemOnBed(project: BedProject, instanceId: string, bedId: string): Bed[] | null {
  const beds = bedsOf(project)
  if (!beds.some(b => b.id === bedId) || !(project.workholding?.instances ?? []).some(i => i.id === instanceId)) return null
  return beds.map(b => {
    const ids = b.tableItemIds.filter(id => id !== instanceId)
    if (b.id === bedId) return { ...b, tableItemIds: [...ids, instanceId] }
    return ids.length === b.tableItemIds.length ? b : { ...b, tableItemIds: ids }
  })
}
