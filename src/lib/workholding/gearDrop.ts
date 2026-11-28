// M3 (B10): where a dragged piece of table gear lands. A drop keeps the gear's kind of mate: gear
// on a grid hole goes to the hole nearest where it was dropped (on the table, or on the plate it
// sits on), gear on a T-slot to the nearest slot at the dropped distance along it, gear in a table
// corner to the nearest corner. Gear with no mate, or with typed numbers, stays where it was
// dropped. The view writes a snapped drop with the workholding slice's mateGearToTable (one undo
// step, the same as the right-click Mate to table).
import type { Project, Vec3, WorkholdingInstance, WorkholdingPose } from '../../types'
import type { TableMateTarget } from '../../types/beds'
import { bedOfSetup, bedsOf, workholdingRoleOf } from '../project/beds'
import { instanceWorldBox } from './reuse'
import { gearHoleLayout, nearestHole, type TableLayout } from './tableMates'

type Corner = Extract<TableMateTarget, { kind: 'table-corner' }>['corner']

/** The footprint centre gear would have at `pose`. */
function centreAt(project: Project, instance: WorkholdingInstance, pose: WorkholdingPose): { x: number; y: number } {
  const box = instanceWorldBox(project, { ...instance, worldPose: pose })
  return box ? { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2 } : { x: pose.position.x, y: pose.position.y }
}

/** The mate a drop at `pose` snaps to, keeping the gear's kind of mate; null = no snap (free). */
export function snapTarget(project: Project, instance: WorkholdingInstance, pose: WorkholdingPose, table: TableLayout): TableMateTarget | null {
  const target = instance.tableMate?.target
  if (!target || target.kind === 'typed') return null
  const at = centreAt(project, instance, pose)
  if (target.kind === 'grid-hole') {
    const plate = target.onEquipmentId ? project.workholding?.instances.find(i => i.id === target.onEquipmentId) : undefined
    const grid = plate && plate.id !== instance.id ? gearHoleLayout(project, plate) : null
    if (target.onEquipmentId && !grid) return null
    return { ...target, hole: nearestHole(grid ?? table, at) }
  }
  if (target.kind === 't-slot') {
    let best = table.slots[0]
    for (const s of table.slots) if (Math.abs(s.y - at.y) < Math.abs(best.y - at.y)) best = s
    if (!best) return null
    return { kind: 't-slot', slot: best.index, alongMm: Math.round(at.x - table.min.x) }
  }
  const midX = (table.min.x + table.max.x) / 2
  const midY = (table.min.y + table.max.y) / 2
  const corner = `${at.x < midX ? 'x-min' : 'x-max'}-${at.y < midY ? 'y-min' : 'y-max'}` as Corner
  return { kind: 'table-corner', corner }
}

/** The bed gear sits on: the bed whose table lists it, else the active setup's. */
function bedIdOf(project: Project, instanceId: string): string | undefined {
  return bedsOf(project).find(b => b.tableItemIds.includes(instanceId))?.id
    ?? (project.activeSetupId ? bedOfSetup(project, project.activeSetupId)?.id : undefined)
}

export interface GearDrop {
  readonly target: TableMateTarget
  readonly setupId: string | null
  readonly bedId: string | undefined
}

/** A piece of table gear dropped at `pose`: the mate it snaps to and the table it is on, or null
 *  when the drop stays where it was put (no mate, typed numbers, not table gear). `tableOf` reads
 *  a bed's table (the workholding slice's tableFor). */
export function gearDrop(
  project: Project, instanceId: string, pose: { position: Vec3; rotation: Vec3 },
  tableOf: (project: Project, setupId: string | null, bedId?: string) => TableLayout,
): GearDrop | null {
  const instance = project.workholding?.instances.find(i => i.id === instanceId)
  if (!instance || workholdingRoleOf(project, instance) !== 'table') return null
  const bedId = bedIdOf(project, instanceId)
  const setupId = project.activeSetupId
  const target = snapTarget(project, instance, pose, tableOf(project, setupId, bedId))
  return target === null ? null : { target, setupId, bedId }
}
