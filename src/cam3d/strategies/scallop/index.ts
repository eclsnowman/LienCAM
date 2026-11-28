import { dropCoveredDabs } from './dropCoveredDabs';
import { adaptiveProtectPasses } from '../adaptiveProtect';
import { adaptiveDropGrid } from './adaptiveGrid';
import { FINISH_CHORD_BELOW_MM, simplifyFinishPass, SIMPLIFY_SHARE_OF_TOLERANCE } from '../simplifyFinishPass';
import { thinSupportedMoves } from './thinSupportedMoves';
import type { RasterLinkContext } from '../../../lib/cam/operationManifest';
// Constant-scallop finishing: contour a geodesic distance field over the
// cutter-location surface, then hand every contour to the shared path builder.

import type { CutterSpec, GeometryKernel, MeshHandle } from '../../kernel/types';
import type { Ring } from '../../geom2d';
import { validateRings } from '../../geom2d/rings';
import type { ToolpathIR } from '../../ir/types';
import { buildLinkedPath, type PathBuildHeights } from '../../pathbuild';
import { classifyProbedDrops, probeSeedBelow } from '../../kernel/dropClassify';
import { SurfaceContours, ringMaskByRows } from '../../../lib/native/surfaceContours';

export type ScallopDirection = 'climb' | 'conventional';

export interface ScallopFinishInput {
  linking?: RasterLinkContext;
  mesh: MeshHandle;
  cutter: CutterSpec;
  scallopHeight: number;
  tolerance: number;
  surfaceStockToLeave?: number;
  minFinishZ?: number;
  /** The composer will finish the omitted contact collar with wall rest. */
  wallRestTransition?: boolean;
  direction: ScallopDirection;
  boundary?: readonly Ring[];
  xyBounds?: { minX: number; minY: number; maxX: number; maxY: number };
  heights: PathBuildHeights;
  zSeed: number;
}

/**
 * BETA-PLAN S8a: everything Scallop makes before it links, from inputs that never include a feed,
 * the machine or the stock: the protected, thinned rings and the field facts the IR records. A feed
 * or link-only change re-runs only buildLinkedPath and the output thinning on these (the links are
 * priced at the feeds, so they are never reused). Worker memory only; never saved.
 */
export interface ScallopPathStage {
  readonly passes: readonly Float64Array[];
  readonly stepover: number;
  readonly gridCellSize: number;
  readonly gridNx: number;
  readonly gridNy: number;
  readonly unreachable: number;
  readonly skippedCells: number;
  readonly transitionSeedZ?: readonly number[];
  /** The console notices the path stage raised, said again on reuse. */
  readonly notices: readonly string[];
}

/** S8a: a reused path stage, or a place to keep the one this run makes. */
export interface ScallopPathStageCache {
  readonly reuse?: ScallopPathStage;
  keep?(stage: ScallopPathStage): void;
}

const EPS = 1e-9;
/** WO-1: field nodes per coarse cell edge before local refinement. */
export const SCALLOP_COARSE_STEP = 4;
/** WO-1: longest protected segment before its interior is checked (mm). */
export const SCALLOP_PROTECT_MAX_SEGMENT_MM = 1;

// WO-3408: also service messages/cancellation when the dispatcher is in a
// worker. A resolved promise alone would never yield to the event queue.
class WorkBudget {
  private deadline = performance.now() + 12;

  private readonly signal?: AbortSignal;

  constructor(signal?: AbortSignal) {
    this.signal = signal;
  }

  expired(): boolean {
    this.signal?.throwIfAborted();
    return performance.now() >= this.deadline;
  }

  async yield(): Promise<void> {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    this.signal?.throwIfAborted();
    this.deadline = performance.now() + 12;
  }
}

function fail(message: string): never {
  const error = new Error(`scallopFinish: ${message}`);
  error.name = 'ScallopFinishError';
  throw error;
}

export function effectiveScallopRadius(cutter: CutterSpec): number {
  switch (cutter.kind) {
    case 'ball':
    case 'flat':
      return cutter.diameter / 2;
    case 'bull':
      return cutter.cornerRadius;
    case 'vbit':
      fail('a V-bit profile is not modelled for constant scallop');
  }
}

/** Exact chord spacing that leaves cusp h under a circular profile radius r. */
export function stepoverForScallop(radius: number, scallopHeight: number): number {
  if (!(radius > 0) || !Number.isFinite(radius)) fail(`invalid effective cutter radius ${radius}`);
  if (!(scallopHeight > 0) || !Number.isFinite(scallopHeight)) {
    fail(`scallopHeight must be finite and > 0, got ${scallopHeight}`);
  }
  if (scallopHeight >= radius) {
    fail(`scallopHeight ${scallopHeight} must be smaller than cutter radius ${radius}`);
  }
  return 2 * Math.sqrt(radius * radius - (radius - scallopHeight) ** 2);
}

function cutterIdOf(spec: CutterSpec): string {
  if (spec.kind === 'bull') return `bull-d${spec.diameter}-cr${spec.cornerRadius}`;
  if (spec.kind === 'vbit') return `vbit-d${spec.diameter}-a${spec.angleFromAxisDeg}`;
  return `${spec.kind}-d${spec.diameter}`;
}

function signedArea(path: Float64Array): number {
  let area = 0;
  const count = path.length / 3;
  for (let i = 0, j = count - 1; i < count; j = i++) {
    area += path[3 * j] * path[3 * i + 1] - path[3 * i] * path[3 * j + 1];
  }
  return area / 2;
}

function reversePath(path: Float64Array): Float64Array {
  const out = new Float64Array(path.length);
  const count = path.length / 3;
  for (let i = 0; i < count; i++) out.set(path.subarray((count - i - 1) * 3, (count - i) * 3), i * 3);
  return out;
}

/** F2: choose the seam nearest the last pass without reversing a closed cut. */
function startClosedNear(path: Float64Array, previous: Float64Array | undefined): Float64Array {
  if (!previous || path.length < 9) return path;
  const last = path.length - 3;
  if (path[0] !== path[last] || path[1] !== path[last + 1] || path[2] !== path[last + 2]) return path;
  // On a sloped contour XY proximity is not a time proof: changing the
  // entry elevation can add far more Z travel than it saves in XY (F1/L1).
  // Level contours keep exactly the same entry and departure heights.
  for (let i = 2; i < path.length; i += 3) if (Math.abs(path[i] - path[2]) > EPS) return path;
  if (Math.abs(previous[previous.length - 1] - path[2]) > EPS) return path;
  const x = previous[previous.length - 3], y = previous[previous.length - 2];
  let best = 0, distance = Infinity;
  for (let i = 0; i < last; i += 3) {
    const d = Math.hypot(path[i] - x, path[i + 1] - y);
    if (d < distance - EPS) { distance = d; best = i; }
  }
  if (best === 0) return path;
  const out = new Float64Array(path.length);
  out.set(path.subarray(best, last));
  out.set(path.subarray(0, best), last - best);
  out.set(out.subarray(0, 3), last);
  return out;
}

function orientPath(path: Float64Array, direction: ScallopDirection, distanceAt: (x: number, y: number) => number, probe: number): Float64Array {
  // T5: later (larger-distance) contours are the uncut side. Around a hole
  // that side is OUTSIDE the loop, so winding alone cannot choose climb.
  let rightMinusLeft = 0;
  for (let i = 3; i < path.length; i += 3) {
    const dx = path[i] - path[i - 3], dy = path[i + 1] - path[i - 2];
    const length = Math.hypot(dx, dy);
    if (length <= EPS) continue;
    const x = (path[i] + path[i - 3]) / 2, y = (path[i + 1] + path[i - 2]) / 2;
    const nx = dy / length * probe, ny = -dx / length * probe;
    const difference = distanceAt(x + nx, y + ny) - distanceAt(x - nx, y - ny);
    if (Number.isFinite(difference)) rightMinusLeft += length * difference;
  }
  return (rightMinusLeft >= 0) === (direction === 'climb') ? path : reversePath(path);
}

function clipAtMinZ(paths: readonly Float64Array[], minZ: number): Float64Array[] {
  const result: Float64Array[] = [];
  for (const path of paths) {
    let part: number[] = [];
    const flush = (): void => {
      if (part.length >= 6) result.push(new Float64Array(part));
      part = [];
    };
    for (let i = 0; i < path.length; i += 3) {
      if (path[i + 2] >= minZ) part.push(path[i], path[i + 1], path[i + 2]);
      else flush();
    }
    flush();
  }
  return result;
}

/**
 * A last-hit row on a nearly vertical side is not a surface boundary: one
 * sideways sample can jump farther in Z than an entire finish spacing. For
 * such a contact component, start at a continuous height contour above that
 * row. Only a narrow contact collar may be handed back to wall rest; a lower
 * floor, another island, or an authored containment edge must keep its seeds.
 * Distances from retained nodes to the subcell contour are measured in XYZ,
 * before relaxation, rather than putting zero at a new stair-stepped mask.
 */
async function seedSupportedTransition(
  inside: Uint8Array, region: Uint8Array, nx: number, ny: number,
  xs: Float64Array, ys: Float64Array, zs: Float64Array,
  stepover: number, gridCell: number, supportTolerance: number, budget: WorkBudget,
): Promise<{ distances?: Float64Array; contourInside?: Uint8Array; levels: number[] }> {
  const count = inside.length;
  const visited = new Uint8Array(count);
  const boundary = new Uint8Array(count);
  const depth = new Int32Array(count).fill(-1);
  const queue = new Int32Array(count);
  const component: number[] = [];
  const steps = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
  const neighbors = steps.map(([x, y]) => y * nx + x);
  const cardinal = [-nx, -1, 1, nx];
  const levels: number[] = [];
  let distances: Float64Array | undefined;
  let contourInside: Uint8Array | undefined;
  for (let start = 0; start < count; start++) {
    if ((start & 2047) === 0 && budget.expired()) await budget.yield();
    if (!inside[start] || visited[start]) continue;
    component.length = 0;
    let head = 0, tail = 1;
    queue[0] = start; visited[start] = 1;
    let low = Infinity, high = -Infinity, jump = 0, containedEdge = false;
    while (head < tail) {
      const i = queue[head++];
      if ((head & 2047) === 0 && budget.expired()) await budget.yield();
      component.push(i);
      const x = i % nx, y = Math.floor(i / nx);
      const atGridEdge = x === 0 || y === 0 || x === nx - 1 || y === ny - 1;
      if (atGridEdge) containedEdge = true;
      // Match native relaxation's eight-connected surface components, so
      // diagonally touching samples cannot acquire different seed levels.
      for (const [ox, oy] of steps) {
        if (x + ox < 0 || x + ox >= nx || y + oy < 0 || y + oy >= ny) continue;
        const d = oy * nx + ox;
        if (inside[i + d] && !visited[i + d]) { visited[i + d] = 1; queue[tail++] = i + d; }
      }
      if (atGridEdge) continue;
      if (!neighbors.some(d => !inside[i + d])) continue;
      boundary[i] = 1;
      low = Math.min(low, zs[i]); high = Math.max(high, zs[i]);
      for (const d of neighbors) {
        if (!region[i + d]) containedEdge = true;
        if (inside[i + d]) jump = Math.max(jump, zs[i + d] - zs[i]);
      }
    }
    // No fixed slope ownership split. This is a sampling failure measured
    // against this operation's surface spacing, local to a contact edge.
    if (containedEdge || high - low <= stepover || jump <= stepover) continue;
    const level = high + supportTolerance;
    head = 0; tail = 0;
    for (const i of component) if (boundary[i]) { queue[tail++] = i; depth[i] = 0; }
    while (head < tail) {
      const i = queue[head++];
      if ((head & 2047) === 0 && budget.expired()) await budget.yield();
      for (const d of cardinal) if (inside[i + d] && depth[i + d] < 0) {
        depth[i + d] = depth[i] + 1; queue[tail++] = i + d;
      }
    }
    // Manhattan distance is an upper bound on XY collar width. Do not
    // consume a supported lower floor merely because a taller edge exists.
    if (component.some(i => zs[i] < level && depth[i] * gridCell > stepover / 2)) continue;
    if (!component.some(i => zs[i] >= level)) continue;
    distances ??= new Float64Array(count).fill(NaN);
    contourInside ??= inside.slice();
    for (const i of component) if (zs[i] < level) { inside[i] = 0; distances[i] = zs[i] - level; }
    for (const i of component) {
      let distance = Infinity;
      for (const d of neighbors) {
        const j = i + d;
        if (!contourInside[j] || inside[j] === inside[i]) continue;
        const t = (zs[i] - level) / (zs[i] - zs[j]);
        distance = Math.min(distance, t * Math.hypot(xs[j] - xs[i], ys[j] - ys[i], zs[j] - zs[i]));
      }
      if (Number.isFinite(distance)) distances[i] = inside[i] ? distance : -distance;
    }
    levels.push(level);
  }
  return { distances, contourInside, levels };
}

export async function scallopFinish(
  kernel: GeometryKernel,
  input: ScallopFinishInput,
  opts?: {
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
    /** WO-1540: plain-language notice for the app console when part of the region is left out. */
    onNotice?: (message: string) => void;
    /** S8a: reuse the feed-independent path stage, or keep it (cam3d worker, keyed by its inputs). */
    pathStage?: ScallopPathStageCache;
  },
): Promise<ToolpathIR> {
  const { cutter, tolerance, heights, zSeed } = input;
  const budget = new WorkBudget(opts?.signal);
  if (!(tolerance > 0) || !Number.isFinite(tolerance)) fail(`tolerance must be finite and > 0, got ${tolerance}`);
  if (!Number.isFinite(zSeed)) fail(`zSeed must be finite, got ${zSeed}`);
  const allowance = input.surfaceStockToLeave ?? 0;
  if (!(allowance >= 0) || !Number.isFinite(allowance)) fail(`stockToLeave must be finite and >= 0, got ${allowance}`);
  const radius = effectiveScallopRadius(cutter);
  const stepover = stepoverForScallop(radius, input.scallopHeight);

  const cutterHandle = kernel.makeCutter(cutter);
  let surface: SurfaceContours | undefined;
  try {
    const normalStep = Math.max(tolerance, Math.min(stepover / 4, radius / 4));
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
    // Keep the field's 3D support while selecting exact-drop queries. The
    // 1 mm cap belongs to protection sampling, not to the emitted path.
    const supportTolerance = Math.min(tolerance / 4, FINISH_CHORD_BELOW_MM / 2);
    const thinningTolerance = tolerance * SIMPLIFY_SHARE_OF_TOLERANCE;
    // S8a: the path stage reads no feed, machine or stock; a reused one skips straight to the links.
    const reuse = opts?.pathStage?.reuse;
    const stage: ScallopPathStage = reuse ?? await (async (): Promise<ScallopPathStage> => {
      const notices: string[] = [];
      let rings: readonly Ring[];
      if (input.boundary) {
        validateRings(input.boundary, 'scallopFinish boundary');
        rings = input.boundary;
      } else if (input.xyBounds) {
        const b = input.xyBounds;
        if (!(b.minX < b.maxX) || !(b.minY < b.maxY)) fail('xyBounds must have positive width and height');
        rings = [new Float64Array([b.minX, b.minY, b.maxX, b.minY, b.maxX, b.maxY, b.minX, b.maxY])];
      } else {
        fail('either boundary or xyBounds is required');
      }

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i += 2) {
          minX = Math.min(minX, ring[i]);
          minY = Math.min(minY, ring[i + 1]);
          maxX = Math.max(maxX, ring[i]);
          maxY = Math.max(maxY, ring[i + 1]);
        }
      }
      // Field heights survive on steep walls where drop-cutter alone cannot
      // represent intermediate side contact. A stepover-based sampling floor
      // can therefore leave a wall farther away than the requested tolerance.
      // Keep the field resolution within that tolerance; adaptive drops below
      // still avoid exact sampling of every node over flat ground.
      const gridCell = tolerance;
      const nx = Math.max(2, Math.ceil((maxX - minX) / gridCell) + 1);
      const ny = Math.max(2, Math.ceil((maxY - minY) / gridCell) + 1);
      const dx = (maxX - minX) / (nx - 1);
      const dy = (maxY - minY) / (ny - 1);
      // One surface batch for the whole operation. Everything after this point is
      // deterministic field relaxation and contour extraction in worker memory.
      // WO-1281: probed one millimetre BELOW the floor (waterline's rule, see
      // kernel/dropClassify.ts) so a cell with nothing under the cutter is known
      // as a MISS; `rawZ` is bit-identical to a probe at zSeed.
      // WO-1 step 3: dense drops only where the surface bends or the cutter
      // leaves the part; flat and gently curved ground is interpolated from a
      // grid SCALLOP_COARSE_STEP times coarser (see adaptiveGrid.ts).
      const { probed } = await adaptiveDropGrid(kernel, input.mesh, cutterHandle, {
        x0: minX, y0: minY, nx, ny, dx, dy, zSeed: probeSeedBelow(zSeed),
      }, SCALLOP_COARSE_STEP, tolerance, { signal: opts?.signal, onProgress: fraction => opts?.onProgress?.(fraction * 0.45) });
      const { z: rawZ, hit } = classifyProbedDrops(probed, zSeed);
      const count = nx * ny;
      surface = await SurfaceContours.create(nx, ny, opts?.signal);
      // S6: the native mask's classification, a row at a time (bit-identical, see ringMaskByRows).
      const region = ringMaskByRows(nx, ny, rings, { x0: minX, y0: minY, dx, dy });
      const inside = new Uint8Array(count);
      const xs = new Float64Array(count);
      const ys = new Float64Array(count);
      const zs = new Float64Array(count);
      // WO-1281: the mask is the CONTACT region, not the containment ring. A
      // cell inside the ring whose footprint meets no part is a miss: it never
      // enters the distance field, so the field's seeds are the cutter-contact
      // silhouette (tangency for free), the field never marches across a stock
      // margin at floor height or up the part's cliff, and no contour can be
      // routed through ground with nothing to finish. A finish cuts only where
      // the cutter meets the part.
      //
      // TWO RULES, OPPOSITE SIDES OF THE SAME BOUNDARY, both correct. This one
      // stops cutting where there is no part. The stock-edge overrun (WO-1271
      // for parallel, WO-1282 for scallop) does the reverse: it lets the cutter
      // centre run PAST a stock or part-bounds edge so the rim clears it instead
      // of leaving a fin. For scallop the overrun arrives as a WIDER containment
      // region from the adapter (integration/scallop3dOperation.ts), because the
      // field has no lattice to anchor and this region is what seeds it -- and
      // then the mask below is what makes that band safe AND what bounds it:
      // a centre further from the part than the cutter reaches has nothing under
      // its footprint, so it is a miss, so it never enters the field. Ask for
      // ten millimetres of overrun on a three millimetre tool and the contact
      // silhouette still answers with one radius.
      let skippedCells = 0;
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const index = iy * nx + ix;
          if ((index & 2047) === 0 && budget.expired()) await budget.yield();
          const x = minX + ix * dx;
          const y = minY + iy * dy;
          const inRegion = region[index] === 1;
          if (inRegion && hit[index] === 0) skippedCells++;
          inside[index] = inRegion && hit[index] === 1 ? 1 : 0;
          let dzdx = 0;
          let dzdy = 0;
          if (allowance > 0) {
            const lx = iy * nx + Math.max(0, ix - 1);
            const rx = iy * nx + Math.min(nx - 1, ix + 1);
            const by = Math.max(0, iy - 1) * nx + ix;
            const ty = Math.min(ny - 1, iy + 1) * nx + ix;
            dzdx = (rawZ[rx] - rawZ[lx]) / ((Math.min(nx - 1, ix + 1) - Math.max(0, ix - 1)) * dx);
            dzdy = (rawZ[ty] - rawZ[by]) / ((Math.min(ny - 1, iy + 1) - Math.max(0, iy - 1)) * dy);
          }
          const inverseNormalLength = 1 / Math.hypot(dzdx, dzdy, 1);
          xs[index] = x - allowance * dzdx * inverseNormalLength;
          ys[index] = y - allowance * dzdy * inverseNormalLength;
          zs[index] = rawZ[index] + allowance * inverseNormalLength;
        }
      }

      if (!inside.some(v => v === 1)) {
        fail(
          'the containment region has no part surface under it: every grid cell missed the mesh. ' +
            'Nothing to finish there; check the stock outline and the part placement.',
        );
      }
      const transition = input.wallRestTransition
        ? await seedSupportedTransition(inside, region, nx, ny, xs, ys, zs,
          stepover, Math.max(dx, dy), supportTolerance, budget)
        : { levels: [] as number[], distances: undefined, contourInside: undefined };
      // Reserve two support budgets inside the requested cusp for the
      // protected rings and their final chords. A smooth path must not trade
      // the finish target for the much larger machining-tolerance fit budget.
      const transitionSupport = Math.min(supportTolerance, input.scallopHeight / 8);
      const contourStep = transition.levels.length
        ? stepoverForScallop(radius, input.scallopHeight - 2 * transitionSupport) : stepover;
      surface.surface(inside, xs, ys, zs, transition.distances);
      const distance = await surface.distance(budget);
      if (transition.contourInside) {
        for (let i = 0; i < count; i++) if (transition.contourInside[i] && !inside[i]) distance[i] = transition.distances![i];
        surface.extendBoundary(transition.contourInside, distance);
      }
      let maxDistance = 0;
      let unreachable = 0;
      for (let i = 0; i < distance.length; i++) {
        if ((i & 2047) === 0 && budget.expired()) await budget.yield();
        if (!inside[i]) continue;
        if (!Number.isFinite(distance[i])) unreachable++;
        else maxDistance = Math.max(maxDistance, distance[i]);
      }
      if (unreachable > 0) {
        console.warn(`[scallop3d] distance field could not reach ${unreachable} contained grid cells`);
        notices.push(
          `${unreachable} grid cell(s) inside the region could not be reached by the scallop pattern and were left unfinished.`,
        );
        opts?.onNotice?.(notices[notices.length - 1]);
      }
      opts?.onProgress?.(0.7);

      const passes: Float64Array[] = [];
      const distanceAt = (x: number, y: number): number => {
        const gx = Math.max(0, Math.min(nx - 1, (x - minX) / dx));
        const gy = Math.max(0, Math.min(ny - 1, (y - minY) / dy));
        const ix = Math.min(nx - 2, Math.floor(gx)), iy = Math.min(ny - 2, Math.floor(gy));
        const tx = gx - ix, ty = gy - iy;
        const a = distance[iy * nx + ix], b = distance[iy * nx + ix + 1];
        const c = distance[(iy + 1) * nx + ix], d = distance[(iy + 1) * nx + ix + 1];
        return (1 - ty) * ((1 - tx) * a + tx * b) + ty * ((1 - tx) * c + tx * d);
      };
      const levelCount = Math.floor(maxDistance / contourStep + EPS);
      await surface.index(contourStep, levelCount, budget);
      for (let levelIndex = 1; levelIndex <= levelCount; levelIndex++) {
        const { xyz, offsets } = await surface.contours(levelIndex, budget);
        const levelPaths = Array.from({ length: offsets.length - 1 }, (_, i) =>
          orientPath(xyz.subarray(offsets[i], offsets[i + 1]), input.direction, distanceAt, gridCell / 2))
          // T5 changes winding around exclusions, not which contour comes next.
          // Preserve the previous area ordering independently of that winding.
          .sort((a, b) => (input.direction === 'climb' ? 1 : -1) *
            (Math.abs(signedArea(a)) - Math.abs(signedArea(b))) || a[0] - b[0] || a[1] - b[1]);
        for (const path of levelPaths) passes.push(startClosedNear(path, passes.at(-1)));
        opts?.onProgress?.(0.7 + 0.2 * levelIndex / Math.max(1, levelCount));
      }
      const finishPasses = input.minFinishZ === undefined ? passes : clipAtMinZ(passes, input.minFinishZ);
      if (finishPasses.length === 0) fail('containment region produced no scallop contours');

      // WO-1: drops where the surface needs them (adaptiveProtect.ts), not four
      // per field sample; then the one-sided thinning below.
      const passTolerance = transition.levels.length ? transitionSupport : supportTolerance;
      const protectedPasses = (await adaptiveProtectPasses(finishPasses, sampleOffsetSurfaceZ, {
        surfaceEpsilon: passTolerance, maxSegmentMm: SCALLOP_PROTECT_MAX_SEGMENT_MM, minSegmentMm: gridCell, liftMm: FINISH_CHORD_BELOW_MM }))
        .map(pass => simplifyFinishPass(pass, passTolerance, FINISH_CHORD_BELOW_MM, SCALLOP_PROTECT_MAX_SEGMENT_MM));
      // D11: a contour shrunk to a dab the other passes already cut is a wasted plunge and lift.
      return {
        passes: dropCoveredDabs(protectedPasses, tolerance, contourStep), stepover: contourStep, gridCellSize: Math.max(dx, dy),
        gridNx: nx, gridNy: ny, unreachable, skippedCells, notices,
        ...(transition.levels.length ? { transitionSeedZ: transition.levels } : {}),
      };
    })();
    if (reuse) {
      for (const notice of reuse.notices) opts?.onNotice?.(notice);
      opts?.onProgress?.(0.9);
    } else opts?.pathStage?.keep?.(stage);
    // a kept stage stays as it was made: the linker always reads copies of its rings
    const linkedPasses = stage.passes.map(pass => pass.slice());
    const { unreachable, skippedCells } = stage;
    const entryNotices: string[] = [];
    const moves = await buildLinkedPath(linkedPasses, heights, {
      cutter: input.cutter, linking: input.linking, onEntryNotice: m => { entryNotices.push(m); },
      stepover: stage.stepover,
      cutterContactRadiusMm: cutter.diameter / 2,
      connectorSampleStep: Math.min(tolerance, stage.stepover / 2),
      zigzag: false,
    }, sampleOffsetSurfaceZ);
    // Thin output only after link decisions and stock proofs. Keep their
    // support samples above so thinning cannot change the chosen links.
    // Each cut/connector gets one one-sided output budget; certified links
    // and every role/feed boundary stay intact.
    const outputTolerance = stage.transitionSeedZ
      ? Math.min(thinningTolerance, supportTolerance, input.scallopHeight / 8) : thinningTolerance;
    const outputMoves = await thinSupportedMoves(moves, outputTolerance, sampleOffsetSurfaceZ,
      SCALLOP_PROTECT_MAX_SEGMENT_MM, supportTolerance);
    opts?.onProgress?.(1);
    return {
      moves: outputMoves,
      meta: {
        strategyId: 'scallop_finish',
        cutterId: cutterIdOf(cutter),
        params: {
          ...(entryNotices.length ? { entryNotices } : {}),
          scallopHeight: input.scallopHeight,
          stepover: stage.stepover,
          tolerance,
          gridCellSize: stage.gridCellSize,
          gridNx: stage.gridNx,
          gridNy: stage.gridNy,
          direction: input.direction,
          zSeed,
          clearanceZ: heights.clearanceZ,
          retractZ: heights.retractZ,
          boundaryRingCount: input.boundary?.length ?? 0,
          ...(stage.transitionSeedZ ? { transitionSeedZ: stage.transitionSeedZ } : {}),
          ...(allowance > 0 ? { surfaceStockToLeave: allowance } : {}),
          ...(input.minFinishZ !== undefined ? { minFinishZ: input.minFinishZ } : {}),
          ...(unreachable > 0 ? { unreachableGridCells: unreachable } : {}),
          // WO-1281: recorded ONLY when a cell was skipped, so a region-filling
          // part keeps its legacy fingerprint.
          ...(skippedCells > 0 ? { skippedGridCells: skippedCells } : {}),
        },
      },
    };
  } finally {
    surface?.dispose();
    kernel.releaseCutter(cutterHandle);
  }
}
