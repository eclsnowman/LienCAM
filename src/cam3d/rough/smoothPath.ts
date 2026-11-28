import { adaptive3dSetting, ADAPTIVE_3D_ACTIVE } from '../../kernel/ops/adaptive/mode';
import { joinCoCentricArcs } from '../../lib/cam/operationManifest';
// THE FIT SERVICE (TOOLPATH-CORE-DEFINITION-OF-DONE seam 4): one tolerance-fraction fit for every operation.
// Adaptive: tolerance-bounded line/arc compression for the final IR (smoothAdaptiveIr, below). Finishes:
// fitFinishFeedRuns (F2, end of file). The import guard (finishFitGuard.f2.test.ts) names its consumers.
//
// cam3d rough: tolerance-bounded line/arc compression for the final Adaptive IR.
//
// Planning and stock replay intentionally retain the original dense polyline:
// that is the conservative material-accounting representation. This pass runs
// once after all levels are planned, replacing only constant-Z feed runs with
// lines/arcs that remain inside a fraction of the authored tolerance. The
// strategy's exact retained-model gate validates the resulting primitives
// continuously before they can be published.

import type { ToolpathMove } from '../../types';
import { motionRoleClass } from '../../lib/heights/moveRoles';
import { collapsePolyline } from '../../lib/post/arcfit';
import { fitCircleEndpointLocked } from '../../lib/post/arcfit/circleFit';
import { douglasPeuckerIndexed } from '../../lib/post/arcfit/simplify';
import type { IrMove, IrMoveRole } from '../ir/types';
import { simplifyFinishPassKeep, SIMPLIFY_SHARE_OF_TOLERANCE } from '../strategies/simplifyFinishPass';

/**
 * WO-3040 switch (the operator 2026-10-21 18:05 UTC, Mission Control: "Paths must be
 * tangent to their leading and trailing moves"). OFF: constant-Z feed runs are
 * fitted by collapsePolyline, whose arcs meet the path within a POSITION
 * tolerance only, so every join between two fitted primitives carries a small
 * heading jog (WO-3036 measured 0.3-5 deg) where the machine slows. ON: the same
 * runs are fitted by fitTangentRuns below, which starts every arc and line on the
 * exact heading the previous one left on, inside the same position tolerance.
 * ON since WO-3050 (the operator approved the before/after 2026-10-21 4:51 PM CT);
 * turning it back off is this one line.
 */
export const ADAPTIVE_ARC_JOIN_POLICY: { tangentJoins: boolean } = {
  tangentJoins: true,
};

/**
 * WO-3040: a vertex of the dense planner path that turns the tool by more than
 * this, degrees, is a real corner of the path (a pass meeting a link, a wall
 * corner, a loop back) and keeps its corner. Below it the vertex is a sample of
 * a smooth curve and the fitted path passes it on one heading.
 */
export const TANGENT_CORNER_DEG = 30;

export const ADAPTIVE_FIT_POLICY = {
  toleranceFraction: adaptive3dSetting('FIT') === 'half' ? 0.5 : adaptive3dSetting('FIT') === 'full' ? 1 : 0.25,
};

export interface SmoothAdaptiveResult {
  moves: IrMove[];
  removedPoints: number;
  arcCount: number;
}

export function smoothAdaptiveIr(
  moves: readonly IrMove[],
  authoredTolerance: number,
  tangentJoins: boolean = ADAPTIVE_ARC_JOIN_POLICY.tangentJoins,
  /** WO-2169: straight stock-edge chords the fit keeps on their supporting line.
   * Their ends may be trimmed by tolerance-bounded tangent fillets. */
  fixedLines?: ReadonlySet<IrMove>,
  /** Remaining deviation budget after stock-edge straightening. */
  fixedLineTolerance?: number,
  /** Preserve departures after a preceding stock-edge chord changed a published prefix. */
  preserveEndHeading: boolean = (fixedLines?.size ?? 0) > 0,
): SmoothAdaptiveResult {
  if (moves.length < 3) return { moves: [...moves], removedPoints: 0, arcCount: 0 };
  const fitTolerance = Math.max(0.002, authoredTolerance * ADAPTIVE_FIT_POLICY.toleranceFraction);

  const postMoves: ToolpathMove[] = [];
  const fixedPostMoves = new Set<ToolpathMove>();
  let previous: IrMove | undefined;
  for (const move of moves) {
    if (move.t === 'arc') {
      if (!previous || move.i === undefined || move.j === undefined) {
        throw new Error('smoothAdaptiveIr: malformed source arc has no start or center offset.');
      }
      postMoves.push({
        type: move.cw ? 'arc_cw' : 'arc_ccw',
        x: move.x,
        y: move.y,
        z: move.z,
        cx: previous.x + move.i,
        cy: previous.y + move.j,
        feed: move.f,
        role: move.role,
        ...(move.motionRole ? { motionRole: move.motionRole } : {}),
        ...(move.preserveLinkGeometry ? { preserveLinkGeometry:true as const } : {}),
      });
    } else {
      postMoves.push({
        type: move.t,
        x: move.x,
        y: move.y,
        z: move.z,
        feed: move.f,
        role: move.role,
        ...(move.motionRole ? { motionRole: move.motionRole } : {}),
        ...(move.preserveLinkGeometry ? { preserveLinkGeometry:true as const } : {}),
      });
    }
    if (fixedLines?.has(move)) fixedPostMoves.add(postMoves[postMoves.length - 1]);
    previous = move;
  }

  const collapseParams = {
    arcTolerance: fitTolerance,
    minArcRadius: 0.2,
    maxArcRadius: 100_000,
    minSweepDeg: 3,
    // Keep fixed-chord repairs from changing the departure into later stock-proof returns.
    preserveEndHeading,
    ...(fixedPostMoves.size > 0 ? { fixed: fixedPostMoves, fixedCornerTolerance: fixedLineTolerance } : {}),
  };
  const collapsed = tangentJoins
    ? fitTangentRuns(recoverSmallSourceArcs(postMoves, collapseParams), collapseParams)
    : collapsePolyline(postMoves, collapseParams);

  const out: IrMove[] = [];
  let prior: IrMove | undefined;
  let arcCount = 0;
  for (const move of collapsed) {
    if (move.type === 'arc_cw' || move.type === 'arc_ccw') {
      if (!prior || move.cx === undefined || move.cy === undefined) {
        throw new Error('smoothAdaptiveIr: fitted arc has no start or absolute center.');
      }
      out.push({
        t: 'arc',
        x: move.x,
        y: move.y,
        z: move.z,
        i: move.cx - prior.x,
        j: move.cy - prior.y,
        cw: move.type === 'arc_cw',
        ...(move.feed !== undefined ? { f: move.feed } : {}),
        ...(move.role !== undefined ? { role: move.role as IrMoveRole } : {}),
        ...(move.motionRole ? { motionRole: move.motionRole } : {}),
        ...(move.preserveLinkGeometry ? { preserveLinkGeometry:true as const } : {}),
      });
      arcCount++;
    } else {
      out.push({
        t: move.type,
        x: move.x,
        y: move.y,
        z: move.z,
        ...(move.feed !== undefined ? { f: move.feed } : {}),
        ...(move.role !== undefined ? { role: move.role as IrMoveRole } : {}),
        ...(move.motionRole ? { motionRole: move.motionRole } : {}),
        ...(move.preserveLinkGeometry ? { preserveLinkGeometry:true as const } : {}),
      });
    }
    prior = out[out.length - 1];
  }

  return {
    moves: out,
    removedPoints: moves.length - out.length,
    arcCount,
  };
}

// ---------------------------------------------------------------------------
// WO-3040: tangent-continuous fit of the constant-Z feed runs.
//
// The moves fitted are the ones collapsePolyline fits (plain feed moves on one
// plane), and every fitted primitive is judged against the same dense planner
// polyline within the same tolerance, both ways: every planner point lies near
// the fit and every point of the fit near the planner's path. What changes is
// how primitives meet: each starts on the exact heading the one before it left
// on. Consecutive runs of different feed or role are fitted as one path (the
// change stays a vertex, where the planner put it), and the first and last
// primitives share the heading of a fixed neighbour (a source arc, a sloped
// move) where the path turns smoothly into it.
//
// The path is first simplified (Douglas-Peucker at half the tolerance, as
// collapsePolyline's breakpoints are). Each smooth vertex gets one heading, the
// blend of its two segments. Between vertices the fit is one arc leaving on the
// current heading, or the biarc that also arrives on the next vertex's heading.
// Where no such curve stays inside the tolerance (a polygon coarser than the
// tolerance), the segment stays the straight line it is and each vertex between
// two such lines gets a fillet arc tangent to both, inside the remaining half
// of the tolerance. These joins keep the corner the planner drew (the
// exceptions, which the switch does not touch):
//   - a vertex where the simplified path turns more than TANGENT_CORNER_DEG
//     (a loop back, a pass meeting a link, a wall corner);
//   - a join with a rapid, a plunge, a lift, a helix, or across a sloped move
//     whose heading turns sharply (no shared planar heading);
//   - a turn too tight for a fillet of minArcRadius within the tolerance (two
//     short lines meeting at 10-30 deg): the lines keep the planner's corner.

interface V2 { x: number; y: number }

/** A fitted line or arc of a run, from a to b, with its headings at both ends. */
interface Primitive {
  a: V2;
  b: V2;
  arc: boolean;
  cx: number;
  cy: number;
  r: number;
  ccw: boolean;
  /** Arc sweep, radians (0 for a line). */
  sweep: number;
  len: number;
  t0: V2;
  t1: V2;
}

interface TangentFitParams {
  arcTolerance: number;
  minArcRadius: number;
  maxArcRadius: number;
  /** Which feed moves the fit may replace (default: every feed but a helix or certified link geometry). */
  fits?: (move: ToolpathMove) => boolean;
  /** Feed chords kept straight; their endpoints participate in the same tangent fillets as other straight spans. */
  fixed?: ReadonlySet<ToolpathMove>;
  /** Deviation left for a fillet adjoining a fixed chord. */
  fixedCornerTolerance?: number;
  /** Preserve the dense departure heading where a planar block ends before a later link. */
  preserveEndHeading?: boolean;
  /** Preserve the 3D planner's certified ramp entries; planar callers supply their own fit roles. */
  keepRamps?: boolean;
  /** F2-2D: a vertex between segments whose lengths differ by more than this ratio is where a drawn line meets a
   *  sampled curve: the selection keeps it, the path passes it on the longer segment's heading (the line's), and no
   *  primitive spans it. Default: never (every vertex takes the chord blend, as Adaptive's fit always has). */
  lineJoinRatio?: number;
  /** F2-2D: one arc may turn half a turn or more (a pocket ring closes in two or three arcs, as the post fits it).
   *  Default: no (Adaptive's fit, unchanged). */
  wideArcs?: boolean;
  /** F2-2D: one arc that fits may arrive this close to the heading it aims for, and a stretch may leave a move the
   *  fit does not change this close to its heading (radians), instead of a biarc or extra pieces to match exactly.
   *  Default: exact (Adaptive's fit, unchanged). */
  headingSnap?: number;
  /** F2-2D: where no arc follows the dense path within the tolerance, its straight segments meet at their vertex as
   *  drawn (as the post kept them), with no fillet arc rounding it. A fillet adds a move per vertex and rounds inside
   *  the corner, leaving stock there. Default: fillet (Adaptive's fit, unchanged). */
  sharpStraight?: boolean;
  /** A family may retain its original stretch when the fit violates its geometric limits. */
  acceptsFit?: (from: ToolpathMove, moves: readonly ToolpathMove[]) => boolean;
}

/** Equal within this, two headings are one heading (radians). */
const HEADING_EPS = 1e-6;

function unitOf(x: number, y: number): V2 | null {
  const l = Math.hypot(x, y);
  return l > 1e-12 ? { x: x / l, y: y / l } : null;
}

/** Signed turn from heading u to heading v, radians (+ = left). */
function turnOf(u: V2, v: V2): number {
  return Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y);
}

function rotate(t: V2, angle: number): V2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: t.x * c - t.y * s, y: t.x * s + t.y * c };
}

function linePrimitive(a: V2, b: V2): Primitive | null {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const t = unitOf(b.x - a.x, b.y - a.y);
  if (!t) return null;
  return { a, b, arc: false, cx: 0, cy: 0, r: Infinity, ccw: true, sweep: 0, len, t0: t, t1: t };
}

/**
 * The arc that leaves a on heading t and ends at b; a line when b lies straight
 * ahead (or the arc would be flatter than maxArcRadius). Null when b is not
 * ahead of a, or the arc is tighter than minArcRadius.
 */
function tangentPrimitive(a: V2, t: V2, b: V2, p: TangentFitParams): Primitive | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  if (d2 <= 1e-18) return null;
  const along = dx * t.x + dy * t.y;
  const side = t.x * dy - t.y * dx;
  // An arc turning half a turn or more needs wideArcs (2D); Adaptive's fit never makes one.
  if (along <= 0 && (!p.wideArcs || Math.abs(side) <= 1e-9 * Math.sqrt(d2))) return null;
  if (Math.abs(side) <= 1e-12 * Math.sqrt(d2)) return linePrimitive(a, b);
  // Centre on the normal of t at a, equidistant from a and b.
  const signedR = d2 / (2 * side);
  const r = Math.abs(signedR);
  if (r > p.maxArcRadius) return linePrimitive(a, b);
  if (r < p.minArcRadius) return null;
  const sweep = 2 * Math.atan2(Math.abs(side), along);
  const ccw = side > 0;
  return {
    a,
    b,
    arc: true,
    cx: a.x - signedR * t.y,
    cy: a.y + signedR * t.x,
    r,
    ccw,
    sweep,
    len: r * sweep,
    t0: t,
    t1: rotate(t, ccw ? sweep : -sweep),
  };
}

/**
 * The biarc from (a, t0) to (b, t1): two arcs (or lines) meeting tangent at a
 * joint, the first leaving a on t0, the second arriving at b on t1. The joint is
 * the equal-parameter choice (both control legs of length alpha).
 */
function biarcPrimitives(a: V2, t0: V2, b: V2, t1: V2, p: TangentFitParams): Primitive[] | null {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const vv = vx * vx + vy * vy;
  if (vv <= 1e-18) return null;
  const tx = t0.x + t1.x;
  const ty = t0.y + t1.y;
  const vt = vx * tx + vy * ty;
  const denom = 2 * (1 - (t0.x * t1.x + t0.y * t1.y));
  let alpha: number;
  if (denom < 1e-12) {
    const vt1 = vx * t1.x + vy * t1.y;
    if (vt1 <= 0) return null;
    alpha = vv / (4 * vt1);
  } else {
    alpha = (-vt + Math.sqrt(vt * vt + denom * vv)) / denom;
  }
  if (!(alpha > 0) || !Number.isFinite(alpha)) return null;
  const joint = {
    x: (a.x + alpha * t0.x + b.x - alpha * t1.x) / 2,
    y: (a.y + alpha * t0.y + b.y - alpha * t1.y) / 2,
  };
  const first = tangentPrimitive(a, t0, joint, p);
  if (!first) return null;
  const second = tangentPrimitive(joint, first.t1, b, p);
  if (!second) return null;
  return [first, second];
}

function pointOn(prim: Primitive, u: number): V2 {
  if (!prim.arc) return { x: prim.a.x + prim.t0.x * u, y: prim.a.y + prim.t0.y * u };
  const start = Math.atan2(prim.a.y - prim.cy, prim.a.x - prim.cx);
  const angle = start + (prim.ccw ? u / prim.r : -u / prim.r);
  return { x: prim.cx + prim.r * Math.cos(angle), y: prim.cy + prim.r * Math.sin(angle) };
}

/** Distance from q to the primitive, and the arc length along it of the nearest point. */
function nearestOn(prim: Primitive, q: V2): { d: number; u: number } {
  if (!prim.arc) {
    const u = Math.max(0, Math.min(prim.len, (q.x - prim.a.x) * prim.t0.x + (q.y - prim.a.y) * prim.t0.y));
    return { d: Math.hypot(q.x - prim.a.x - prim.t0.x * u, q.y - prim.a.y - prim.t0.y * u), u };
  }
  const start = Math.atan2(prim.a.y - prim.cy, prim.a.x - prim.cx);
  const angle = Math.atan2(q.y - prim.cy, q.x - prim.cx);
  let rel = prim.ccw ? angle - start : start - angle;
  rel = ((rel % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  if (rel <= prim.sweep) {
    return { d: Math.abs(Math.hypot(q.x - prim.cx, q.y - prim.cy) - prim.r), u: rel * prim.r };
  }
  const da = Math.hypot(q.x - prim.a.x, q.y - prim.a.y);
  const db = Math.hypot(q.x - prim.b.x, q.y - prim.b.y);
  return da <= db ? { d: da, u: 0 } : { d: db, u: prim.len };
}

function segmentDistance(q: V2, a: V2, b: V2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(q.x - a.x - t * dx, q.y - a.y - t * dy);
}

/**
 * Is the chain within tol of the dense path pts[s..j], both ways? Every original
 * point must lie within tol of the chain; and the chain, sampled between the
 * places the original points project to (densely enough that an arc cannot bow
 * out between two samples by more than a twentieth of tol), must lie within tol
 * of the original segments around those points.
 */
function chainFits(chain: readonly Primitive[], pts: readonly V2[], s: number, j: number, tol: number): boolean {
  const starts: number[] = [];
  let total = 0;
  let minR = Infinity;
  for (const prim of chain) {
    starts.push(total);
    total += prim.len;
    if (prim.arc) minR = Math.min(minR, prim.r);
  }
  const at = (u: number): V2 => {
    let k = chain.length - 1;
    while (k > 0 && u < starts[k]) k--;
    return pointOn(chain[k], Math.min(chain[k].len, Math.max(0, u - starts[k])));
  };
  const us: number[] = [];
  for (let k = s; k <= j; k++) {
    let best = { d: Infinity, u: 0 };
    chain.forEach((prim, index) => {
      const near = nearestOn(prim, pts[k]);
      if (near.d < best.d) best = { d: near.d, u: starts[index] + near.u };
    });
    if (best.d > tol) return false;
    us.push(k === s ? 0 : k === j ? total : best.u);
  }
  // Between two samples the curve can bow past them by about step^2 / (8 r),
  // here 0.01 * tol, so the samples are held to 0.99 * tol.
  const step = Math.max(1e-3, Math.min(0.25, Number.isFinite(minR) ? Math.sqrt(0.08 * minR * tol) : 0.25));
  const sampleTol = 0.99 * tol;
  for (let k = s; k < j; k++) {
    const lo = Math.min(us[k - s], us[k - s + 1]);
    const hi = Math.max(us[k - s], us[k - s + 1]);
    const count = 3 + Math.ceil((hi - lo) / step);
    const qLo = Math.max(s, k - 1);
    const qHi = Math.min(j - 1, k + 1);
    for (let i = 1; i <= count; i++) {
      const q = at(lo + ((hi - lo) * i) / (count + 1));
      let d = Infinity;
      for (let seg = qLo; seg <= qHi; seg++) d = Math.min(d, segmentDistance(q, pts[seg], pts[seg + 1]));
      if (d > sampleTol) return false;
    }
  }
  return true;
}

/**
 * A sampled source circle below the fitter's minimum radius is still a real
 * primitive, just like an incoming source arc. Recover only circles supported
 * by the entire constant-Z/feed/role run to numerical precision, then apply the
 * usual both-way tolerance check against its chords. Otherwise simplification
 * can turn a smooth, small lead into artificial hard corners that cannot be
 * rounded at minArcRadius. Newly invented fillets keep the normal radius floor.
 */
function recoverSmallSourceArcs(moves: readonly ToolpathMove[], params: TangentFitParams): ToolpathMove[] {
  const out: ToolpathMove[] = [];
  let i = 0;
  while (i < moves.length) {
    const anchor = out[out.length - 1];
    const first = moves[i];
    const eligible = (m: ToolpathMove) => m.type === 'feed' && m.role !== 'helix' && m.role !== 'ramp'
      && !m.preserveLinkGeometry && !params.fixed?.has(m) && m.z === anchor?.z;
    if (!anchor || !eligible(first)) { out.push(first); i++; continue; }
    let end = i;
    while (end + 1 < moves.length && eligible(moves[end + 1]) && moves[end + 1].feed === first.feed
      && moves[end + 1].role === first.role && moves[end + 1].motionRole === first.motionRole) end++;
    const points = [anchor, ...moves.slice(i, end + 1)];
    const circle = points.length >= 4 ? fitCircleEndpointLocked(points) : null;
    if (circle && circle.r < params.minArcRadius
      && points.every(p => Math.abs(Math.hypot(p.x - circle.cx, p.y - circle.cy) - circle.r) <= 1e-7)) {
      const rx = anchor.x - circle.cx, ry = anchor.y - circle.cy;
      const ccw = rx * (first.y - anchor.y) - ry * (first.x - anchor.x) > 0;
      const heading = unitOf(ccw ? -ry : ry, ccw ? rx : -rx);
      const arc = heading && tangentPrimitive(anchor, heading, points[points.length - 1], { ...params, minArcRadius: 0 });
      let sweep = 0;
      let forward = true;
      for (let k = 1; k < points.length; k++) {
        const a = points[k - 1], b = points[k];
        const turn = Math.atan2((a.x - circle.cx) * (b.y - circle.cy) - (a.y - circle.cy) * (b.x - circle.cx),
          (a.x - circle.cx) * (b.x - circle.cx) + (a.y - circle.cy) * (b.y - circle.cy));
        if ((ccw ? turn : -turn) < -1e-9) forward = false;
        sweep += ccw ? turn : -turn;
      }
      // A recovered circle cannot replace a planner corner at an immutable
      // planar neighbour with a different instantaneous heading.
      const immutable = (m: ToolpathMove) => m.type !== 'feed' || m.role === 'helix' || m.role === 'ramp'
        || m.preserveLinkGeometry || params.fixed?.has(m);
      const before = out[out.length - 2];
      const incoming = before && immutable(anchor) && Math.abs(anchor.z - before.z) <= 1e-9 ? exitHeading(anchor, before) : null;
      const next = moves[end + 1], lastPoint = points[points.length - 1];
      const outgoing = next && immutable(next) && Math.abs(next.z - lastPoint.z) <= 1e-9 ? entryHeading(next, lastPoint) : null;
      const matchesBoundary = arc && (!incoming || Math.abs(turnOf(incoming, arc.t0)) <= HEADING_EPS)
        && (!outgoing || Math.abs(turnOf(arc.t1, outgoing)) <= HEADING_EPS);
      if (arc?.arc && arc.sweep < Math.PI - HEADING_EPS && matchesBoundary && forward && Math.abs(sweep - arc.sweep) <= 1e-7
        && chainFits([arc], points, 0, points.length - 1, params.arcTolerance)) {
        out.push({ ...moves[end], type: ccw ? 'arc_ccw' : 'arc_cw', cx: arc.cx, cy: arc.cy });
        i = end + 1;
        continue;
      }
    }
    for (; i <= end; i++) out.push(moves[i]);
  }
  return out;
}

/** The heading a planar move leaves its end point on, given where it started. */
function exitHeading(move: ToolpathMove, from: ToolpathMove | undefined): V2 | null {
  if ((move.type === 'arc_cw' || move.type === 'arc_ccw') && move.cx !== undefined && move.cy !== undefined) {
    const rx = move.x - move.cx;
    const ry = move.y - move.cy;
    return move.type === 'arc_ccw' ? unitOf(-ry, rx) : unitOf(ry, -rx);
  }
  if (move.type !== 'feed' || !from) return null;
  return unitOf(move.x - from.x, move.y - from.y);
}

/** The heading a planar move starts on, given where it starts. */
function entryHeading(move: ToolpathMove, from: V2): V2 | null {
  if ((move.type === 'arc_cw' || move.type === 'arc_ccw') && move.cx !== undefined && move.cy !== undefined) {
    const rx = from.x - move.cx;
    const ry = from.y - move.cy;
    return move.type === 'arc_ccw' ? unitOf(-ry, rx) : unitOf(ry, -rx);
  }
  if (move.type !== 'feed') return null;
  return unitOf(move.x - from.x, move.y - from.y);
}

/**
 * WO-3040: the feed runs collapsePolyline fits, fitted tangent-continuous (see
 * the block comment above). Every other move passes through unchanged, as there.
 */
export function fitTangentRuns(moves: readonly ToolpathMove[], params: TangentFitParams): ToolpathMove[] {
  const tol = params.arcTolerance;
  const cornerRad = (TANGENT_CORNER_DEG * Math.PI) / 180;
  const keepRamps = params.keepRamps ?? (ADAPTIVE_3D_ACTIVE && params.fits === undefined);
  const fits = params.fits ?? ((m: ToolpathMove) => m.role !== 'helix' && (!keepRamps || m.role !== 'ramp') && !m.preserveLinkGeometry);
  const isRunMove = (m: ToolpathMove) => m.type === 'feed' && fits(m);
  const out: ToolpathMove[] = [];
  const n = moves.length;
  let i = 0;
  while (i < n) {
    if (!isRunMove(moves[i])) {
      out.push({ ...moves[i] });
      i++;
      continue;
    }
    // Consecutive feed runs (whatever their feed and role) are fitted as one
    // path, so a run arrives on the heading the next one leaves on; a feed or
    // role change is a breakpoint no primitive spans.
    let groupEnd = i;
    while (groupEnd + 1 < n && isRunMove(moves[groupEnd + 1])) groupEnd++;
    let first = i;
    if (out.length === 0) {
      out.push({ ...moves[first] });
      first++;
    }
    // Runs within the tolerance of the Z the tool stands at are fitted as one
    // planar stretch (each run on its own last Z, as collapsePolyline puts it),
    // as are moves exactly on that Z; a move that changes Z (a ramp, a step
    // down) passes through unchanged and the fit resumes on its new plane.
    let q = first;
    while (q <= groupEnd) {
      const z0 = out[out.length - 1].z;
      let qEnd = q - 1;
      while (qEnd < groupEnd) {
        let rEnd = qEnd + 1;
        while (rEnd < groupEnd && sameRun(moves[rEnd + 1], moves[qEnd + 1])) rEnd++;
        if (!moves.slice(qEnd + 1, rEnd + 1).every(rm => Math.abs(rm.z - z0) <= tol)) break;
        qEnd = rEnd;
      }
      while (qEnd < groupEnd && Math.abs(moves[qEnd + 1].z - z0) <= 1e-9) qEnd++;
      if (qEnd < q) {
        out.push({ ...moves[q] });
        q++;
        continue;
      }
      const authored = moves.slice(q, qEnd + 1);
      const start = out.length;
      fitPlanar(authored, moves[qEnd + 1], tol);
      if (params.acceptsFit) {
        // A stock-sensitive stretch gets a tighter fit before we keep its original moves.
        let accepted = params.acceptsFit(out[start - 1], out.slice(start));
        for (const share of [0.25, 0.0625, 0.015625]) {
          if (accepted) break;
          out.length = start;
          fitPlanar(authored, moves[qEnd + 1], tol * share);
          accepted = params.acceptsFit(out[start - 1], out.slice(start));
        }
        if (!accepted) {
          out.length = start;
          for (const move of authored) out.push({ ...move });
        }
      }
      q = qEnd + 1;
    }
    i = groupEnd + 1;
  }
  return out;

  function sameRun(a: ToolpathMove, b: ToolpathMove): boolean {
    return a.feed === b.feed && motionRoleClass(a.role, a.motionRole) === motionRoleClass(b.role, b.motionRole);
  }

  function fitPlanar(runMoves: ToolpathMove[], next: ToolpathMove | undefined, tol: number): void {
    const anchor = out[out.length - 1];
    // Each run is put on its own last Z, as collapsePolyline puts it.
    const runZ = new Map<ToolpathMove, number>();
    for (let k = runMoves.length - 1; k >= 0; k--) {
      const later = k + 1 < runMoves.length && sameRun(runMoves[k + 1], runMoves[k]) ? runZ.get(runMoves[k + 1]) : undefined;
      runZ.set(runMoves[k], later ?? runMoves[k].z);
    }
    // The distinct points (a zero-length move has no heading), each with the
    // move that arrives at it, whose feed and role the fit keeps.
    const dense: V2[] = [{ x: anchor.x, y: anchor.y }];
    const owner: ToolpathMove[] = [runMoves[0]];
    for (const rm of runMoves) {
      const prev = dense[dense.length - 1];
      if (Math.hypot(rm.x - prev.x, rm.y - prev.y) > 1e-9) {
        dense.push({ x: rm.x, y: rm.y });
        owner.push(rm);
      }
    }
    if (dense.length < 2) {
      for (const rm of runMoves) out.push({ ...rm });
      return;
    }
    // The fit works on the Douglas-Peucker selection of the dense path at half
    // the tolerance (the planner's micro-steps and wobble are not corners),
    // simplified run by run so every feed or role change is a vertex; every
    // curve it fits is judged against the dense path itself. The other half of
    // the tolerance is the fillets' (see below).
    const simplifyEps = 0.5 * tol;
    const vIdx: number[] = [0];
    let from = 0;
    // With lineJoinRatio, a dense vertex where a drawn line meets a sampled curve is kept too.
    const denseLen = (k: number) => Math.hypot(dense[k].x - dense[k - 1].x, dense[k].y - dense[k - 1].y);
    // A step shorter than the tolerance is a jog in the samples, not the start of a sampled curve: it never marks a join.
    const joinFloor = 2 * tol;
    const isJoin = (u: number, v: number) => params.lineJoinRatio !== undefined && Math.min(u, v) >= joinFloor &&
      (u > params.lineJoinRatio * v || v > params.lineJoinRatio * u);
    const denseJoin = (k: number) => k + 1 < dense.length && isJoin(denseLen(k), denseLen(k + 1));
    for (let k = 1; k < dense.length; k++) {
      const fixedBoundary = params.fixed?.has(owner[k]) || (k + 1 < dense.length && params.fixed?.has(owner[k + 1]));
      if (k + 1 < dense.length && sameRun(owner[k + 1], owner[k]) && !denseJoin(k) && !fixedBoundary) continue;
      const kept = douglasPeuckerIndexed(dense.slice(from, k + 1), simplifyEps);
      for (const index of kept.slice(1)) vIdx.push(from + index);
      from = k;
    }
    const pts = vIdx.map(k => dense[k]);
    const last = pts.length - 1;
    // The move whose feed and role segment q keeps, and the run breaks.
    const segOwner = vIdx.slice(1).map(k => owner[k]);
    const runBreak: boolean[] = new Array(last + 1).fill(false);
    for (let k = 1; k < last; k++) runBreak[k] = !sameRun(segOwner[k - 1], segOwner[k]);

    // Each segment's heading. A smooth vertex passes on one heading, the
    // chord-length weighted blend of its two segments (the tangent of the
    // circle through it and its neighbours).
    const seg: V2[] = [];
    const segLen: number[] = [];
    for (let k = 0; k < last; k++) {
      seg.push(unitOf(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y)!);
      segLen.push(Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].y - pts[k].y));
    }
    // ...and no fitted primitive spans that vertex: the line ends there and the arc starts there.
    const lineJoin = (k: number): boolean => k > 0 && k < last && isJoin(segLen[k - 1], segLen[k]);
    const blend = (u: V2, lu: number, v: V2, lv: number): V2 =>
      !isJoin(lu, lv) ? unitOf(u.x * lv + v.x * lu, u.y * lv + v.y * lu) ?? v : lu > lv ? u : v;
    // A vertex that turns more than TANGENT_CORNER_DEG is a corner the planner
    // drew; it keeps its corner, and no fitted primitive spans it.
    const hard: boolean[] = new Array(last + 1).fill(false);
    for (let k = 1; k < last; k++) hard[k] = Math.abs(turnOf(seg[k - 1], seg[k])) > cornerRad;
    hard[last] = true;
    // Start: on the heading the move before the stretch left on, when the path
    // turns smoothly there; else on the first segment (a corner, or no heading).
    const before = exitHeading(anchor, out[out.length - 2]);
    const beforeShared = before !== null && Math.abs(turnOf(before, seg[0])) <= cornerRad;
    let startHeading = beforeShared ? before : seg[0];
    let startShared = beforeShared;
    // End: arrive on the heading the move after the stretch starts on, when the
    // path turns smoothly there (a move this fit does not change).
    const preserveEnd = params.preserveEndHeading && next === undefined
      && Math.hypot(pts[last].x - pts[0].x, pts[last].y - pts[0].y) > 1e-9;
    let endHeading = preserveEnd
      ? unitOf(dense[dense.length - 1].x - dense[dense.length - 2].x, dense[dense.length - 1].y - dense[dense.length - 2].y)!
      : seg[last - 1];
    let endMatched = preserveEnd;
    if (next !== undefined && next.role !== 'helix' && (!keepRamps || next.role !== 'ramp')) {
      const nextHeading = entryHeading(next, pts[last]);
      if (nextHeading !== null && Math.abs(turnOf(seg[last - 1], nextHeading)) <= cornerRad) {
        endHeading = nextHeading;
        endMatched = true;
      }
    }
    // A closed ring with nothing to share at its start (it is entered from
    // above or across a corner) closes on one heading through its seam.
    const closed = last >= 3 && Math.hypot(pts[last].x - pts[0].x, pts[last].y - pts[0].y) <= 1e-9;
    if (closed && !beforeShared && !endMatched && Math.abs(turnOf(seg[last - 1], seg[0])) <= cornerRad) {
      startHeading = endHeading = blend(seg[last - 1], segLen[last - 1], seg[0], segLen[0]);
      endMatched = true;
      startShared = true;
    }

    // Where the dense path is a polygon coarser than the tolerance (its turn at
    // each vertex bows any arc through the vertices past the tolerance off its
    // chords), a segment is kept as the straight line it is and each vertex
    // between two such lines is rounded by a fillet arc tangent to both, inside
    // the corner and within the tolerance of it. straight[q]: segment q is such a
    // line. A vertex beside one straight segment takes that segment's heading,
    // so the fitted curve on its other side arrives on (or leaves along) the line.
    const straight: boolean[] = segOwner.map(move => params.fixed?.has(move) ?? false);
    const tinAt = (k: number): V2 => {
      if (k === last) return straight[last - 1] ? seg[last - 1] : endHeading;
      if (hard[k] || straight[k - 1]) return seg[k - 1];
      if (straight[k]) return seg[k];
      return blend(seg[k - 1], segLen[k - 1], seg[k], segLen[k]);
    };
    const toutAt = (k: number): V2 => {
      if (k === 0) return straight[0] ? seg[0] : startHeading;
      if (hard[k] || straight[k]) return seg[k];
      if (straight[k - 1]) return seg[k - 1];
      return blend(seg[k - 1], segLen[k - 1], seg[k], segLen[k]);
    };
    // A primitive ending at j arrives exactly on tinAt(j), except at a corner
    // or at a stretch end nothing follows on a shared heading. (Arriving on the
    // heading the next stretch was judged from keeps every later fit possible.)
    const freeAt = (j: number): boolean => (j === last ? !endMatched || straight[last - 1] : hard[j]);

    const inflects = (s: number, j: number): boolean => {
      let sign = 0;
      for (let k = Math.max(1, s); k <= Math.min(last - 1, j); k++) {
        const turn = turnOf(seg[k - 1], seg[k]);
        if (Math.abs(turn) <= 1e-9) continue;
        if (sign !== 0 && Math.sign(turn) !== sign) return true;
        sign = Math.sign(turn);
      }
      return false;
    };
    // roam: inside a smooth stretch one arc may also end on its own heading,
    // when the next segment can still be followed from there (so the walk
    // always has a next step) - fewer moves than a biarc to the path's heading.
    const fitTo = (s: number, start: V2, j: number, roam = false): Primitive[] | null => {
      const target = tinAt(j);
      const single = tangentPrimitive(pts[s], start, pts[j], params);
      if (single && chainFits([single], dense, vIdx[s], vIdx[j], tol)) {
        if (freeAt(j) || Math.abs(turnOf(single.t1, target)) <= (params.headingSnap ?? HEADING_EPS)) return [single];
        if (roam && j < last && !hard[j] && !straight[j] && fitTo(j, single.t1, j + 1)) return [single];
      }
      const pair = biarcPrimitives(pts[s], start, pts[j], target, params);
      // An S (two arcs turning opposite ways) only where the path itself turns
      // both ways; elsewhere it would add a wiggle the planner never drew.
      const wiggle = pair !== null && pair[0].arc && pair[1].arc && pair[0].ccw !== pair[1].ccw && !inflects(s, j);
      if (pair && !wiggle && chainFits(pair, dense, vIdx[s], vIdx[j], tol)) return pair;
      return null;
    };

    // Mark the segments no tangent curve can follow on its own. Making one
    // straight changes its neighbours' end headings, so they are judged again.
    const pending: number[] = [];
    for (let k = last - 1; k >= 0; k--) pending.push(k);
    while (pending.length > 0) {
      const k = pending.pop()!;
      if (straight[k] || fitTo(k, toutAt(k), k + 1)) continue;
      straight[k] = true;
      if (k > 0) pending.push(k - 1);
      if (k + 1 < last) pending.push(k + 1);
    }

    // The fillet at a vertex between two straight segments: tangent length d
    // along each, at most half of either segment, and set so the arc passes no
    // further inside the vertex (d * tan(turn / 4)) than the half of the
    // tolerance the simplification left: the line is within simplifyEps of the
    // dense path, the fillet within the rest of the line. A vertex where the
    // feed or role changes gets none: a fillet would move the change off the
    // vertex and carry one run's feed into the other, so it stays sharp.
    const filletD: number[] = new Array(last + 1).fill(0);
    for (let k = 1; k < last; k++) {
      if (hard[k] || runBreak[k] || !straight[k - 1] || !straight[k] || params.sharpStraight) continue;
      const turn = Math.abs(turnOf(seg[k - 1], seg[k]));
      if (turn <= 1e-12) continue;
      const fixedCorner = params.fixed?.has(segOwner[k - 1]) || params.fixed?.has(segOwner[k]);
      const budget = fixedCorner ? Math.min(tol - simplifyEps, params.fixedCornerTolerance ?? tol) : tol - simplifyEps;
      const d = Math.min(segLen[k - 1] / 2, segLen[k] / 2, budget / Math.tan(turn / 4));
      if (d / Math.tan(turn / 2) >= params.minArcRadius) filletD[k] = d;
    }


    // The half-span caps are conservative when both ends already have fillets.
    // Let the following fillet consume the remaining straight span only when
    // the same corner budget permits it, retaining the other span's half-length
    // cap so this compaction cannot consume its neighbouring connector.
    // This removes a connector without moving either neighbouring heading.
    if (params.preserveEndHeading || params.fixed?.size) {
      for (let k = 1; k + 1 < last; k++) {
        if (!(filletD[k] > 0 && filletD[k + 1] > 0)
          || params.fixed?.has(segOwner[k]) || params.fixed?.has(segOwner[k + 1])) continue;
        if (Math.sign(turnOf(seg[k - 1], seg[k])) !== Math.sign(turnOf(seg[k], seg[k + 1]))) continue;
        const left = segOwner[k], right = segOwner[k + 1];
        if (left.feed !== right.feed || left.role !== right.role || left.motionRole !== right.motionRole
          || runZ.get(left) !== runZ.get(right)) continue;
        const d = segLen[k] - filletD[k];
        const turn = Math.abs(turnOf(seg[k], seg[k + 1]));
        if (d <= filletD[k + 1] || d > segLen[k + 1] / 2 || d + filletD[k + 2] > segLen[k + 1]
          || d * Math.tan(turn / 4) > tol - simplifyEps) continue;
        const radius = d / Math.tan(turn / 2);
        if (radius >= params.minArcRadius && radius <= params.maxArcRadius) filletD[k + 1] = d;
      }
    }

    const emit = (prim: Primitive, k: number) => {
      const { feed, role, motionRole } = segOwner[k];
      const inherited = motionRole ? { motionRole } : {};
      const z = runZ.get(segOwner[k])!;
      out.push(prim.arc
        ? { type: prim.ccw ? 'arc_ccw' : 'arc_cw', x: prim.b.x, y: prim.b.y, z, cx: prim.cx, cy: prim.cy, feed, role, ...inherited }
        : { type: 'feed', x: prim.b.x, y: prim.b.y, z, feed, role, ...inherited });
    };

    let s = 0;
    let heading = toutAt(0);
    let at: V2 = pts[0];
    while (s < last) {
      if (straight[s]) {
        // The line, shortened by the fillets at its ends, then the fillet at its
        // end (kept with this segment's feed and role).
        const d = filletD[s + 1];
        const end = { x: pts[s + 1].x - seg[s].x * d, y: pts[s + 1].y - seg[s].y * d };
        const line = linePrimitive(at, end);
        if (line) emit(line, s);
        at = end;
        s++;
        heading = seg[s - 1];
        if (d > 0) {
          const arc = tangentPrimitive(at, seg[s - 1], { x: pts[s].x + seg[s].x * d, y: pts[s].y + seg[s].y * d }, params);
          if (arc) {
            emit(arc, s - 1);
            at = arc.b;
            heading = arc.t1;
          } else {
            emit(linePrimitive(at, pts[s])!, s - 1);
            at = pts[s];
            heading = seg[s];
          }
        } else if (s < last) {
          heading = toutAt(s);
        }
        continue;
      }
      // A smooth stretch runs to the next corner, run break, straight segment
      // or the end.
      let stop = s + 1;
      while (stop < last && !hard[stop] && !runBreak[stop] && !straight[stop] && !lineJoin(stop)) stop++;
      // After a corner (or at a start nothing leads into) the heading is free:
      // besides the segment's own, try the chord's and the tangent of the
      // circle through the dense points, as collapsePolyline would fit them.
      const startFree = s === 0 ? !startShared : hard[s];
      // Where the stretch leaves a move this fit does not change, a free start within headingSnap of that move's
      // heading is tried after it (F2-2D: the 2D builders' own joins are not exactly tangent).
      const snapStart = s === 0 && beforeShared && params.headingSnap !== undefined;
      const startsFor = (j: number): V2[] => {
        if (!startFree && !snapStart) return [heading];
        const options = [heading, seg[s]];
        const chord = unitOf(pts[j].x - pts[s].x, pts[j].y - pts[s].y);
        if (chord) options.push(chord);
        const circle = fitCircleEndpointLocked(dense.slice(vIdx[s], vIdx[j] + 1));
        if (circle) {
          const rx = pts[s].x - circle.cx;
          const ry = pts[s].y - circle.cy;
          const along = unitOf(-ry, rx);
          if (along) options.push(along.x * seg[s].x + along.y * seg[s].y >= 0 ? along : { x: -along.x, y: -along.y });
        }
        return startFree ? options : options.filter(o => Math.abs(turnOf(heading, o)) <= params.headingSnap!);
      };
      let best: { j: number; chain: Primitive[] } | null = null;
      let misses = 0;
      for (let j = s + 1; j <= stop; j++) {
        let chain: Primitive[] | null = null;
        for (const start of startsFor(j)) if (!chain) chain = fitTo(s, start, j, j < stop);
        if (chain) {
          best = { j, chain };
          misses = 0;
        } else if (++misses >= 2) break;
      }
      // A one-span failure need not force a straight connector: a longer
      // tangent biarc on a sampled source circle can reach the original corner on the outgoing chord's
      // heading. Check the original dense interval, without crossing a fixed
      // chord, role change or hard corner, before replacing connector+fillet.
      if (best && best.j === stop && stop + 1 < last && straight[stop] && filletD[stop + 1] > 0
        && !hard[stop] && !hard[stop + 1] && !runBreak[stop] && !runBreak[stop + 1]
        && !lineJoin(stop) && !lineJoin(stop + 1) && (params.preserveEndHeading || params.fixed?.size)) {
        const own = segOwner[s];
        const compatible = segOwner.slice(s, stop + 2).every(m => m.feed === own.feed && m.role === own.role
          && m.motionRole === own.motionRole && runZ.get(m) === runZ.get(own));
        const unfixed = segOwner.slice(s, stop + 1).every(m => !params.fixed?.has(m));
        const ccw = turnOf(seg[stop], seg[stop + 1]) > 0;
        const source = dense.slice(vIdx[s], vIdx[stop + 1] + 1);
        const circle = source.length >= 4 ? fitCircleEndpointLocked(source) : null;
        const sourceCircle = circle && source.every(p => Math.abs(Math.hypot(p.x - circle.cx, p.y - circle.cy) - circle.r) <= 1e-7);
        const start = best.chain[0].t0, target = seg[stop + 1];
        if (compatible && unfixed && sourceCircle && best.chain.some(p => p.arc) && best.chain.every(p => !p.arc || p.ccw === ccw)) {
          const longer = biarcPrimitives(pts[s], start, pts[stop + 1], target, params);
          if (longer && longer.every(p => p.arc && p.ccw === ccw)
            && Math.abs(turnOf(start, longer[0].t0)) <= HEADING_EPS
            && Math.abs(turnOf(longer[longer.length - 1].t1, target)) <= HEADING_EPS
            && chainFits(longer, dense, vIdx[s], vIdx[stop + 1], tol)) best = { j: stop + 1, chain: longer };
        }
      }
      // Never reached (each segment was judged fittable from this heading
      // above); kept so a numerical surprise degrades to the path as drawn.
      if (!best) best = { j: s + 1, chain: [linePrimitive(pts[s], pts[s + 1])!] };
      for (const prim of best.chain) emit(prim, s);
      s = best.j;
      at = pts[s];
      heading = hard[s] && s < last ? seg[s] : best.chain[best.chain.length - 1].t1;
    }
  }
}

/**
 * F2 (owner 11-18 knob-finish seed: finishes fit at a fraction of the tolerance, graded by I2). The fit's share of
 * the tolerance: the same half the adaptive FIT=half policy keeps, leaving the other half for surface sampling.
 * It replaces FINISH_CHORD_BELOW_MM (0.005 mm, spec Q11: "tighter than a machine holds") as the cut-in bound of
 * finishing passes; the bound is now checked against the surface itself (thinIrFeedRunsVerified).
 */
export const FINISH_FIT_SHARE = 0.5
/** F2: probe spacing along a kept chord when it is checked against the surface, mm (at least 3 interior probes). */
const VERIFY_PROBE_MM = 0.25
const VERIFY_MAX_ROUNDS = 24

/**
 * F2. thinIrFeedRuns with the cut-in bound at the fit's share of the tolerance (`belowMm`), then VERIFIED against
 * the surface, not the samples: every kept chord is dropped onto the part with the op's own cutter at probes no more
 * than VERIFY_PROBE_MM apart (`dropAt` returns the cutter-tip height per probe, -Infinity where nothing is judged).
 * A chord below the drop surface by more than `belowMm` gets back the removed original sample nearest its worst
 * probe, and the check repeats. Every kept point is an original sample, so nothing moves off the surface; links,
 * arcs and certified geometry are never touched (same eligibility as thinIrFeedRuns).
 */
async function thinIrFeedRunsVerified<M extends { t: string; x: number; y: number; z: number; f?: number; role?: string; motionRole?: string; preserveLinkGeometry?: true }>(
  moves: readonly M[], epsilon: number, belowMm: number, dropAt: (xy: Float64Array) => Promise<ArrayLike<number>>,
  roles: ReadonlySet<string> = new Set(['cut', 'lead_in']), maxSegmentMm = Infinity): Promise<M[]> {
  const eligible = (m: M) => m.t === 'feed' && !m.preserveLinkGeometry && roles.has(m.role ?? '')
  const same = (a: M, b: M) => a.role === b.role && a.f === b.f && a.motionRole === b.motionRole
  // A run is moves [i, j); the point before it is its kept start (poly index 0).
  const runs: { i: number; j: number; keep: Uint8Array; poly: Float64Array }[] = []
  for (let i = 0; i < moves.length;) {
    const m = moves[i]
    if (!eligible(m) || i === 0) { i++; continue }
    let j = i + 1
    while (j < moves.length && eligible(moves[j]) && same(m, moves[j])) j++
    if (j - i >= 2) {
      const start = moves[i - 1], poly = new Float64Array((j - i + 1) * 3)
      poly.set([start.x, start.y, start.z], 0)
      for (let k = i; k < j; k++) poly.set([moves[k].x, moves[k].y, moves[k].z], (k - i + 1) * 3)
      runs.push({ i, j, keep: simplifyFinishPassKeep(poly, epsilon, belowMm, maxSegmentMm), poly })
    }
    i = j
  }
  for (let round = 0; round < VERIFY_MAX_ROUNDS; round++) {
    // Every kept chord that skips at least one sample, with its probes.
    const chords: { run: number; a: number; b: number; first: number; ts: number[] }[] = []
    const xy: number[] = []
    for (const [r, run] of runs.entries()) {
      const P = run.poly, n = P.length / 3
      for (let a = 0; a < n - 1;) {
        let b = a + 1
        while (!run.keep[b]) b++
        if (b - a >= 2) {
          const len = Math.hypot(P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1])
          const k = Math.max(4, Math.ceil(len / VERIFY_PROBE_MM)), ts: number[] = []
          for (let q = 1; q < k; q++) ts.push(q / k)
          chords.push({ run: r, a, b, first: xy.length / 2, ts })
          for (const t of ts) xy.push(P[3 * a] + t * (P[3 * b] - P[3 * a]), P[3 * a + 1] + t * (P[3 * b + 1] - P[3 * a + 1]))
        }
        a = b
      }
    }
    if (chords.length === 0) break
    const drop = await dropAt(Float64Array.from(xy))
    let added = 0
    for (const c of chords) {
      const P = runs[c.run].poly
      let worst = belowMm + 1e-9, worstT = -1
      for (const [q, t] of c.ts.entries()) {
        const below = drop[c.first + q] - (P[3 * c.a + 2] + t * (P[3 * c.b + 2] - P[3 * c.a + 2]))
        if (below > worst) { worst = below; worstT = t }
      }
      if (worstT < 0) continue
      // The removed original nearest the worst probe (by position along the chord) comes back.
      const ax = P[3 * c.a], ay = P[3 * c.a + 1], dx = P[3 * c.b] - ax, dy = P[3 * c.b + 1] - ay, len2 = dx * dx + dy * dy
      let best = -1, bestD = Infinity
      for (let k = c.a + 1; k < c.b; k++) {
        const t = len2 > 0 ? ((P[3 * k] - ax) * dx + (P[3 * k + 1] - ay) * dy) / len2 : (k - c.a) / (c.b - c.a)
        if (Math.abs(t - worstT) < bestD) { bestD = Math.abs(t - worstT); best = k }
      }
      runs[c.run].keep[best] = 1
      added++
    }
    if (added === 0) break
  }
  const out: M[] = []
  let r = 0
  for (let i = 0; i < moves.length; i++) {
    const run = runs[r]
    if (run && i === run.i) {
      // A kept run that goes P -> Q -> P -> Q retraces one chord twice: the second pass sweeps nothing the first did
      // not, so it is dropped (P -> Q). Only moves of this run are removed; the run start is never touched.
      let inRun = 0
      for (let k = run.i; k < run.j; k++) {
        if (!run.keep[k - run.i + 1]) continue
        const m = moves[k], n = out.length
        if (inRun >= 2 && n >= 3 && samePoint(out[n - 3], out[n - 1]) && samePoint(out[n - 2], m)) { out.length = n - 2; inRun -= 2 }
        out.push(m)
        inRun++
      }
      i = run.j - 1
      r++
      continue
    }
    out.push(moves[i])
  }
  return out
}

const RETRACE_SAME_MM = 1e-6
const samePoint = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.abs(a.x - b.x) <= RETRACE_SAME_MM && Math.abs(a.y - b.y) <= RETRACE_SAME_MM && Math.abs(a.z - b.z) <= RETRACE_SAME_MM

/**
 * F2 - THE finishing fit (Fit service, TOOLPATH-CORE-DEFINITION-OF-DONE seam 4). Every finishing operation hands its
 * linked IR, its tolerance and its own surface probe (cutter-tip height per XY; -Infinity where nothing is judged)
 * and gets the fitted IR back: thinned within SIMPLIFY_SHARE_OF_TOLERANCE of the tolerance, cut-in bounded by
 * FINISH_FIT_SHARE of it and checked against the surface, and co-centric arc pieces joined (joinCoCentricArcs).
 * Operations never fit on their own.
 */
export function fitFinishFeedRuns<M extends { t: string; x: number; y: number; z: number; f?: number; role?: string; motionRole?: string; preserveLinkGeometry?: true }>(
  moves: readonly M[], tolerance: number, dropAt: (xy: Float64Array) => Promise<ArrayLike<number>>,
  roles: ReadonlySet<string> = FINISH_FIT_ROLES): Promise<M[]> {
  // P1-49: then the linker's co-centric arc pieces post as the arcs they are (the same path).
  return thinIrFeedRunsVerified(moves, tolerance * SIMPLIFY_SHARE_OF_TOLERANCE, tolerance * FINISH_FIT_SHARE, dropAt, roles)
    .then(fitted => joinCoCentricArcs(fitted))
}
/** The roles a finish's fit thins by default: cuts and the lead-ins that follow the surface. */
export const FINISH_FIT_ROLES: ReadonlySet<string> = new Set(['cut', 'lead_in'])

/**
 * F2-2D: the 2D operations' tolerance where their request carries none (Pocket, Contour): the Adaptive default and
 * the post's default arc tolerance, mm.
 */
export const PLANAR_FIT_DEFAULT_TOLERANCE_MM = 0.05
/** F2-2D: the cutting roles the planar fit replaces. Links, entries, ramps and travel keep the geometry they were proved with. */
export const PLANAR_FIT_ROLES: ReadonlySet<string> = new Set(['cut', 'stepover', 'wall_follow', 'finish', 'lead_in', 'lead_out'])
/** F2-2D: segment-length ratio that marks a drawn line meeting a sampled arc (measured on the 2D ops: 3 to 10 give the
 *  same profiles; 5 fits Adaptive with the fewest moves). */
export const PLANAR_LINE_JOIN_RATIO = 5
/** F2-2D: share of the operation's tolerance the planar fit may use: the 2D Adaptive fit's share (smoothAdaptiveIr).
 *  Measured: 0.5 left 4.4 mm3 on the knob contour and raised the plate pocket's peak load 1.43 -> 1.89; 0.25 keeps both
 *  at or under main. */
export const PLANAR_FIT_SHARE = 0.25
/** F2-2D: where a fitted stretch meets a move the fit does not change, it may leave or arrive this far off that
 *  move's heading, radians (2 deg, one chord's turn in the builders'
 *  sampling). The 2D builders' own joins are not exactly tangent (ring arcs disagree by up to
 *  0.04 deg, ring-to-ring transitions arrive up to 0.9 deg off the ring); matching them exactly split each ring piece
 *  into a biarc or a line and three arcs. The post's fit on main kept no heading at all. */
export const PLANAR_HEADING_SNAP_RAD = 2 * Math.PI / 180
/** The move fields the planar fit carries over; a move with any other field (a dwell, a link fact, an entry record) is kept as it is. */
const PLANAR_FIT_FIELDS: ReadonlySet<string> = new Set(['type', 'x', 'y', 'z', 'feed', 'role', 'motionRole'])

/**
 * F2-2D - THE 2D fit (Fit service, seam 4). Every 2D operation's final moves pass here once, on the worker's single
 * response path: each constant-Z cutting run becomes tangent-continuous lines and XY arcs (fitTangentRuns) within
 * PLANAR_FIT_SHARE of the operation's tolerance, the same share the 2D Adaptive fit keeps. A feed or role change is a
 * breakpoint, so every posted feed stays where the load-feed pass put it; links, entries and travel are untouched.
 */
export function fitPlanarFeedRuns(
  moves: readonly ToolpathMove[],
  tolerance: number = PLANAR_FIT_DEFAULT_TOLERANCE_MM,
  acceptsFit?: TangentFitParams['acceptsFit'],
): ToolpathMove[] {
  if (!(tolerance > 0) || moves.length < 3) return [...moves];
  return fitTangentRuns(moves, {
    arcTolerance: tolerance * PLANAR_FIT_SHARE,
    minArcRadius: 0.2,
    acceptsFit,
    maxArcRadius: 10_000,
    lineJoinRatio: PLANAR_LINE_JOIN_RATIO, wideArcs: true, headingSnap: PLANAR_HEADING_SNAP_RAD, sharpStraight: true,
    fits: m => PLANAR_FIT_ROLES.has(m.role ?? '') && Object.keys(m).every(k => PLANAR_FIT_FIELDS.has(k)),
  });
}
