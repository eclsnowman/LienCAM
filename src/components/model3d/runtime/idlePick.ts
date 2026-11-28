// P1-90 (the owner 11-22 18:20Z: "hover highlighting should work period ... it should not intermittently
// work"): in Design with no tool open, the view's hover and click take the SAME hit: an edge when the
// pointer is on one (screen-space thresholds, as the edge-picking tools use), else the face under it.
// One function, so what lights on hover is exactly what a click selects.
import type { EdgePickHit, FacePickHit, PickHit, SelectionFilterMode } from '../../../viewport3d'

export function idleDesignPickHit(pickBy: (filter: SelectionFilterMode) => PickHit | null): EdgePickHit | FacePickHit | null {
  const edge = pickBy('edge')
  if (edge !== null && edge.kind === 'edge') return edge
  const face = pickBy('face')
  return face !== null && face.kind === 'face' ? face : null
}
