import type { Vec2 } from '../../../types'
import { BoundedPolyline, packPolyline, PolylinePolicy } from '../../native/boundedPolyline'

/** Ordered segment matching retains traversal progress, including reversals. */
export function orderedSegmentDeviation(points: Vec2[], lo: number, hi: number): { dist: number; index: number } {
  const owner = BoundedPolyline.create(packPolyline(points))
  try { return owner.orderedDeviation(lo, hi) } finally { owner.dispose() }
}

/** Breakpoint selection only: arc acceptance must still measure ORIGINAL points. */
export function douglasPeuckerIndexed(points: Vec2[], epsilon: number): number[] {
  const owner = BoundedPolyline.create(packPolyline(points))
  try {
    return Array.from(owner.select(Uint32Array.of(0, points.length), Float64Array.of(epsilon),
      Uint32Array.of(PolylinePolicy.Ordered)).indices)
  } finally { owner.dispose() }
}

/** Copies kept endpoints; epsilon must remain within the caller's fit budget. */
export function douglasPeucker(points: Vec2[], epsilon: number): Vec2[] {
  return douglasPeuckerIndexed(points, epsilon).map(i => ({ x: points[i].x, y: points[i].y }))
}
