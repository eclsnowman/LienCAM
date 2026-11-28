// WO-3254 (WO-3178 S2): Parallel Finish as one continuous inward surface spiral.
//
// Oracles are analytic, never a golden array:
//   sphere R20 under ball R3:  tipZ = cz + sqrt(23^2 - rho^2) - 3, widened only by
//     the faceted mesh's own measured bound (inscribed facets) + 0.01 mm contact;
//   plane z = a*x + b:  ball tip a*x + b + 3*(sqrt(1+a^2) - 1),
//                       flat R3 tip a*x + b + 3*|a|  (exact mesh: 0.01 mm budget).
// Every check runs on the cut moves AND on interior chord samples (the straight
// segment between consecutive cut moves), because the chord is what is cut.

import { describe, expect, it } from 'vitest';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import type { CutterSpec, MeshHandle, PartMesh } from '../../cam3d/kernel/types';
import { sphere } from '../../cam3d/fixtures';
import { MeshBuilder } from '../../cam3d/fixtures/meshBuilder';
import {
  SurfaceSpiralError,
  surfaceSpiralFinish,
  type SurfaceSpiralInput,
} from '../../cam3d/strategies/spiral';
import type { IrMove, ToolpathIR } from '../../cam3d/ir/types';
import { irFingerprint } from '../../cam3d/ir/types';
import type { Ring } from '../../cam3d/geom2d';

const BALL6: CutterSpec = { kind: 'ball', diameter: 6 };
const FLAT6: CutterSpec = { kind: 'flat', diameter: 6 };
const R = 3;
const CONTACT_BUDGET = 0.01;
const HEIGHTS = { clearanceZ: 60, retractZ: 55, feedZ: 52 };

const kernel = new BvhKernel();
const meshes = new Map<string, { handle: MeshHandle; mesh: PartMesh }>();
function upload(name: string, build: () => PartMesh): { handle: MeshHandle; mesh: PartMesh } {
  let entry = meshes.get(name);
  if (entry === undefined) {
    const mesh = build();
    entry = { handle: kernel.uploadMesh(mesh), mesh };
    meshes.set(name, entry);
  }
  return entry;
}

// Sphere R20 centred at the origin, z centre 0 (top at z = 20).
const SPHERE_R = 20;
const sphereMesh = () => upload('sphere', () => sphere(SPHERE_R, 0, 0, 0, 5));

/** How far inside the true sphere the faceted mesh reaches (inscribed facets). */
function sphereMeshBound(mesh: PartMesh): number {
  const p = mesh.positions;
  let minPlane = Infinity;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]].map(i => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const len = Math.hypot(nx, ny, nz);
    const d = Math.abs(nx * a[0] + ny * a[1] + nz * a[2]) / len;
    if (d < minPlane) minPlane = d;
  }
  // Float32 vertex storage can also put a vertex a hair outside.
  return SPHERE_R - minPlane + 1e-4;
}

/** A tilted plane z = a*x + b over [x0,x1] x [y0,y1], as a closed slab down to z = floor. */
function tiltedSlab(a: number, b: number, x0: number, x1: number, y0: number, y1: number, floor: number): PartMesh {
  const m = new MeshBuilder();
  const zt = (x: number) => a * x + b;
  const t00 = m.vertex(x0, y0, zt(x0)), t10 = m.vertex(x1, y0, zt(x1));
  const t11 = m.vertex(x1, y1, zt(x1)), t01 = m.vertex(x0, y1, zt(x0));
  const b00 = m.vertex(x0, y0, floor), b10 = m.vertex(x1, y0, floor);
  const b11 = m.vertex(x1, y1, floor), b01 = m.vertex(x0, y1, floor);
  m.quad(t00, t10, t11, t01);
  m.quad(b00, b01, b11, b10);
  m.quad(b00, b10, t10, t00);
  m.quad(b10, b11, t11, t10);
  m.quad(b11, b01, t01, t11);
  m.quad(b01, b00, t00, t01);
  return m.build();
}

function disk(cx: number, cy: number, r: number, n = 96): Ring {
  const ring = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    ring[2 * i] = cx + r * Math.cos((2 * Math.PI * i) / n);
    ring[2 * i + 1] = cy + r * Math.sin((2 * Math.PI * i) / n);
  }
  return ring;
}
function rect(x0: number, y0: number, x1: number, y1: number): Ring {
  return new Float64Array([x0, y0, x1, y0, x1, y1, x0, y1]);
}

function input(handle: MeshHandle, extra: Partial<SurfaceSpiralInput>): SurfaceSpiralInput {
  return {
    mesh: handle,
    cutter: BALL6,
    stepover: 1,
    tolerance: 0.05,
    heights: HEIGHTS,
    zSeed: -30,
    ...extra,
  };
}

function cutRuns(moves: readonly IrMove[]): IrMove[][] {
  const runs: IrMove[][] = [];
  let cur: IrMove[] | null = null;
  for (const m of moves) {
    if (m.role === 'cut') {
      if (cur === null) { cur = []; runs.push(cur); }
      cur.push(m);
    } else {
      cur = null;
    }
  }
  return runs;
}

/** Cut moves plus interior chord samples (quarter, mid, three-quarter points). */
function cutAndChordSamples(ir: ToolpathIR): Array<{ x: number; y: number; z: number }> {
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (const run of cutRuns(ir.moves)) {
    for (let i = 0; i < run.length; i++) {
      out.push(run[i]);
      if (i === 0) continue;
      const a = run[i - 1], b = run[i];
      for (const t of [0.25, 0.5, 0.75]) {
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });
      }
    }
  }
  return out;
}

function pointInRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[2 * i], yi = ring[2 * i + 1], xj = ring[2 * j], yj = ring[2 * j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function distanceToRing(x: number, y: number, ring: Ring): number {
  let best = Infinity;
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) {
    const ax = ring[2 * i], ay = ring[2 * i + 1];
    const bx = ring[(2 * i + 2) % ring.length], by = ring[(2 * i + 3) % ring.length];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}
/** Does segment a-b leave the ring? (endpoints and every edge crossing checked) */
function segmentInside(a: { x: number; y: number }, b: { x: number; y: number }, ring: Ring): boolean {
  const inside = (x: number, y: number) => pointInRing(x, y, ring) || distanceToRing(x, y, ring) <= 1e-6;
  const ts = [0, 1];
  const n = ring.length / 2;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (let i = 0; i < n; i++) {
    const cx = ring[2 * i], cy = ring[2 * i + 1];
    const ex = ring[(2 * i + 2) % ring.length] - cx, ey = ring[(2 * i + 3) % ring.length] - cy;
    const cross = dx * ey - dy * ex;
    if (Math.abs(cross) < 1e-12) continue;
    const t = ((cx - a.x) * ey - (cy - a.y) * ex) / cross;
    const u = ((cx - a.x) * dy - (cy - a.y) * dx) / cross;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
  }
  ts.sort((p, q) => p - q);
  for (let i = 0; i < ts.length; i++) {
    const t = i === 0 ? 0 : (ts[i - 1] + ts[i]) / 2;
    if (!inside(a.x + t * dx, a.y + t * dy)) return false;
  }
  return inside(b.x, b.y);
}

/** Largest distance from any region grid point to the cut polyline (XY). */
function coverageGap(ir: ToolpathIR, ring: Ring, gridStep: number): { gap: number; at: [number, number] } {
  const segs: Array<[IrMove, IrMove]> = [];
  for (const run of cutRuns(ir.moves)) for (let i = 1; i < run.length; i++) segs.push([run[i - 1], run[i]]);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    minX = Math.min(minX, ring[i]); maxX = Math.max(maxX, ring[i]);
    minY = Math.min(minY, ring[i + 1]); maxY = Math.max(maxY, ring[i + 1]);
  }
  let gap = 0;
  let at: [number, number] = [NaN, NaN];
  for (let x = minX; x <= maxX + 1e-9; x += gridStep) {
    for (let y = minY; y <= maxY + 1e-9; y += gridStep) {
      if (!pointInRing(x, y, ring) && distanceToRing(x, y, ring) > 1e-6) continue;
      let best = Infinity;
      for (const [a, b] of segs) {
        const dx = b.x - a.x, dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
        best = Math.min(best, Math.hypot(x - a.x - t * dx, y - a.y - t * dy));
        if (best === 0) break;
      }
      if (best > gap) { gap = best; at = [x, y]; }
    }
  }
  return { gap, at };
}

/** Moves between the first and the last cut that are rapids or retract roles. */
function betweenBandLifts(moves: readonly IrMove[]): number {
  const first = moves.findIndex(m => m.role === 'cut');
  let last = -1;
  for (let i = moves.length - 1; i >= 0; i--) if (moves[i].role === 'cut') { last = i; break; }
  return moves.slice(first, last + 1).filter(m => m.t === 'rapid').length;
}

describe('Surface spiral (WO-3254): sphere R20 under ball R3 on a disk', () => {
  const ring = disk(0, 0, 15);
  const run = async () => surfaceSpiralFinish(kernel, input(sphereMesh().handle, { boundary: [ring] }));

  it('is one entry and one continuous cutting run, outside to centre', async () => {
    const ir = await run();
    expect(ir.meta.strategyId).toBe('surface_spiral');
    expect(ir.meta.params?.runCount).toBe(1);
    expect(cutRuns(ir.moves)).toHaveLength(1);
    expect(betweenBandLifts(ir.moves)).toBe(0);
    // One lead-in: everything before the first cut is the entry, nothing after
    // the last cut but the retract.
    const first = ir.moves.findIndex(m => m.role === 'cut');
    expect(ir.moves.slice(0, first).filter(m => m.role === 'cut')).toHaveLength(0);
    const cuts = cutRuns(ir.moves)[0];
    expect(Math.hypot(cuts[0].x, cuts[0].y)).toBeGreaterThan(14.9);
    expect(Math.hypot(cuts[cuts.length - 1].x, cuts[cuts.length - 1].y)).toBeLessThan(0.5);
  });

  it('progresses one stepover inward per revolution (radial bands)', async () => {
    const cuts = cutRuns((await run()).moves)[0];
    // Unwrap the angle about the centre and compare rho one revolution apart.
    let theta = Math.atan2(cuts[0].y, cuts[0].x);
    const samples: Array<{ theta: number; rho: number }> = [{ theta, rho: Math.hypot(cuts[0].x, cuts[0].y) }];
    for (let i = 1; i < cuts.length; i++) {
      const rho = Math.hypot(cuts[i].x, cuts[i].y);
      if (rho < 1.5) break; // the leaf at the centre has no stable angle
      let d = Math.atan2(cuts[i].y, cuts[i].x) - Math.atan2(cuts[i - 1].y, cuts[i - 1].x);
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      theta += d;
      samples.push({ theta, rho });
    }
    const turns = Math.abs(samples[samples.length - 1].theta - samples[0].theta) / (2 * Math.PI);
    expect(turns).toBeGreaterThan(12);
    // After the perimeter lap (one turn), each further turn drops rho by ~1 mm.
    let checked = 0;
    for (let i = 0, j = 0; i < samples.length; i++) {
      const target = samples[i].theta + Math.sign(samples[samples.length - 1].theta - samples[0].theta) * 2 * Math.PI;
      while (j < samples.length && Math.abs(samples[j].theta - samples[0].theta) < Math.abs(target - samples[0].theta)) j++;
      if (j >= samples.length) break;
      if (Math.abs(samples[i].theta - samples[0].theta) < 2 * Math.PI) continue;
      expect(samples[i].rho - samples[j].rho).toBeGreaterThan(0.85);
      expect(samples[i].rho - samples[j].rho).toBeLessThan(1.15);
      checked++;
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('every cut point and chord interior is on the analytic offset sphere', async () => {
    const ir = await run();
    const bound = sphereMeshBound(sphereMesh().mesh);
    expect(bound).toBeLessThan(0.05);
    let worst = 0;
    for (const p of cutAndChordSamples(ir)) {
      const rho = Math.hypot(p.x, p.y);
      const high = Math.sqrt((SPHERE_R + R) ** 2 - rho * rho) - R;
      const low = Math.sqrt((SPHERE_R - bound + R) ** 2 - rho * rho) - R;
      // Below `low` is a gouge beyond the mesh's own error; above `high` is air.
      expect(p.z).toBeGreaterThanOrEqual(low - CONTACT_BUDGET);
      expect(p.z).toBeLessThanOrEqual(high + CONTACT_BUDGET);
      worst = Math.max(worst, Math.abs(p.z - high));
    }
    expect(worst).toBeLessThanOrEqual(bound + CONTACT_BUDGET);
  });

  it('covers the centre and the perimeter, and no segment leaves the disk', async () => {
    const ir = await run();
    const cuts = cutRuns(ir.moves)[0];
    for (let i = 1; i < cuts.length; i++) expect(segmentInside(cuts[i - 1], cuts[i], ring)).toBe(true);
    const { gap, at } = coverageGap(ir, ring, 0.5);
    // Laps are one stepover apart, so no point is further than half of it (+ sampling).
    expect(gap, `gap at ${at}`).toBeLessThanOrEqual(0.6);
    // The perimeter lap runs on the boundary all the way round.
    const onRim = cuts.filter(m => Math.abs(Math.hypot(m.x, m.y) - 15) < 0.02);
    const angles = new Set(onRim.map(m => Math.round(((Math.atan2(m.y, m.x) + Math.PI) / (2 * Math.PI)) * 36) % 36));
    expect(angles.size).toBe(36);
  });

  it('is deterministic', async () => {
    expect(irFingerprint(await run())).toBe(irFingerprint(await run()));
  });
});

describe('Surface spiral (WO-3254): plane z = a*x + b, untrimmed', () => {
  const a = 0.2, b = 5;
  const slab = () => upload('plane', () => tiltedSlab(a, b, -30, 30, -20, 20, -5));
  const ring = rect(-20, -12, 20, 12);

  for (const [cutter, label, tip] of [
    [BALL6, 'ball', (x: number) => a * x + b + R * (Math.sqrt(1 + a * a) - 1)],
    [FLAT6, 'flat', (x: number) => a * x + b + R * Math.abs(a)],
  ] as const) {
    it(`${label} R3: one run, no between-band rapid, tip on the analytic plane`, async () => {
      const ir = await surfaceSpiralFinish(kernel, input(slab().handle, { cutter, boundary: [ring] }));
      expect(cutRuns(ir.moves)).toHaveLength(1);
      expect(betweenBandLifts(ir.moves)).toBe(0);
      for (const p of cutAndChordSamples(ir)) {
        expect(Math.abs(p.z - tip(p.x))).toBeLessThanOrEqual(CONTACT_BUDGET);
      }
      const cuts = cutRuns(ir.moves)[0];
      for (let i = 1; i < cuts.length; i++) expect(segmentInside(cuts[i - 1], cuts[i], ring)).toBe(true);
      // A rectangle's offsets collapse to a ridge; the leaf traces its last thin
      // contour, so a ridge point can sit one full stepover (never more) off it.
      const g = coverageGap(ir, ring, 0.5);
      expect(g.gap, `gap at ${g.at}`).toBeLessThanOrEqual(1 + 0.05);
    });
  }

  it('uses the part xy bounds when no boundary is given', async () => {
    const ir = await surfaceSpiralFinish(kernel, input(slab().handle, { xyBounds: { minX: -30, minY: -20, maxX: 30, maxY: 20 } }));
    expect(cutRuns(ir.moves)).toHaveLength(1);
    expect(betweenBandLifts(ir.moves)).toBe(0);
  });
});

describe('Surface spiral (WO-3254): misses are not floor hits', () => {
  it('splits into separate runs where the cutter leaves the dome; nothing is cut at the floor', async () => {
    // Square bigger than the ball can reach (rho > 23 at its corners).
    const ring = rect(-20, -20, 20, 20);
    const ir = await surfaceSpiralFinish(kernel, input(sphereMesh().handle, { boundary: [ring] }));
    const runs = cutRuns(ir.moves);
    expect(runs.length).toBeGreaterThan(1);
    expect(ir.meta.params?.runCount).toBe(runs.length);
    expect(ir.meta.params?.skippedSamples).toBeGreaterThan(0);
    for (const run of runs) {
      for (const m of run) {
        expect(m.z).toBeGreaterThan(-30 + 1); // never the zSeed floor
        expect(Math.hypot(m.x, m.y)).toBeLessThanOrEqual(SPHERE_R + R + 0.01);
      }
    }
    // Order kept: the runs still go from the outside to the centre.
    const last = runs[runs.length - 1];
    expect(Math.hypot(last[last.length - 1].x, last[last.length - 1].y)).toBeLessThan(0.5);
  });
});

describe('Surface spiral (WO-3254): capability results, never a substitute', () => {
  const handle = () => sphereMesh().handle;

  it('cuts a region with an island as separate offset-ring runs', async () => {
    const hole = disk(0, 0, 3).slice();
    // Reverse to CW (a hole in geom2d's convention).
    const cw = new Float64Array(hole.length);
    for (let i = 0; i < hole.length / 2; i++) {
      cw[2 * i] = hole[hole.length - 2 - 2 * i];
      cw[2 * i + 1] = hole[hole.length - 1 - 2 * i];
    }
    const ir = await surfaceSpiralFinish(kernel, input(handle(), { boundary: [disk(0, 0, 15), cw] }));
    expect(ir.meta.params?.islandCount).toBe(1);
    expect(cutRuns(ir.moves).length).toBeGreaterThan(1);
    for (const p of cutAndChordSamples(ir)) expect(Math.hypot(p.x, p.y)).toBeGreaterThanOrEqual(6 - 0.01);
  });

  it('cuts two separate areas as two spirals', async () => {
    const ir = await surfaceSpiralFinish(kernel, input(handle(), { boundary: [rect(-15, -5, -2, 5), rect(2, -5, 15, 5)] }));
    expect(ir.meta.params?.areaCount).toBe(2);
    expect(cutRuns(ir.moves)).toHaveLength(2);
  });

  it('refuses a region that would need a topology retrace', async () => {
    // Two lobes joined by a neck narrower than two stepovers: it pinches apart.
    const dumbbell = new Float64Array([
      -16, -8, -4, -8, -4, -0.6, 4, -0.6, 4, -8, 16, -8,
      16, 8, 4, 8, 4, 0.6, -4, 0.6, -4, 8, -16, 8,
    ]);
    const error = await surfaceSpiralFinish(kernel, input(handle(), { boundary: [dumbbell] })).catch(e => e);
    expect(error).toBeInstanceOf(SurfaceSpiralError);
    expect(error.message).toMatch(/^Surface spiral: the region pinches into separate parts/);
  });

  it('rewords the planner refusal for a tolerance it cannot meet', async () => {
    await expect(surfaceSpiralFinish(kernel, input(handle(), { boundary: [disk(0, 0, 15)], tolerance: 0.004 })))
      .rejects.toThrow(/^Surface spiral: the spiral needs tolerance above the offset reference fidelity/);
  });
});

describe('Surface spiral (WO-3254): finish depth, allowance and the stepover clamp', () => {
  it('clips at the finish depth and carries surface allowance along the normal', async () => {
    const ring = disk(0, 0, 15);
    const ir = await surfaceSpiralFinish(kernel, input(sphereMesh().handle, { boundary: [ring], minFinishZ: 16 }));
    for (const run of cutRuns(ir.moves)) for (const m of run) expect(m.z).toBeGreaterThanOrEqual(16 - 1e-9);
    const leave = await surfaceSpiralFinish(kernel, input(sphereMesh().handle, { boundary: [disk(0, 0, 6)], surfaceStockToLeave: 0.5 }));
    const bound = sphereMeshBound(sphereMesh().mesh);
    for (const p of cutRuns(leave.moves).flat()) {
      // A ball offset 0.5 along the normal of a sphere is a ball on a sphere of R20.5.
      const rho = Math.hypot(p.x, p.y);
      const high = Math.sqrt((SPHERE_R + 0.5 + R) ** 2 - rho * rho) - R;
      expect(Math.abs(p.z - high)).toBeLessThanOrEqual(bound + 0.02);
    }
  });

  it('records the planner pitch when the stepover exceeds half the tool radius', async () => {
    const ir = await surfaceSpiralFinish(kernel, input(sphereMesh().handle, { boundary: [disk(0, 0, 10)], stepover: 2.5 }));
    expect(ir.meta.params?.stepover).toBe(2.5);
    expect(ir.meta.params?.pitch).toBe(1.5);
  });
});
