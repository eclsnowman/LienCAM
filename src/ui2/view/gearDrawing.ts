// UI M3 (lane B2): gear placed from the Shop library or a machine kit (lane C1) goes into the
// project as workholding shape rows through the store alone, so nothing puts those shapes in the
// 3D view until the project is opened again. This draws every workholding shape row the view does
// not have yet from its cached STL, the way an imported vise file is drawn, then lets the vise and
// clamp resolvers place them.
import type { Project, Vec3 } from '../../types'
import { applyViseDrawPoses, type ViseDrawTarget } from '../../components/workholding/viseViewport'
import { applyClampDrawings, type ClampDrawTarget } from '../../components/workholding/clampViewport'

export interface GearDrawTarget extends ViseDrawTarget, ClampDrawTarget {
  hasPart(id: string): boolean
}

/** The workholding shape rows a view should hold: every component row that is an STL. */
export function gearShapeRows(project: Pick<Project, 'workholding' | 'geometry'>): Project['geometry'] {
  const ids = new Set((project.workholding?.definitions ?? []).flatMap(d => d.components.map(c => c.geometryId)))
  return project.geometry.filter(g => ids.has(g.id) && g.format === 'stl')
}

/** A key that changes when a workholding shape row comes or goes. */
export function gearShapeKey(project: Pick<Project, 'workholding' | 'geometry'>): string {
  return gearShapeRows(project).map(g => g.id).join('|')
}

const loading = new Set<string>()

/** Draw the shape rows the view lacks; true when it added any. */
export async function drawMissingGear(
  vp: GearDrawTarget, project: Pick<Project, 'workholding' | 'geometry'>, load: (id: string) => Promise<ArrayBuffer | null>,
): Promise<boolean> {
  let added = false
  for (const row of gearShapeRows(project)) {
    if (vp.hasPart(row.id) || loading.has(row.id)) continue
    loading.add(row.id)
    try {
      const bytes = await load(row.id).catch(() => null)
      if (!bytes || vp.hasPart(row.id)) continue
      await vp.addSTL(bytes, row.id, row.name, row.position as Vec3, row.rotation as Vec3)
      vp.setPartWorkholding(row.id, true)
      added = true
    } catch (err) {
      console.error(`UI M3: the workholding shape "${row.name}" could not be drawn:`, err)
    } finally {
      loading.delete(row.id)
    }
  }
  if (added) {
    applyViseDrawPoses(vp)
    await applyClampDrawings(vp)
  }
  return added
}
