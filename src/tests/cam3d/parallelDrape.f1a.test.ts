// F1a (Fable's knob-finish brief, WHY C1): inside the region, a place with
// nothing under the cutter is the finish floor, so a Parallel row drapes down a
// wall, runs along the floor and climbs the next wall. Rows end only at the
// region edge: no row end hangs on a wall at a random height, nothing is cut
// below the floor, and no chord cuts into the wall on the way down.

import { describe, expect, it } from 'vitest';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import type { CutterHandle, MeshHandle, PartMesh } from '../../cam3d/kernel/types';
import { MeshBuilder } from '../../cam3d/fixtures/meshBuilder';
import { DRAPE_STOCK_LIMIT_MM, drapePassOnFloor, parallelFinish, splitDrapeOverStock } from '../../cam3d/strategies/parallel';
import type { IrMove, ToolpathIR } from '../../cam3d/ir/types';
import type { Ring } from '../../cam3d/geom2d';
import { partOutlineRings } from '../../cam3d/integration/parallel3dOperation';

/** A 10 x 10 block, top Z 12, standing on Z 0, in the middle of a 30 x 30 region. */
const B0 = 10;
const B1 = 20;
const TOP = 12;
function block(): PartMesh {
  const b = new MeshBuilder();
  const v = (x: number, y: number, z: number) => b.vertex(x, y, z);
  const t00 = v(B0, B0, TOP), t10 = v(B1, B0, TOP), t11 = v(B1, B1, TOP), t01 = v(B0, B1, TOP);
  const c00 = v(B0, B0, 0), c10 = v(B1, B0, 0), c11 = v(B1, B1, 0), c01 = v(B0, B1, 0);
  b.quad(t00, t10, t11, t01);
  b.quad(c00, c01, c11, c10);
  b.quad(c00, c10, t10, t00);
  b.quad(c10, c11, t11, t10);
  b.quad(c11, c01, t01, t11);
  b.quad(c01, c00, t00, t01);
  return b.build();
}

/** The same block with a 6 x 6 hole straight through it (a void, X/Y 12..18). */
const H0 = 12;
const H1 = 18;
function frame(): PartMesh {
  const b = new MeshBuilder();
  const v = (x: number, y: number, z: number) => b.vertex(x, y, z);
  const ring = (z: number, a: number, c: number) => [v(a, a, z), v(c, a, z), v(c, c, z), v(a, c, z)];
  const oT = ring(TOP, B0, B1), iT = ring(TOP, H0, H1), oB = ring(0, B0, B1), iB = ring(0, H0, H1);
  for (let k = 0; k < 4; k++) {
    const n = (k + 1) % 4;
    b.quad(oT[k], oT[n], iT[n], iT[k]); // top frame
    b.quad(oB[n], oB[k], iB[k], iB[n]); // bottom frame
    b.quad(oB[k], oB[n], oT[n], oT[k]); // outer wall
    b.quad(iB[n], iB[k], iT[k], iT[n]); // hole wall
  }
  return b.build();
}

const kernel = new BvhKernel();
const BALL3 = { kind: 'ball', diameter: 3 } as const;
const R = 1.5;
const HEIGHTS = { clearanceZ: 30, retractZ: 20, feedZ: 20 };
const Z_SEED = -10;
const FLOOR = 4;
const TOL = 0.01;
const region: Ring = new Float64Array([0, 0, 30, 0, 30, 30, 0, 30]);

function input(extra: Record<string, unknown> = {}) {
  return {
    mesh: kernel.uploadMesh(block()), cutter: BALL3, stepover: 1, angleDeg: 0, tolerance: TOL,
    heights: HEIGHTS, zSeed: Z_SEED, boundary: [region], minFinishZ: FLOOR, zigzag: true, ...extra,
  };
}

/** Maximal runs of cut moves, each with the point it starts from. */
function cutRuns(ir: ToolpathIR): IrMove[][] {
  const runs: IrMove[][] = [];
  let cur: IrMove[] | undefined;
  ir.moves.forEach((m, i) => {
    if (m.role === 'cut') {
      if (cur === undefined) { cur = i > 0 ? [ir.moves[i - 1]] : []; runs.push(cur); }
      cur.push(m);
    } else cur = undefined;
  });
  return runs;
}

/** Z rise met within 0.1 mm of XY travel from a run end (Fable's ragged-end measure). */
function endRise(run: readonly IrMove[], fromTail: boolean): number {
  const pts = fromTail ? [...run].reverse() : run;
  const z0 = pts[0].z;
  let d = 0;
  let zMax = z0;
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (d + seg >= 0.1) {
      const t = seg > 0 ? (0.1 - d) / seg : 1;
      zMax = Math.max(zMax, a.z + (b.z - a.z) * t);
      break;
    }
    d += seg;
    zMax = Math.max(zMax, b.z);
  }
  return zMax - z0;
}

/**
 * Chords between neighbouring cut points that run more than the tolerance
 * below the drop surface (held at the floor), probed at each chord's middle.
 * A chord shorter than the tolerance in XY (one step down a cliff) reaches no
 * further sideways than its own length and is not judged in Z.
 */
async function deepChords(ir: ToolpathIR, mesh: MeshHandle, cutter: CutterHandle): Promise<{ a: IrMove; b: IrMove; depth: number }[]> {
  const pairs: [IrMove, IrMove][] = [];
  ir.moves.forEach((m, i) => {
    if (m.role !== 'cut' || i === 0) return;
    const a = ir.moves[i - 1];
    if (Math.hypot(m.x - a.x, m.y - a.y) > TOL) pairs.push([a, m]);
  });
  const mids = new Float64Array(pairs.flatMap(([a, b]) => [(a.x + b.x) / 2, (a.y + b.y) / 2]));
  const midDrop = await kernel.dropPoints(mesh, cutter, mids, Z_SEED);
  return pairs
    .map(([a, b], i) => ({ a, b, depth: Math.max(midDrop[i], FLOOR) - (a.z + b.z) / 2 }))
    .filter(c => c.depth > TOL + 1e-6);
}

describe('F1a: Parallel rows drape over walls onto the finish floor', () => {
  it('without the floor (WO-1279 rule) rows split at the block and end on its rim, far above the floor', async () => {
    const ir = await parallelFinish(kernel, input());
    const runs = cutRuns(ir);
    expect(runs.length).toBeGreaterThan(0);
    for (const r of runs) {
      expect(r[0].z).toBeGreaterThan(FLOOR + 5);
      expect(r[r.length - 1].z).toBeGreaterThan(FLOOR + 5);
    }
  });

  it('with the floor no row end hangs on a wall: no ragged end, nothing below the floor, no gouge', async () => {
    const inp = input({ missFloorZ: FLOOR });
    const ir = await parallelFinish(kernel, inp);
    const runs = cutRuns(ir);
    const ends = runs.flatMap(r => [endRise(r, false), endRise(r, true)]);
    expect(ends.filter(d => d > 1)).toEqual([]);
    expect(ir.meta.params?.drapedSamples).toBeGreaterThan(0);
    const cuts = ir.moves.filter(m => m.role === 'cut');
    expect(Math.min(...cuts.map(m => m.z))).toBeGreaterThanOrEqual(FLOOR - 1e-9);
    // Every cut point sits on the drop surface (or the floor where the drop is lower).
    const cutter = kernel.makeCutter(BALL3);
    try {
      const xy = new Float64Array(cuts.flatMap(m => [m.x, m.y]));
      const drop = await kernel.dropPoints(inp.mesh, cutter, xy, Z_SEED);
      for (let i = 0; i < cuts.length; i++) {
        expect(cuts[i].z).toBeGreaterThanOrEqual(Math.max(drop[i], FLOOR) - 1e-6);
      }
      // No chord on the floor or down the wall dips into the block. The only
      // chords deeper than the tolerance roll over the block's sharp top edge
      // (WO-1615's quarter-point check under-samples a radius-R roll): both their
      // ends lie on the rim band. F2 (seam 4 Fit): the finishing fit checks each
      // kept chord against the surface, so without the drape none is left (main
      // had one at 0.031 mm here).
      const legacy = await parallelFinish(kernel, input());
      expect(await deepChords(legacy, inp.mesh, cutter)).toEqual([]);
      for (const c of await deepChords(ir, inp.mesh, cutter)) {
        expect(Math.min(c.a.z, c.b.z)).toBeGreaterThan(TOP - R - 0.1);
        expect(c.depth).toBeLessThan(0.05);
      }
    } finally {
      kernel.releaseCutter(cutter);
    }
  });

  it('a draped row climbs the wall and crosses the top: one row covers floor, wall and top', async () => {
    const ir = await parallelFinish(kernel, input({ missFloorZ: FLOOR }));
    const cuts = ir.moves.filter(m => m.role === 'cut');
    const row = cuts.filter(m => Math.abs(m.y - 15) < 1e-6);
    expect(row.some(m => Math.abs(m.z - FLOOR) < 1e-9)).toBe(true);
    expect(row.some(m => Math.abs(m.z - TOP) < 1e-9)).toBe(true);
  });

  it('a scanline that never meets the part is dropped, not run along the floor', async () => {
    const ir = await parallelFinish(kernel, input({ missFloorZ: FLOOR }));
    const cuts = ir.moves.filter(m => m.role === 'cut');
    // The ball meets the block from y = B0 - R to B1 + R; rows beyond touch nothing.
    expect(cuts.every(m => m.y >= B0 - R - 1 && m.y <= B1 + R + 1)).toBe(true);
  });

  it('a row runs on the floor only a cutter radius past its last contact, not out to the region edge', async () => {
    const ir = await parallelFinish(kernel, input({ missFloorZ: FLOOR }));
    expect(ir.meta.params?.floorTailsTrimmed).toBeGreaterThan(0);
    const cuts = ir.moves.filter(m => m.role === 'cut');
    // Contact starts with the ball's centre R outside the block; one more R of
    // floor, plus one sample step of lattice rounding.
    const step = ir.meta.params?.sampleStep as number;
    expect(Math.min(...cuts.map(m => m.x))).toBeGreaterThanOrEqual(B0 - 2 * R - step - 1e-6);
    expect(Math.max(...cuts.map(m => m.x))).toBeLessThanOrEqual(B1 + 2 * R + step + 1e-6);
  });

  it('a hole through the part is never floor: no cut inside the hole, rows end tangent to its rim', async () => {
    const part = frame();
    const outline = partOutlineRings(part);
    expect(outline.length).toBe(1);
    const ir = await parallelFinish(kernel, input({ mesh: kernel.uploadMesh(part), missFloorZ: FLOOR, partOutline: outline }));
    // Cut points and the middles of cut segments (thinning leaves a floor run as one segment).
    const cutPoints = (r: ToolpathIR) => r.moves.flatMap((m, i) => {
      if (m.role !== 'cut' || i === 0) return [];
      const a = r.moves[i - 1];
      return [m, { x: (a.x + m.x) / 2, y: (a.y + m.y) / 2, z: (a.z + m.z) / 2 }];
    });
    // With the ball centre more than R inside the hole, nothing lies under it: no cut there at all.
    const deepInHole = (m: { x: number; y: number }) => m.x > H0 + R + 0.05 && m.x < H1 - R - 0.05 && m.y > H0 + R + 0.05 && m.y < H1 - R - 0.05;
    expect(cutPoints(ir).filter(deepInHole)).toEqual([]);
    // Nothing near the floor inside the frame's outline.
    expect(cutPoints(ir).filter(m => m.z < TOP - R - 0.01 && m.x > B0 && m.x < B1 && m.y > B0 && m.y < B1)).toEqual([]);
    // Without the outline the same hole would be draped: the guard is what keeps it out.
    const blind = await parallelFinish(kernel, input({ mesh: kernel.uploadMesh(part), missFloorZ: FLOOR }));
    expect(cutPoints(blind).some(deepInHole)).toBe(true);
  });

  it('a drape never slots rough rest: floor points under standing stock are left out, an allowance is cut', async () => {
    // Two blocks with a 4 mm notch between them, narrower than a 6 mm rough tool:
    // the rough left the notch full (stock to Z 12); everywhere else it left 0.3 mm.
    const ir = await parallelFinish(kernel, input({ missFloorZ: FLOOR }));
    const res = 0.2, nx = 150, ny = 150;
    const topZ = new Float32Array(nx * ny).fill(FLOOR + 0.3);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) * res;
      if (x > 5 && x < 9) topZ[j * nx + i] = TOP; // the notch the rough could not enter (west of the block)
    }
    const stock = { bounds: { minX: 0, minY: 0 }, nx, ny, resolutionMm: res, topZ };
    const passes: Float64Array[] = [];
    // Rebuild passes from the emitted cuts row by row (y constant), as the strategy hands them over.
    const rows = new Map<number, number[]>();
    for (const m of ir.moves) if (m.role === 'cut') { const k = Math.round(m.y * 1000); if (!rows.has(k)) rows.set(k, []); rows.get(k)!.push(m.x, m.y, m.z); }
    for (const r of rows.values()) passes.push(Float64Array.from(r));
    const kept = passes.flatMap(p => splitDrapeOverStock(p, stock, FLOOR, R, DRAPE_STOCK_LIMIT_MM));
    const pts = kept.flatMap(p => Array.from({ length: p.length / 3 }, (_, i) => ({ x: p[3 * i], y: p[3 * i + 1], z: p[3 * i + 2] })));
    // No floor point with the full notch under the ball.
    expect(pts.filter(q => q.z <= FLOOR + 1e-9 && q.x > 5 - R + 2 * res && q.x < 9 + R - 2 * res)).toEqual([]);
    // Floor east of the block (0.3 mm allowance) is still draped.
    expect(pts.some(q => q.z <= FLOOR + 1e-9 && q.x > B1 + 0.5)).toBe(true);
    // A pass with no floor point under stock is returned as itself.
    const clear = { ...stock, topZ: new Float32Array(nx * ny).fill(FLOOR + 0.3) };
    expect(splitDrapeOverStock(passes[0], clear, FLOOR, R, DRAPE_STOCK_LIMIT_MM)[0]).toBe(passes[0]);
  });

  it('drapePassOnFloor: in-region misses take the floor, overrun misses hold the nearest kept height', () => {
    const z = new Float64Array([-10, -10, 8, 3, -10, -10]);
    const hit = new Uint8Array([0, 0, 1, 1, 0, 0]);
    const flags = [1, 0, 0, 0, 0, 1];
    const nb = new Float64Array(24).fill(-10);
    expect(drapePassOnFloor(z, hit, flags, nb, -10, 4)).toBe(2);
    expect(Array.from(z)).toEqual([4, 4, 8, 4, 4, 4]);
    expect(nb.every(v => v === 4)).toBe(true);
    expect(drapePassOnFloor(new Float64Array(3), new Uint8Array(3), [0, 0, 0], undefined, -10, 4)).toBeUndefined();
  });
});

describe('F1a with the S8a path-stage cache', () => {
  it('a kept drape stage, reused, links to the same moves (the stock guard runs after the stage)', async () => {
    const inp = input({ missFloorZ: FLOOR });
    let kept: import('../../cam3d/strategies/parallel').ParallelPathStage | undefined;
    const first = await parallelFinish(kernel, inp, { pathStage: { keep: s => { kept = s; } } });
    expect(kept?.drapeRows).toBeDefined();
    const again = await parallelFinish(kernel, inp, { pathStage: { reuse: kept } });
    expect(again.moves).toEqual(first.moves);
    expect(again.meta.params?.drapedSamples).toBe(first.meta.params?.drapedSamples);
  });
});
