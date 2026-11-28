import type { ToolpathMove, Vec2 } from '../../../types'
import { motionRoleClass } from '../../heights/moveRoles'
import { fitCircleEndpointLocked, sweepAngle } from './circleFit'
import { BoundedPolyline, packPolyline, PolylinePolicy } from '../../native/boundedPolyline'

/**
 * Tuning parameters for {@link collapsePolyline} (R3 sections 3.4 / 3.5).
 */
export interface CollapseParams {
  /** Max chordal / radial deviation a collapsed primitive may introduce (mm). */
  arcTolerance: number
  /** Arcs fitted tighter than this radius (mm) stay as lines. */
  minArcRadius: number
  /** Arcs fitted larger than this radius (mm) become lines (caller passes ~1e4). */
  maxArcRadius: number
  /** Arcs sweeping less than this (deg) become lines (caller passes ~2). */
  minSweepDeg: number
}

/**
 * Is this move a candidate member of a collapsible feed run?
 *
 * Per R3 3.4 a collapsible run is consecutive plain feed cuts: type 'feed',
 * not a helix (helix is XY+Z and is never flattened into an XY arc), with a
 * matching feed and role class to its run-mates. Rapids and pre-existing arcs are
 * always boundaries.
 */
function isCollapsibleFeed(m: ToolpathMove): boolean {
  return m.type === 'feed' && m.role !== 'helix' && !m.preserveLinkGeometry
}

/** Do two feed moves belong to the same run (equal feed AND equal role class)? */
function sameRun(a: ToolpathMove, b: ToolpathMove): boolean {
  // WO-3472: Link relabels non-cutting Stepover returns without changing posted
  // motion. Preserve their former fitting runs; all other role boundaries stay.
  const roleClass = (m: ToolpathMove) => motionRoleClass(m.role, m.motionRole)
  return a.feed === b.feed && roleClass(a) === roleClass(b)
}

/**
 * Signed winding of a point run about a fitted center.
 *
 * Sums the z-component of the cross product of consecutive radius vectors
 * (point - center). Positive total => counter-clockwise, negative => clockwise.
 * This determines both the emitted move `type` (arc_ccw / arc_cw) and the dir
 * passed to sweepAngle (R3 3.4 arc construction).
 */
function windingSign(pts: Vec2[], cx: number, cy: number): number {
  let sum = 0
  for (let k = 0; k + 1 < pts.length; k++) {
    const ax = pts[k].x - cx
    const ay = pts[k].y - cy
    const bx = pts[k + 1].x - cx
    const by = pts[k + 1].y - cy
    sum += ax * by - ay * bx
  }
  return sum
}

/**
 * Worst distance of the original PATH sub[0..n-1] from a candidate arc on circle
 * (cx, cy, r), leaving sub[0] in `dir` and sweeping `sweep` radians (WO-3205).
 *
 * Two parts, together the exact worst distance for a run that turns one way:
 *  - each vertex against the ARC, walked in traversal order: its place on the
 *    arc is its own angle clamped into the sweep and never behind the previous
 *    vertex's place, so a vertex past either end, or one stepping back along
 *    the circle, measures the move that would replace it;
 *  - each straight segment between consecutive vertices bulges INWARD of the
 *    circle most where it passes nearest the centre (r - that distance). Its
 *    outward reach is largest at a vertex (distance from the centre is convex
 *    along a line), which the first part already covers.
 * The old measure took the minor-arc sagitta assuming the vertices lay ON the
 * circle, so a vertex inside the circle stacked its own deviation on the
 * sagitta and the posted arc left the path by more than arcTolerance.
 *
 * @returns the worst distance (>= 0); 0 for fewer than 2 points
 */
function arcPathDeviation(sub: Vec2[], cx: number, cy: number, r: number, dir: 'cw' | 'ccw', sweep: number): number {
  const a0 = Math.atan2(sub[0].y - cy, sub[0].x - cx)
  const turn = dir === 'ccw' ? 1 : -1
  let progress = 0
  let worst = 0
  for (let k = 1; k < sub.length; k++) {
    const p = sub[k]
    let phi = sweepAngle(sub[0], p, cx, cy, dir)
    // Outside the sweep: the nearer arc end (just past the end, or just behind the start).
    if (phi > sweep) phi = phi - sweep < 2 * Math.PI - phi ? sweep : 0
    progress = Math.max(progress, phi)
    const th = a0 + turn * progress
    const onArc = Math.hypot(p.x - (cx + r * Math.cos(th)), p.y - (cy + r * Math.sin(th)))
    if (onArc > worst) worst = onArc
    const q = sub[k - 1]
    const ex = p.x - q.x
    const ey = p.y - q.y
    const lenSq = ex * ex + ey * ey
    const u = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((cx - q.x) * ex + (cy - q.y) * ey) / lenSq))
    const inward = r - Math.hypot(q.x + u * ex - cx, q.y + u * ey - cy)
    if (inward > worst) worst = inward
  }
  return worst
}

/** Longer z-varying runs are posted as they are (the helical walk is quadratic in run length). */
const HELICAL_RUN_MAX_MOVES = 4000

/** Worst 3D distance of points a+1..b-1 from the segment a->b. */
function segmentDeviation3d(p: readonly { x: number; y: number; z: number }[], a: number, b: number): number {
  const ax = p[a].x, ay = p[a].y, az = p[a].z
  const dx = p[b].x - ax, dy = p[b].y - ay, dz = p[b].z - az
  const len2 = dx * dx + dy * dy + dz * dz
  let worst = 0
  for (let k = a + 1; k < b; k++) {
    const px = p[k].x - ax, py = p[k].y - ay, pz = p[k].z - az
    const t = len2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / len2)) : 0
    worst = Math.max(worst, Math.hypot(px - t * dx, py - t * dy, pz - t * dz))
  }
  return worst
}

/** Worst |z - helix z| over sub[1..n-2], the helix's Z running linearly in the
 * sweep from sub[0].z to sub[n-1].z. Each point's place on the sweep is its own
 * angle, clamped into the sweep and never behind the previous point's. */
function helixZDeviation(sub: readonly { x: number; y: number; z: number }[], cx: number, cy: number, dir: 'cw' | 'ccw', sweep: number): number {
  const z0 = sub[0].z, z1 = sub[sub.length - 1].z
  let progress = 0, worst = 0
  for (let k = 1; k < sub.length - 1; k++) {
    let phi = sweepAngle(sub[0], sub[k], cx, cy, dir)
    if (phi > sweep) phi = phi - sweep < 2 * Math.PI - phi ? sweep : 0
    progress = Math.max(progress, phi)
    worst = Math.max(worst, Math.abs(sub[k].z - (z0 + (z1 - z0) * (sweep > 0 ? progress / sweep : 0))))
  }
  return worst
}

/** One z-varying feed run as 3D lines and helical arcs (WO-1 step 5). Same
 * acceptance as the flat walk, measured against every original point: an arc's
 * XY path deviation plus its Z deviation from the helix stays within
 * arcTolerance; a line's 3D deviation does. Endpoints are original points with
 * their own Z. */
function collapseHelicalRun(anchor: ToolpathMove, runMoves: ToolpathMove[], params: CollapseParams,
  meta: Pick<ToolpathMove, 'feed' | 'role' | 'motionRole'>): ToolpathMove[] {
  const { arcTolerance, minArcRadius, maxArcRadius, minSweepDeg } = params
  const minSweepRad = (minSweepDeg * Math.PI) / 180
  const pts = [anchor, ...runMoves].map(m => ({ x: m.x, y: m.y, z: m.z }))
  const out: ToolpathMove[] = []
  let s = 0
  while (s < pts.length - 1) {
    let jLine = s + 1
    for (let j = s + 2; j < pts.length && segmentDeviation3d(pts, s, j) <= arcTolerance; j++) jLine = j
    let jArc = -1, arcCx = 0, arcCy = 0
    let arcType: 'arc_cw' | 'arc_ccw' = 'arc_ccw'
    for (let j = s + 2; j < pts.length; j++) {
      const sub = pts.slice(s, j + 1)
      const fit = fitCircleEndpointLocked(sub)
      if (!fit || fit.r < minArcRadius || fit.r > maxArcRadius) break
      const dir: 'cw' | 'ccw' = windingSign(sub, fit.cx, fit.cy) >= 0 ? 'ccw' : 'cw'
      const sweep = sweepAngle(sub[0], sub[sub.length - 1], fit.cx, fit.cy, dir)
      if (sweep > Math.PI + 1e-9) break
      if (arcPathDeviation(sub, fit.cx, fit.cy, fit.r, dir, sweep) + helixZDeviation(sub, fit.cx, fit.cy, dir, sweep) > arcTolerance) break
      if (sweep < minSweepRad) continue
      jArc = j; arcCx = fit.cx; arcCy = fit.cy; arcType = dir === 'ccw' ? 'arc_ccw' : 'arc_cw'
    }
    const end = jArc > jLine ? jArc : jLine
    // A line that replaces nothing keeps the original move (all its fields).
    if (end === s + 1 && jArc <= jLine) out.push({ ...runMoves[s] })
    else if (jArc > jLine) out.push({ type: arcType, x: pts[end].x, y: pts[end].y, z: pts[end].z, cx: arcCx, cy: arcCy, ...meta })
    else out.push({ type: 'feed', x: pts[end].x, y: pts[end].y, z: pts[end].z, ...meta })
    s = end
  }
  return out
}

/**
 * Collapse contiguous straight-feed runs of a toolpath into the minimal set of
 * line and circular-arc moves within a chordal tolerance (R3 sections 3.4 /3.5).
 *
 * The function is PURE: input moves are never mutated; a fresh array is built.
 *
 * Walk strategy:
 *  1. Group consecutive collapsible feed moves (type 'feed', non-helix role,
 *     matching feed + role class) into runs. Every other move (rapid, existing arc,
 *     helix, or a feed whose feed/role class differs) is a BOUNDARY: emitted as-is,
 *     and its endpoint anchors the next run.
 *  2. A run of K moves spans K+1 points: [anchor, ...run endpoints]. The anchor
 *     is the endpoint of the last emitted move. A run with no predecessor (run
 *     at index 0) has no anchor point carried in the move stream, so its first
 *     move is emitted as-is and becomes the anchor; the run begins after it.
 *  3. Z-plane guard: if z varies across the run by more than arcTolerance the
 *     run is emitted unchanged, except an entry ramp (role 'ramp'), which goes
 *     to collapseHelicalRun (WO-1 step 5): helical arcs and 3D lines, each
 *     within arcTolerance of every original point it replaces.
 *     A run inside the guard keeps each endpoint's own z; its XY fit gets
 *     sqrt(tol^2 - zSpread^2) so XY and Z together stay within arcTolerance (D11).
 *  4. Runs spanning fewer than 3 points are emitted unchanged.
 *  5. Otherwise a DP pre-pass at 0.5*arcTolerance selects CANDIDATE breakpoint
 *     indices into the original points, then a greedy expanding-window walk
 *     emits the longest line or longest arc (<=180deg, radius in
 *     [minArcRadius, maxArcRadius], sweep >= minSweepDeg) from each position.
 *     CRITICAL (R3 3.5): line/arc acceptance is measured against EVERY original
 *     point the primitive spans (not just the DP-kept subset), so a point DP
 *     dropped (up to 0.5*tol off its chord) can never end up beyond arcTolerance
 *     of the emitted primitive. Whichever primitive reaches further wins; ties
 *     and any doubt favor the line (always safe).
 *
 * Invariants (WO-3205: measured to the fitted SEGMENT or ARC, in traversal
 * order, never to an infinite line or a whole circle): no emitted primitive
 * deviates more than arcTolerance from ANY original point it replaces, AND (for
 * arcs) no more than arcTolerance from the straight PATH between any pair of
 * consecutive original points it spans -- so a sparse run of long segments
 * meeting at a corner is never mis-fit as an arc (vertices-on-circle alone is
 * insufficient: any 3 points define a perfect circle); a reversal along a line
 * or a circle larger than arcTolerance is kept; no arc exceeds 180deg (a full
 * circle naturally splits into multiple <=180deg arcs); emitted endpoints are
 * exact original points (the DP-kept breakpoints).
 *
 * @param moves the source toolpath (not mutated)
 * @param params collapse tolerances
 * @returns a new toolpath with straight-feed runs collapsed
 */
export function collapsePolyline(moves: ToolpathMove[], params: CollapseParams): ToolpathMove[] {
  const { arcTolerance, minArcRadius, maxArcRadius, minSweepDeg } = params
  const minSweepRad = (minSweepDeg * Math.PI) / 180

  const out: ToolpathMove[] = []
  const n = moves.length
  let i = 0

  while (i < n) {
    const m = moves[i]

    // Non-collapsible move: emit unchanged, advance. It anchors the next run.
    if (!isCollapsibleFeed(m)) {
      out.push({ ...m })
      i++
      continue
    }

    // Start of a collapsible feed run: gather maximal matching span.
    const runStart = i
    let runEnd = i // inclusive index of last move in the run
    while (runEnd + 1 < n && isCollapsibleFeed(moves[runEnd + 1]) && sameRun(moves[runStart], moves[runEnd + 1])) {
      runEnd++
    }
    const run = moves.slice(runStart, runEnd + 1)
    const feed = run[0].feed
    const role = run[0].role

    // Determine the anchor point. The anchor is the endpoint of the last
    // emitted move. With no predecessor (run at index 0 with empty output),
    // there is no anchor in the move stream: emit the run's first move as-is,
    // let its endpoint become the anchor, and begin the run after it.
    let anchor: ToolpathMove
    let runMoves = run
    if (out.length > 0) {
      anchor = out[out.length - 1]
    } else {
      anchor = { ...run[0] }
      out.push({ ...run[0] })
      runMoves = run.slice(1)
    }

    // Z-plane guard (R3 3.4): XY-only arcs. Reject z-varying runs explicitly.
    let zVaries = false
    for (const rm of runMoves) {
      if (Math.abs(rm.z - anchor.z) > arcTolerance) {
        zVaries = true
        break
      }
    }

    // Build the candidate point set: [anchor, ...run endpoints].
    const pts: Vec2[] = [{ x: anchor.x, y: anchor.y }]
    for (const rm of runMoves) pts.push({ x: rm.x, y: rm.y })

    const emitOriginal = () => {
      for (const rm of runMoves) out.push({ ...rm })
    }

    if (pts.length < 3) {
      emitOriginal()
      i = runEnd + 1
      continue
    }
    if (zVaries && role !== 'ramp') {
      // 3D finishing passes stay lines (WO-1 plan); only entry ramps go helical.
      emitOriginal()
      i = runEnd + 1
      continue
    }
    if (zVaries) {
      // WO-1 step 5: an entry ramp along a round loop is a helix. Fit helical
      // arcs (XY arc, Z linear in its sweep) and 3D lines; anything else stays.
      const meta = { feed, role, ...(moves[runStart].motionRole ? { motionRole: moves[runStart].motionRole } : {}) }
      if (runMoves.length > HELICAL_RUN_MAX_MOVES) emitOriginal()
      else out.push(...collapseHelicalRun(anchor, runMoves, params, meta))
      i = runEnd + 1
      continue
    }

    // D11: the z plane is only nearly constant. Each collapsed move ends on its
    // own original point's z, so every replaced point's z error is at most the
    // run's z spread; the XY fit gets what is left of the budget, keeping the
    // 3D error within arcTolerance. A flat run (spread 0) keeps the whole budget.
    const zs = [anchor.z, ...runMoves.map((rm) => rm.z)]
    const zSpread = Math.max(...zs) - Math.min(...zs)
    if (zSpread >= arcTolerance) {
      emitOriginal()
      i = runEnd + 1
      continue
    }
    const xyTolerance = Math.sqrt(arcTolerance * arcTolerance - zSpread * zSpread)

    // DP pre-pass at half the tolerance selects CANDIDATE breakpoint indices
    // into the ORIGINAL points. The simplified subset is only a breakpoint
    // selector; acceptance below is always measured against original points.
    const owner = BoundedPolyline.create(packPolyline(pts))
    try {
      const keptIdx = owner.select(Uint32Array.of(0, pts.length), Float64Array.of(0.5 * xyTolerance),
        Uint32Array.of(PolylinePolicy.Ordered)).indices

      if (keptIdx.length < 3) {
        // Nothing left to fit beyond a single straight chord; DP collapsed the
        // whole run to its endpoints. Validate that the chord from the first to
        // the last original point still covers every original point within
        // tolerance (DP at 0.5*tol guarantees this), then emit one line.
        out.push({
          type: 'feed',
          x: pts[keptIdx[keptIdx.length - 1]].x,
          y: pts[keptIdx[keptIdx.length - 1]].y,
          z: zs[keptIdx[keptIdx.length - 1]],
          feed,
          role,
            ...(moves[runStart].motionRole ? { motionRole: moves[runStart].motionRole } : {}),
        })
        i = runEnd + 1
        continue
      }

      // Greedy expanding-window collapse. s and j are POSITIONS in keptIdx; the
      // primitive endpoints are original points pts[keptIdx[s]]..pts[keptIdx[j]],
      // and acceptance is measured over the ORIGINAL span between those indices.
      let s = 0
      const sn = keptIdx.length
      while (s < sn - 1) {
        // Longest line from s: chord deviation over EVERY original point spanned.
        let jLine = s + 1
        for (let j = s + 2; j < sn; j++) {
          if (owner.orderedDeviation(keptIdx[s], keptIdx[j]).dist <= xyTolerance) {
            jLine = j
          } else {
            break
          }
        }

        // Longest arc from s: fit and validate over the ORIGINAL span.
        let jArc = -1
        let arcCx = 0
        let arcCy = 0
        let arcType: 'arc_cw' | 'arc_ccw' = 'arc_ccw'
        for (let j = s + 2; j < sn; j++) {
          // Original points spanned by candidate endpoints keptIdx[s..j]. The
          // centre is LOCKED onto the perpendicular bisector of the span's own
          // start/end (WO-1384): an unconstrained algebraic fit can pass every
          // point's individual radial-deviation check while the emitted start
          // and end radii still disagree with EACH OTHER by up to ~2x the
          // tolerance budget once the controller recomputes them from X/Y/I/J.
          // A centre on the bisector makes start radius == end radius exactly,
          // by construction, so that failure mode cannot occur.
          const sub = pts.slice(keptIdx[s], keptIdx[j] + 1)
          const fit = fitCircleEndpointLocked(sub)
          if (!fit) break
          if (fit.r < minArcRadius || fit.r > maxArcRadius) break
          const sign = windingSign(sub, fit.cx, fit.cy)
          const dir: 'cw' | 'ccw' = sign >= 0 ? 'ccw' : 'cw'
          const sweep = sweepAngle(pts[keptIdx[s]], pts[keptIdx[j]], fit.cx, fit.cy, dir)
          if (sweep > Math.PI + 1e-9) break // full-circle guard: cap at 180deg
          // Vertices lying on the circle is NOT enough: any 3 points define a
          // perfect circle, so a sharp corner of long straight edges would pass
          // a radial check and collapse into a hugely bulging arc. The arc must
          // track the straight PATH between consecutive points, in order, and a
          // vertex's own radial error counts on top of its chords' bulge (WO-3205).
          if (arcPathDeviation(sub, fit.cx, fit.cy, fit.r, dir, sweep) > xyTolerance) break
          if (sweep < minSweepRad) {
            // Too small to be worth an arc yet; keep growing in case a larger
            // window crosses the threshold while staying valid.
            continue
          }
          jArc = j
          arcCx = fit.cx
          arcCy = fit.cy
          arcType = dir === 'ccw' ? 'arc_ccw' : 'arc_cw'
        }

        if (jArc > jLine) {
          out.push({
            type: arcType,
            x: pts[keptIdx[jArc]].x,
            y: pts[keptIdx[jArc]].y,
            z: zs[keptIdx[jArc]],
            cx: arcCx,
            cy: arcCy,
            feed,
            role,
            ...(moves[runStart].motionRole ? { motionRole: moves[runStart].motionRole } : {}),
          })
          s = jArc
        } else {
          out.push({
            type: 'feed',
            x: pts[keptIdx[jLine]].x,
            y: pts[keptIdx[jLine]].y,
            z: zs[keptIdx[jLine]],
            feed,
            role,
            ...(moves[runStart].motionRole ? { motionRole: moves[runStart].motionRole } : {}),
          })
          s = jLine
        }
      }

      i = runEnd + 1
    } finally { owner.dispose() }
  }

  return out
}
