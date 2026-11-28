import { adaptive3dSetting } from '../../kernel/ops/adaptive/mode';
import { PolylinePolicy, selectPolylines } from '../../lib/native/boundedPolyline';
// cam3d rough: immutable retained-wall cleanup after the adaptive bulk pass.
//
// The adaptive bulk path is allowed to reason from mutable remaining stock,
// but its final wall is not. These contours come from a cutter-contact field
// built directly from the selected model. They therefore reset the wall target
// at every level instead of inheriting a scallop from the level above.
//
// RIM LOAD (WO-1253, the 3D twin of the 2D engine's WO-410 CONTOUR RIM contract).
// A cleanup contour is only a legal FINISHING pass where the material standing in
// front of it is a RIM the cutter can skim. Where the bulk pass could not reach --
// a slot narrower than the cutter plus its cap, a corner corridor that never
// admitted a bounded bite -- the contour meets VIRGIN material and, with no guard,
// ploughs it at full width. The coarse engagementPocket rough did exactly that:
// the contour staircased into the 6 mm neck and ran one straight 10.2 mm move down
// its centreline with a 4 mm cutter, 101.7% of a full slot, and WO-100's rule is
// that no move an adaptive strategy emits may exceed its engagement limit.
//
// So when `engagementGuard` is supplied this planner MEASURES each contour on the
// live stock with the same ruler the strategy's own gate uses
// (measurePathEngagement: 2 mm sustained window, the caller's cap), drops the spans
// that would sustain more than the cap, and reports them. It BITES WHAT IT CAN TAKE
// and leaves the rest standing for a finishing operation with a tool that fits --
// out loud, never as a quiet slot and never as a silent drop.
//
// Two deliberate limits on the drop:
//   - load guarding does not fragment a ring that measures clean. Steering may
//     rotate its complete contour only after the cleanup judge accepts it;
//     the original seam remains the fallback.
//   - a rebuilt ring re-enters each retained span with the plain clear-side
//     approach. Radiused lead transitions are a finish-quality nicety, and a ring
//     carrying material the cutter cannot legally contour is not a clean finish
//     ring; keeping the arcs would mean inventing a seam per fragment.

import type { CutterSpec } from '../kernel/types';
import type { IrMove } from '../ir/types';
import { area, type Ring } from '../geom2d';
import { maxTraverseIntrusion, type Box3, type ZDexelField } from '../stock';
import { replayMovesIntoStock, type ToolTipPosition } from './replayStock';
import { measurePathEngagement, slotCrossSectionMm2 } from './pathEngagement';
import { pointInRing } from './cutRegion';
import { LOW_TRAVEL_HEADROOM_MM } from './traverseSafety';
import { effectiveMoveMotion, effectiveMoveRole, isStockCuttingRole, motionRoleClass, liftCensus } from '../../lib/cam/operationManifest';
import { smoothAdaptiveIr, ADAPTIVE_FIT_POLICY } from './smoothPath';
import { flipMetrics, linkTurnMetrics, sharpTurnsWithoutSlowdown } from '../../lib/cam/pathSteering';
import { irToToolpathMoves } from '../ir/toToolpathMoves';
import { estimateRuntimeMs } from '../../lib/cam/runtime';
import type { AdaptiveReturnTiming } from '../../lib/cam/adaptiveClearing2d/engine/repositionTime';
import type { AdaptiveMillingDirection } from '../../lib/cam/types';
import { materialSideForClockwisePlanner } from './millingDirection';

const EPS = 1e-9;
// Pack v4 experiment, opt-in (VITE_ADAPTIVE_3D_SEAM=edge): a cleanup ring is not seamed on a sharp corner. The cutter
// cannot follow a sharp inside corner, so the corner keeps a fillet of stock; a ring entered at the corner takes the
// whole fillet in its first millimetre (the 40% tray load spike, a slot ring of four corners). With the switch each
// long edge gets its midpoint as a vertex (same geometry) and sharp corners are passed over as seams while any other
// vertex can be entered; the ring then reaches each corner along a wall.
const SEAM_OFF_CORNER = adaptive3dSetting('SEAM') === 'edge';
/** R5: rim heights within this of each other are one height for the seam pick (the nearest pose decides). */
const SEAM_RIM_STEP_MM = 0.25;

/** Collinear seam candidates on long edges; the retained-wall geometry is unchanged. */
function withEdgeMidpoints(ring: Ring, minEdge: number): Ring {
  const count = ring.length / 2;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const ax = ring[i * 2], ay = ring[i * 2 + 1];
    const j = (i + 1) % count, bx = ring[j * 2], by = ring[j * 2 + 1];
    out.push(ax, ay);
    if (Math.hypot(bx - ax, by - ay) > minEdge) out.push((ax + bx) / 2, (ay + by) / 2);
  }
  return out.length === ring.length ? ring : Float64Array.from(out);
}
/** Contour length (mm) each side of a pose its tangent is read over (T2 spiral lead). */
const TANGENT_SPAN_MM = 0.3;
/** Spiral lead (T2): clearance past the rim at its start, its shortest run, and run per mm of offset. */
const LEAD_MARGIN_MM = 0.05;
const SPIRAL_LEAD_MIN_MM = 2;
const SPIRAL_LEAD_RUN_PER_DEPTH = 8;

/**
 * Rounds of measure-and-drop per ring. Dropping a span moves the re-entry of the
 * span after it, so the next round measures a different path; three rounds settled
 * every fixture measured for WO-1253 (the engagementPocket neck settles in one).
 * The strategy's own published-path gate is the backstop if a ring never settles.
 */
const MAX_RIM_LOAD_ROUNDS = 4;

// Split only at the local footprint boundary. The retained contour itself
// stays on the model; no artificial closing edge is ever emitted as a wall.
function splitAtRegionBoundary(ring: Ring, region: readonly Ring[]): Ring {
  const out: number[] = [];
  const cross = (ax: number, ay: number, bx: number, by: number): number => ax * by - ay * bx;
  for (let i = 0; i < ring.length; i += 2) {
    const ax = ring[i], ay = ring[i + 1];
    const dx = ring[(i + 2) % ring.length] - ax, dy = ring[(i + 3) % ring.length] - ay;
    const cuts = [0];
    for (const edge of region) for (let j = 0; j < edge.length; j += 2) {
      const ex = edge[(j + 2) % edge.length] - edge[j], ey = edge[(j + 3) % edge.length] - edge[j + 1];
      const determinant = cross(dx, dy, ex, ey);
      if (Math.abs(determinant) < EPS) continue;
      const rx = edge[j] - ax, ry = edge[j + 1] - ay;
      const t = cross(rx, ry, ex, ey) / determinant, u = cross(rx, ry, dx, dy) / determinant;
      if (t > EPS && t < 1 - EPS && u >= -EPS && u <= 1 + EPS) cuts.push(t);
    }
    cuts.sort((a, b) => a - b);
    for (let k = 0; k < cuts.length; k++) {
      if (k && cuts[k] - cuts[k - 1] < EPS) continue;
      out.push(ax + dx * cuts[k], ay + dy * cuts[k]);
    }
  }
  return Float64Array.from(out);
}

function ringPoint(ring: Ring, index: number): { x: number; y: number } {
  const count = ring.length / 2;
  const i = ((index % count) + count) % count;
  return { x: ring[i * 2], y: ring[i * 2 + 1] };
}

function clearSidePoint(
  ring: Ring,
  index: number,
  distance: number,
): { x: number; y: number } | undefined {
  const prior = ringPoint(ring, index - 1);
  const next = ringPoint(ring, index + 1);
  const current = ringPoint(ring, index);
  const dx = next.x - prior.x;
  const dy = next.y - prior.y;
  const length = Math.hypot(dx, dy);
  if (length <= EPS) return undefined;
  // Geom2d convention puts material on the left of both CCW outers and CW
  // holes. The right normal therefore points into machinable/cleared space.
  return {
    x: current.x + (dy / length) * distance,
    y: current.y - (dx / length) * distance,
  };
}

function cutterPoseIsClear(
  stock: ZDexelField,
  cutter: CutterSpec,
  point: { x: number; y: number },
  z: number,
): boolean {
  const hit = maxTraverseIntrusion(stock, {
    x0: point.x, y0: point.y, z0: z,
    x1: point.x, y1: point.y, z1: z,
  }, cutter);
  return hit.intrusionMm <= 1e-3;
}

/**
 * Ask the planner to bound each contour's sustained engagement (WO-1253). Omit it
 * and the planner behaves exactly as it did before: every ring is contoured whole.
 */
export interface WallCleanupEngagementGuard {
  /** Only model-contact spans inside this local floor footprint may be cut. */
  localRegion?: readonly Ring[];
  /** Observation only, reported once per material component by the strategy. */
  onDrop?: (reason: 'unsafe-re-entry' | 'wall-rim-overload') => void;
  /** The stock box the contour runs on -- the replay frame for the measurement. */
  stockBounds: Box3;
  /** The operation's field cell. The replay refines it to resolve the cutter. */
  cellSize: number;
  /** Sustained engagement cap, as a fraction of a full slot at the same depth. */
  capFraction: number;
  /**
   * T2 (D3 P06): widest a zero-radius lead may meet the rim, mm. A straight lead
   * into a rim of depth t is 2 sqrt(2Rt - t^2) wide however short it is; above this
   * width the lead becomes a spiral along the wall. Omitted: always the straight lead.
   */
  leadWidthCapMm?: number;
  /**
   * R3 (Fable LOAD-SPIKE-DESIGN 11-18, pack v4 opt-in VITE_ADAPTIVE_3D_PEEL=corner): the operation's stepdown. Every
   * stretch of the ring that would take more than peelLimitMm2 per mm, cut one stepdown deep, is peeled first, top
   * down, in slices thin enough to stay under that limit, so the ring meets at most one slice there. Both omitted: no
   * peel.
   */
  peelStepMm?: number;
  /** R3: the planner's engagement limit, mm2 of cross-section (LOAD-CAP R1: max(0.75, stepover) x a slot at stepdown). */
  peelLimitMm2?: number;
  /**
   * R2 (pack v4 opt-in VITE_ADAPTIVE_3D_PEEL=level): the rings are the part's contact contours at one level, given
   * while that level is cut. Only their hot stretches are peeled, down to the level itself, and the rings are not
   * ridden: so each corner is cleared at the height it stands, before the levels below meet it.
   */
  peelOnly?: boolean;
  /**
   * Board #28: where the cutter goes after these rings (the next cut's entry). Given only after a level peel moved the
   * cutter away from where the bulk ended: the ring's seam, which is also where it leaves, is then picked nearest this
   * point instead of nearest the cursor, so the ring ends beside the next entry as it did before the peel.
   */
  exitToward?: { x: number; y: number };
  /** Distance ordering hint only; the publication preview emits the actual next entry. */
  orderToward?: { x: number; y: number };
  /**
   * Seam reach (P1-A3D, X part rapid XY +685 mm): the operation's normal cut, mm2 of cross-section (stepover x a slot
   * at stepdown). Under the SEAM=edge lowest-rim rule a seam nearer the tool than the lowest-rim seam is taken when its
   * straight lead fits: the rim it meets (lead width from the rim depth along the lead, times the rim height) is no
   * more than this. A tall sheet (tray 25%, 20 mm) never fits, so it still gets the low seam. Omitted: the lowest rim
   * always wins.
   */
  seamLoadLimitMm2?: number;
  /** Authored fit tolerance used to judge the steering of a candidate as it will be published. */
  toleranceMm?: number;
  /** Operation-local cache of pure fitted geometry, shared by repeated depth contours. */
  steeringFits?: Map<string, number>;
  /** Use the same resolved rates and machine motion as the return planner. */
  returnTiming?: AdaptiveReturnTiming;
  /** Time saved by preceding cleanup seams in this operation, available to a smoother return. */
  seamTimeBudget?: { savedMs: number };
  /** Read-only fitted cleanup replay with its neighboring cut tangents. Full publication proves the operation once. */
  previewCleanup?: (moves: IrMove[], following?: IrMove[]) => IrMove[];
  /** Compare a gradual near-seam lead with the extra rapid travel at the operation's actual rates. */
  seamMotion?: { rapidRate: number; feedRate: number };
}

/** How deep (mm) the rim stands in front of the wall pose, along the straight lead
 *  from `clear` (a proven-clear pose) to `wall`: the wall pose's distance from the
 *  first pose on that line that meets stock. */
function rimDepthAlongLead(
  stock: ZDexelField,
  cutter: CutterSpec,
  clear: { x: number; y: number },
  wall: { x: number; y: number },
  z: number,
): number {
  const length = Math.hypot(wall.x - clear.x, wall.y - clear.y);
  if (length <= EPS) return 0;
  const at = (u: number) => ({ x: clear.x + (wall.x - clear.x) * u, y: clear.y + (wall.y - clear.y) * u });
  if (cutterPoseIsClear(stock, cutter, wall, z)) return 0;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (cutterPoseIsClear(stock, cutter, at(mid), z)) lo = mid; else hi = mid;
  }
  return (1 - lo) * length;
}

/** Distance from a point to a closed ring's edges. */
function distanceToRing(ring: Ring, p: { x: number; y: number }): number {
  const count = ring.length / 2;
  let best = Infinity;
  for (let i = 0; i < count; i++) {
    const ax = ring[2 * i], ay = ring[2 * i + 1];
    const j = (i + 1) % count;
    const bx = ring[2 * j], by = ring[2 * j + 1];
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const u = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + u * dx - p.x, ay + u * dy - p.y));
  }
  return best;
}

/** Lead width of a straight approach into a flat rim of depth t (a concave wall reads wider). */
function straightLeadWidth(radius: number, t: number): number {
  if (t <= 0) return 0;
  if (t >= radius) return 2 * radius;
  return 2 * Math.sqrt(2 * radius * t - t * t);
}

/** A contour span left standing because contouring it would have cut over the cap. */
export interface WallRimOverload {
  z: number;
  /** Midpoint of the dropped span. */
  x: number;
  y: number;
  /** Contour length not cut, mm. */
  lengthMm: number;
  /** Worst sustained fraction of a full slot measured over the dropped span. */
  peakFraction: number;
}

interface WallCleanupSeam {
  selection?: { index: number; wall: { x: number; y: number }; clear: { x: number; y: number }; score: number; rim: number };
  entry: ToolTipPosition;
  firstCut: IrMove;
  exit: ToolTipPosition;
  complete: boolean;
  omittedEdges: number[];
  path: IrMove[];
}

export interface WallCleanupPlan {
  /** Internal reference schedule, one slot per source ring. */
  seams: (WallCleanupSeam | undefined)[];
  dropReasons: ('unsafe-re-entry' | 'wall-rim-overload')[];
  moves: IrMove[];
  contourCount: number;
  /**
   * Spans left standing by the engagement guard, deepest-first in emission order.
   * Empty whenever no guard was supplied or every ring measured clean.
   */
  rimOverloads: WallRimOverload[];
}

/**
 * WO-3027: Douglas-Peucker over a closed ring. Every dropped vertex lies within
 * `epsilon` of the chord that replaces it, so the ring moves at most `epsilon`
 * from where it was located; winding and the kept vertices are unchanged.
 * A ring that would fall below a triangle is returned as it was.
 */
export function simplifyClosedRing(ring: Ring, epsilon: number): Ring {
  return simplifyClosedRings([ring], epsilon)[0];
}

/** Batch independent rings while preserving original-buffer fallback ownership. */
export function simplifyClosedRings(rings: readonly Ring[], epsilon: number): Ring[] {
  if (!rings.length) return [];
  const selected = selectPolylines(rings, epsilon, PolylinePolicy.ClosedRing);
  let base = 0;
  return rings.map((ring, r) => {
    const offset = base;
    base += ring.length / 2;
    if (selected.originals[r]) return ring;
    const indices = selected.indices.subarray(selected.offsets[r], selected.offsets[r + 1]);
    const out = new Float64Array(indices.length * 2);
    indices.forEach((i, k) => { out[2 * k] = ring[2 * (i - offset)]; out[2 * k + 1] = ring[2 * (i - offset) + 1]; });
    return out;
  });
}

/** Rank the fitted cutting run with the same run boundaries as publication. */
function cleanupFlips(moves: IrMove[], tolerance: number, timing: AdaptiveReturnTiming, cache?: Map<string, number>): number {
  // Earlier rapids do not enter the fit or its flip runs; retain the exact
  // preceding anchor of the first cut and normalize only the constant Z offset.
  const first = moves.findIndex(m => m.t !== 'rapid');
  const run = moves.slice(Math.max(0, first - 1));
  const z = run[0]?.z ?? 0;
  const key = cache ? JSON.stringify([tolerance, run.map(m => [m.t,m.x,m.y,m.z-z,m.i,m.j,m.cw,m.f,m.role,m.motionRole,m.preserveLinkGeometry])]) : undefined;
  const cached = key === undefined ? undefined : cache?.get(key);
  if (cached !== undefined) return cached;
  const result = flipMetrics(irToToolpathMoves({ moves: smoothAdaptiveIr(moves, tolerance).moves,
    meta: { strategyId: 'adaptive_rough', cutterId: 'cleanup-seam' } }, timing.feeds)).flips;
  if (key !== undefined && cache && cache.size < 512) cache.set(key, result);
  return result;
}

/** Rebase only the non-cutting approach of an immutable complete ring. */
function approachSeam(seam: WallCleanupSeam, from: ToolTipPosition): IrMove[] {
  const plane = seam.entry.z + LOW_TRAVEL_HEADROOM_MM;
  const prefix: IrMove[] = from.z < plane - EPS ? [{ ...from, z: plane, t: 'rapid', role: 'rapid' }] : [];
  prefix.push({ ...seam.entry, z: plane, t: 'rapid', role: 'rapid' },
    { ...seam.entry, t: 'rapid', role: 'rapid' });
  const start = seam.path.findIndex(move => move.t !== 'rapid');
  return prefix.concat(seam.path.slice(start));
}

interface CleanupMotionScore { sharpTurns: number; spikeRides: number; linkSharpTurns: number; rapidXY: number; totalLiftMm: number; publishedFlips: number; cost: number; lifts: number; liftedLinks: number; retracts: number }

/** Measure the preview with the operation's real clock and the published motion classes. */
function cleanupMotionScore(moves: IrMove[], timing: AdaptiveReturnTiming): CleanupMotionScore {
  const appMoves = irToToolpathMoves({ moves,
    meta: { strategyId: 'adaptive_rough', cutterId: 'cleanup-seam' } }, timing.feeds);
  const cost = estimateRuntimeMs(appMoves, timing.rapidRate, timing.feeds.fastTraverseRate,
    timing.feeds.finishRate, timing.motion, timing.maxVelocityMmMin);
  const isTravel = (move: (typeof appMoves)[number]): boolean => move.type === 'rapid' ||
    (move.role === 'link' && !move.motionRole) ||
    !isStockCuttingRole(motionRoleClass(effectiveMoveRole(move), move.motionRole));
  let totalLiftMm = 0, retracts = 0, liftedLinks = 0, lastCutZ: number | undefined, peak = -Infinity, run = 0;
  for (let k = 0; k < appMoves.length; k++) {
    const move = appMoves[k], from = appMoves[k - 1], motion = effectiveMoveMotion(move);
    if (motion === 'pass') {
      if (lastCutZ !== undefined && run && peak > Math.max(lastCutZ, move.z) + 1e-4) liftedLinks++;
      lastCutZ = move.z; peak = -Infinity; run = 0;
    } else {
      run++;
      peak = Math.max(peak, move.z, from?.z ?? move.z);
    }
    if ((move.type === 'rapid' || motion === 'air') && from && move.z > from.z + 1e-4) retracts++;
    if (isTravel(move) && from && move.z > from.z + 1e-9) totalLiftMm += move.z - from.z;
  }
  const links = linkTurnMetrics(appMoves);
  const rapidXY = appMoves.reduce((n, m, i) => n + (i && m.type === 'rapid'
    ? Math.hypot(m.x - appMoves[i - 1].x, m.y - appMoves[i - 1].y) : 0), 0);
  return { sharpTurns: sharpTurnsWithoutSlowdown(appMoves), spikeRides: links.linkSpikeRides,
    linkSharpTurns: links.linkSharpTurns, rapidXY, totalLiftMm, publishedFlips: flipMetrics(appMoves).flips, cost, lifts: liftCensus(appMoves, isTravel).lifts, liftedLinks, retracts };
}

/**
 * Build low-link candidates plus lateral leads into immutable wall contours.
 * Traverse safety validates/reroutes the rapid candidates afterward; only the
 * lead and contour are cutting moves.
 */
export function planWallCleanup(
  rings: readonly Ring[],
  stock: ZDexelField,
  cutter: CutterSpec,
  z: number,
  initialTip: ToolTipPosition | null,
  leadDistance: number,
  millingDirection: AdaptiveMillingDirection,
  leadInRadius = 0,
  leadOutRadius = 0,
  maxArcChord = 0.05,
  engagementGuard?: WallCleanupEngagementGuard,
  // Internal passes: proposals are accepted only by the outer cleanup judge.
  referenceOnly = false,
  proposalsOnly = false,
): WallCleanupPlan {
  const reference = !referenceOnly && (rings.length > 1 || proposalsOnly) && SEAM_OFF_CORNER && engagementGuard?.returnTiming &&
    engagementGuard.seamLoadLimitMm2 !== undefined && (engagementGuard.previewCleanup !== undefined || proposalsOnly) &&
    engagementGuard.peelStepMm === undefined && !engagementGuard.peelOnly && leadInRadius <= EPS && leadOutRadius <= EPS
    ? planWallCleanup(rings, stock, cutter, z, initialTip, leadDistance, millingDirection,
      leadInRadius, leadOutRadius, maxArcChord, { ...engagementGuard, onDrop: undefined }, true)
    : undefined;
  // Joint steering addresses interacting complete contours. Keep an isolated
  // contour on its established load-proved seam, including its original drops.
  if (reference && !proposalsOnly && reference.seams.filter(seam => seam?.complete).length < 2) {
    for (const reason of reference.dropReasons) engagementGuard?.onDrop?.(reason);
    return reference;
  }
  const seams: (WallCleanupSeam | undefined)[] = new Array(rings.length);
  const pendingRings = new Map<number, WallCleanupPlan>();
  let steeringChanged = false;
  const savedMs = engagementGuard?.seamTimeBudget?.savedMs ?? 0;
  const dropReasons: WallCleanupPlan['dropReasons'] = [];
  const onDrop = (reason: WallCleanupPlan['dropReasons'][number]): void => {
    dropReasons.push(reason);
    if (!reference && !referenceOnly) engagementGuard?.onDrop?.(reason);
  };
  const moves: IrMove[] = [];
  let cursor = initialTip;
  let contourCount = 0;
  const rimOverloads: WallRimOverload[] = [];
  // The guard measures each ring against the material actually standing when THAT
  // ring is cut, so accepted rings are carved into this working copy as they go.
  // The caller's field is never touched.
  const guardStock = engagementGuard ? stock.clone() : undefined;
  const seamLoadLimit = SEAM_OFF_CORNER ? engagementGuard?.seamLoadLimitMm2 : undefined;

  const push = (move: IrMove): void => {
    if (cursor && cursor.x === move.x && cursor.y === move.y && cursor.z === move.z) return;
    moves.push(move);
    cursor = { x: move.x, y: move.y, z: move.z };
  };

  /**
   * A move sink with its own cursor, so a candidate contour can be BUILT and
   * MEASURED before anything is committed. `steps` records, per emitted move, the
   * contour segment it belongs to (0 for a reposition that cuts nothing), which is
   * how an over-cap window is traced back to the segment the guard must drop.
   */
  const sequencer = (from: ToolTipPosition | null) => {
    const out: IrMove[] = [];
    const steps: number[] = [];
    let cur = from;
    return {
      out,
      steps,
      push(move: IrMove, step: number): void {
        if (cur && cur.x === move.x && cur.y === move.y && cur.z === move.z) return;
        out.push(move);
        steps.push(step);
        cur = { x: move.x, y: move.y, z: move.z };
      },
      get cursor(): ToolTipPosition | null {
        return cur;
      },
    };
  };

  const localRegion = engagementGuard?.localRegion;
  const insideLocal = (x: number, y: number): boolean => !localRegion || localRegion.reduce((winding, boundary) =>
    winding + (pointInRing(boundary, x, y) ? (area(boundary) > 0 ? 1 : -1) : 0), 0) > 0;
  for (const [ringIndex, sourceRing] of rings.entries()) {
    const pending = pendingRings.get(ringIndex);
    if (pending) {
      for (const move of pending.moves) push(move);
      contourCount += pending.contourCount;
      rimOverloads.push(...pending.rimOverloads);
      seams[ringIndex] = pending.seams[0];
      for (const reason of pending.dropReasons) onDrop(reason);
      if (guardStock) replayMovesIntoStock(guardStock, cutter, pending.moves, null);
      continue;
    }
    const split = localRegion ? splitAtRegionBoundary(sourceRing, localRegion) : sourceRing;
    const ring = SEAM_OFF_CORNER && split.length >= 6
      ? withEdgeMidpoints(split, cutter.diameter) : split;
    const count = ring.length / 2;
    if (count < 3) continue;
    if (localRegion && !Array.from({ length: count }, (_, i) => {
      const a = ringPoint(ring, i), b = ringPoint(ring, i + 1);
      return insideLocal((a.x + b.x) / 2, (a.y + b.y) / 2);
    }).some(Boolean)) continue;
    // Geom2d retained-material rings put material on the left in their
    // canonical winding (CCW exterior, CW pocket wall). The engine has already
    // transformed physical spindle rotation into its CW-planner convention, so
    // conventional (material left) follows the canonical winding and climb
    // (material right, WO-1896) reverses it.
    const materialSide = materialSideForClockwisePlanner(millingDirection);
    const travelStep = materialSide === 'left' ? 1 : -1;
    const useRadiusedTransitions = leadInRadius > EPS || leadOutRadius > EPS;
    type Seam = { index: number; wall: { x: number; y: number }; clear: { x: number; y: number }; score: number; rim: number; rimMm: number };
    let seamCandidates: Seam[] = [];
    let selected:
      | { index: number; wall: { x: number; y: number }; clear: { x: number; y: number }; score: number; rim: number }
      | undefined;
    let radiused:
      | {
          index: number;
          seam: { x: number; y: number };
          tangent: { x: number; y: number };
          normal: { x: number; y: number };
          entry: { x: number; y: number };
          exit: { x: number; y: number };
          score: number;
        }
      | undefined;

    const spiralLeadFor = (index: number, clear: { x: number; y: number }, wall: { x: number; y: number },
      force = false): { x: number; y: number }[] | undefined => {
      const cap = engagementGuard?.leadWidthCapMm;
      if (!(cap !== undefined && cap > 0)) return undefined;
      const R = cutter.diameter / 2;
      const t = rimDepthAlongLead(stock, cutter, clear, wall, z);
      if (!force && straightLeadWidth(R, t) <= cap) return undefined;
      const pt = (k: number) => ringPoint(ring, index + travelStep * k);
      const segmentLength = (k: number) => {
        const a = pt(k - 1), b = pt(k);
        return Math.hypot(b.x - a.x, b.y - a.y);
      };
      // A spiral lead: it follows the contour into the seam from behind, held off
      // the wall by the rim depth (plus a margin) at its start and closing to the
      // wall at the seam, so the cutter takes the rim a little at a time instead
      // of crossing it. Each pose's offset is along the contour's normal read over
      // a span (a field-grid contour steps in X and Y; one step's direction is not
      // the wall's).
      const tangentAt = (k: number): { x: number; y: number } | undefined => {
        const reach = (dir: 1 | -1): { x: number; y: number } => {
          let walked = 0;
          let j = k;
          let p = pt(k);
          while (walked < TANGENT_SPAN_MM && Math.abs(j - k) < count / 4) {
            j += dir;
            const q = pt(j);
            walked += Math.hypot(q.x - p.x, q.y - p.y);
            p = q;
          }
          return p;
        };
        const a = reach(1);
        const b = reach(-1);
        const l = Math.hypot(a.x - b.x, a.y - b.y);
        return l > EPS ? { x: (a.x - b.x) / l, y: (a.y - b.y) / l } : undefined;
      };
      const seam = pt(0);
      const seamTan = tangentAt(0);
      if (!seamTan) return undefined;
      // The clear side: the side the proven-clear pose sits on.
      const clearSign = (clear.x - seam.x) * -seamTan.y + (clear.y - seam.y) * seamTan.x >= 0 ? 1 : -1;
      const offsetEnd = t + LEAD_MARGIN_MM;
      let ringLength = 0;
      for (let k = 1; k <= count; k++) ringLength += segmentLength(k);
      const span = Math.min(ringLength / 2, Math.max(SPIRAL_LEAD_MIN_MM, offsetEnd * SPIRAL_LEAD_RUN_PER_DEPTH));
      // Contour vertices behind the seam, nearest first, with their distance to it.
      const behind: { k: number; d: number }[] = [{ k: 0, d: 0 }];
      for (let k = -1, d = 0; Math.abs(k) < count; k--) {
        d += segmentLength(k + 1);
        behind.push({ k, d });
        if (d >= span) break;
      }
      const total = behind[behind.length - 1].d;
      if (!(total > EPS)) return undefined;
      const lead: { x: number; y: number }[] = [];
      const clearInside = pointInRing(ring, clear.x, clear.y);
      for (let i = behind.length - 1; i >= 1; i--) {
        const { k, d } = behind[i];
        const tan = tangentAt(k);
        if (!tan) return undefined;
        const off = offsetEnd * (d / total);
        const base = pt(k);
        const p = { x: base.x - clearSign * tan.y * off, y: base.y + clearSign * tan.x * off };
        if (pointInRing(ring, p.x, p.y) !== clearInside && distanceToRing(ring, p) > maxArcChord) return undefined;
        lead.push(p);
      }
      if (!cutterPoseIsClear(stock, cutter, lead[0], z)) return undefined;
      return lead;
    };
    let selectedLead: { x: number; y: number }[] | undefined;

    if (useRadiusedTransitions) {
      for (let index = 0; index < count; index++) {
        const start = ringPoint(ring, index);
        const end = ringPoint(ring, index + travelStep);
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const length = Math.hypot(dx, dy);
        if (length <= EPS) continue;
        const tangent = { x: dx / length, y: dy / length };
        const normal = travelStep === 1
          ? { x: tangent.y, y: -tangent.x }
          : { x: -tangent.y, y: tangent.x };
        const seam = { x: (start.x + end.x) * 0.5, y: (start.y + end.y) * 0.5 };
        const entry = leadInRadius > EPS
          ? {
              x: seam.x - leadInRadius * tangent.x + leadInRadius * normal.x,
              y: seam.y - leadInRadius * tangent.y + leadInRadius * normal.y,
            }
          : {
              x: seam.x + leadDistance * normal.x,
              y: seam.y + leadDistance * normal.y,
            };
        const exit = leadOutRadius > EPS
          ? {
              x: seam.x + leadOutRadius * tangent.x + leadOutRadius * normal.x,
              y: seam.y + leadOutRadius * tangent.y + leadOutRadius * normal.y,
            }
          : seam;
        if (!cutterPoseIsClear(stock, cutter, entry, z)) continue;
        if (leadOutRadius > EPS && !cutterPoseIsClear(stock, cutter, exit, z)) continue;
        const toward = engagementGuard?.exitToward ?? cursor;
        const score = toward ? Math.hypot(entry.x - toward.x, entry.y - toward.y) : index;
        if (!radiused || score < radiused.score) {
          radiused = { index, seam, tangent, normal, entry, exit, score };
        }
      }
      if (!radiused) {
        throw new Error(
          `planWallCleanup: requested wall transition radius does not fit in proven-cleared space at z=${z.toFixed(3)}.`,
        );
      }
    }

    // A zero-radius operation deliberately uses the legacy vertex entry path.
    // This keeps existing projects byte-identical until a user opts into arcs.
    if (!useRadiusedTransitions) {
      // Turn over a span of about a millimetre each way: a field contour can draw a sharp corner as a few short
      // chamfer edges, none of which turns much on its own.
      const spanPoint = (index: number, dir: 1 | -1): { x: number; y: number } => {
        const b = ringPoint(ring, index);
        let p = b;
        for (let k = 1; k < count; k++) {
          p = ringPoint(ring, index + dir * k);
          if (Math.hypot(p.x - b.x, p.y - b.y) >= 1) break;
        }
        return p;
      };
      const sharpCorner = (index: number): boolean => {
        const a = spanPoint(index, -1), b = ringPoint(ring, index), c = spanPoint(index, 1);
        const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
        const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
        return lu > EPS && lv > EPS && (ux * vx + uy * vy) / (lu * lv) < Math.SQRT1_2;
      };
      for (const avoidCorners of SEAM_OFF_CORNER ? [true, false] : [false]) {
      const passCandidates: { index: number; wall: { x: number; y: number }; clear: { x: number; y: number }; score: number; rim: number; rimMm: number }[] = [];
      for (let index = 0; index < count; index++) {
        if (avoidCorners && sharpCorner(index)) continue;
        const wall = ringPoint(ring, index);
        for (const scale of [1, 1.5, 2]) {
          const clear = clearSidePoint(ring, index, leadDistance * scale);
          if (!clear || !cutterPoseIsClear(stock, cutter, clear, z)) continue;
          const toward = engagementGuard?.exitToward ?? cursor;
          const distance = toward ? Math.hypot(clear.x - toward.x, clear.y - toward.y) : index;
          // R5 (Architect 11-19): a straight lead meets the rim across its whole height, about 3 mm wide for a 0.4 mm
          // rim and a 6 mm cutter, so the seam goes where the rim stands lowest; the nearest such pose breaks a tie.
          const rimMm = SEAM_OFF_CORNER
            ? maxTraverseIntrusion(stock, { x0: wall.x, y0: wall.y, z0: z, x1: wall.x, y1: wall.y, z1: z }, cutter).intrusionMm
            : 0;
          const rim = SEAM_OFF_CORNER ? Math.round(rimMm / SEAM_RIM_STEP_MM) : 0;
          if (seamLoadLimit !== undefined) passCandidates.push({ index, wall, clear, score: distance, rim, rimMm });
          if (!selected || rim < selected.rim || (rim === selected.rim && distance < selected.score)) {
            selected = { index, wall, clear, score: distance, rim };
          }
          break;
        }
      }
      if (selected && seamLoadLimit !== undefined) {
        // Seam reach: the lowest rim buys a lighter entry, never a longer trip for nothing. Walk the poses nearer
        // than the lowest-rim pick by the same score (to exitToward when given, else the cursor), nearest first; the
        // first whose straight lead meets a rim within one normal cut is the seam. None fits: the lowest-rim pick stands.
        const legacy = selected;
        const R = cutter.diameter / 2;
        const nearer = passCandidates.filter(c => c.score < legacy.score).sort((a, b) => a.score - b.score);
        for (const c of nearer) {
          const height = Math.max(0, c.rimMm);
          const load = height <= 1e-3 ? 0 : straightLeadWidth(R, rimDepthAlongLead(stock, cutter, c.clear, c.wall, z)) * height;
          if (load <= seamLoadLimit) {
            selected = { index: c.index, wall: c.wall, clear: c.clear, score: c.score, rim: c.rim };
            break;
          }
          // A tall but thin rim can be entered gradually along the contour. Price that lead against the
          // whole trip, and prove its short-window load before replacing the low-rim seam.
          const motion = engagementGuard?.seamMotion;
          if (!motion || engagementGuard?.peelOnly || !(motion.rapidRate > 0 && motion.feedRate > 0)) continue;
          const lead = spiralLeadFor(c.index, c.clear, c.wall, true);
          if (!lead?.length) continue;
          const trip = (entry: { x: number; y: number }, wall: { x: number; y: number }) =>
            (cursor ? Math.hypot(entry.x - cursor.x, entry.y - cursor.y) : 0)
            + (engagementGuard?.exitToward ? Math.hypot(wall.x - engagementGuard.exitToward.x,
              wall.y - engagementGuard.exitToward.y) : 0);
          let leadLength = 0;
          for (let k = 1; k < lead.length; k++) leadLength += Math.hypot(lead[k].x - lead[k - 1].x, lead[k].y - lead[k - 1].y);
          leadLength += Math.hypot(c.wall.x - lead.at(-1)!.x, c.wall.y - lead.at(-1)!.y);
          const extraFeed = leadLength - Math.hypot(legacy.clear.x - legacy.wall.x, legacy.clear.y - legacy.wall.y);
          const savedRapid = trip(legacy.clear, legacy.wall) - trip(lead[0], c.wall);
          if (savedRapid / motion.rapidRate <= extraFeed / motion.feedRate) continue;
          const slot = slotCrossSectionMm2(cutter, engagementGuard!.stockBounds.maxZ - z);
          if (!(slot > 0)) continue;
          const trial: IrMove[] = [{ t: 'rapid', ...lead[0], z, role: 'rapid' },
            ...lead.slice(1).map(p => ({ t: 'feed' as const, ...p, z, role: 'finish' as const })),
            { t: 'feed', ...c.wall, z, role: 'finish' }];
          const measured = measurePathEngagement(trial, engagementGuard!.stockBounds, engagementGuard!.cellSize,
            cutter, { sampling: 'move-boundaries', startingStock: guardStock ?? stock, windowMm: SEAM_RIM_STEP_MM, capFraction: seamLoadLimit / slot });
          if (measured.peakFraction * slot > seamLoadLimit) continue;
          selected = { index: c.index, wall: c.wall, clear: lead[0], score: c.score, rim: c.rim };
          selectedLead = lead;
          break;
        }
      }
      if (selected) { seamCandidates = passCandidates; break; }
      }
      if (!selected) {
        // A retained-model silhouette can coincide with the untouched stock
        // perimeter. That is not a machinable wall in this operation: there
        // is no material-side access and therefore no legal cutter-centre
        // contour to emit. Skip only this inaccessible ring; reachable model
        // walls (including an exterior base with stock around it) still own a
        // complete cleanup contour.
        onDrop('unsafe-re-entry');
        continue;
      }
    }

    // WO-1270: a reposition between spans is a rapid over the floor this level
    // just cut; it keeps the same headroom every low traverse keeps.
    const original = reference?.seams[ringIndex]?.selection;
    if (original) {
      const index = Array.from({ length: count }, (_, i) => i).find(i => {
        const p = ringPoint(ring, i);
        return p.x === original.wall.x && p.y === original.wall.y;
      })!;
      selected = { ...original, index };
    }
    const linkZ = z + LOW_TRAVEL_HEADROOM_MM;
    let baseIndex = radiused ? radiused.index : selected!.index;
    // Contour points in travel order: pt(0) is the seam vertex, pt(k) the vertex
    // reached by segment k, and pt(count) closes the ring back onto pt(0).
    const pt = (k: number): { x: number; y: number } => ringPoint(ring, baseIndex + travelStep * k);
    const segmentLength = (k: number): number => {
      const a = pt(k - 1);
      const b = pt(k);
      return Math.hypot(b.x - a.x, b.y - a.y);
    };

    const emitQuarterArc = (
      q: ReturnType<typeof sequencer>,
      radius: number,
      kind: 'in' | 'out',
      step: number,
    ): void => {
      if (radius <= EPS) {
        q.push({ t: 'feed', x: radiused!.seam.x, y: radiused!.seam.y, z, role: 'finish' }, step);
        return;
      }
      const center = {
        x: radiused!.seam.x + radius * radiused!.normal.x,
        y: radiused!.seam.y + radius * radiused!.normal.y,
      };
      const steps = Math.max(4, Math.ceil((Math.PI * radius * 0.5) / Math.max(maxArcChord, 0.005)));
      for (let arcStep = 1; arcStep <= steps; arcStep++) {
        const angle = (Math.PI * 0.5 * arcStep) / steps;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const x = kind === 'in'
          ? center.x - radius * (radiused!.tangent.x * cos + radiused!.normal.x * sin)
          : center.x + radius * (radiused!.tangent.x * sin - radiused!.normal.x * cos);
        const y = kind === 'in'
          ? center.y - radius * (radiused!.tangent.y * cos + radiused!.normal.y * sin)
          : center.y + radius * (radiused!.tangent.y * sin - radiused!.normal.y * cos);
        q.push({ t: 'feed', x, y, z, role: 'finish' }, step);
      }
    };

    // T2 (D3 P06, Architect 11-13: fix spikes in the engine). The zero-radius lead
    // runs straight from the clear pose into the wall. Over a thin rim that is a
    // skim, but where the bulk pass left a thick rim (plate shaft bore: 0.7 mm
    // after a 0.3 mm helix) the cutter meets it across most of its width: one
    // 0.57 mm move read 5.4 mm wide at the feed floor, 1.80x the normal cut.
    // Such a lead becomes a spiral along the wall into the seam, so the cutter
    // takes the rim from its edge. Its start is proven clear like the straight
    // lead's, and every pose stays on the clear side of the wall contour (within
    // the arc chord tolerance of a field-grid step). A thin rim keeps the
    // straight lead, so those rings are unchanged.
    const makeTangentLead = () => selected
      ? spiralLeadFor(selected.index, selected.clear, selected.wall) : undefined;

    let tangentLead = selectedLead ?? makeTangentLead();
    /** The whole ring, exactly as this planner has always emitted it. */
    const buildWholeRing = (from: ToolTipPosition | null): ReturnType<typeof sequencer> => {
      const q = sequencer(from);
      if (q.cursor && q.cursor.z < linkZ - EPS) {
        q.push({ t: 'rapid', x: q.cursor.x, y: q.cursor.y, z: linkZ, role: 'rapid' }, 0);
      }
      const entry = radiused?.entry ?? tangentLead?.[0] ?? selected!.clear;
      q.push({ t: 'rapid', x: entry.x, y: entry.y, z: linkZ, role: 'rapid' }, 0);
      q.push({ t: 'rapid', x: entry.x, y: entry.y, z, role: 'rapid' }, 0);
      // This is part of the wall-finishing pass, not the operation's stock-edge
      // entry. Keeping the roles distinct lets the entry safety gate measure the
      // actual outside-in lead and nothing else.
      if (!radiused) {
        for (const p of tangentLead ?? []) q.push({ t: 'feed', x: p.x, y: p.y, z, role: 'finish' }, 1);
        q.push({ t: 'feed', x: selected!.wall.x, y: selected!.wall.y, z, role: 'finish' }, 1);
      } else {
        emitQuarterArc(q, leadInRadius, 'in', 1);
      }
      for (let step = 1; step <= count; step++) {
        const point = pt(step);
        q.push({ t: 'feed', x: point.x, y: point.y, z, role: 'finish' }, step);
      }
      if (radiused) {
        q.push({ t: 'feed', x: radiused.seam.x, y: radiused.seam.y, z, role: 'finish' }, count);
        if (leadOutRadius > EPS) emitQuarterArc(q, leadOutRadius, 'out', count);
      }
      return q;
    };

    if (reference?.seams[ringIndex]?.complete && selected && seamCandidates.length && seamLoadLimit !== undefined) {
      // Keep candidate ranking out of the hot load-guard planner's bytecode.
      // The reference pass does not execute or allocate this judgement.
      const chooseSteeringSeam = () => {
      // T5: the approach and the wall are one cutting run. Distance alone can
      // move its seam onto a change of curvature and add a steering reversal.
      // Judge the actual lead plus the complete, unchanged contour; clearance
      // and the normal-cut load budget still decide which seams are admissible.
      const nextIndex = reference.seams.findIndex((seam, i) => i > ringIndex && seam !== undefined);
      const nextReference = reference.seams[nextIndex];
      const currentReference = reference.seams[ringIndex]!;
      // Adjacent cutter footprints share a short return. Move those seams
      // together, instead of stranding the following ring across a new lift.
      const shortReturn = nextReference ? Math.hypot(currentReference.exit.x - nextReference.entry.x,
        currentReference.exit.y - nextReference.entry.y) : Infinity;
      const paired = nextReference?.complete && shortReturn < cutter.diameter ? nextReference : undefined;
      const tolerance = engagementGuard?.toleranceMm ?? maxArcChord;
      const parentFits = new Map<number, number>();
      const childFits = new Map<WallCleanupSeam, number>();
      let childProposal: WallCleanupPlan | undefined;
      let childStock: ZDexelField | undefined;
      let childReference: WallCleanupPlan | undefined;
      const steering = (maxFlips = Infinity, preserveNext = false):
        { flips: number; fittedFlips: number; cost: number; nextPlan?: WallCleanupPlan } | undefined => {
        const whole = buildWholeRing(cursor).out;
        const exit = whole.at(-1)!;
        let flips = parentFits.get(baseIndex);
        if (flips === undefined) {
          flips = cleanupFlips(whole, tolerance, engagementGuard!.returnTiming!, engagementGuard?.steeringFits);
          parentFits.set(baseIndex, flips);
        }
        let nextPlan: WallCleanupPlan | undefined;
        if (paired) {
          let fittedChild: WallCleanupSeam;
          if (!preserveNext) {
            if (!childProposal) {
              const futureStock = (guardStock ?? stock).clone();
              // Every complete parent cuts this same wall footprint. Excluding
              // its optional lead leaves a conservative common child field.
              const contour: IrMove[] = Array.from({ length: count }, (_, k) =>
                ({ ...pt(k + 1), z, t: 'feed', role: 'finish' }));
              replayMovesIntoStock(futureStock, cutter, contour, { ...pt(0), z });
              childStock = futureStock;
              childProposal = planWallCleanup([rings[nextIndex]], futureStock, cutter, z,
                null, leadDistance, millingDirection, leadInRadius, leadOutRadius, maxArcChord,
                { ...engagementGuard!, exitToward: undefined, onDrop: undefined,
                  seamTimeBudget: undefined, previewCleanup: undefined,
                  returnTiming: { ...engagementGuard!.returnTiming!, motion: null } }, false, true);
            }
            let child = childProposal;
            const connected = (plan: WallCleanupPlan): boolean => {
              const arrival = plan.seams[0];
              return !!arrival?.complete && maxTraverseIntrusion(childStock!, {
                x0: exit.x, y0: exit.y, z0: z, x1: arrival.entry.x, y1: arrival.entry.y, z1: z,
              }, cutter).intrusionMm <= 1e-3;
            };
            // Keep the short-return search in connected cleared space. Its
            // original child is also re-guarded on the conservative common field.
            if (!connected(child)) {
              childReference ??= planWallCleanup([rings[nextIndex]], childStock!, cutter, z,
                currentReference.exit, leadDistance, millingDirection, leadInRadius, leadOutRadius, maxArcChord,
                { ...engagementGuard!, exitToward: undefined, orderToward: undefined, onDrop: undefined,
                  seamTimeBudget: undefined, previewCleanup: undefined,
                  returnTiming: { ...engagementGuard!.returnTiming!, motion: null } }, false, true);
              child = childReference;
            }
            if (!connected(child)) return undefined;
            const arrival = child.seams[0]!;
            fittedChild = arrival;
            const path = approachSeam(arrival, exit);
            nextPlan = { ...child, moves: path, seams: [{ ...arrival, path }] };
          } else {
            fittedChild = paired;
            const path = approachSeam(paired, exit);
            nextPlan = { moves: path, contourCount: 1, rimOverloads: [],
              seams: [{ ...paired, path }], dropReasons: [] };
          }
          // The child's common-field proposal is cached, so joint fitted
          // steering can order parents before any full publication proof.
          let childFlips = childFits.get(fittedChild);
          if (childFlips === undefined) {
            childFlips = cleanupFlips(nextPlan.moves, tolerance, engagementGuard!.returnTiming!, engagementGuard?.steeringFits);
            childFits.set(fittedChild, childFlips);
          }
          flips += childFlips;
        }
        if (flips > maxFlips) return undefined;
        const next = paired ? reference.seams.slice(nextIndex + 1).find(Boolean) : nextReference;
        const path = [...moves, ...whole, ...(nextPlan?.moves ?? [])];
        const tail = nextPlan?.moves.at(-1) ?? exit;
        const following: IrMove[] | undefined = next ? [
          { ...tail, z: Math.max(tail.z, next.entry.z) + LOW_TRAVEL_HEADROOM_MM, t: 'rapid', role: 'rapid' },
          { ...next.entry, z: Math.max(tail.z, next.entry.z) + LOW_TRAVEL_HEADROOM_MM, t: 'rapid', role: 'rapid' },
          { ...next.entry, t: 'rapid', role: 'rapid' }, next.firstCut,
        ] : undefined;
        {
          const timing = engagementGuard!.returnTiming!;
          const window: IrMove[] = initialTip ? [{ ...initialTip, t: 'feed', role: 'finish' }, ...path] : path;
          // Geometry ranks proposals only. The assembled batch below is
          // admitted by the real fitted stock proof and machine clock.
          let cost = 0;
          let from: ToolTipPosition | undefined;
          for (const move of window.concat(following ?? [])) {
            if (from) cost += Math.hypot(move.x-from.x,move.y-from.y,move.z-from.z)*60000/
              (move.t==='rapid' ? timing.rapidRate : timing.feeds.finishRate);
            from=move;
          }
          const hint = !next ? engagementGuard?.orderToward : undefined;
          if (hint) cost += Math.hypot(tail.x - hint.x, tail.y - hint.y) * 60000 / timing.feeds.fastTraverseRate;
          return { nextPlan, flips, fittedFlips: flips, cost };
        }
      };
      const baseline = steering(Infinity, true);
      // A clean fitted run has no steering reversal to repair. Keep its
      // load-proved seam rather than fitting distance-only alternatives.
      if (baseline && baseline.fittedFlips > 0) {
        let best = { seam: selected!, lead: tangentLead, ...baseline };
        const connectedProposal = () => !proposalsOnly || !initialTip || (Math.hypot(
          (tangentLead?.[0] ?? selected!.clear).x - initialTip.x,
          (tangentLead?.[0] ?? selected!.clear).y - initialTip.y) <= cutter.diameter + EPS && maxTraverseIntrusion(stock, {
          x0: initialTip.x, y0: initialTip.y, z0: z,
          x1: (tangentLead?.[0] ?? selected!.clear).x,
          y1: (tangentLead?.[0] ?? selected!.clear).y, z1: z,
        }, cutter).intrusionMm <= 1e-3);
        if (!connectedProposal()) best.flips = Infinity;
        let changed = false;
        const R = cutter.diameter / 2;
        // Fit and order proposals before the more expensive stock-aware return proof.
        // Accept the first published steering improvement in fitted order;
        // time orders equal fitted candidates, subject to the full budget.
        const proposals: { seam: Seam; lead: typeof tangentLead; flips: number; cost: number }[] = [];
        // Keep shape breakpoints at the fitter's existing simplify tolerance,
        // plus straight-wall midpoints and the established cursor/rim seed.
        // Dense contour samples offer no additional geometric event to judge.
        const closed = Float64Array.from([...ring, ring[0], ring[1]]);
        const simplified = selectPolylines([closed], Math.max(0.002, tolerance * ADAPTIVE_FIT_POLICY.toleranceFraction) / 2,
          PolylinePolicy.Ordered);
        const anchors = new Set<number>();
        for (const i of simplified.indices) {
          anchors.add(i%count);
          const p=ringPoint(ring,i);
          for (const offset of [-1,1]) {
            const q=ringPoint(ring,i+offset);
            if (Math.hypot(p.x-q.x,p.y-q.y)<=tolerance) anchors.add((i+offset+count)%count);
          }
        }
        // Keep the source line/curve transition too; simplification may
        // otherwise skip the first sample beside a long straight wall.
        const transitions = new Set<string>();
        const sourceCount = split.length / 2;
        const corners: number[] = [];
        for (let i=0;i<sourceCount;i++) {
          const a=ringPoint(split,i-1),b=ringPoint(split,i),c=ringPoint(split,i+1);
          const ux=b.x-a.x,uy=b.y-a.y,vx=c.x-b.x,vy=c.y-b.y;
          if (ux*vx+uy*vy<=0 || Math.abs(ux*vy-uy*vx)>EPS*Math.hypot(ux,uy)*Math.hypot(vx,vy)) corners.push(i);
        }
        for (let j=0;j<corners.length;j++) {
          const first=corners[j],last=corners[(j+1)%corners.length];
          const a=ringPoint(split,first),b=ringPoint(split,last);
          if (Math.hypot(b.x-a.x,b.y-a.y)>cutter.diameter) {
            for (const k of [first-1,first,first+1,last-1,last,last+1]) { const p=ringPoint(split,k); transitions.add(`${p.x},${p.y}`); }
          }
        }
        const sourcePoints = new Set(Array.from({length:split.length/2}, (_,i)=>`${split[2*i]},${split[2*i+1]}`));
        const legacy = [...seamCandidates].sort((a,b)=>a.rim-b.rim || (cursor
          ? Math.hypot(a.clear.x-cursor.x,a.clear.y-cursor.y)-Math.hypot(b.clear.x-cursor.x,b.clear.y-cursor.y)
          : a.index-b.index))[0];
        const candidates = seamCandidates.filter(c=>c===legacy || anchors.has(c.index) || transitions.has(`${c.wall.x},${c.wall.y}`) || !sourcePoints.has(`${c.wall.x},${c.wall.y}`));
        for (const candidate of candidates) {
          if (candidate.index === best.seam.index) continue;
          const height = Math.max(0, candidate.rimMm);
          const load = height <= 1e-3 ? 0 : straightLeadWidth(R, rimDepthAlongLead(stock, cutter, candidate.clear, candidate.wall, z)) * height;
          if (load > seamLoadLimit) continue;
          selected = candidate;
          baseIndex = candidate.index;
          tangentLead = makeTangentLead();
          if (!connectedProposal()) continue;
          const estimate = steering(baseline.fittedFlips);
          if (estimate) proposals.push({ seam: candidate, lead: tangentLead, flips: estimate.flips, cost: estimate.cost });
        }
        proposals.sort((a, b) => a.flips - b.flips || a.cost - b.cost);
        let acceptedProxyFlips = Infinity;
        for (const proposal of proposals.slice(0, 1)) {
          // Single-ring leads finish the best fitted tier. Coupled rings
          // accept a safe joint improvement without repeatedly proving ties.
          if (proposal.flips > proposals[0].flips || (!paired && changed && proposal.flips > acceptedProxyFlips)) break;
          selected = proposal.seam;
          baseIndex = selected.index;
          tangentLead = proposal.lead;
          let judged = steering(best.flips);
          if (!judged) continue;
          if (judged.flips < best.flips || (judged.flips === best.flips && judged.cost < best.cost)) {
            best = { seam: proposal.seam, lead: tangentLead, ...judged };
            changed = true;
            acceptedProxyFlips = Math.min(acceptedProxyFlips, proposal.flips);
            if (proposalsOnly || (paired && best.flips < baseline.flips)) break;
          }
        }
        selected = best.seam;
        baseIndex = selected.index;
        tangentLead = best.lead;
        if (changed) steeringChanged = true;
        if (changed && best.nextPlan) pendingRings.set(nextIndex, best.nextPlan);
      }
      };
      chooseSteeringSeam();
    }

    /** A clear-side pose the cutter can descend at to pick the contour up at pt(k). */
    const approachFor = (k: number): { x: number; y: number } | undefined => {
      const index = baseIndex + travelStep * k;
      for (const scale of [1, 1.5, 2]) {
        const clear = clearSidePoint(ring, index, leadDistance * scale);
        if (clear && cutterPoseIsClear(stock, cutter, clear, z)) return clear;
      }
      return undefined;
    };

    /**
     * Only the retained spans, each re-entered on its own clear-side approach.
     * `keep[k]` is whether segment k (pt(k-1) -> pt(k)) may be cut; a span whose
     * head has no reachable approach is surrendered too rather than plunged into.
     */
    const buildRetainedSpans = (
      from: ToolTipPosition | null,
      keep: boolean[],
    ): { q: ReturnType<typeof sequencer>; spans: number; surrendered: boolean[] } => {
      const q = sequencer(from);
      const surrendered = keep.map((kept) => !kept);
      let spans = 0;
      let k = 1;
      while (k <= count) {
        if (!keep[k]) {
          k++;
          continue;
        }
        let last = k;
        while (last + 1 <= count && keep[last + 1]) last++;
        // Walk the head forward to the first vertex the cutter can actually be
        // set down beside. Surrendering the WHOLE span because its first vertex
        // sits in the unreachable stretch (a neck mouth, say) throws away the
        // reachable wall behind it -- 139.5 mm of the engagementPocket's 199 mm
        // ring for the sake of a 12 mm neck, measured.
        let approach: { x: number; y: number } | undefined;
        while (k <= last) {
          approach = approachFor(k - 1);
          if (approach !== undefined) break;
          surrendered[k] = true;
          k++;
        }
        if (approach === undefined) {
          k = last + 1;
          continue;
        }
        const head = pt(k - 1);
        if (q.cursor && q.cursor.z < linkZ - EPS) {
          q.push({ t: 'rapid', x: q.cursor.x, y: q.cursor.y, z: linkZ, role: 'rapid' }, 0);
        }
        q.push({ t: 'rapid', x: approach.x, y: approach.y, z: linkZ, role: 'rapid' }, 0);
        q.push({ t: 'rapid', x: approach.x, y: approach.y, z, role: 'rapid' }, 0);
        q.push({ t: 'feed', x: head.x, y: head.y, z, role: 'finish' }, k);
        for (let i = k; i <= last; i++) {
          const point = pt(i);
          q.push({ t: 'feed', x: point.x, y: point.y, z, role: 'finish' }, i);
        }
        spans++;
        k = last + 1;
      }
      return { q, spans, surrendered };
    };

    /**
     * The move list to MEASURE for a candidate plan.
     *
     * A reposition between spans is emitted just above the floor (`linkZ`) and the
     * traverse-safety pass downstream owns the verdict on it -- it reroutes a link
     * that would hit material over Clearance Height. The engagement replay has no
     * such pass: it carves EVERY sweep it is given, so a raw linkZ hop straight
     * across the pocket would carve a swath the machine never cuts and hand the
     * next span an empty field. That is exactly how the neck hid: the hop over the
     * dropped upper wall cleared the neck in the replay and the lower wall then
     * measured 37.5% where the published path measured 95%.
     *
     * So measurement lifts the repositions to the top of the stock. The descent at
     * the span head stays where it is -- `cutterPoseIsClear` already proved that
     * pose -- and every cutting move is untouched.
     */
    const measurementViewOf = (candidate: ReturnType<typeof sequencer>): IrMove[] =>
      candidate.out.map((move, i) => (
        candidate.steps[i] === 0 && move.t === 'rapid' && move.z > z + EPS
          ? { ...move, z: engagementGuard!.stockBounds.maxZ }
          : move
      ));

    // ---- R3: peel a tall column of rest before the ring meets it -------------
    // The bulk passes above stop short of a pocket wall (they plan on the dilated safety field), so the rest left in
    // a corner stands as a column up to the stock top. Ridden in one pass the ring takes the whole column in its
    // first step past the corner (tray 25%: 70 mm2 against a set 4.5). The ring is measured first, against the
    // planner's own limit at one stepdown; every stretch of it that would take more is peeled top down in slices
    // thin enough to stay under that limit, so the ring meets at most one slice there.
    const peelStep = engagementGuard?.peelStepMm;
    const peelLimit = engagementGuard?.peelLimitMm2;
    const peelOnly = engagementGuard?.peelOnly === true;
    if (peelStep !== undefined && peelStep > 0 && peelLimit !== undefined && peelLimit > 0
      && engagementGuard !== undefined && guardStock !== undefined && !radiused) {
      const peel: IrMove[] = [];
      // Arc length along the ring, in ring-index order.
      const cum = new Float64Array(count + 1);
      for (let i = 0; i < count; i++) {
        const p = ringPoint(ring, i), q = ringPoint(ring, i + 1);
        cum[i + 1] = cum[i] + Math.hypot(q.x - p.x, q.y - p.y);
      }
      const length = cum[count];
      const segmentAt = (s: number): number => {
        let lo = 0, hi = count - 1;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid - 1; }
        return lo;
      };
      const wrap = (s: number): number => ((s % length) + length) % length;
      const pointAt = (s: number): { x: number; y: number } => {
        const w = wrap(s), i = segmentAt(w), p = ringPoint(ring, i), q = ringPoint(ring, i + 1);
        const t = cum[i + 1] > cum[i] ? (w - cum[i]) / (cum[i + 1] - cum[i]) : 0;
        return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
      };
      // The right normal of the ring points into cleared space (see clearSidePoint).
      const clearAt = (s: number): { x: number; y: number } | undefined => {
        const i = segmentAt(wrap(s)), p = ringPoint(ring, i), q = ringPoint(ring, i + 1);
        const dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy);
        if (l <= EPS) return undefined;
        const at = pointAt(s);
        for (const scale of [1, 1.5, 2]) {
          const candidate = { x: at.x + (dy / l) * leadDistance * scale, y: at.y - (dx / l) * leadDistance * scale };
          if (cutterPoseIsClear(guardStock, cutter, candidate, z)) return candidate;
        }
        return undefined;
      };
      // Where the ring would take more than the limit: windows a quarter millimetre long, as the oracle reads them.
      // A long straight move is measured as one sweep, so the ring is cut into quarter-millimetre feeds first.
      const whole = buildWholeRing(cursor);
      const view: IrMove[] = [], viewSteps: number[] = [];
      measurementViewOf(whole).forEach((move, i) => {
        const prev = view[view.length - 1];
        const pieces = prev && move.t === 'feed' ? Math.max(1, Math.ceil(Math.hypot(move.x - prev.x, move.y - prev.y) / 0.25)) : 1;
        for (let k = 1; k <= pieces; k++) {
          view.push(k === pieces ? move : { ...move, x: prev!.x + ((move.x - prev!.x) * k) / pieces, y: prev!.y + ((move.y - prev!.y) * k) / pieces, z: prev!.z + ((move.z - prev!.z) * k) / pieces });
          viewSteps.push(whole.steps[i]);
        }
      });
      const hot: number[] = [];
      if (length > EPS) {
        measurePathEngagement(view, engagementGuard.stockBounds, engagementGuard.cellSize, cutter, {
          sampling: 'move-boundaries',
          windowMm: 0.25,
          capFraction: peelLimit / slotCrossSectionMm2(cutter, peelStep),
          slabDepthsByZ: new Map([[z, peelStep]]),
          startingStock: guardStock,
          onOverCap: (hit) => {
            const step = viewSteps[hit.moveIndex];
            if (step <= 0) return;
            // Segment `step` runs from pt(step - 1) to pt(step); in ring-index order that is segment i below.
            const i = (((travelStep === 1 ? baseIndex + step - 1 : baseIndex - step) % count) + count) % count;
            const p = ringPoint(ring, i), q = ringPoint(ring, i + 1);
            const dx = q.x - p.x, dy = q.y - p.y, l2 = dx * dx + dy * dy;
            const t = l2 > 0 ? Math.max(0, Math.min(1, ((hit.x - p.x) * dx + (hit.y - p.y) * dy) / l2)) : 0;
            const at = cum[i] + t * (cum[i + 1] - cum[i]);
            hot.push(at);
          },
        });
      }
      // Hot places less than a cutter diameter apart are one stretch; each stretch reaches half a diameter past its
      // outermost hot place, so the cutter clears the whole column the ring would have met there.
      const stretches: Array<[number, number]> = [];
      if (hot.length > 0) {
        hot.sort((u, v) => u - v);
        let widest = length - hot[hot.length - 1] + hot[0], start = 0;
        for (let k = 1; k < hot.length; k++) if (hot[k] - hot[k - 1] > widest) { widest = hot[k] - hot[k - 1]; start = k; }
        const ordered = hot.map((_, k) => {
          const index = (start + k) % hot.length;
          return hot[index] + (index < start ? length : 0);
        });
        let from = ordered[0], to = ordered[0];
        for (const s of ordered.slice(1)) {
          if (s - to < cutter.diameter) { to = s; continue; }
          stretches.push([from, to]);
          from = to = s;
        }
        stretches.push([from, to]);
      }
      // R2 (Architect 11-19, #1412): at a level, the ring's hot stretches are one connected pass. The cutter rides the
      // ring at the level from the first hot stretch to the last, the short way round (the widest gap between hot places
      // is left out), so the corners are joined by a cut along the wall, not by a link that climbs over the column.
      if (peelOnly && stretches.length > 1) stretches.splice(0, stretches.length, [stretches[0][0], stretches[stretches.length - 1][1]]);
      // A slice no deeper than keeps a full-width cut under the limit.
      const sliceStep = peelStep * Math.min(1, peelLimit / slotCrossSectionMm2(cutter, peelStep));
      const jobs: Array<{ path: { x: number; y: number }[]; head: { x: number; y: number }; tail: { x: number; y: number }; top: number }> = [];
      for (const [hotFrom, hotTo] of stretches) {
        const a = hotFrom - cutter.diameter / 2;
        const b = Math.min(hotTo + cutter.diameter / 2, a + length);
        const path: { x: number; y: number }[] = [pointAt(a)];
        for (let lap = Math.floor(a / length); lap * length <= b; lap++) {
          for (let i = 0; i < count; i++) {
            const s = cum[i] + lap * length;
            if (s > a + EPS && s < b - EPS) path.push(ringPoint(ring, i));
          }
        }
        path.push(pointAt(b));
        let column = 0;
        const samples = Math.max(1, Math.ceil((b - a) / 0.5));
        for (let k = 0; k <= samples; k++) {
          const c = pointAt(a + ((b - a) * k) / samples);
          column = Math.max(column, maxTraverseIntrusion(guardStock, { x0: c.x, y0: c.y, z0: z, x1: c.x, y1: c.y, z1: z }, cutter).intrusionMm);
        }
        if (!peelOnly && column <= sliceStep + EPS) continue;
        let head = clearAt(a);
        const tail = clearAt(b);
        if (!head || !tail) continue;
        // R2: the level peel enters as the ring does (T2): where the straight lead would cross a rim wider than the
        // cap, it spirals in along the wall from behind, held off by the rim depth and closing onto the ring at `a`.
        let lead: { x: number; y: number }[] = [];
        const cap = engagementGuard.leadWidthCapMm;
        if (peelOnly && cap !== undefined && cap > 0) {
          const t = rimDepthAlongLead(guardStock, cutter, head, pointAt(a), z);
          // The rim it crosses stands the whole column tall here (a level above that measured cool left its rest): a
          // straight lead is also too heavy when its width times that height is over the limit (X part: 2.8 mm x 5 mm).
          if (straightLeadWidth(cutter.diameter / 2, t) > cap || straightLeadWidth(cutter.diameter / 2, t) * column > peelLimit) {
            // Held off by as much as the proven-clear head is (at least the rim depth), closing onto the ring at `a`.
            const offsetEnd = Math.max(t + LEAD_MARGIN_MM, Math.hypot(head.x - pointAt(a).x, head.y - pointAt(a).y));
            const span = Math.min(length / 2, Math.max(SPIRAL_LEAD_MIN_MM, offsetEnd * SPIRAL_LEAD_RUN_PER_DEPTH));
            const steps = Math.max(2, Math.ceil(span / 0.25));
            const spiral: { x: number; y: number }[] = [];
            for (let k = steps; k >= 1; k--) {
              const at = a - (span * k) / steps, i = segmentAt(wrap(at)), p0 = ringPoint(ring, i), p1 = ringPoint(ring, i + 1);
              const dx = p1.x - p0.x, dy = p1.y - p0.y, l = Math.hypot(dx, dy);
              if (l <= EPS) continue;
              const c = pointAt(at), off = (offsetEnd * k) / steps;
              spiral.push({ x: c.x + (dy / l) * off, y: c.y - (dx / l) * off });
            }
            if (spiral.length && cutterPoseIsClear(guardStock, cutter, spiral[0], z)) { head = spiral[0]; lead = spiral.slice(1); }
            // No clear spiral: the column is not entered from the side; it stays for the ring, as without R2 (X part:
            // a 2.8 mm lead into a 5 mm column read 17.4).
            else continue;
          }
        }
        jobs.push({ path: [...lead, ...path], head, tail, top: z + column });
      }
      // One schedule of even slice heights for the whole ring, from its tallest column down, each at most sliceStep
      // and the last one left for the ring itself. Every stretch is cut at each height below its own top, all of them
      // at one height before any goes lower, in a serpentine: so the cutter only ever steps down (fed, on the clear
      // pose it came out on) or moves across at one height. Only the fed slices are this planner's: the shared
      // adaptive linker joins one stretch to the next, and the ring's own approach to the last.
      const tallest = jobs.reduce((top, job) => Math.max(top, job.top - z), 0);
      const slices = Math.ceil(tallest / sliceStep - 1e-9);
      let forward = true;
      let last: { x: number; y: number } | undefined;
      // R2: a level's corners are cut at the level's own height only. A slice between levels would read, to every
      // load gate that takes its slab depths from the heights a path cuts at, as a level of its own.
      for (let j = peelOnly ? slices : 1; j < slices + (peelOnly ? 1 : 0); j++) {
        const sliceZ = peelOnly ? z : z + (tallest * (slices - j)) / slices;
        const order = forward ? jobs : [...jobs].reverse();
        for (const job of order) {
          if (sliceZ >= job.top - EPS) continue;
          const from = forward ? job.head : job.tail, to = forward ? job.tail : job.head;
          if (last && last.x === from.x && last.y === from.y) peel.push({ t: 'feed', x: from.x, y: from.y, z: sliceZ, role: 'finish' });
          else peel.push({ t: 'rapid', x: from.x, y: from.y, z: sliceZ, role: 'rapid' });
          for (const c of forward ? job.path : [...job.path].reverse()) peel.push({ t: 'feed', x: c.x, y: c.y, z: sliceZ, role: 'finish' });
          peel.push({ t: 'feed', x: to.x, y: to.y, z: sliceZ, role: 'finish' });
          last = to;
        }
        forward = !forward;
      }
      if (peel.length) {
        // A level peel can meet a narrow, full-depth neck. Its spiral proves the
        // approach, but does not prove the following wall run's sustained load.
        // Leave an unmachinable run for the guarded wall pass instead of slotting.
        const load = peelOnly ? measurePathEngagement(peel, engagementGuard.stockBounds,
          engagementGuard.cellSize, cutter, {
            sampling: 'move-boundaries',
            startingStock: guardStock,
            capFraction: engagementGuard.capFraction,
            slabDepthsByZ: new Map([[z, peelStep]]),
          }) : undefined;
        if (load && load.overCapLengthMm > EPS) {
          onDrop('wall-rim-overload');
          rimOverloads.push({ z, x: load.peakAt?.x ?? 0, y: load.peakAt?.y ?? 0,
            lengthMm: load.overCapLengthMm, peakFraction: load.peakFraction });
        } else {
          for (const move of peel) push(move);
          replayMovesIntoStock(guardStock, cutter, peel, null);
        }
      }
    }
    if (peelOnly) continue;

    // ---- rim load: measure, drop what would plough, keep the rest -----------
    const permitted = new Array<boolean>(count + 1).fill(true);
    if (localRegion) for (let k = 1; k <= count; k++) {
      const a = pt(k - 1), b = pt(k);
      permitted[k] = insideLocal((a.x + b.x) / 2, (a.y + b.y) / 2);
    }
    const local = permitted.every(Boolean) ? undefined : buildRetainedSpans(cursor, permitted);
    let plan = local?.q ?? buildWholeRing(cursor);
    let planSpans = local?.spans ?? 1;
    let dropped: boolean[] = permitted.map((allowed, i) => allowed && (local?.surrendered[i] ?? false));
    const worstFraction = new Array<number>(count + 1).fill(0);
    if (engagementGuard !== undefined && guardStock !== undefined) {
      const keep = [...permitted];
      for (let round = 0; round < MAX_RIM_LOAD_ROUNDS; round++) {
        const hot = new Set<number>();
        measurePathEngagement(
          measurementViewOf(plan),
          engagementGuard.stockBounds,
          engagementGuard.cellSize,
          cutter,
          {
            // Judge the actual retained path over spatial windows. A long wall
            // can cross an uncut band between cleared stretches; averaging its
            // whole edge hides a sustained slot (P1-122). Hypothetical peel
            // proposals above keep their separate sampling contract.
            sampling: 'spatial',
            capFraction: engagementGuard.capFraction,
            startingStock: guardStock,
            onOverCap: (hit) => {
              const step = plan.steps[hit.moveIndex];
              if (step > 0) {
                hot.add(step);
                if (hit.fraction > worstFraction[step]) worstFraction[step] = hit.fraction;
              }
            },
          },
        );
        if (hot.size === 0) break;
        for (const step of hot) keep[step] = false;
        const retained = buildRetainedSpans(cursor, keep);
        for (let i = 1; i <= count; i++) if (retained.surrendered[i]) keep[i] = false;
        plan = retained.q;
        planSpans = retained.spans;
        dropped = keep.map((kept, i) => permitted[i] && !kept);
      }
    }

    if (plan.out.length === 0) {
      // Every segment of this ring would have ploughed. Say so and leave the wall
      // standing; a finishing operation with a tool that fits owns it now.
      let total = 0;
      let peak = 0;
      for (let k = 1; k <= count; k++) {
        if (!permitted[k]) continue;
        total += segmentLength(k);
        if (worstFraction[k] > peak) peak = worstFraction[k];
      }
      const mid = pt(Math.floor(count / 2));
      onDrop('wall-rim-overload');
      rimOverloads.push({ z, x: mid.x, y: mid.y, lengthMm: total, peakFraction: peak });
      continue;
    }

    const firstCutIndex = plan.out.findIndex(move => move.t !== 'rapid');
    if (firstCutIndex >= 0) seams[ringIndex] = {
      selection: selected, entry: plan.out[Math.max(0, firstCutIndex - 1)], firstCut: plan.out[firstCutIndex], path: plan.out,
      exit: plan.out.at(-1)!, complete: permitted.every(Boolean) && !dropped.some(Boolean),
      omittedEdges: Array.from({ length: count }, (_, edge) => edge + 1)
        .filter(k => !permitted[k] || dropped[k])
        .map(k => ((baseIndex + travelStep * (travelStep === 1 ? k - 1 : k)) % count + count) % count)
        .sort((a, b) => a - b),
    };
    for (const move of plan.out) push(move);
    contourCount += planSpans;
    if (guardStock !== undefined) replayMovesIntoStock(guardStock, cutter, plan.out, null);

    // Group the surrendered segments into contiguous stretches so the report names
    // WHERE the wall was left standing, not just how much of it.
    let runStart = -1;
    for (let k = 1; k <= count + 1; k++) {
      const isDropped = k <= count && dropped[k];
      if (isDropped && runStart < 0) runStart = k;
      if (!isDropped && runStart >= 0) {
        let lengthMm = 0;
        let peak = 0;
        for (let i = runStart; i < k; i++) {
          lengthMm += segmentLength(i);
          if (worstFraction[i] > peak) peak = worstFraction[i];
        }
        const mid = pt(Math.floor((runStart + k - 2) / 2));
        onDrop('wall-rim-overload');
        rimOverloads.push({ z, x: mid.x, y: mid.y, lengthMm, peakFraction: peak });
        runStart = -1;
      }
    }
  }

  let result: WallCleanupPlan = { moves, contourCount, rimOverloads, seams, dropReasons };
  const addedClipping = reference?.seams.some((old, i) => old &&
    (!seams[i] || seams[i]!.omittedEdges.some(edge => !old.omittedEdges.includes(edge))));
  // Even a geometry-only child must keep the load-proved reference coverage.
  if (reference && proposalsOnly && addedClipping) result = reference;
  if (reference && !proposalsOnly && !steeringChanged) {
    for (const reason of reference.dropReasons) engagementGuard?.onDrop?.(reason);
    return reference;
  }
  if (reference && !proposalsOnly) {
    const preview = (path: IrMove[]) => cleanupMotionScore(engagementGuard!.previewCleanup!(path), engagementGuard!.returnTiming!);
    let before: CleanupMotionScore | undefined, after: CleanupMotionScore | undefined;
    if (!addedClipping) {
      try { before = preview(reference.moves); after = preview(moves); }
      catch (error) {
        if (!(error instanceof Error) || error.message !== 'published return: no stock-clear raised connection') throw error;
      }
    }
    if (!before || !after || after.publishedFlips > before.publishedFlips ||
        after.cost > before.cost + savedMs + EPS || after.lifts > before.lifts ||
        after.sharpTurns > before.sharpTurns || after.spikeRides > before.spikeRides ||
        after.linkSharpTurns > before.linkSharpTurns ||
        after.totalLiftMm > before.totalLiftMm + EPS ||
        after.liftedLinks > before.liftedLinks || after.retracts > before.retracts) result = reference;
    if (engagementGuard?.seamTimeBudget) engagementGuard.seamTimeBudget.savedMs =
      result === reference ? savedMs : Math.max(0, savedMs + before!.cost - after!.cost);
    for (const reason of result.dropReasons) engagementGuard?.onDrop?.(reason);
  }
  return result;
}
