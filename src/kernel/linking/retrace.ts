// Board #41 (TOOLPATH-REVIEW-2026-11-19, "Retrace candidate: agreed design"): where the next pass
// starts ON the pass the tool has just cut, the link may ride back along that pass instead of
// lifting over it. Knob Scallop + Waterline (#1410): a Waterline loop ends at its own start and the
// next level's ramp starts 15.7 mm away on that same loop; the planner lifted 5.76 mm to cross.
//
// The ride is FED, never a rapid (a rapid needs the cleared_floor standoff): the cut's own vertices,
// raised by the 'finished_surface' standoff, in reverse (or, round a closed pass, forward from its
// start). It uses only moves this op has already cut, so no new proof geometry: each leg is still
// proved against the stock as cut so far and the exact part sweep. Unsure: no candidate (the lift stands).
// The caller keeps it only when its priced time is no more than the lift it replaces.
import type { IrMove } from './ir'
import { linkRuntime, type CutterSpec, type FinishedPartMesh, type LinkMotionFacts, type StockField } from './runtime'
import { partSweepClear } from './partSweep'
import { standoffMm } from './standoffs'

type Point = { x: number; y: number; z: number }

/** How far (XY and Z) the next start may lie from the pass just cut and still count as on it, mm. */
export const RETRACE_ON_PASS_MM = 0.05

export interface RetraceInput {
  /** The emitted path so far; it ends at the end of the pass just cut. */
  output: readonly IrMove[]
  /** Where the next pass (or its entry) starts. */
  to: Point
  cutter: CutterSpec
  /** The stock as cut so far (flushed). */
  stock: StockField
  /** Immutable part; required. */
  part?: FinishedPartMesh
  motion: LinkMotionFacts
}

export interface RetraceResult {
  moves: IrMove[]
  lengthMm: number
}

const isCut = (m: IrMove) => m.t === 'feed' && m.role === 'cut'

/** The pass just cut: the last contiguous run of straight cut moves, with the point it starts from. */
function lastPass(output: readonly IrMove[]): Point[] {
  let k = output.length - 1
  if (k < 1 || !isCut(output[k])) return []
  while (k > 0 && isCut(output[k])) k--
  return output.slice(k).map(m => ({ x: m.x, y: m.y, z: m.z }))
}

/** Where `p` lies on segment a->b (parameter and distance), XY and Z both within tolerance. */
function onSegment(a: Point, b: Point, p: Point): number | undefined {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0
  const x = a.x + t * dx, y = a.y + t * dy, z = a.z + t * (b.z - a.z)
  return Math.hypot(x - p.x, y - p.y) <= RETRACE_ON_PASS_MM && Math.abs(z - p.z) <= RETRACE_ON_PASS_MM ? t : undefined
}

const length = (pts: readonly Point[]) => pts.slice(1).reduce((s, p, j) => s + Math.hypot(p.x - pts[j].x, p.y - pts[j].y, p.z - pts[j].z), 0)

/** The shortest route along the pass just cut from its end to `to`: backwards, or (a closed pass)
 *  forwards from its start. Undefined when `to` is not on it. */
export function retraceRoute(output: readonly IrMove[], to: Point): Point[] | undefined {
  const pass = lastPass(output)
  if (pass.length < 2) return undefined
  const n = pass.length, end = pass[n - 1]
  const closed = Math.hypot(pass[0].x - end.x, pass[0].y - end.y) <= 1e-6 && Math.abs(pass[0].z - end.z) <= 1e-6
  let best: Point[] | undefined, bestLength = Infinity
  for (let j = n - 2; j >= 0; j--) {
    const t = onSegment(pass[j], pass[j + 1], to)
    if (t === undefined) continue
    // Backwards: end, pass[n-2], ..., pass[j+1], to.
    const back = [...pass.slice(j + 1).reverse(), to]
    const L = length(back)
    if (L < bestLength) { best = back; bestLength = L }
    if (closed) {
      // Forwards round the closed pass: end (= start), pass[1], ..., pass[j], to.
      const fwd = [...pass.slice(0, j + 1), to]
      const F = length(fwd)
      if (F < bestLength) { best = fwd; bestLength = F }
    }
  }
  if (!best) return undefined
  // Drop zero-length legs (the end itself, or `to` landing on a vertex).
  return best.filter((p, j) => j === 0 || Math.hypot(p.x - best![j - 1].x, p.y - best![j - 1].y, p.z - best![j - 1].z) > 1e-9)
}

/** The retrace candidate, proved; undefined when `to` is not on the pass just cut or no ride is proved. */
export function retraceLink(input: RetraceInput): RetraceResult | undefined {
  const { cutter, stock, part, motion } = input
  if (!part || (cutter.kind !== 'flat' && cutter.kind !== 'ball')) return undefined
  const route = retraceRoute(input.output, input.to)
  if (!route || route.length < 2) return undefined
  const runtime = linkRuntime(), tol = runtime.intrusionToleranceMm, f = motion.feedRate
  const proved = (pts: readonly Point[]) => pts.slice(1).every((b, j) => {
    const a = pts[j], s = { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }
    return runtime.intrusion(stock, s, cutter).intrusionMm <= tol && partSweepClear(part, s, cutter)
  })
  const lengthMm = length(route)
  // Raised by the finished_surface standoff: up, back along the cut, down onto the start. In air.
  const h = standoffMm('finished_surface')
  const raised = [route[0], ...route.map(p => ({ ...p, z: p.z + h })), route[route.length - 1]]
  if (proved(raised))
    return { lengthMm, moves: raised.slice(1).map((p, j, all) => ({ x: p.x, y: p.y, z: p.z, t: 'feed',
      // The finish ride's roles (finishHop.ts): cutting roles, so the final proof reads it as the
      // cut it re-sweeps (load counted, ~0 over cleared cells), never as travel owed a side gap.
      role: j === all.length - 1 ? 'lead_in' : 'lead_out', f, preserveLinkGeometry: true as const })) }
  return undefined
}
