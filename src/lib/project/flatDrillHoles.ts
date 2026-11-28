import type { Loop2D, Vec2 } from '../../types'
import { fitCircle } from '../cam/geometry'

// WO-3380 (workflow review C-03, ported from the new UI): a Drill on a flat drawing (DXF, SVG,
// sketch) took every closed loop as a hole: it drilled the middle of the part's outline (solid plate), and twice where two circles
// share a centre. A flat drawing has no hole features, so the holes are read from the loops here:
// a loop is a hole when it is round, one hole per centre (the smallest circle there, the one a drill
// goes through), and a round loop that holds another loop is an outline, not a hole. A pure reading
// the UI calls; the drill engine is unchanged.

/** A flat drawing: a DXF, SVG or sketch (no model body to find hole features on). */
export function isFlatDrawing(geometry: { readonly type: string; readonly modelBody?: unknown } | undefined): boolean {
  if (!geometry) return false
  return geometry.type === 'curves_2d' || (geometry.type === 'model' && geometry.modelBody === undefined)
}

export interface FlatDrillHole {
  readonly loopId: string
  /** mm */
  readonly diameter: number
  readonly center: Vec2
}

/** How far a point may stray from the fitted circle: 1% of the radius, at least 0.02 mm. */
const roundTolerance = (radius: number) => Math.max(0.02, radius * 0.01)
/** Two holes share a centre when their centres are this close (mm). */
const SAME_CENTRE_MM = 0.05
/** A polyline circle needs at least 8 sides: a chord no longer than 2 sin(pi/8) of the radius.
 *  This keeps a square, whose 4 corners also sit on a circle, from reading as a hole. */
const MAX_CHORD_PER_RADIUS = 2 * Math.sin(Math.PI / 8) + 1e-6

/** The loop's circle, when it is one: every segment an arc about one centre, or a polyline whose
 *  points sit on one circle with short enough sides. */
export function loopCircle(loop: Pick<Loop2D, 'points' | 'closed' | 'segments'>): { center: Vec2; radius: number } | null {
  if (!loop.closed) return null
  const arcs = loop.segments ?? []
  if (arcs.length > 0 && arcs.every(s => s.type === 'arc')) {
    const first = arcs[0] as Extract<NonNullable<Loop2D['segments']>[number], { type: 'arc' }>
    const same = arcs.every(s => s.type === 'arc' &&
      Math.hypot(s.center.x - first.center.x, s.center.y - first.center.y) <= SAME_CENTRE_MM &&
      Math.abs(s.radius - first.radius) <= roundTolerance(first.radius))
    if (same && first.radius > 0) return { center: { ...first.center }, radius: first.radius }
  }
  const pts = loop.points.length > 1 && samePoint(loop.points[0], loop.points[loop.points.length - 1])
    ? loop.points.slice(0, -1) : loop.points
  if (pts.length < 8) return null
  const fit = fitCircle(pts)
  if (!Number.isFinite(fit.radius) || !(fit.radius > 0) || fit.residual > roundTolerance(fit.radius)) return null
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    if (Math.hypot(b.x - a.x, b.y - a.y) > fit.radius * MAX_CHORD_PER_RADIUS) return null
  }
  return { center: fit.center, radius: fit.radius }
}

const samePoint = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) <= 1e-6

/** True when the point lies inside the closed polygon (even-odd). */
function inside(p: Vec2, poly: readonly Vec2[]): boolean {
  let on = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on
  }
  return on
}

/** The holes a Drill takes on a flat drawing: its round loops, one per centre (the smallest
 *  circle there), leaving out a round loop that holds another loop off its centre (an outline). */
export function flatDrillHoles(loops: readonly Loop2D[]): FlatDrillHole[] {
  const closed = loops.filter(l => l.closed && l.points.length >= 3)
  const round = closed
    .map(loop => ({ loop, circle: loopCircle(loop) }))
    .filter((r): r is { loop: Loop2D; circle: { center: Vec2; radius: number } } => r.circle !== null)
  const holes: FlatDrillHole[] = []
  for (const { loop, circle } of round) {
    const holdsAnother = closed.some(other => other !== loop &&
      Math.hypot(centreOf(other).x - circle.center.x, centreOf(other).y - circle.center.y) > SAME_CENTRE_MM &&
      other.points.every(p => Math.hypot(p.x - circle.center.x, p.y - circle.center.y) < circle.radius) &&
      inside(centreOf(other), loop.points))
    if (holdsAnother) continue
    const twin = holes.findIndex(h => Math.hypot(h.center.x - circle.center.x, h.center.y - circle.center.y) <= SAME_CENTRE_MM)
    const hole = { loopId: loop.id, diameter: circle.radius * 2, center: circle.center }
    if (twin < 0) holes.push(hole)
    else if (hole.diameter < holes[twin].diameter) holes[twin] = hole
  }
  return holes
}

function centreOf(loop: Pick<Loop2D, 'points'>): Vec2 {
  let x = 0, y = 0
  for (const p of loop.points) { x += p.x; y += p.y }
  return { x: x / loop.points.length, y: y / loop.points.length }
}

/** The smallest picked hole a drill of this diameter is larger than (the editor says so; the
 *  drill still runs, rule 11). Undefined when the drill fits every picked hole. */
export function smallestHoleUnderDrill(
  holes: readonly FlatDrillHole[], picked: readonly string[], drillDiameter: number | undefined,
): number | undefined {
  if (drillDiameter === undefined || !Number.isFinite(drillDiameter) || !(drillDiameter > 0)) return undefined
  const on = new Set(picked)
  let smallest: number | undefined
  for (const hole of holes) {
    // a polyline circle's fit is a hair under its drawn size: no note for an equal drill
    if (!on.has(hole.loopId) || !(drillDiameter > hole.diameter + Math.max(0.02, hole.diameter * 0.005))) continue
    if (smallest === undefined || hole.diameter < smallest) smallest = hole.diameter
  }
  return smallest
}
