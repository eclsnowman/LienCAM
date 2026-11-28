// SPDX-License-Identifier: Apache-2.0
// P4-29: 2D Adaptive's plain (non-cutting) loop-back fillet chains written as native arcs.
//
// The loop-back fillets (WO-1069, kernel/linking/adaptive/loopback.ts) are true circles,
// sampled into points so the planner's proofs can walk them. Written as those points they post
// as G1 lines: the post's arc fitter takes no radius under 0.5 mm, and the fillets are 25 % of
// the tool radius or smaller, so the post thins them to a line or two within its 0.05 mm arc
// tolerance. The owner 11-14: compute with true arcs in the kernel; the post breaks them into lines
// only for a controller that cannot take arcs. So once every proof has run on the sampled
// chain, each run of chain points that lies on one circle is written as that circle.
//
// Only non-cutting moves (fast_traverse, loop_back, link) the emitter wrote for a loop-back,
// link, entry or wall-finish approach are touched, and only a run at one Z where nothing
// about the moves differs but their position: same type, Z, role, feed and flags. A move a later proof replaced (a lift, a fed
// lead) is a new object, carries no mark and stays exactly as written. Every old point lies
// within ON_CIRCLE_MM of the arc and every old chord within MAX_SAG_MM more, so the arc stays
// within 0.01 mm of the polyline the proofs walked.
import type { ToolpathMove } from '../../../../types'

/** Non-cutting moves the emitter wrote for a loop-back, link, entry or wall-finish approach. */
const FILLET_CHAIN_MOVES = new WeakSet<ToolpathMove>()
/** Travel between passes (stockCuttingRoles: link motion). A cutting move is never touched. */
const NON_CUTTING_ROLES: ReadonlySet<string> = new Set(['fast_traverse', 'loop_back', 'link'])

export function markFilletChain(moves: readonly ToolpathMove[], start: number): void {
  for (let i = start; i < moves.length; i++) {
    const m = moves[i]
    if (m.type === 'feed' && NON_CUTTING_ROLES.has(m.role ?? '')) FILLET_CHAIN_MOVES.add(m)
  }
}

/** A relabelled copy of a marked chain move (P1-109's link phases) stays on its chain. */
export function inheritFilletChainMark(source: ToolpathMove, copy: ToolpathMove): ToolpathMove {
  if (FILLET_CHAIN_MOVES.has(source) && copy.type === 'feed' && NON_CUTTING_ROLES.has(copy.role ?? '')) FILLET_CHAIN_MOVES.add(copy)
  return copy
}

/** A point may sit this far off the fitted circle. The fillet samples are exact, but a floor
 *  hop resamples its at-depth stretches along the chords and lands on the straight just short
 *  of a fillet (a 0.07 mm straight beside an r 0.5 fillet is 0.005 mm off its circle). */
const ON_CIRCLE_MM = 0.005
/** Most a chord's sag may add: a point's distance off the circle plus a chord's sag stay
 *  within the row's 0.01 mm path budget. */
export const FILLET_ARC_MAX_DEVIATION_MM = 0.01
const MAX_SAG_MM = FILLET_ARC_MAX_DEVIATION_MM - ON_CIRCLE_MM
/** A circle this big over a short run is a straight line: leave it to the line writer. */
const MAX_RADIUS_MM = 1000
/** Any three points make a circle, so a run needs one more point than that to prove one:
 *  the run's own start, its last point, its middle and at least one checked point. */
const MIN_RUN_MOVES = 3

type P = { x: number; y: number }

function circle(a: P, m: P, b: P): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y))
  if (Math.abs(d) < 1e-12) return null
  const a2 = a.x * a.x + a.y * a.y, m2 = m.x * m.x + m.y * m.y, b2 = b.x * b.x + b.y * b.y
  const cx = (a2 * (m.y - b.y) + m2 * (b.y - a.y) + b2 * (a.y - m.y)) / d
  const cy = (a2 * (b.x - m.x) + m2 * (a.x - b.x) + b2 * (m.x - a.x)) / d
  return { cx, cy, r: Math.hypot(a.x - cx, a.y - cy) }
}

/** Same move but for its position: the run may become one arc only if this holds. */
function sameKind(a: ToolpathMove, b: ToolpathMove): boolean {
  return a.type === 'feed' && b.type === 'feed' && a.z === b.z && a.role === b.role && a.feed === b.feed
    && a.motionRole === b.motionRole && a.preserveLinkGeometry === b.preserveLinkGeometry
    && a.liftReason === undefined && b.liftReason === undefined
    && a.dwellMs === undefined && b.dwellMs === undefined
}

/** The arc from `from` through pts[0..n-1] (all on one circle, one turning sense, under a half
 *  turn, chord sag within budget), or null. */
function fitArc(from: P, pts: readonly P[]): { cx: number; cy: number; ccw: boolean } | null {
  const last = pts[pts.length - 1]
  const c = circle(from, pts[(pts.length - 1) >> 1], last)
  if (!c || !(c.r <= MAX_RADIUS_MM)) return null
  let sign = 0, sweep = 0, prev = from
  for (const p of pts) {
    if (Math.abs(Math.hypot(p.x - c.cx, p.y - c.cy) - c.r) > ON_CIRCLE_MM) return null
    const step = Math.atan2((prev.x - c.cx) * (p.y - c.cy) - (prev.y - c.cy) * (p.x - c.cx),
      (prev.x - c.cx) * (p.x - c.cx) + (prev.y - c.cy) * (p.y - c.cy))
    if (!(Math.abs(step) > 1e-9)) return null
    if (sign !== 0 && Math.sign(step) !== sign) return null
    // Sag of this step's chord off the circle: how far the arc leaves the old line.
    if (c.r * (1 - Math.cos(Math.abs(step) / 2)) > MAX_SAG_MM) return null
    sign = Math.sign(step); sweep += Math.abs(step)
    prev = p
  }
  // Under a half turn: a G2/G3 of 180 degrees or more is ambiguous in the I/J form some
  // controls read (P4-16 rule).
  if (!(sweep < Math.PI - 1e-6)) return null
  return { cx: c.cx, cy: c.cy, ccw: sign > 0 }
}

/** The longest run from moves[i] that is one arc out of moves[i - 1], or null. */
function reach(moves: readonly ToolpathMove[], i: number): { end: number; arc: NonNullable<ReturnType<typeof fitArc>> } | null {
  const head = moves[i]
  if (!head || !FILLET_CHAIN_MOVES.has(head) || moves[i - 1].z !== head.z) return null
  let found: { end: number; arc: NonNullable<ReturnType<typeof fitArc>> } | null = null
  for (let j = i + 1; j < moves.length && FILLET_CHAIN_MOVES.has(moves[j]) && sameKind(head, moves[j]); j++) {
    const arc = fitArc(moves[i - 1], moves.slice(i, j + 1))
    if (!arc) break
    found = { end: j, arc }
  }
  return found && found.end - i + 1 >= MIN_RUN_MOVES ? found : null
}

/** Rewrite each marked fillet run as the fewest native arcs that pass through its points. */
export function withFilletArcs(moves: ToolpathMove[]): ToolpathMove[] {
  let out: ToolpathMove[] | null = null
  let i = 1
  while (i < moves.length) {
    const run = reach(moves, i)
    // A run that starts on the straight just before a fillet can fit a wrong, wider circle
    // over a few points and leave the true fillet split in two. When starting one move later
    // reaches further on another circle, that move stays a line and the arc starts after it.
    // (On the same circle a later start always reaches further, past the half-turn cap.)
    const later = run ? reach(moves, i + 1) : null
    const otherCircle = later && Math.hypot(later.arc.cx - run!.arc.cx, later.arc.cy - run!.arc.cy) > ON_CIRCLE_MM
    if (!run || (later && otherCircle && later.end > run.end)) { out?.push(moves[i]); i++; continue }
    out ??= moves.slice(0, i)
    out.push({ ...moves[run.end], type: run.arc.ccw ? 'arc_ccw' : 'arc_cw', cx: run.arc.cx, cy: run.arc.cy })
    i = run.end + 1
  }
  return out ?? moves
}
