// UI M3 lane A2: where a placed vise, plate or clamp counts, and how far a vise is open there.
//
// Two kinds of workholding (plan page section 03, src/types/beds.ts WorkholdingRole):
//   - TABLE gear (vise, fixture plate, corner square) sits on a bed's table. Every setup on that
//     bed sees it, unless the setup turns it off. What changes per setup - the vise opening - is
//     stored in the setup (Setup.gear), not on the gear.
//   - HOLD-DOWNS (toe clamps, straps) live inside the setups of their setup scope, as today.
//
// The ONE resolver (./resolveWorkholding.ts) asks `gearInSetup` for every instance, so the
// picture, CAM keep-out and simulation agree. A project with none of the new fields (no beds, no
// Setup.gear) resolves exactly as before: the setup scope decides, and the instance's own joint
// values are used.
//
// Nothing here refuses: a setup that is on no bed still sees its gear, and an opening outside the
// travel is kept within it.

import type { Project, Setup, WorkholdingDefinition, WorkholdingInstance } from '../../types'
import type { SetupGearState } from '../../types/beds'
import { bedsOf, workholdingRoleOf } from '../project/beds'
import { resolveJointValue, setupScopeIncludes } from './resolveWorkholding'

/** What the scope rules read. `setups` and `beds` are optional so a caller that has only the
 *  workholding model (an old call site) keeps today's answer. */
export type ScopeProject = Pick<Project, 'workholding'> & Partial<Pick<Project, 'setups' | 'beds' | 'machine' | 'geometry'>>

export interface GearInSetup {
  /** The instance is drawn, kept clear of and simulated in this setup. */
  readonly included: boolean
  /** The joint values it resolves at in this setup (mm, by component id). */
  readonly jointValuesMm: Readonly<Record<string, number>>
}

function setupById(project: ScopeProject, setupId: string | null | undefined): Setup | undefined {
  return setupId == null ? undefined : project.setups?.find((s) => s.id === setupId)
}

/** A setup's saved state for one piece of table gear, or undefined. */
export function savedGearState(setup: Setup | undefined, instanceId: string): SetupGearState | undefined {
  const gear = setup?.gear
  return Array.isArray(gear) ? gear.find((g) => g.equipmentId === instanceId) : undefined
}

/** True when `instance` (table gear) belongs to the bed `setupId` runs on. A project with no beds
 *  is one bed with everything on it; a setup on no bed sees its gear. */
function onSetupsBed(project: ScopeProject, instance: WorkholdingInstance, setupId: string | null | undefined): boolean {
  if (!project.beds?.length || setupId == null) return true
  const bed = project.beds.find((b) => b.setupIds.includes(setupId))
  return !bed || bed.tableItemIds.includes(instance.id)
}

/**
 * Whether `instance` counts in `setupId`, and at which joint values.
 *   - Outside its setup scope: not included (today's rule, for both kinds).
 *   - Table gear on another bed, or turned off in this setup: not included.
 *   - Table gear: this setup's saved opening, component by component, over the gear's own.
 */
export function gearInSetup(
  project: ScopeProject,
  instance: WorkholdingInstance,
  setupId: string | null | undefined,
): GearInSetup {
  const own = instance.jointValuesMm ?? {}
  if (!setupScopeIncludes(instance.setupScope, setupId)) return { included: false, jointValuesMm: own }
  if (workholdingRoleOf(project, instance) !== 'table') return { included: true, jointValuesMm: own }
  if (!onSetupsBed(project, instance, setupId)) return { included: false, jointValuesMm: own }
  const saved = savedGearState(setupById(project, setupId), instance.id)
  if (saved?.off) return { included: false, jointValuesMm: own }
  return { included: true, jointValuesMm: saved?.jointValuesMm ? { ...own, ...saved.jointValuesMm } : own }
}

/** The table gear on the bed `setupId` runs on, with whether this setup turned it off. The tree's
 *  "On the table" rows and a setup's gear links read this. */
export function tableGearForSetup(
  project: ScopeProject & Pick<Project, 'setups' | 'machine' | 'geometry'>,
  setupId: string,
): Array<{ instance: WorkholdingInstance; off: boolean; jointValuesMm: Readonly<Record<string, number>> }> {
  const bed = bedsOf(project).find((b) => b.setupIds.includes(setupId))
  if (!bed) return []
  const setup = setupById(project, setupId)
  const byId = new Map((project.workholding?.instances ?? []).map((i) => [i.id, i]))
  const out: Array<{ instance: WorkholdingInstance; off: boolean; jointValuesMm: Readonly<Record<string, number>> }> = []
  for (const id of bed.tableItemIds) {
    const instance = byId.get(id)
    if (!instance || !setupScopeIncludes(instance.setupScope, setupId)) continue
    const saved = savedGearState(setup, id)
    out.push({
      instance,
      off: saved?.off ?? false,
      jointValuesMm: saved?.jointValuesMm ? { ...instance.jointValuesMm, ...saved.jointValuesMm } : instance.jointValuesMm,
    })
  }
  return out
}

/** `gear` with one instance's state patched. A state that ends up saying nothing (on, no opening
 *  of its own) is removed, so turning gear back on leaves no trace. */
export function withGearState(
  gear: readonly SetupGearState[] | undefined,
  instanceId: string,
  patch: Partial<Omit<SetupGearState, 'equipmentId'>>,
): SetupGearState[] {
  const list = [...(gear ?? [])]
  const at = list.findIndex((g) => g.equipmentId === instanceId)
  const merged: SetupGearState = { ...(at >= 0 ? list[at] : { equipmentId: instanceId }), ...patch }
  if (!merged.off) delete merged.off
  if (merged.jointValuesMm && Object.keys(merged.jointValuesMm).length === 0) delete merged.jointValuesMm
  const empty = merged.off === undefined && merged.jointValuesMm === undefined
  if (at >= 0) {
    if (empty) list.splice(at, 1)
    else list[at] = merged
  } else if (!empty) {
    list.push(merged)
  }
  return list
}

/**
 * The opening one jointed component of table gear has in a setup, with the value written: kept
 * within the travel. Null when the component has no joint.
 */
export function setupJointValue(
  definition: WorkholdingDefinition,
  componentId: string,
  valueMm: number,
): number | null {
  const joint = definition.components.find((c) => c.id === componentId)?.joint
  return joint ? resolveJointValue(joint, valueMm).valueMm : null
}
