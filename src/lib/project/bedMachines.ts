// Beds and the project's machine. Each bed runs on its own machine, so one project can be spread
// over several machines. Post, Simulate and Control read `project.machine`; it is the machine of
// the bed the active setup is on. So that both stay true:
// - once a project has saved beds, every bed carries its own machine (a bed saved without one
//   takes the machine it reads, `project.machine`);
// - editing `project.machine` (the Machine window, the machine pill) edits the active bed's machine;
// - choosing a setup on another bed, or changing a bed's machine, makes `project.machine` that
//   bed's machine.
import type { Project } from '../../types'
import type { Bed } from '../../types/beds'
import { bedOfSetup, bedsOf } from './beds'

type SyncProject = Pick<Project, 'id' | 'beds' | 'setups' | 'machine' | 'geometry' | 'workholding' | 'activeSetupId' | 'activeBedId'>

/** The bed the active setup is on: the first bed when no setup is active. */
export function activeBedOf(project: SyncProject): Bed {
  if (project.activeBedId) {
    const bed = bedsOf(project).find(b => b.id === project.activeBedId)
    if (bed) return bed
  }
  const id = project.activeSetupId
  return (id ? bedOfSetup(project, id) : null) ?? bedsOf(project)[0]
}

/** The project after `prev` became `next`, with its beds and machine agreeing again; null when
 *  nothing needs to change. A project without saved beds has one bed that reads the project's
 *  machine, so it never needs anything. */
export function syncBedMachines<P extends SyncProject>(prev: P, next: P): P | null {
  if (!next.beds || next.beds.length === 0) return null
  const sameProject = prev.id === next.id
  const prevBed = sameProject ? activeBedOf(prev) : null
  const bed = activeBedOf(next)

  // The machine was edited and nothing else moved: it is the active bed's machine.
  if (sameProject && next.machine !== prev.machine && next.beds === prev.beds && prevBed?.id === bed.id) {
    if (bed.machine === next.machine) return null
    return { ...next, beds: next.beds.map(b => (b.id === bed.id ? { ...b, machine: next.machine } : b)) }
  }

  // Every bed carries its machine. A bed saved without one takes the machine it reads now.
  let beds = next.beds
  if (beds.some(b => !b.machine)) beds = beds.map(b => (b.machine ? b : { ...b, machine: next.machine }))
  const machine = beds.find(b => b.id === bed.id)?.machine ?? next.machine
  if (beds === next.beds && machine === next.machine) return null
  return { ...next, beds, machine }
}
