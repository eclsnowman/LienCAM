import { surfaceRingMask } from '../../../lib/native/surfaceContours';
import { protectFinishPasses } from '../protectFinishPasses';
import { dropCoveredShortPasses } from './coveredShortPasses';
import { FINISH_FIT_SHARE, fitFinishFeedRuns } from '../../rough/smoothPath';
import { classifyProbedDrops, probeSeedBelow } from '../../kernel/dropClassify';
import type { RasterLinkContext } from '../../../lib/cam/operationManifest';
// Pencil cleanup: find ridges in the excess lift caused by simultaneous
// cutter contact on both sides of a concave corner, thin them, then exact-drop
// the resulting corner curves before passing them to the shared linker.

import type { CutterSpec, GeometryKernel, MeshHandle } from '../../kernel/types';
import type { Ring } from '../../geom2d';
import { validateRings } from '../../geom2d/rings';
import type { ToolpathIR } from '../../ir/types';
import { linkFinishPasses, type PathBuildHeights } from '../../pathbuild';
import { AREA_READ_SPREAD, linkRuntime, resample, sequentialEngagement } from '../../../lib/cam/operationManifest';

export type PencilDirection = 'climb' | 'conventional';

export interface PencilFinishInput {
  linking?: RasterLinkContext;
  mesh: MeshHandle;
  cutter: CutterSpec;
  tolerance: number;
  stockToLeave?: number;
  minFinishZ?: number;
  direction: PencilDirection;
  boundary?: readonly Ring[];
  xyBounds?: { minX: number; minY: number; maxX: number; maxY: number };
  heights: PathBuildHeights;
  zSeed: number;
}

const EPS = 1e-9;
const NEIGHBORS = [-1, -1, 0, -1, 1, -1, -1, 0, 1, 0, -1, 1, 0, 1, 1, 1] as const;

function fail(message: string): never {
  const error = new Error(`pencilFinish: ${message}`);
  error.name = 'PencilFinishError';
  throw error;
}

export function effectivePencilRadius(cutter: CutterSpec): number {
  if (cutter.kind === 'ball') return cutter.diameter / 2;
  if (cutter.kind === 'bull') return cutter.cornerRadius;
  fail('pencil requires a ball or bull-nose end mill with a rolling corner radius');
}

function cutterIdOf(spec: CutterSpec): string {
  return spec.kind === 'bull' ? `bull-d${spec.diameter}-cr${spec.cornerRadius}` : `ball-d${spec.diameter}`;
}

function boundsOf(input: PencilFinishInput): { rings: readonly Ring[]; minX: number; minY: number; maxX: number; maxY: number } {
  let rings: readonly Ring[];
  if (input.boundary) {
    validateRings(input.boundary, 'pencilFinish boundary');
    rings = input.boundary;
  } else if (input.xyBounds) {
    const b = input.xyBounds;
    if (!(b.minX < b.maxX) || !(b.minY < b.maxY)) fail('xyBounds must have positive width and height');
    rings = [new Float64Array([b.minX, b.minY, b.maxX, b.minY, b.maxX, b.maxY, b.minX, b.maxY])];
  } else fail('either boundary or xyBounds is required');
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of rings) for (let i = 0; i < ring.length; i += 2) {
    minX = Math.min(minX, ring[i]); minY = Math.min(minY, ring[i + 1]);
    maxX = Math.max(maxX, ring[i]); maxY = Math.max(maxY, ring[i + 1]);
  }
  return { rings, minX, minY, maxX, maxY };
}

/** Zhang-Suen thinning preserves the positive band's component and branch
 * topology. Its geometric midline is only a tracing scaffold; it is snapped
 * to the cutter-location minimum below before becoming a toolpath. */
/** Exported for the S8 equivalence test only. */
export function thinBandForTopology(source: Uint8Array, nx: number, ny: number): Uint8Array {
  const out = source.slice();
  // WO-6: only band cells can ever be removed. S8: a cell's verdict reads
  // only its 8 neighbours, and each phase decides every removal from the
  // state at its start. So once a phase has looked at every live cell, the
  // next run of that phase only needs the live neighbours of cells removed
  // since (in the last two phase runs): every other cell sees the same
  // neighbourhood and gets the same verdict. Same removals, same result.
  const all: number[] = [];
  for (let i = 0; i < out.length; i++) if (out[i]) all.push(i);
  const seen = new Uint32Array(out.length);
  let stamp = 0;
  let removedLast: number[] = [], removedBefore: number[] = [];
  let runs = 0;
  const candidates = (): number[] => {
    if (runs < 2) return all;
    stamp++;
    const next: number[] = [];
    for (const removed of [removedBefore, removedLast]) for (const r of removed) {
      for (let dy = -nx; dy <= nx; dy += nx) for (let dx = -1; dx <= 1; dx++) {
        const j = r + dy + dx;
        if (j < 0 || j >= out.length || !out[j] || seen[j] === stamp) continue;
        seen[j] = stamp;
        next.push(j);
      }
    }
    return next;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (let phase = 0; phase < 2; phase++) {
      const remove: number[] = [];
      for (const i of candidates()) {
        if (!out[i]) continue;
        const x = i % nx, y = (i - x) / nx;
        if (x < 1 || y < 1 || x >= nx - 1 || y >= ny - 1) continue;
        const q0 = out[i - nx], q1 = out[i - nx + 1], q2 = out[i + 1], q3 = out[i + nx + 1];
        const q4 = out[i + nx], q5 = out[i + nx - 1], q6 = out[i - 1], q7 = out[i - nx - 1];
        const count = q0 + q1 + q2 + q3 + q4 + q5 + q6 + q7;
        if (count < 2 || count > 6) continue;
        const transitions = (!q0 && q1 ? 1 : 0) + (!q1 && q2 ? 1 : 0) + (!q2 && q3 ? 1 : 0) + (!q3 && q4 ? 1 : 0)
          + (!q4 && q5 ? 1 : 0) + (!q5 && q6 ? 1 : 0) + (!q6 && q7 ? 1 : 0) + (!q7 && q0 ? 1 : 0);
        if (transitions !== 1) continue;
        const a = phase === 0 ? q0 * q2 * q4 : q0 * q2 * q6;
        const b = phase === 0 ? q2 * q4 * q6 : q0 * q4 * q6;
        if (a === 0 && b === 0) remove.push(i);
      }
      for (const i of remove) out[i] = 0;
      if (remove.length > 0) changed = true;
      removedBefore = removedLast;
      removedLast = remove;
      runs++;
    }
  }
  return out;
}

function adjacent(index: number, field: Uint8Array, nx: number, ny: number, allowed?: Set<number>): number[] {
  const x = index % nx, y = Math.floor(index / nx), result: number[] = [];
  for (let n = 0; n < NEIGHBORS.length; n += 2) {
    const xx = x + NEIGHBORS[n], yy = y + NEIGHBORS[n + 1];
    if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue;
    const j = yy * nx + xx;
    // T5: a diagonal across an existing orthogonal connection is a shortcut,
    // not a ridge branch. Keeping it makes DFS cut a closed corner both ways.
    if (xx !== x && yy !== y && (field[y * nx + xx] || field[yy * nx + x])) continue;
    if (field[j] && (allowed === undefined || allowed.has(j))) result.push(j);
  }
  return result.sort((a, b) => a - b);
}

/**
 * P1-17 (DI4): THE SKELETON IS CUT EDGE BY EDGE, NEVER AS ONE DEPTH-FIRST WALK.
 *
 * A branching ridge used to become one polyline: a depth-first walk that went out along every branch and
 * came back along it. The way back cut the same corner the other way, so half of every branch was
 * conventional whatever the operator chose, and the whole walk was oriented by one sum over both ways
 * (finishMirrorAB.c3: climb on 47% of matched length). Now each edge of the skeleton graph (a chain of
 * cells between two nodes, a node being an end or a junction) is its own pass, oriented below by its own
 * wall side. The shared linker joins the edges; it decides where to stay down and where to lift.
 */
export function skeletonEdges(skeleton: Uint8Array, nx: number, ny: number): number[][] {
  const degree = (index: number): number => adjacent(index, skeleton, nx, ny).length;
  const usedStep = new Set<string>();
  const stepKey = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
  const edges: number[][] = [];
  const isNode = (index: number): boolean => degree(index) !== 2;
  const follow = (start: number, first: number): number[] => {
    const chain = [start];
    let previous = start, current = first;
    usedStep.add(stepKey(start, first));
    while (true) {
      chain.push(current);
      if (isNode(current) || current === start) break;
      const next = adjacent(current, skeleton, nx, ny).find(j => j !== previous && !usedStep.has(stepKey(current, j)));
      if (next === undefined) break;
      usedStep.add(stepKey(current, next));
      previous = current; current = next;
    }
    return chain;
  };
  for (let index = 0; index < skeleton.length; index++) {
    if (!skeleton[index] || !isNode(index)) continue;
    for (const j of adjacent(index, skeleton, nx, ny)) {
      if (usedStep.has(stepKey(index, j))) continue;
      edges.push(follow(index, j));
    }
  }
  // Closed loops with no node left over.
  for (let index = 0; index < skeleton.length; index++) {
    if (!skeleton[index]) continue;
    for (const j of adjacent(index, skeleton, nx, ny)) {
      if (usedStep.has(stepKey(index, j))) continue;
      edges.push(follow(index, j));
    }
  }
  return edges;
}

function traceSkeleton(skeleton: Uint8Array, nx: number, ny: number, minX: number, minY: number, dx: number, dy: number): Float64Array[] {
  const paths: Float64Array[] = [];
  for (const edge of skeletonEdges(skeleton, nx, ny)) {
    const xyz: number[] = [];
    for (const index of edge) xyz.push(minX + (index % nx) * dx, minY + Math.floor(index / nx) * dy, 0);
    paths.push(new Float64Array(xyz));
  }
  return paths;
}

/** Exported for the #16 retrace test only. */
export function snapToCutterLocationMinimum(
  path: Float64Array,
  band: Uint8Array,
  skeleton: Uint8Array,
  rawZ: Float64Array,
  nx: number,
  ny: number,
  minX: number,
  minY: number,
  dx: number,
  dy: number,
  searchRadius: number,
): Float64Array {
  const result: number[] = [];
  const pointCount = path.length / 3;
  const sampleStep = Math.min(dx, dy) / 2;
  const sampleCount = Math.ceil(searchRadius / sampleStep);
  const inBandHalo = (index: number): boolean => {
    if (band[index]) return true;
    const x = index % nx, y = Math.floor(index / nx);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const xx = x + ox, yy = y + oy;
      if (xx >= 0 && yy >= 0 && xx < nx && yy < ny && band[yy * nx + xx]) return true;
    }
    return false;
  };
  const distinctPoint = (start: number, step: number, x: number, y: number): [number, number] | undefined => {
    for (let i = start; i >= 0 && i < pointCount; i += step) {
      const px = path[i * 3], py = path[i * 3 + 1];
      if (Math.hypot(px - x, py - y) > EPS) return [px, py];
    }
    return undefined;
  };
  const skeletonTangent = (x: number, y: number): [number, number] | undefined => {
    const centerX = Math.round((x - minX) / dx);
    const centerY = Math.round((y - minY) / dy);
    const points: Array<[number, number]> = [];
    for (let oy = -4; oy <= 4; oy++) for (let ox = -4; ox <= 4; ox++) {
      const gx = centerX + ox, gy = centerY + oy;
      if (gx >= 0 && gy >= 0 && gx < nx && gy < ny && skeleton[gy * nx + gx]) {
        points.push([minX + gx * dx, minY + gy * dy]);
      }
    }
    if (points.length < 3) return undefined;
    const meanX = points.reduce((sum, point) => sum + point[0], 0) / points.length;
    const meanY = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    let xx = 0, xy = 0, yy = 0;
    for (const point of points) {
      const px = point[0] - meanX, py = point[1] - meanY;
      xx += px * px;
      xy += px * py;
      yy += py * py;
    }
    const discriminant = Math.hypot(xx - yy, 2 * xy);
    if (discriminant <= EPS || discriminant < (xx + yy) * 0.25) return undefined;
    const angle = Math.atan2(2 * xy, xx - yy) / 2;
    return [Math.cos(angle), Math.sin(angle)];
  };

  // #16: scaffold cells the walk has already passed through (a branching ridge's walk returns to its parent).
  const walked = new Set<string>();
  for (let i = 0; i < pointCount; i++) {
    const x = path[i * 3], y = path[i * 3 + 1];
    const cell = `${Math.round((x - minX) / dx)},${Math.round((y - minY) / dy)}`;
    const forward = !walked.has(cell);
    walked.add(cell);
    const previous = distinctPoint(i - 1, -1, x, y);
    const next = distinctPoint(i + 1, 1, x, y);
    const localTangent = skeletonTangent(x, y);
    const tx = localTangent?.[0] ?? (next?.[0] ?? x) - (previous?.[0] ?? x);
    const ty = localTangent?.[1] ?? (next?.[1] ?? y) - (previous?.[1] ?? y);
    const tangentLength = Math.hypot(tx, ty);
    if (tangentLength <= EPS) {
      result.push(x, y, 0);
      continue;
    }
    const normalX = -ty / tangentLength, normalY = tx / tangentLength;
    let bestX = x, bestY = y, bestZ = Infinity, bestDistance = Infinity;
    const sampled = new Set<number>();
    /**
     * THE SEARCH IS CONFINED TO THE ONE BAND THIS SCAFFOLD POINT SITS IN.
     *
     * Sweeping the whole +/-(2r+cell) line and merely SKIPPING the cells that
     * fall outside the band lets the walk cross the dead ground between two
     * separate corners and snap onto a NEIGHBOUR's band whenever that
     * neighbour holds a lower cutter-location height - which it does on every
     * descending step. Measured on `steps(4, 40, 3)`: the first band's own
     * minimum is the halo cell at 6.000, the next band starts at 5.977, the
     * neighbour wins by 23 microns, and the near corner then receives no pass
     * at all while its pass is re-emitted on a convex rollover that cuts
     * nothing.
     *
     * So each direction walks OUTWARD from the scaffold point and STOPS at the
     * first cell outside the band-or-halo. A cell already sampled is stepped
     * over rather than treated as a boundary: the sample step is half a cell,
     * so consecutive stations legitimately land on the same cell.
     */
    const consider = (index: number, gx: number, gy: number): void => {
      const candidateDistance = Math.hypot(minX + gx * dx - x, minY + gy * dy - y);
      if (rawZ[index] < bestZ - EPS || (Math.abs(rawZ[index] - bestZ) <= EPS && candidateDistance < bestDistance)) {
        bestX = minX + gx * dx;
        bestY = minY + gy * dy;
        bestZ = rawZ[index];
        bestDistance = candidateDistance;
      }
    };
    const visit = (distance: number): 'sampled' | 'repeat' | 'outside' => {
      const gx = Math.round((x + normalX * distance - minX) / dx);
      const gy = Math.round((y + normalY * distance - minY) / dy);
      if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) return 'outside';
      const index = gy * nx + gx;
      if (sampled.has(index)) return 'repeat';
      if (!inBandHalo(index) || !Number.isFinite(rawZ[index])) return 'outside';
      sampled.add(index);
      consider(index, gx, gy);
      return 'sampled';
    };
    visit(0);
    for (const sign of [1, -1]) {
      for (let k = 1; k <= sampleCount; k++) {
        if (visit(sign * k * sampleStep) === 'outside') break;
      }
    }
    // #16 (11-19): each scaffold point snaps on its own normal, and along a corner whose cutter-location floor is
    // flat (bores, boss feet) the exact-height tie goes to whichever trough cell is nearest that point, so two
    // neighbouring scaffold points can land on the trough in reverse order: the trace steps back and forth on
    // one cell (P -> Q -> P -> Q; 28 such retraces on Plate-NEMA17). While the walk moves forward, a snap that
    // returns to the point before last drops the excursion instead. Where the walk itself goes back (a
    // branching ridge returning to its parent) the return is real and stays: dropping it there removed whole
    // branches on the medallion (3,099 returns; rest 104 -> 135 mm3).
    const n = result.length;
    if (forward && n >= 6 && Math.hypot(bestX - result[n - 6], bestY - result[n - 5]) <= EPS) {
      result.length = n - 3;
    } else if (n < 3 || Math.hypot(bestX - result[n - 3], bestY - result[n - 2]) > EPS) {
      result.push(bestX, bestY, 0);
    }
  }
  return new Float64Array(result);
}

/**
 * P1-17: neighbouring scaffold points can snap past each other on a trough (P, Q, then back between
 * them): the trace turns back on itself for a cell or two. Cut climb, that step back is a conventional
 * cut. A point where the trace turns back (more than 120 degrees) within `spikeMm` is dropped.
 */
export function dropSnapSpikes(path: Float64Array, spikeMm: number): Float64Array {
  const pts: number[] = Array.from(path);
  let changed = true;
  while (changed && pts.length >= 9) {
    changed = false;
    for (let i = 3; i + 3 < pts.length; i += 3) {
      const ux = pts[i] - pts[i - 3], uy = pts[i + 1] - pts[i - 2];
      const vx = pts[i + 3] - pts[i], vy = pts[i + 4] - pts[i + 1];
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (lu <= EPS || lv <= EPS) { pts.splice(i, 3); changed = true; break; }
      if (Math.min(lu, lv) <= spikeMm && (ux * vx + uy * vy) / (lu * lv) < -0.5) { pts.splice(i, 3); changed = true; break; }
    }
  }
  return new Float64Array(pts);
}

/**
 * P1-17: a snapped edge that jumps further than a few cells between neighbouring scaffold points has left
 * its trough (a junction, where the scaffold's tangent says nothing about the corner). The jump is not a
 * corner; the edge is split there and each side stands on its own.
 */
export function splitSnapJumps(path: Float64Array, maxStep: number): Float64Array[] {
  const pieces: Float64Array[] = [];
  let start = 0;
  for (let i = 3; i <= path.length; i += 3) {
    const end = i === path.length || Math.hypot(path[i] - path[i - 3], path[i + 1] - path[i - 2]) > maxStep;
    if (!end) continue;
    if (i - start >= 6) pieces.push(path.slice(start, i));
    start = i;
  }
  return pieces;
}

/**
 * P1 (tray lifts after #1701): a Pencil pass that ends a few millimetres from the next one rides
 * the finished surface to it at cutting feed instead of lifting: the cutter-location surface (the
 * same exact drop every pass sample is), sampled at the pass spacing. Where that surface steps
 * (a wall: the ball's centre jumps up or down at a cutter radius from it) the ride goes straight
 * up before it, or straight down after it, never across the step's chord. Every segment is then
 * proved at its midpoint (the drop there is not above the ride) and held to the load the passes it
 * joins take (`bite`, on the stock as cut so far). A ride that fails either proof, misses the
 * model or goes below the finish depth is not taken: the shared linker links the passes as before.
 * Of the passes within reach, the nearest few are tried, nearest first.
 */
export interface CornerRide {
  /** Longest gap (XY) a ride may close. */
  reachMm: number
  /** Most the ride may sit below the surface between proof samples. */
  proofMm: number
  /** How far above the surface the ride's own samples sit (the finish fit may cut a chord into it by this much). */
  clearMm: number
  /** True when the ride (start, moves, end) takes no more stock than the two passes it joins
   *  (indices into the passes chained); omitted = not read. */
  bite?: (xyz: Float64Array, from: number, to: number) => boolean
  /** Told each pass (with its index) and each ride (index -1) in cutting order, so `bite` reads the stock as cut. */
  cut?: (xyz: Float64Array, pass: number) => void
  /** P1-64: how far the lead onto pass `to` rises above it, when the pass's first cuts are heavy; omitted or 0 = no lead. */
  leadRiseMm?: (to: number) => number
}

const RIDE_STEEP = 1;
const RIDE_REACH_DIAMETERS = 4;
const RIDE_TRIES = 4;
/** P1-64: the lead comes down onto the pass at this angle (the shared entry ramp's is 10). */
const LEAD_ANGLE_DEG = 5;
/** P1-64: the lead stays this far into the stock the earlier operations left, so it is never an air move. */
const LEAD_CONTACT_MM = 0.1;
/** P1-64: a lead lower than this eases nothing. */
const LEAD_MIN_RISE_MM = 0.2;

/**
 * P1-64: a ride arrives at the next pass's start at full depth, where the shared linker's entry ramp
 * used to come down along the pass first and take the corner rest ahead of it (tray 25: steps at
 * 25 mm2 and over 370 -> 680 after #1752). The lead puts that back for a pass whose first cuts are
 * heavy: straight up `riseMm` at the pass start, along the pass's own first stretch at that height,
 * and back down it at LEAD_ANGLE_DEG (steeper on a pass shorter than that) onto the start, every point at or above the pass sample under
 * it. The pass then follows from its start. Returns the lead's points between the start (the ride's
 * end) and the start again (the pass's first sample), or none when the pass is too short to lead along.
 */
export function cornerLead(pass: Float64Array, riseMm: number, angleDeg = LEAD_ANGLE_DEG): Float64Array {
  const reach = riseMm / Math.tan((angleDeg * Math.PI) / 180);
  const along: number[] = [0];
  let k = 1;
  for (const n = pass.length / 3; k < n && along[k - 1] < reach && Number.isFinite(pass[k * 3 + 2]); k++)
    along.push(along[k - 1] + Math.hypot(pass[k * 3] - pass[k * 3 - 3], pass[k * 3 + 1] - pass[k * 3 - 2]));
  const length = along[along.length - 1];
  if (!(riseMm > 0) || length < EPS || !Number.isFinite(pass[2])) return new Float64Array(0);
  const out: number[] = [];
  // Up, then along at the rise ...
  for (let j = 0; j < along.length; j++) out.push(pass[j * 3], pass[j * 3 + 1], pass[j * 3 + 2] + riseMm);
  // ... then back down along the pass onto its start.
  for (let j = along.length - 2; j >= 1; j--) out.push(pass[j * 3], pass[j * 3 + 1], pass[j * 3 + 2] + riseMm * along[j] / length);
  return new Float64Array(out);
}

export async function rideFinishedSurface(
  ax: number, ay: number, az: number, bx: number, by: number, bz: number, spacing: number,
  sample: (xy: Float64Array) => Promise<Float64Array>, minFinishZ: number, ride: CornerRide, from = -1, to = -1,
): Promise<Float64Array | undefined> {
  const gap = Math.hypot(bx - ax, by - ay);
  const steps = Math.max(1, Math.ceil(gap / spacing));
  const xy = new Float64Array((steps - 1) * 2);
  for (let k = 1; k < steps; k++) { xy[(k - 1) * 2] = ax + (bx - ax) * k / steps; xy[(k - 1) * 2 + 1] = ay + (by - ay) * k / steps; }
  const z = steps > 1 ? await sample(xy) : new Float64Array(0);
  if (!Array.from(z).every(v => Number.isFinite(v) && v >= minFinishZ)) return undefined;
  // The ride with its ends: start (the pass end, not emitted), samples, end (the next pass start, not emitted).
  const pts: number[] = [ax, ay, az];
  for (let k = 0; k < z.length; k++) pts.push(xy[k * 2], xy[k * 2 + 1], z[k] + ride.clearMm);
  pts.push(bx, by, bz);
  // Steps: up before, down after.
  const out: number[] = [ax, ay, az];
  for (let k = 1; k < pts.length / 3; k++) {
    const px = out[out.length - 3], py = out[out.length - 2], pz = out[out.length - 1];
    const qx = pts[k * 3], qy = pts[k * 3 + 1], qz = pts[k * 3 + 2];
    const run = Math.hypot(qx - px, qy - py);
    if (qz - pz > RIDE_STEEP * run) out.push(px, py, qz);
    else if (pz - qz > RIDE_STEEP * run) out.push(qx, qy, pz);
    out.push(qx, qy, qz);
  }
  // Midpoint proof of every segment that moves in XY.
  const mids: number[] = [], midZ: number[] = [];
  for (let k = 1; k < out.length / 3; k++) {
    const px = out[(k - 1) * 3], py = out[(k - 1) * 3 + 1], qx = out[k * 3], qy = out[k * 3 + 1];
    if (Math.hypot(qx - px, qy - py) <= EPS) continue;
    mids.push((px + qx) / 2, (py + qy) / 2); midZ.push((out[(k - 1) * 3 + 2] + out[k * 3 + 2]) / 2);
  }
  if (mids.length) {
    const cl = await sample(new Float64Array(mids));
    for (let k = 0; k < cl.length; k++) if (!Number.isFinite(cl[k]) || cl[k] > midZ[k] + ride.proofMm) return undefined;
  }
  const full = new Float64Array(out);
  if (ride.bite && !ride.bite(full, from, to)) return undefined;
  // Without the pass end (already in the chain) and the next pass start (its own first sample).
  return full.subarray(3, full.length - 3);
}

/**
 * P1-17: the edges come out in grid order, each already turned to cut climb, and the snap leaves a short
 * gap where two edges meet at a junction. From the first edge on, the next is the one whose start is
 * nearest the end just cut (XY); when that start is within `joinMm` the two become one pass, joined by
 * a connector on the cutter-location surface (resampled at `spacing`, its Z dropped like any pass
 * sample), so the tool goes on through the junction as the old walk did. Farther starts are left to the
 * shared linker.
 */
export async function chainOrientedPasses(
  passes: readonly Float64Array[], joinMm: number, spacing: number,
  sample: (xy: Float64Array) => Promise<Float64Array>, minFinishZ = -Infinity,
  ride?: CornerRide,
): Promise<Float64Array[]> {
  if (passes.length <= 1) return passes.slice();
  const left = new Set<number>(passes.map((_, i) => i));
  const out: Float64Array[] = [];
  let chain: number[] = [];
  let current = 0;
  while (true) {
    left.delete(current);
    const pass = passes[current];
    ride?.cut?.(pass, current);
    for (let i = 0; i < pass.length; i++) chain.push(pass[i]);
    const n = chain.length;
    const ex = chain[n - 3], ey = chain[n - 2], ez = chain[n - 1];
    // XY only: a pass sample with no drop under it carries NaN Z (protectFinishPasses splits there).
    let best = -1, bestDistance = Infinity;
    for (const j of left) {
      const q = passes[j];
      const d = Math.hypot(q[0] - ex, q[1] - ey);
      if (d < bestDistance) { bestDistance = d; best = j; }
    }
    if (best < 0) break;
    const q = passes[best];
    const gap = bestDistance;
    if (gap > joinMm && ride && Number.isFinite(ez)) {
      // The nearest few passes within reach, nearest first: the first one a ride reaches is next.
      const near = [...left].map(j => ({ j, d: Math.hypot(passes[j][0] - ex, passes[j][1] - ey) }))
        .filter(c => c.d <= ride.reachMm && Number.isFinite(passes[c.j][2])).sort((a, b) => a.d - b.d || a.j - b.j).slice(0, RIDE_TRIES);
      let rode = false;
      for (const { j } of near) {
        const r = passes[j];
        const connector = await rideFinishedSurface(ex, ey, ez, r[0], r[1], r[2], spacing, sample, minFinishZ, ride, current, j);
        if (!connector) continue;
        const lead = cornerLead(r, ride.leadRiseMm?.(j) ?? 0);
        ride.cut?.(Float64Array.of(ex, ey, ez, ...connector, r[0], r[1], r[2], ...lead), -1);
        for (let k = 0; k < connector.length; k++) chain.push(connector[k]);
        if (lead.length) { chain.push(r[0], r[1], r[2]); for (let k = 0; k < lead.length; k++) chain.push(lead[k]); }
        current = j; rode = true; break;
      }
      if (rode) continue;
    }
    if (gap > joinMm || !Number.isFinite(ez) || !Number.isFinite(q[2])) { out.push(new Float64Array(chain)); chain = []; current = best; continue; }
    const steps = Math.ceil(gap / spacing);
    if (steps > 1) {
      const xy = new Float64Array((steps - 1) * 2);
      for (let k = 1; k < steps; k++) { xy[(k - 1) * 2] = ex + (q[0] - ex) * k / steps; xy[(k - 1) * 2 + 1] = ey + (q[1] - ey) * k / steps; }
      const z = await sample(xy);
      // A connector sample with no drop under it, or below the finish depth (WO-1195: the gap a
      // finish-depth split leaves is never cut), ends the chain here; the linker takes the gap.
      if (!Array.from(z).every(v => Number.isFinite(v) && v >= minFinishZ)) { out.push(new Float64Array(chain)); chain = []; current = best; continue; }
      for (let k = 0; k < z.length; k++) chain.push(xy[k * 2], xy[k * 2 + 1], z[k]);
    }
    current = best;
  }
  if (chain.length) out.push(new Float64Array(chain));
  return out;
}

/**
 * P1-17 (DI4): "pencil orients by which side is uncut". `side(a, b)` is the segment's length times
 * (cutter-location height on its right minus on its left): positive with the wall on the right. The
 * pass is cut into runs that keep the wall on one side; a run shorter than `minRunMm` is a wobble of
 * the snap, not a change of wall, and goes with the run before it (or after, at the start). Each run
 * is then turned so the wall is on the cutter's right for climb (M3), left for conventional, and a
 * run with no measurable side keeps its order.
 */
export function orientWallRuns(
  pass: Float64Array, side: (ax: number, ay: number, bx: number, by: number) => number,
  climb: boolean, minRunMm: number,
): Float64Array[] {
  const n = pass.length / 3;
  const runs: Array<{ from: number; to: number; sum: number; length: number }> = [];
  for (let i = 1; i < n; i++) {
    const ax = pass[(i - 1) * 3], ay = pass[(i - 1) * 3 + 1], bx = pass[i * 3], by = pass[i * 3 + 1];
    const v = side(ax, ay, bx, by), length = Math.hypot(bx - ax, by - ay);
    const sign = v > EPS ? 1 : v < -EPS ? -1 : 0;
    const last = runs.at(-1);
    const lastSign = last ? (last.sum > EPS ? 1 : last.sum < -EPS ? -1 : 0) : 0;
    if (last && (sign === 0 || lastSign === 0 || sign === lastSign)) { last.to = i; last.sum += v; last.length += length; }
    else runs.push({ from: i - 1, to: i, sum: v, length });
  }
  // A short run is the snap's wobble: fold it into its neighbour (the one before, else the one after).
  for (let k = 0; k < runs.length && runs.length > 1;) {
    if (runs[k].length >= minRunMm) { k++; continue; }
    const into = k > 0 ? k - 1 : k + 1;
    const lo = Math.min(k, into), hi = Math.max(k, into);
    runs.splice(lo, 2, { from: runs[lo].from, to: runs[hi].to, sum: runs[lo].sum + runs[hi].sum, length: runs[lo].length + runs[hi].length });
    k = Math.max(0, lo - 1);
  }
  // Runs that now agree are one run again.
  const merged: typeof runs = [];
  for (const run of runs) {
    const last = merged.at(-1);
    if (last && Math.sign(last.sum) === Math.sign(run.sum)) { last.to = run.to; last.sum += run.sum; last.length += run.length; }
    else merged.push({ ...run });
  }
  return merged.map(run => {
    const piece = pass.slice(run.from * 3, run.to * 3 + 3);
    const materialOnRight = run.sum >= -EPS;
    if (materialOnRight === climb) return piece;
    const reversed = new Float64Array(piece.length);
    for (let i = 0, m = piece.length / 3; i < m; i++) reversed.set(piece.subarray((m - i - 1) * 3, (m - i) * 3), i * 3);
    return reversed;
  });
}

function resampleXY(path: Float64Array, spacing: number): Float64Array {
  const xy: number[] = [path[0], path[1]];
  for (let i = 3; i < path.length; i += 3) {
    const ax = path[i - 3], ay = path[i - 2], bx = path[i], by = path[i + 1];
    const length = Math.hypot(bx - ax, by - ay);
    const segments = Math.max(1, Math.ceil(length / spacing));
    for (let j = 1; j <= segments; j++) {
      const t = j / segments; xy.push(ax + (bx - ax) * t, ay + (by - ay) * t);
    }
  }
  return new Float64Array(xy);
}

function appendPoint(points: number[], x: number, y: number, z: number): void {
  const n = points.length;
  if (n >= 3 && points[n - 3] === x && points[n - 2] === y && points[n - 1] === z) return;
  points.push(x, y, z);
}

/** Split a sampled corner track at its lowest finish plane. Boundary
 * intersections are retained so no surviving endpoints are joined across a
 * removed middle section. Each returned piece is linked independently. */
function splitPassAtMinZ(pass: Float64Array, minFinishZ: number): Float64Array[] {
  const split: Float64Array[] = [];
  let piece: number[] = [];
  const finishPiece = (): void => {
    if (piece.length >= 6) split.push(new Float64Array(piece));
    piece = [];
  };

  let ax = pass[0], ay = pass[1], az = pass[2];
  let aInside = az >= minFinishZ;
  if (aInside) appendPoint(piece, ax, ay, az);
  for (let i = 1; i < pass.length / 3; i++) {
    const bx = pass[i * 3], by = pass[i * 3 + 1], bz = pass[i * 3 + 2];
    const bInside = bz >= minFinishZ;
    if (aInside !== bInside) {
      const t = (minFinishZ - az) / (bz - az);
      const ix = ax + t * (bx - ax), iy = ay + t * (by - ay);
      appendPoint(piece, ix, iy, minFinishZ);
      if (aInside) finishPiece();
    }
    if (bInside) appendPoint(piece, bx, by, bz);
    ax = bx; ay = by; az = bz; aInside = bInside;
  }
  finishPiece();
  return split;
}

const PENCIL_THIN_ROLES: ReadonlySet<string> = new Set(['cut']);

export async function pencilFinish(
  kernel: GeometryKernel,
  input: PencilFinishInput,
  opts?: { signal?: AbortSignal; onProgress?: (fraction: number) => void },
): Promise<ToolpathIR> {
  const { tolerance, zSeed, heights } = input;
  if (!(tolerance > 0) || !Number.isFinite(tolerance)) fail(`tolerance must be finite and > 0, got ${tolerance}`);
  if (!Number.isFinite(zSeed)) fail(`zSeed must be finite, got ${zSeed}`);
  const allowance = input.stockToLeave ?? 0;
  if (!(allowance >= 0) || !Number.isFinite(allowance)) fail(`stockToLeave must be finite and >= 0, got ${allowance}`);
  const radius = effectivePencilRadius(input.cutter);
  const { rings, minX, minY, maxX, maxY } = boundsOf(input);
  const nx = Math.max(3, Math.ceil((maxX - minX) / tolerance) + 1);
  const ny = Math.max(3, Math.ceil((maxY - minY) / tolerance) + 1);
  const dx = (maxX - minX) / (nx - 1), dy = (maxY - minY) / (ny - 1);
  // Ridge detection deliberately uses only the rolling corner radius. Exact
  // path Z must use the physical cutter: a bull is a disk Minkowski-summed
  // with that ball and lies higher than the corner ball alone on every slope.
  const detectionHandle = kernel.makeCutter({ kind: 'ball', diameter: radius * 2 });
  let cutterHandle = detectionHandle;
  try {
    if (input.cutter.kind === 'bull') {
      try {
        cutterHandle = kernel.makeCutter(input.cutter);
      } catch {
        fail('bull-nose drop is unavailable in the active geometry kernel');
      }
    }
    const surfaceZ = new Float64Array(nx * ny);
    const rawZ = await kernel.dropGrid(input.mesh, detectionHandle, {
      x0: minX, y0: minY, nx, ny, dx, dy, zSeed,
    }, { signal: opts?.signal, surfaceZ, onProgress: fraction => opts?.onProgress?.(fraction * 0.45) });
    const inside = new Uint8Array(nx * ny), excess = new Float64Array(nx * ny);
    const region = await surfaceRingMask(nx, ny, rings, { x0: minX, y0: minY, dx, dy }, opts?.signal);
    let maxExcess = 0;
    for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const i = y * nx + x;
      if (!region[i]) continue;
      inside[i] = 1;
      const dzdx = (surfaceZ[i + 1] - surfaceZ[i - 1]) / (2 * dx);
      const dzdy = (surfaceZ[i + nx] - surfaceZ[i - nx]) / (2 * dy);
      // For z=a*x+b*y+c, a ball tip on that ONE plane is
      // surfaceZ + r*(sqrt(1+a^2+b^2)-1). Flat limit a=b=0 gives zero
      // lift; any uniform slope gives exactly its single-contact lift. Only
      // simultaneous contact across a concavity raises rawZ above it.
      const singleContact = surfaceZ[i] + radius * (Math.sqrt(1 + dzdx * dzdx + dzdy * dzdy) - 1);
      excess[i] = Math.max(0, rawZ[i] - singleContact);
      maxExcess = Math.max(maxExcess, excess[i]);
    }
    const threshold = Math.max(tolerance * 0.25, 1e-7);
    const band = new Uint8Array(nx * ny);
    for (let i = 0; i < band.length; i++) if (inside[i] && excess[i] > threshold) band[i] = 1;
    const skeleton = thinBandForTopology(band, nx, ny);
    const topologyTraces = traceSkeleton(skeleton, nx, ny, minX, minY, dx, dy);
    const traced = topologyTraces.flatMap(path => splitSnapJumps(snapToCutterLocationMinimum(
      path, band, skeleton, rawZ, nx, ny, minX, minY, dx, dy, radius * 2 + Math.max(dx, dy),
    ), 8 * Math.max(dx, dy)).map(piece => dropSnapSpikes(piece, 3 * Math.max(dx, dy))).filter(piece => piece.length >= 6));
    opts?.onProgress?.(0.65);
    if (traced.length === 0) fail('no concave corner ridge exceeded the tolerance-derived excess threshold');

    const normalStep = Math.max(tolerance, radius / 4);
    const sampleOffsetSurfaceZ = async (xy: Float64Array): Promise<Float64Array> => {
      const probed = await kernel.dropPoints(input.mesh, cutterHandle, xy, probeSeedBelow(zSeed), { signal: opts?.signal });
      const { z: center, hit } = classifyProbedDrops(probed, zSeed);
      for (let i = 0; i < center.length; i++) if (!hit[i]) center[i] = NaN;
      if (allowance === 0) return center;
      const neighborXY = new Float64Array(xy.length * 4);
      for (let i = 0; i < xy.length / 2; i++) {
        const x = xy[2 * i];
        const y = xy[2 * i + 1];
        neighborXY.set([x - normalStep, y, x + normalStep, y, x, y - normalStep, x, y + normalStep], i * 8);
      }
      const neighborZ = await kernel.dropPoints(input.mesh, cutterHandle, neighborXY, zSeed, { signal: opts?.signal });
      const offsetZ = new Float64Array(center.length);
      for (let i = 0; i < center.length; i++) {
        const dzdx = (neighborZ[i * 4 + 1] - neighborZ[i * 4]) / (2 * normalStep);
        const dzdy = (neighborZ[i * 4 + 3] - neighborZ[i * 4 + 2]) / (2 * normalStep);
        offsetZ[i] = center[i] + allowance / Math.hypot(dzdx, dzdy, 1);
      }
      return offsetZ;
    };

    const passes: Float64Array[] = [];
    const cutterLocationHeightAt = (x: number, y: number): number => {
      const gx = Math.max(0, Math.min(nx - 1, (x - minX) / dx));
      const gy = Math.max(0, Math.min(ny - 1, (y - minY) / dy));
      const ix = Math.min(nx - 2, Math.floor(gx)), iy = Math.min(ny - 2, Math.floor(gy));
      const tx = gx - ix, ty = gy - iy;
      return (1 - ty) * ((1 - tx) * rawZ[iy * nx + ix] + tx * rawZ[iy * nx + ix + 1])
        + ty * ((1 - tx) * rawZ[(iy + 1) * nx + ix] + tx * rawZ[(iy + 1) * nx + ix + 1]);
    };
    // LATER-5 (rule 11): a trace whose samples never touch the part (the cutter's outer
    // silhouette) is not a corner ridge the finish depth removed. Count contact to say which.
    let touchingSamples = 0;
    for (const path of traced) {
      const xy = resampleXY(path, tolerance);
      const z = await sampleOffsetSurfaceZ(xy);
      const xyz: number[] = [];
      for (let i = 0; i < z.length; i++) {
        if (Number.isFinite(z[i])) touchingSamples++;
        xyz.push(xy[i * 2], xy[i * 2 + 1], z[i]);
      }
      const depthPasses = input.minFinishZ === undefined
        ? [new Float64Array(xyz)]
        : splitPassAtMinZ(new Float64Array(xyz), input.minFinishZ);
      for (const pass of depthPasses) if (pass.length >= 6) {
        // T5: skeleton enumeration has no machining direction. Measure the
        // wall side before choosing travel, just as waterline does. P1-17 (DI4): each run of the pass
        // with the wall on one side is oriented on its own. A symmetric valley has contact on both
        // sides; it keeps its deterministic order.
        const probe = radius / 2;
        const side = (ax: number, ay: number, bx: number, by: number): number => {
          const length = Math.hypot(bx - ax, by - ay);
          if (length <= EPS) return 0;
          const x = (ax + bx) / 2, y = (ay + by) / 2;
          const nx = (by - ay) / length * probe, ny = -(bx - ax) / length * probe;
          return length * (cutterLocationHeightAt(x + nx, y + ny) - cutterLocationHeightAt(x - nx, y - ny));
        };
        for (const run of orientWallRuns(pass, side, input.direction === 'climb', radius)) passes.push(run);
      }
    }
    if (passes.length === 0) fail(touchingSamples === 0
      ? 'no concave corner on the part is sharper than the cutter (the only traced ridge never touches the part)'
      : 'all traced corner ridges were removed by the finish-depth limit');
    // P1 (tray lifts): the ride is held as the shared linker holds its stay-down bridge, by load:
    // removed area per mm no more than the larger of what the pass it leaves took over its last two
    // diameters and what the pass it joins takes over its first two (read on the stock as cut so
    // far), or than a full-width skim half the ball's radius deep. With no stock to read (no
    // linking context) or a cutter the stock walk cannot read, there is no ride.
    const startStock = input.linking && input.cutter.kind === 'ball' ? linkRuntime().stock(input.linking, input.cutter) : undefined;
    const rideStock = startStock && (linkRuntime().forkStock?.(startStock) ?? startStock);
    const stretchMm = 2 * input.cutter.diameter;
    const points = (xyz: Float64Array, from: number, to: number) => {
      const out: { x: number; y: number; z: number }[] = [];
      // A pass sample with no drop under it (NaN Z) is not cut (protectFinishPasses splits there): not read.
      for (let k = from; k < to; k++) if (Number.isFinite(xyz[k * 3 + 2])) out.push({ x: xyz[k * 3], y: xyz[k * 3 + 1], z: xyz[k * 3 + 2] });
      return out;
    };
    // The pass's first (head) or last (tail) stretch, with one cutter radius before it read but not counted.
    const stretchBite = (xyz: Float64Array, head: boolean) => {
      const n = xyz.length / 3;
      let walked = 0, k = head ? 0 : n - 1;
      const step = head ? 1 : -1;
      const counted = head ? stretchMm : stretchMm + radius;
      while (k + step >= 0 && k + step < n && walked < counted) {
        walked += Math.hypot(xyz[(k + step) * 3] - xyz[k * 3], xyz[(k + step) * 3 + 1] - xyz[k * 3 + 1]); k += step;
      }
      const path = resample(head ? points(xyz, 0, k + 1) : points(xyz, k, n));
      const warmup = head ? 0 : Math.min(path.length - 2, Math.round(radius / 0.2));
      return sequentialEngagement(rideStock!, input.cutter, path, Math.max(0, warmup));
    };
    // The highest a lead along `pass` may rise and still touch that stock everywhere along it.
    const leadRise = (pass: Float64Array) => {
      const reach = radius / Math.tan((LEAD_ANGLE_DEG * Math.PI) / 180);
      let rise = radius, walked = 0;
      for (let k = 0; k < pass.length / 3 && walked <= reach && Number.isFinite(pass[k * 3 + 2]); k++) {
        if (k) walked += Math.hypot(pass[k * 3] - pass[k * 3 - 3], pass[k * 3 + 1] - pass[k * 3 - 2]);
        const x = pass[k * 3], y = pass[k * 3 + 1], z = pass[k * 3 + 2];
        rise = Math.min(rise, linkRuntime().intrusion(startStock!, { x0: x, y0: y, z0: z, x1: x, y1: y, z1: z }, input.cutter).intrusionMm - LEAD_CONTACT_MM);
      }
      return rise >= LEAD_MIN_RISE_MM ? rise : 0;
    };
    const tails = new Map<number, { worstMm: number; worstAreaMm2: number }>();
    // A ball's full-width skim at half its radius deep, removed area per mm: a ride may always take that.
    const skimDepth = radius / 2;
    // ... but never more than the heaviest pass end cut so far (a light finish's rides stay as light as its passes).
    let heaviest = 0;
    const skimArea = radius * radius * Math.acos((radius - skimDepth) / radius) - (radius - skimDepth) * Math.sqrt(2 * radius * skimDepth - skimDepth * skimDepth);
    const ride: CornerRide | undefined = rideStock && { reachMm: RIDE_REACH_DIAMETERS * input.cutter.diameter, proofMm: tolerance / 4,
      clearMm: tolerance * FINISH_FIT_SHARE,
        // P1-64: a joined pass whose first cuts take more than that skim is led into, at most one
        // radius up and never higher than the stock the earlier operations left stands over the
        // lead's whole stretch: a lead move in the air there would be run at rapid with a floor hop.
        leadRiseMm: (to: number) => (stretchBite(passes[to], true)?.worstAreaMm2 ?? 0) > skimArea ? leadRise(passes[to]) : 0,
        bite: (xyz: Float64Array, from: number, to: number) => {
          const leaving = tails.get(from), joining = stretchBite(passes[to], true);
          if (joining) heaviest = Math.max(heaviest, joining.worstAreaMm2);
          const got = sequentialEngagement(rideStock, input.cutter, resample(points(xyz, 0, xyz.length / 3)));
          if (!leaving || !joining || !got) return false;
          return got.worstAreaMm2 <= Math.max(Math.max(leaving.worstAreaMm2, joining.worstAreaMm2) * (1 + AREA_READ_SPREAD), Math.min(skimArea, heaviest));
        },
        cut: (xyz: Float64Array, pass: number) => {
          if (pass >= 0) {
            const tail = stretchBite(xyz, false);
            if (tail) { tails.set(pass, tail); heaviest = Math.max(heaviest, tail.worstAreaMm2); }
          }
          for (let k = 3; k < xyz.length; k += 3) if (Number.isFinite(xyz[k - 1]) && Number.isFinite(xyz[k + 2])) linkRuntime().remove(rideStock, {
            x0: xyz[k - 3], y0: xyz[k - 2], z0: xyz[k - 1], x1: xyz[k], y1: xyz[k + 1], z1: xyz[k + 2] }, input.cutter);
        },
      };
    const joined = await chainOrientedPasses(passes, Math.min(radius, 5 * Math.max(dx, dy)), tolerance, sampleOffsetSurfaceZ, input.minFinishZ, ride);
    // P1-59: a piece no longer than the cutter that a longer pass already cuts (within tolerance) is dropped.
    const chained = dropCoveredShortPasses(joined, 2 * radius, tolerance);
    const protectedPasses = await protectFinishPasses(chained, sampleOffsetSurfaceZ);
    // WO-1: thin the linked cut runs and connectors one-sided within half the
    // tolerance (see simplifyFinishPass); after linking, so link decisions
    // are made on the sampled passes as before.
    const entryNotices: string[] = [];
    const linked = await linkFinishPasses(protectedPasses, heights, {
      cutter: input.cutter, linking: input.linking, onEntryNotice: m => { entryNotices.push(m); },
      stepover: radius, cutterContactRadiusMm: input.cutter.diameter / 2,
      connectorSampleStep: tolerance, zigzag: false,
    }, sampleOffsetSurfaceZ);
    // Cut runs only. The entry ramp follows the traced pass down in dense
    // short moves the controller joins into smooth lines; thinned, it keeps
    // its one-sided extremes as corners and runs slower (freeform +2.6 s).
    // F2: the shared Fit service fits the linked path; Pencil supplies only its own surface probe (the path's offset
    // surface; a miss is not judged).
    const moves = await fitFinishFeedRuns(linked, tolerance, async xy => {
      const z = await sampleOffsetSurfaceZ(xy);
      for (let i = 0; i < z.length; i++) if (!Number.isFinite(z[i])) z[i] = -Infinity;
      return z;
    }, PENCIL_THIN_ROLES);
    opts?.onProgress?.(1);
    return { moves, meta: { strategyId: 'pencil_finish', cutterId: cutterIdOf(input.cutter), params: {
      ...(entryNotices.length ? { entryNotices } : {}),
      tolerance, gridCellSize: Math.max(dx, dy), gridNx: nx, gridNy: ny,
      excessThreshold: threshold, maxExcess, tracedPolylineCount: passes.length,
      direction: input.direction, zSeed, clearanceZ: heights.clearanceZ, retractZ: heights.retractZ,
      boundaryRingCount: input.boundary?.length ?? 0,
      ...(allowance > 0 ? { stockToLeave: allowance } : {}),
      ...(input.minFinishZ !== undefined ? { minFinishZ: input.minFinishZ } : {}),
    } } };
  } finally {
    if (cutterHandle !== detectionHandle) kernel.releaseCutter(cutterHandle);
    kernel.releaseCutter(detectionHandle);
  }
}
