// WO-3298 fix 2: the project's model bodies as the Control preview draws them: placed as the
// active setup holds them, then moved into program coordinates (world position minus the setup's
// work origin, the frame the intended stock block uses). Kept in the store layer because the
// placement arithmetic is the CAM's; the New UI screen only draws the result.
import { LEGACY_MODEL_ITEM_ID } from '../doc/documentHolder'
import { resolveModelReferenceFrame } from '../lib/cam/modelReferenceFrame'
import type { Project } from '../types'
import { activeSetupPartTurn } from './index'
import { partWorldTransformAsSetupHoldsIt } from './partTransform'

type Vec3 = { readonly x: number; readonly y: number; readonly z: number }

export interface PreviewModelBody {
  readonly id: string
  readonly name: string
  readonly color: string | undefined
  readonly display: NonNullable<NonNullable<Project['geometry'][number]['modelBody']>['display']>
  readonly position: Vec3
  readonly rotation: Vec3
}

/** The project's drawable model bodies, placed in program coordinates. */
export function previewModelBodies(project: Project, workOrigin: Vec3 | null): PreviewModelBody[] {
  const bodies: PreviewModelBody[] = []
  for (const geo of project.geometry) {
    const display = geo.format === 'model' ? geo.modelBody?.display : undefined
    if (!display || geo.hidden) continue
    const itemId = geo.modelItemId ?? LEGACY_MODEL_ITEM_ID
    const world = partWorldTransformAsSetupHoldsIt(
      resolveModelReferenceFrame(project.modelItemPlacements ?? [], itemId, geo.modelBody?.ref.bodyId),
      activeSetupPartTurn(project, geo),
    )
    const o = workOrigin ?? { x: 0, y: 0, z: 0 }
    bodies.push({
      id: geo.id,
      name: geo.name,
      color: geo.color,
      display,
      position: { x: world.position.x - o.x, y: world.position.y - o.y, z: world.position.z - o.z },
      rotation: world.rotation,
    })
  }
  return bodies
}
