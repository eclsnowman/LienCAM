// cam3d L4: SurfaceSpiralStrategy -- Parallel Finish as ONE continuous inward
// surface spiral (WO-3254, WO-3178 S2).
//
// Same operation (parallel_3d), same engine pieces, different XY pattern:
//   1. The containment region (boundary rings, else the part xy bounds; the
//      tool-centre overrun region when the caller asked for one) is partitioned
//      into separate areas. Island regions use closed offset-ring laps; each
//      independent chain has its own entry and clearance-height transfer.
//   2. planInwardSpiral (src/lib/cam/spiralPlan.ts, WO-3253) plans the XY
//      chain: perimeter coverage lap, then the outside-to-centre spiral. A plan
//      that needs a topology retrace (the region pinches into parts) is refused.
//   3. The plan is sampled at the raster's own chordal step and dropped with the
//      kernel's classified drops: a MISS is not a floor hit. Each hit->miss
//      transition is refined to tangency (WO-1279) and the spiral is split into
//      runs there; nothing is ever driven along the floor.
//   4. Each run gets the raster's chord refinement (WO-1615), surface-normal
//      allowance, shallow-only split and finish-depth clip, then buildLinkedPath
//      links the runs IN PLANNED ORDER (zigzag: false -- a reversed run would
//      run the spiral backwards).
//
// Stepover is the projected XY spacing between neighbouring laps; it is not a
// constant-normal-cusp promise. The planner clamps it to half the tool radius
// (its coverage rule) and the IR records the pitch actually used.

import type { CutterSpec, GeometryKernel } from '../kernel/types';
import type { Ring } from '../geom2d';
import { area as ringArea, validateRings } from '../geom2d/rings';
import { boolean as ringBoolean, offset as ringOffset, ensureGeom2dReady } from '../geom2d';
import { pointInPolygon } from '../../lib/cam/geometry';
import type { ToolpathIR } from '../ir/types';
import { buildLinkedPath } from '../pathbuild';
import {
  clipParallelPassesAtMinZ,
  dropPointsClassified,
  offsetDropSamplesAlongNormals,
  refinePassChords,
  spanSamples,
  splitParallelPassByMaxSlope,
  type ParallelFinishInput,
} from './parallel';
import { planInwardSpiral, type SpiralPlanPoint } from '../../lib/cam/spiralPlan';
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset';

/** The spiral takes everything the raster takes except the raster's pass angle. */
export type SurfaceSpiralInput = Omit<ParallelFinishInput, 'angleDeg'>;

/**
 * WO-1279's run-end refinement, applied along each spiral segment: bisect
 * between the last hit and the first miss until the gap is this small, so a run
 * ends at tangency with the part silhouette instead of up to a chord step short.
 */
const MISS_REFINE_TOLERANCE_MM = 0.01;
const MISS_REFINE_MAX_ITERATIONS = 10;

/** Points per drop batch, so progress moves and a cancel lands between batches. */
const DROP_BATCH_POINTS = 4096;

/** Where the spiral starts on the outer contour (radians about its centroid). */
const ENTRY_PHASE_RAD = 0;

/** A named capability result: what the spiral cannot do here, in one line. */
export class SurfaceSpiralError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SurfaceSpiralError';
  }
}

function refuse(message: string): never {
  throw new SurfaceSpiralError(`Surface spiral: ${message}`);
}

function cutterIdOf(spec: CutterSpec): string {
  switch (spec.kind) {
    case 'flat':
    case 'ball':
      return `${spec.kind}-d${spec.diameter}`;
    case 'bull':
      return `bull-d${spec.diameter}-cr${spec.cornerRadius}`;
    case 'vbit':
      return `vbit-d${spec.diameter}-a${spec.angleFromAxisDeg}`;
  }
}

/** Each area keeps its own holes; offsets operate on the coupled region. */
async function finishRegions(
  kernel: GeometryKernel,
  input: SurfaceSpiralInput,
  rings: readonly Ring[],
  opts?: { signal?: AbortSignal; onProgress?: (fraction: number) => void },
): Promise<ToolpathIR> {
  await ensureGeom2dReady();
  const radius = input.cutter.diameter / 2;
  const pitch = Math.min(input.stepover, radius / 2);
  // Preserve the planner's existing tolerance capability on the island route.
  if (input.tolerance <= 0.005) {
    refuse('the spiral needs tolerance above the offset reference fidelity of 0.005 mm; nothing was generated.');
  }
  const outers = rings.filter(r => ringArea(r) > 0);
  const holes = rings.filter(r => ringArea(r) < 0);
  const areas = outers.map(outer => ({ outer, holes: [] as Ring[] }));
  for (const hole of holes) {
    const owner = areas.filter(a => pointInPolygon(
      { x: hole[0], y: hole[1] }, surfaceSpiralRegion([a.outer]),
    )).sort((a, b) => ringArea(a.outer) - ringArea(b.outer))[0];
    // A hole outside every area removes nothing from the region (rule 11: not a refusal).
    if (!owner) continue;
    owner.holes.push(hole);
  }
  const remaining: Array<{ outer: Ring; plans: SpiralPlanPoint[][] }> = [];
  let skippedAreaCount = 0;
  for (const area of areas) {
    opts?.signal?.throwIfAborted();
    if (area.holes.length === 0) {
      // This is already a cutter-centre domain, just as on the single-area
      // route. Let that same planner decide whether it has a usable path.
      try {
        remaining.push({ outer: area.outer, plans: [planSurfaceSpiral(
          surfaceSpiralRegion([area.outer]), input.stepover, radius, input.tolerance)] });
      } catch (error) {
        if (!(error instanceof SurfaceSpiralError) ||
            error.message !== 'Surface spiral: the region is too small for the tool; nothing was generated.') throw error;
        skippedAreaCount++;
      }
      continue;
    }
    // Outer rings already describe the tool-centre domain. The island, unlike
    // that domain, must exclude the whole cutter, including allowance's XY
    // displacement and the round-offset approximation budget.
    const islandOuters = area.holes.map(h => {
      const points = surfacePoints(h).reverse();
      return Float64Array.from(points.flatMap(p => [p.x, p.y]));
    });
    const arcTolerance = Math.min(0.001, input.tolerance / 10);
    const exclusion = ringOffset(islandOuters,
      radius + (input.surfaceStockToLeave ?? 0) + 2 * arcTolerance,
      { arcTolerance });
    const safe = ringBoolean([area.outer], exclusion, 'difference');
    const plans: SpiralPlanPoint[][] = [];
    for (let lap = 0; ; lap++) {
      opts?.signal?.throwIfAborted();
      const contours = lap === 0 ? safe : safe.length ? ringOffset(safe, -lap * pitch, { arcTolerance }) : [];
      if (contours.length === 0) break;
      for (const contour of contours) {
        const points = surfacePoints(contour);
        const plan: SpiralPlanPoint[] = [...points, points[0]].map((p, i) =>
          ({ ...p, role: 'cut', topology: i === 0 ? 'entry' : 'lap' }));
        plans.push(plan);
      }
    }
    if (plans.length === 0) skippedAreaCount++;
    else remaining.push({ outer: area.outer, plans });
  }
  if (remaining.length === 0) refuse('all areas are too small for the tool; nothing was generated.');
  const programs: ToolpathIR[] = [];
  const areaCount = remaining.length;
  let last: { x: number; y: number } | undefined;
  while (remaining.length) {
    let index = 0;
    if (last) {
      let best = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const p = remaining[i].plans[0][0];
        const distance = Math.hypot(p.x - last.x, p.y - last.y);
        if (distance < best) { best = distance; index = i; }
      }
    }
    const area = remaining.splice(index, 1)[0];
    for (const plan of area.plans) {
      const program = await finishSpiral(kernel,
        { ...input, boundary: [area.outer], overrunBoundary: undefined }, opts, plan);
      programs.push(program);
      last = program.moves.at(-1);
    }
  }
  return {
    moves: programs.flatMap(p => p.moves),
    meta: { ...programs[0].meta, params: {
      ...programs[0].meta.params, areaCount, islandCount: holes.length, skippedAreaCount,
      boundaryRingCount: input.boundary?.length ?? 0,
      ...(input.overrunBoundary !== undefined ? { overrunRingCount: input.overrunBoundary.length } : {}),
      plannedPoints: programs.reduce((n, p) => n + Number(p.meta.params?.plannedPoints ?? 0), 0),
      runCount: programs.reduce((n, p) => n + Number(p.meta.params?.runCount ?? 0), 0),
    } },
  };
}

function surfacePoints(ring: Ring): Array<{ x: number; y: number }> {
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < ring.length; i += 2) points.push({ x: ring[i], y: ring[i + 1] });
  return points;
}

/** The one region the spiral covers, as planner points; refuses islands and parts. */
export function surfaceSpiralRegion(rings: readonly Ring[]): Array<{ x: number; y: number }> {
  const outers = rings.filter(r => ringArea(r) > 0);
  const holes = rings.length - outers.length;
  if (holes > 0) {
    refuse(
      `the region has ${holes === 1 ? 'an island' : `${holes} islands`} in it; a surface spiral covers one ` +
        'area without islands. Nothing was generated.',
    );
  }
  if (outers.length !== 1) {
    refuse(
      `the region is ${outers.length} separate areas; a surface spiral covers one connected area. ` +
        'Nothing was generated.',
    );
  }
  const ring = outers[0];
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < ring.length; i += 2) points.push({ x: ring[i], y: ring[i + 1] });
  return points;
}

/**
 * Plan the XY spiral, or refuse in one line. The planner's own refusals name
 * Face (it is Face's planner); here they are reworded for this operation.
 */
export function planSurfaceSpiral(
  region: Array<{ x: number; y: number }>,
  stepover: number,
  cutterRadius: number,
  tolerance: number,
): SpiralPlanPoint[] {
  let plan: SpiralPlanPoint[];
  try {
    plan = planInwardSpiral(region, stepover, cutterRadius, tolerance, ENTRY_PHASE_RAD, 'climb', true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    refuse(message.replace(/^Face: Inward spiral /, 'the spiral ').replace(/^Face: /, ''));
  }
  if (plan.some(p => p.topology === 'retrace' || p.topology === 'attach')) {
    refuse(
      'the region pinches into separate parts as the spiral moves inward, so one continuous run would ' +
        'have to retrace its own path to reach them. Nothing was generated.',
    );
  }
  if (plan.length < 2) refuse('the region is too small for the tool; nothing was generated.');
  return plan;
}

/**
 * One continuous inward surface spiral over the containment region. Returns the
 * IR program; deterministic for identical inputs (D-006).
 */
export async function surfaceSpiralFinish(
  kernel: GeometryKernel,
  input: SurfaceSpiralInput,
  opts?: { signal?: AbortSignal; onProgress?: (fraction: number) => void },
): Promise<ToolpathIR> {
  return finishSpiral(kernel, input, opts);
}

async function finishSpiral(
  kernel: GeometryKernel,
  input: SurfaceSpiralInput,
  opts?: { signal?: AbortSignal; onProgress?: (fraction: number) => void },
  suppliedPlan?: SpiralPlanPoint[],
): Promise<ToolpathIR> {
  const { mesh, cutter, stepover, tolerance, heights, zSeed } = input;
  const surfaceStockToLeave = input.surfaceStockToLeave ?? 0;
  const maxSlopeDeg = input.maxSlopeDeg ?? 0;
  if (!(stepover > 0) || !Number.isFinite(stepover)) refuse(`invalid stepover ${stepover}`);
  if (!(tolerance > 0) || !Number.isFinite(tolerance)) refuse(`invalid tolerance ${tolerance}`);
  if (!Number.isFinite(zSeed)) refuse(`non-finite zSeed ${zSeed}`);
  if (!(surfaceStockToLeave >= 0) || !Number.isFinite(surfaceStockToLeave)) {
    refuse(`surfaceStockToLeave must be finite and >= 0, got ${surfaceStockToLeave}`);
  }
  if (!(maxSlopeDeg >= 0) || !(maxSlopeDeg <= 90) || !Number.isFinite(maxSlopeDeg)) {
    refuse(`maxSlopeDeg must be finite and in [0, 90], got ${maxSlopeDeg}`);
  }
  if (input.minFinishZ !== undefined && !Number.isFinite(input.minFinishZ)) {
    refuse(`minFinishZ must be finite when provided, got ${input.minFinishZ}`);
  }
  if (!(cutter.diameter > 0) || !Number.isFinite(cutter.diameter)) {
    refuse(`invalid cutter diameter ${cutter.diameter}`);
  }

  // The tool-centre region: the overrun region when one was asked for, else the
  // containment region (boundary, else the part xy bounds).
  let rings: readonly Ring[];
  if (input.overrunBoundary !== undefined) {
    validateRings(input.overrunBoundary, 'surfaceSpiral overrunBoundary');
    rings = input.overrunBoundary;
  } else if (input.boundary !== undefined) {
    validateRings(input.boundary, 'surfaceSpiral boundary');
    rings = input.boundary;
  } else {
    const b = input.xyBounds;
    if (b === undefined) refuse('either boundary or xyBounds is required (kernel has no mesh-bounds query)');
    if (!(b.minX < b.maxX) || !(b.minY < b.maxY)) {
      refuse(`degenerate xyBounds [${b.minX}, ${b.maxX}] x [${b.minY}, ${b.maxY}]`);
    }
    rings = [new Float64Array([b.minX, b.minY, b.maxX, b.minY, b.maxX, b.maxY, b.minX, b.maxY])];
  }
  const cutterR = cutter.diameter / 2;
  await ensureClipperReady();
  if (suppliedPlan === undefined && rings.length > 1) {
    return finishRegions(kernel, input, rings, opts);
  }
  const plan = suppliedPlan ?? planSurfaceSpiral(surfaceSpiralRegion(rings), stepover, cutterR, tolerance);
  // The pitch the planner actually used (its half-radius coverage clamp).
  const pitch = Math.min(stepover, cutterR / 2);
  // The raster's chordal sampling step (parallel.ts), on the spiral's pitch.
  const step = Math.min(Math.max(Math.sqrt(8 * tolerance * cutterR), tolerance), pitch);

  // Densify every planned segment at the chordal step. `segStart[k]` is the
  // sample index where planned point k lands, so a run end can be refined
  // along the segment it lies on.
  const xyList: number[] = [plan[0].x, plan[0].y];
  for (let k = 1; k < plan.length; k++) {
    const a = plan[k - 1], b = plan[k];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len <= 0) continue;
    for (const t of spanSamples(0, len, step, false, true)) {
      const f = t / len;
      xyList.push(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
    }
  }
  const xy = Float64Array.from(xyList);
  const n = xy.length / 2;

  const cutterH = kernel.makeCutter(cutter);
  try {
    // Classified drops in batches: a miss is a miss, never a floor hit.
    const z = new Float64Array(n);
    const hit = new Uint8Array(n);
    for (let start = 0; start < n; start += DROP_BATCH_POINTS) {
      const end = Math.min(n, start + DROP_BATCH_POINTS);
      const r = await dropPointsClassified(kernel, mesh, cutterH, xy.subarray(2 * start, 2 * end), zSeed, opts?.signal);
      z.set(r.z, start);
      hit.set(r.hit, start);
      opts?.onProgress?.((0.6 * end) / n);
    }

    // Runs of consecutive hits, each end refined toward the adjacent miss.
    type Run = { a: number; b: number; head?: [number, number, number]; tail?: [number, number, number] };
    const runs: Run[] = [];
    let skippedSamples = 0;
    for (let i = 0; i < n; i++) {
      if (hit[i] === 0) { skippedSamples++; continue; }
      let j = i;
      while (j + 1 < n && hit[j + 1] === 1) j++;
      runs.push({ a: i, b: j });
      i = j;
    }
    if (runs.length === 0) {
      refuse(
        'nothing was generated because every sample missed the part surface. Check the stock outline ' +
          'and the part placement.',
      );
    }
    type Pending = { run: Run; side: 'head' | 'tail'; hx: number; hy: number; hz: number; mx: number; my: number };
    const pending: Pending[] = [];
    for (const run of runs) {
      if (run.a > 0) {
        pending.push({ run, side: 'head', hx: xy[2 * run.a], hy: xy[2 * run.a + 1], hz: z[run.a],
          mx: xy[2 * run.a - 2], my: xy[2 * run.a - 1] });
      }
      if (run.b + 1 < n) {
        pending.push({ run, side: 'tail', hx: xy[2 * run.b], hy: xy[2 * run.b + 1], hz: z[run.b],
          mx: xy[2 * run.b + 2], my: xy[2 * run.b + 3] });
      }
    }
    let refinedEnds = 0;
    for (let iter = 0; iter < MISS_REFINE_MAX_ITERATIONS && pending.length > 0; iter++) {
      const live = pending.filter(p => Math.hypot(p.hx - p.mx, p.hy - p.my) > MISS_REFINE_TOLERANCE_MM);
      if (live.length === 0) break;
      const mid = new Float64Array(live.length * 2);
      for (let q = 0; q < live.length; q++) {
        mid[2 * q] = (live[q].hx + live[q].mx) / 2;
        mid[2 * q + 1] = (live[q].hy + live[q].my) / 2;
      }
      const probe = await dropPointsClassified(kernel, mesh, cutterH, mid, zSeed, opts?.signal);
      for (let q = 0; q < live.length; q++) {
        if (probe.hit[q] === 1) {
          live[q].hx = mid[2 * q]; live[q].hy = mid[2 * q + 1]; live[q].hz = probe.z[q];
        } else {
          live[q].mx = mid[2 * q]; live[q].my = mid[2 * q + 1];
        }
      }
    }
    for (const p of pending) {
      const i = p.side === 'head' ? p.run.a : p.run.b;
      if (p.hx === xy[2 * i] && p.hy === xy[2 * i + 1]) continue; // nothing gained
      p.run[p.side] = [p.hx, p.hy, p.hz];
      refinedEnds++;
    }

    const normalStep = Math.max(tolerance, Math.min(pitch / 4, cutterR / 4));
    const sampleNeighborZ = async (pts: Float64Array): Promise<Float64Array> => {
      const neighborXY = new Float64Array(pts.length * 4);
      for (let i = 0; i < pts.length / 2; i++) {
        const x = pts[2 * i];
        const y = pts[2 * i + 1];
        const base = i * 8;
        neighborXY[base] = x - normalStep;
        neighborXY[base + 1] = y;
        neighborXY[base + 2] = x + normalStep;
        neighborXY[base + 3] = y;
        neighborXY[base + 4] = x;
        neighborXY[base + 5] = y - normalStep;
        neighborXY[base + 6] = x;
        neighborXY[base + 7] = y + normalStep;
      }
      return kernel.dropPoints(mesh, cutterH, neighborXY, zSeed, { signal: opts?.signal });
    };
    const sampleOffsetSurfaceZ = async (pts: Float64Array): Promise<Float64Array> => {
      const centerZ = await kernel.dropPoints(mesh, cutterH, pts, zSeed, { signal: opts?.signal });
      if (surfaceStockToLeave === 0) return centerZ;
      const offset = offsetDropSamplesAlongNormals(pts, centerZ, await sampleNeighborZ(pts), normalStep, surfaceStockToLeave);
      const out = new Float64Array(centerZ.length);
      for (let i = 0; i < out.length; i++) out[i] = offset[3 * i + 2];
      return out;
    };

    const passes: Float64Array[] = [];
    let refinedChords = 0;
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r];
      const count = run.b - run.a + 1 + (run.head ? 1 : 0) + (run.tail ? 1 : 0);
      if (count < 2) continue;
      const rxy = new Float64Array(count * 2);
      const rz = new Float64Array(count);
      let w = 0;
      const put = (x: number, y: number, zz: number): void => {
        rxy[2 * w] = x; rxy[2 * w + 1] = y; rz[w] = zz; w++;
      };
      if (run.head) put(...run.head);
      for (let i = run.a; i <= run.b; i++) put(xy[2 * i], xy[2 * i + 1], z[i]);
      if (run.tail) put(...run.tail);
      // WO-1615: no chord between samples may cut below the drop surface.
      const refined = await refinePassChords(
        rxy, rz,
        (mid) => kernel.dropPoints(mesh, cutterH, mid, zSeed, { signal: opts?.signal }),
        tolerance, zSeed,
      );
      refinedChords += refined.inserted;
      const px = refined.xy;
      const pz = refined.z;
      let pass: Float64Array;
      let neighborZ: Float64Array | undefined;
      if (surfaceStockToLeave > 0 || maxSlopeDeg > 0) neighborZ = await sampleNeighborZ(px);
      if (surfaceStockToLeave === 0) {
        pass = new Float64Array(pz.length * 3);
        for (let i = 0; i < pz.length; i++) {
          pass[3 * i] = px[2 * i];
          pass[3 * i + 1] = px[2 * i + 1];
          pass[3 * i + 2] = pz[i];
        }
      } else {
        pass = offsetDropSamplesAlongNormals(px, pz, neighborZ!, normalStep, surfaceStockToLeave);
      }
      if (maxSlopeDeg > 0) passes.push(...splitParallelPassByMaxSlope(pass, neighborZ!, normalStep, maxSlopeDeg));
      else passes.push(pass);
      opts?.onProgress?.(0.6 + (0.3 * (r + 1)) / runs.length);
    }

    const finishPasses = input.minFinishZ === undefined
      ? passes
      : clipParallelPassesAtMinZ(passes, input.minFinishZ);
    if (finishPasses.length === 0) {
      refuse(
        input.minFinishZ !== undefined
          ? `the finish depth limit (minZ=${input.minFinishZ}) removed the whole spiral; lower the limit or leave it blank.`
          : 'the cutter touches the part only in isolated points of the region; nothing was generated.',
      );
    }

    // IN PLANNED ORDER: the spiral runs outside to centre; zigzag would reverse
    // every other run and cut it backwards.
    const entryNotices: string[] = [];
    const link = (passes: Float64Array[]) => buildLinkedPath(
      passes, heights, { stepover: pitch, cutterContactRadiusMm: cutterR, zigzag: false, cutter, linking: input.linking,
        onEntryNotice: m => { entryNotices.push(m); } }, sampleOffsetSurfaceZ,
    );
    // On independent region/lap plans a surface miss or depth trim must not
    // introduce a stay-down shortcut across an island. Each surviving piece
    // gets a full entry and clearance transfer. The original single-area
    // linking path is unchanged.
    const moves = suppliedPlan === undefined ? await link(finishPasses) : [];
    if (suppliedPlan !== undefined) {
      for (const pass of finishPasses) moves.push(...await link([pass]));
    }

    return {
      moves,
      meta: {
        strategyId: 'surface_spiral',
        cutterId: cutterIdOf(cutter),
        params: {
          ...(entryNotices.length ? { entryNotices } : {}),
          pathPattern: 'spiral',
          stepover,
          pitch,
          tolerance,
          zSeed,
          clearanceZ: heights.clearanceZ,
          retractZ: heights.retractZ,
          sampleStep: step,
          plannedPoints: plan.length,
          /** Cutting runs the spiral was split into (1 = one continuous run). */
          runCount: finishPasses.length,
          boundaryRingCount: input.boundary !== undefined ? input.boundary.length : 0,
          ...(input.overrunBoundary !== undefined ? { overrunRingCount: input.overrunBoundary.length } : {}),
          ...(skippedSamples > 0 ? { skippedSamples, refinedEnds } : {}),
          ...(refinedChords > 0 ? { refinedChords } : {}),
          ...(heights.materialTopZ !== undefined ? { materialTopZ: heights.materialTopZ } : {}),
          ...(surfaceStockToLeave > 0 ? { surfaceStockToLeave, normalStep } : {}),
          ...(maxSlopeDeg > 0 ? { maxSlopeDeg, normalStep } : {}),
          ...(input.minFinishZ !== undefined ? { minFinishZ: input.minFinishZ } : {}),
        },
      },
    };
  } finally {
    kernel.releaseCutter(cutterH);
  }
}
