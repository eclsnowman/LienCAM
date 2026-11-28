// The owner 11-27: a Chamfer picks which side of each edge it cuts from the geometry, and the operator
// can always override it. "We should know smartly if it is an inside or outside by geometry. But on
// a 2D selection you have no way to know for certain. We need the ability to flip inside versus
// outside. And for a chamfer along a non-closed path, a way to select which side to chamfer."
//
// Closed loop, in this order:
//   1. params.side - the operator's flip on the card, for every closed loop of the operation;
//   2. params.loopSides[id] - one loop's side (the full editor's per-loop pick, or the side a
//      modelled chamfer read from the 3D part);
//   3. the geometry: a hole (or a circle Find holes proved is a hole) is cut from inside, any
//      other closed loop from outside.
// Open path: params.openSide - the side of the path (walking it in its own point order) the cutter
// runs on, as Contour's open side, so the part (and the bevel) is on the other side - else the
// side away from the part the drawing shows (the part is just left or right of the path's middle,
// inside an odd number of closed outlines; else toward the middle of the drawing's closed
// outlines), else right (part on the left). The card shows the same Auto.
import type { Vec2 } from '../../types'
import type { ChamferParams } from './types'

export type ChamferClosedSide = 'outer' | 'inner'
export type ChamferOpenSide = 'left' | 'right'

interface SideLoop { readonly id: string; readonly type?: string; readonly closed: boolean; readonly points: readonly Vec2[] }

/** The side a closed loop is chamfered from (see the order above). */
export function chamferClosedSide(params: Pick<ChamferParams, 'side' | 'loopSides'>, loop: Pick<SideLoop, 'id' | 'type'>): ChamferClosedSide {
  if (params.side === 'outer' || params.side === 'inner') return params.side
  return params.loopSides?.[loop.id] ?? (loop.type === 'hole' ? 'inner' : 'outer')
}

/** The side a closed loop takes when the operator has not flipped the operation (Auto). */
export function chamferAutoClosedSide(params: Pick<ChamferParams, 'loopSides'>, loop: Pick<SideLoop, 'id' | 'type'>): ChamferClosedSide {
  return chamferClosedSide({ loopSides: params.loopSides }, loop)
}

function pointInRing(p: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** The point halfway along an open path and the unit left normal of the segment it is on. */
function middleOf(points: readonly Vec2[]): { at: Vec2; left: Vec2 } | undefined {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
  const total = lengths.reduce((a, b) => a + b, 0)
  if (!(total > 1e-9)) return undefined
  let rest = total / 2
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i] < 1e-12) continue
    if (rest <= lengths[i] || i === lengths.length - 1) {
      const a = points[i], b = points[i + 1], t = Math.min(1, rest / lengths[i])
      return { at: { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }, left: { x: -(b.y - a.y) / lengths[i], y: (b.x - a.x) / lengths[i] } }
    }
    rest -= lengths[i]
  }
  return undefined
}

/** Probe distance either side of the path when finding the part's side (mm). */
const SIDE_PROBE_MM = 0.25

/** The side of an open path the cutter runs on: away from the part the drawing shows. */
export function chamferAutoOpenSide(
  path: Pick<SideLoop, 'points'>,
  loops: readonly Pick<SideLoop, 'closed' | 'points'>[],
): ChamferOpenSide {
  return partSideOf(path, loops) === 'left' ? 'right' : 'left'
}

/** The side of an open path the part is on, from the drawing (see the order above). */
function partSideOf(
  path: Pick<SideLoop, 'points'>,
  loops: readonly Pick<SideLoop, 'closed' | 'points'>[],
): ChamferOpenSide {
  const mid = middleOf(path.points)
  if (!mid) return 'left'
  const probe = (sign: number): Vec2 => ({ x: mid.at.x + sign * SIDE_PROBE_MM * mid.left.x, y: mid.at.y + sign * SIDE_PROBE_MM * mid.left.y })
  const rings = loops.filter(l => l.closed && l.points.length >= 3)
  const inPart = (p: Vec2) => rings.reduce((n, l) => n + (pointInRing(p, l.points) ? 1 : 0), 0) % 2 === 1
  const left = inPart(probe(1)), right = inPart(probe(-1))
  if (left !== right) return left ? 'left' : 'right'
  // Not on an outline: the part is toward the middle of the drawing's closed outlines.
  const pts = rings.flatMap(l => l.points)
  if (pts.length > 0) {
    const c = { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length }
    const toward = (c.x - mid.at.x) * mid.left.x + (c.y - mid.at.y) * mid.left.y
    if (Math.abs(toward) > 1e-6) return toward > 0 ? 'left' : 'right'
  }
  return 'left'
}

/** The side of an open path the cutter runs on: the operator's pick, else from the drawing. */
export function chamferOpenSide(
  params: Pick<ChamferParams, 'openSide'>,
  path: Pick<SideLoop, 'points'>,
  loops: readonly Pick<SideLoop, 'closed' | 'points'>[],
): ChamferOpenSide {
  return params.openSide === 'left' || params.openSide === 'right' ? params.openSide : chamferAutoOpenSide(path, loops)
}

/**
 * An open path shifted `offset` mm to the LEFT of its travel (negative: right), mitred at each
 * corner with the mitre capped at 4x the offset, as openChamferPath shifts a stretch of a loop.
 */
export function offsetOpenPath(path: readonly Vec2[], offset: number): Vec2[] {
  if (Math.abs(offset) < 1e-9 || path.length < 2) return path.map(p => ({ x: p.x, y: p.y }))
  const leftOf = (a: Vec2, b: Vec2): Vec2 => {
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    return { x: -(b.y - a.y) / len, y: (b.x - a.x) / len }
  }
  return path.map((p, i) => {
    const n1 = i > 0 ? leftOf(path[i - 1], p) : undefined
    const n2 = i < path.length - 1 ? leftOf(p, path[i + 1]) : undefined
    if (!n1 || !n2) {
      const only = (n1 ?? n2)!
      return { x: p.x + only.x * offset, y: p.y + only.y * offset }
    }
    const bx = n1.x + n2.x, by = n1.y + n2.y
    const bLen = Math.hypot(bx, by)
    if (bLen < 1e-10) return { x: p.x + n1.x * offset, y: p.y + n1.y * offset }
    const cos = (bx * n1.x + by * n1.y) / bLen
    const miter = Math.max(-4 * Math.abs(offset), Math.min(4 * Math.abs(offset), offset / Math.max(cos, 1e-10)))
    return { x: p.x + (bx / bLen) * miter, y: p.y + (by / bLen) * miter }
  })
}

/** The loops a Chamfer cuts: the picked ones (closed or open); none picked = every closed loop, or
 *  every path when the drawing has no closed loop. */
export function chamferTargetLoops<L extends { readonly id: string; readonly closed: boolean; readonly points: readonly Vec2[] }>(
  loops: readonly L[], loopIds: readonly string[],
): L[] {
  if (loopIds.length > 0) return loops.filter(l => loopIds.includes(l.id) && l.points.length >= 2)
  const closed = loops.filter(l => l.closed)
  return closed.length > 0 ? closed : loops.filter(l => l.points.length >= 2)
}

/** The owner 11-27: the side of each cut loop the cutter runs on, left or right of the loop's own
 *  point order, for the viewport's cut-side band. `holeIds`: closed loops a hole scan proved. */
export function chamferCutSideMarks(
  params: Pick<ChamferParams, 'side' | 'loopSides' | 'openSide' | 'loopIds'>,
  loops: readonly SideLoop[],
  holeIds: ReadonlySet<string> = new Set(),
): { loopId: string; side: ChamferOpenSide; closed: boolean }[] {
  return chamferTargetLoops(loops, params.loopIds ?? []).map(loop => {
    if (!loop.closed) return { loopId: loop.id, side: chamferOpenSide(params, loop, loops), closed: false }
    const type = loop.type === 'contour' && holeIds.has(loop.id) ? 'hole' : loop.type
    const inner = chamferClosedSide(params, { id: loop.id, type }) === 'inner'
    let area = 0
    for (let i = 0; i < loop.points.length; i++) {
      const a = loop.points[i], b = loop.points[(i + 1) % loop.points.length]
      area += a.x * b.y - b.x * a.y
    }
    // walking a CCW loop keeps its inside on the left
    const insideLeft = area > 0
    return { loopId: loop.id, side: inner === insideLeft ? 'left' : 'right', closed: true }
  })
}
