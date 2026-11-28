// Owner 11-05 (reference images): what selecting a picture does, and where a click in the view
// meets one. Selecting a reference image (its Steps or Construction row, or the picture itself in
// the view) opens its card in Properties; selecting anything else closes it. A running tool keeps
// its own card.
import { imageContainsPoint } from './place'
import { isReferenceImagePayload, referenceImageFrame, type ReferenceImagePayload } from './referenceImage'
import { worldToLocal, type PlaneFrame } from '../sketch3d/planeMath'

interface Vec { readonly x: number; readonly y: number; readonly z: number }
/** A ray in world space: the camera's through one pixel. */
export interface ImageRay { readonly origin: Vec; readonly direction: Vec }

interface DagLike {
  nodeIds(): Iterable<string>
  getNode(id: string): { payload: Record<string, unknown>; hidden?: boolean } | undefined
  isEffectivelySuppressed(id: string): boolean
  isRolledBack(id: string): boolean
}

/** The dialog state the selection leaves: an image's card for an image, closed for anything else,
 *  and a running tool's own card left alone. */
export type ImageCardState = { kind: string; featureId?: string } & Record<string, unknown>
export function imageCardAfterSelect<S extends ImageCardState>(dag: Pick<DagLike, 'getNode'>, id: string | null, current: S): S | { kind: 'reference-image'; mode: 'edit'; featureId: string } | { kind: 'none' } {
  const node = id === null ? undefined : dag.getNode(id)
  const image = id !== null && node !== undefined && isReferenceImagePayload(node.payload)
  if (image && (current.kind === 'none' || (current.kind === 'reference-image' && current.featureId !== id))) {
    return { kind: 'reference-image', mode: 'edit', featureId: id }
  }
  if (!image && current.kind === 'reference-image') return { kind: 'none' }
  return current
}

/** Where the ray meets the picture's plane, when it lands inside the picture: the distance along
 *  the ray, or null. A picture seen edge-on is never hit. */
export function imageHitDistance(payload: ReferenceImagePayload, frame: PlaneFrame, ray: ImageRay): number | null {
  const n = frame.normal
  const denom = n.x * ray.direction.x + n.y * ray.direction.y + n.z * ray.direction.z
  if (Math.abs(denom) < 1e-9) return null
  const t = (n.x * (frame.origin.x - ray.origin.x) + n.y * (frame.origin.y - ray.origin.y) + n.z * (frame.origin.z - ray.origin.z)) / denom
  if (!(t > 0)) return null
  const hit = { x: ray.origin.x + ray.direction.x * t, y: ray.origin.y + ray.direction.y * t, z: ray.origin.z + ray.direction.z * t }
  return imageContainsPoint(payload, worldToLocal(frame, hit)) ? t : null
}

/** The nearest shown picture under the ray, with its distance, or null. Hidden, suppressed and
 *  rolled-back pictures are not drawn, so they are never hit. */
export function referenceImageAt(dag: DagLike, ray: ImageRay): { id: string; distance: number } | null {
  let best: { id: string; distance: number } | null = null
  for (const id of dag.nodeIds()) {
    const node = dag.getNode(id)
    if (node === undefined || !isReferenceImagePayload(node.payload) || node.hidden === true || dag.isEffectivelySuppressed(id) || dag.isRolledBack(id)) continue
    const frame = referenceImageFrame(dag as never, node.payload)
    if (frame === undefined) continue
    const distance = imageHitDistance(node.payload, frame, ray)
    if (distance !== null && (best === null || distance < best.distance)) best = { id, distance }
  }
  return best
}
