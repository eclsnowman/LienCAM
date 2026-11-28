// P2-17: the uneven-chamfer fields a saved Chamfer feature carries, and the
// part of a ChamferRequest they become. An equal chamfer carries none of them,
// so its saved payload and its request stay exactly what they were.
import type { ChamferKind } from './geom-service'

export interface ChamferShapeFields {
  /** absent = equal distance */
  kind?: Exclude<ChamferKind, 'equal'>
  /** two-distance: the second face's setback, mm */
  distance2?: number
  /** distance-angle: the chamfer's angle to the first face, degrees */
  angleDeg?: number
  /** swap which face of each edge takes the first distance */
  flip?: boolean
}

export function chamferShapeOf(p: ChamferShapeFields): ChamferShapeFields {
  if (p.kind === 'two-distance') return { kind: 'two-distance', distance2: p.distance2, ...(p.flip === true ? { flip: true } : {}) }
  if (p.kind === 'distance-angle') return { kind: 'distance-angle', angleDeg: p.angleDeg, ...(p.flip === true ? { flip: true } : {}) }
  return {}
}
