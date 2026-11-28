import { describe, expect, it } from 'vitest';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { sphere } from '../../cam3d/fixtures';
import { MeshBuilder } from '../../cam3d/fixtures/meshBuilder';
import { surfaceSpiralFinish } from '../../cam3d/strategies/spiral';
import type { IrMove, ToolpathIR } from '../../cam3d/ir/types';
import { computeParallel3dMoves } from '../../cam3d/integration/parallel3dOperation';
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client';
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher';
import type { Cam3dRequest } from '../../cam3d/worker/protocol';
import type { Tool } from '../../types';

function disk(x: number, y: number, r: number) {
  return Float64Array.from(Array.from({ length: 96 }, (_, i) =>
    [x + r * Math.cos(i * Math.PI / 48), y + r * Math.sin(i * Math.PI / 48)]).flat());
}
const hole = new Float64Array([-2, -2, -2, 2, 2, 2, 2, -2]);
const kernel = new BvhKernel();
const b = new MeshBuilder();
b.quad(b.vertex(-30, -30, 5), b.vertex(30, -30, 5), b.vertex(30, 30, 5), b.vertex(-30, 30, 5));
const plane = b.build();
const meshes = { plane: kernel.uploadMesh(plane), sphere: kernel.uploadMesh(sphere(20, 0, 0, 0, 5)) };
const base = { cutter: { kind: 'ball', diameter: 2 }, stepover: 0.5, tolerance: 0.05,
  heights: { clearanceZ: 60, retractZ: 55, feedZ: 52 }, zSeed: -30 } as const;
function run(surface: keyof typeof meshes, boundary: Float64Array[]) {
  return surfaceSpiralFinish(kernel, { ...base, mesh: meshes[surface], boundary });
}
function runs(ir: ToolpathIR) {
  const out: IrMove[][] = [];
  for (let i = 0; i < ir.moves.length; i++) {
    const m = ir.moves[i];
    if (m.role !== 'cut') continue;
    // IR stores endpoints: touchdown is sample 0; the first cut ends at 1.
    if (out.length === 0 || ir.moves[i - 1]?.role !== 'cut') out.push(i > 0 ? [ir.moves[i - 1]] : []);
    out[out.length - 1].push(m);
  }
  return out;
}
function distance(p: {x: number; y: number}, a: IrMove, b: IrMove) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function coverage(ir: ToolpathIR, predicate: (x: number, y: number) => boolean) {
  const chains = runs(ir);
  let worst = 0;
  for (let x = -15; x <= 15; x += 0.5) for (let y = -15; y <= 15; y += 0.5) {
    if (!predicate(x, y)) continue;
    let nearest = Infinity;
    for (const chain of chains) for (let i = 1; i < chain.length; i++) {
      nearest = Math.min(nearest, distance({ x, y }, chain[i - 1], chain[i]));
    }
    worst = Math.max(worst, nearest);
  }
  expect(worst).toBeLessThanOrEqual(0.6);
}

describe('WO-3446 surface spiral regions', () => {
  it('ignores a hole that lies outside every area instead of refusing (rule 11)', async () => {
    const outside = Float64Array.from(hole, (v, i) => i % 2 === 0 ? v + 20 : v);
    const alone = await run('plane', [disk(-8, 0, 5)]);
    const withOrphan = await run('plane', [disk(-8, 0, 5), outside]);
    expect(runs(withOrphan)).toEqual(runs(alone));
  });
  it('cuts a narrow area beside a wide area whenever it cuts alone', async () => {
    const narrow = new Float64Array([6, -10, 7.5, -10, 7.5, 10, 6, 10]);
    const single = await run('plane', [narrow]);
    expect(runs(single)).toHaveLength(1);
    const together = await run('plane', [disk(-8, 0, 5), narrow]);
    expect(together.meta.params?.areaCount).toBe(2);
    expect(together.meta.params?.skippedAreaCount).toBe(0);
    expect(runs(together)).toHaveLength(2);
    expect(runs(together)[1]).toEqual(runs(single)[0]);
  });
  // P1-T (no auto-plunge): a radius-0.2 spiral is too short to ramp into, so
  // it is skipped alone and together alike; radius 0.9 ramps and is cut.
  it.each([[0.2, 0], [0.9, 1]])('cuts two small disks of radius %s when each can be cut alone', async (radius, cut) => {
    const left = disk(-8, 0, radius), right = disk(8, 0, radius);
    const singles = await Promise.all([run('plane', [left]), run('plane', [right])]);
    for (const single of singles) expect(runs(single)).toHaveLength(cut);
    const together = await run('plane', [left, right]);
    expect(together.meta.params?.areaCount).toBe(2);
    expect(together.meta.params?.skippedAreaCount).toBe(0);
    expect(runs(together)).toEqual(singles.flatMap(runs));
  });
  for (const surface of ['plane', 'sphere'] as const) {
    it(`${surface}: two disks have their own entries, coverage and inward progress`, async () => {
      const ir = await run(surface, [disk(-8, 0, 5), disk(8, 0, 5)]);
      const chains = runs(ir);
      expect(chains).toHaveLength(2);
      expect(ir.meta.params?.areaCount).toBe(2);
      for (const [i, chain] of chains.entries()) {
        const cx = i === 0 ? -8 : 8;
        expect(Math.hypot(chain[0].x - cx, chain[0].y)).toBeGreaterThan(4.9);
        expect(Math.hypot(chain.at(-1)!.x - cx, chain.at(-1)!.y)).toBeLessThan(0.1);
        for (const p of chain) expect(Math.hypot(p.x - cx, p.y)).toBeLessThanOrEqual(5.001);
        let angle = 0;
        const samples = [{ angle, radius: Math.hypot(chain[0].x - cx, chain[0].y) }];
        for (let k = 1; k < chain.length; k++) {
          const r = Math.hypot(chain[k].x - cx, chain[k].y);
          if (r < 1) break;
          let d = Math.atan2(chain[k].y, chain[k].x - cx) - Math.atan2(chain[k - 1].y, chain[k - 1].x - cx);
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          angle += d;
          samples.push({ angle, radius: r });
        }
        let checked = 0;
        for (const a of samples) {
          if (Math.abs(a.angle) < Math.PI * 2) continue;
          const next = samples.find(s => Math.abs(s.angle) >= Math.abs(a.angle) + Math.PI * 2);
          if (!next) continue;
          expect(a.radius - next.radius).toBeGreaterThan(0.4);
          expect(a.radius - next.radius).toBeLessThan(0.65);
          checked++;
        }
        expect(checked).toBeGreaterThan(20);
      }
      coverage(ir, (x, y) => Math.min(Math.hypot(x + 8, y), Math.hypot(x - 8, y)) < 4.9);
    });
    it(`${surface}: square island has closed offset laps and cutter-clear chords`, async () => {
      const ir = await run(surface, [disk(0, 0, 12), hole]);
      const chains = runs(ir);
      expect(chains.length).toBeGreaterThan(2);
      expect(ir.meta.params?.islandCount).toBe(1);
      for (const chain of chains) {
        expect(Math.hypot(chain[0].x - chain.at(-1)!.x, chain[0].y - chain.at(-1)!.y)).toBeLessThan(0.001);
      }
      // Every feed chord, including the entry ramp, clears the square by R1.
      for (let i = 1; i < ir.moves.length; i++) {
        const a = ir.moves[i - 1], b = ir.moves[i];
        if (b.t === 'rapid') continue;
        for (let j = 0; j <= 20; j++) {
          const t = j / 20, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
          const clearance = Math.hypot(Math.max(0, Math.abs(x) - 2), Math.max(0, Math.abs(y) - 2));
          expect(clearance).toBeGreaterThanOrEqual(1 - 1e-5);
          expect(Math.hypot(x, y)).toBeLessThanOrEqual(12.001);
        }
      }
      coverage(ir, (x, y) => Math.hypot(x, y) < 11.9 &&
        Math.hypot(Math.max(0, Math.abs(x) - 2), Math.max(0, Math.abs(y) - 2)) >= 1.1);
    });
  }
  it('skips only undersized areas and keeps the single-area moves byte identical', async () => {
    const boundary = disk(0, 0, 5);
    const single = await run('plane', [boundary]);
    const multi = await run('plane', [boundary, disk(12.0000005, 0.0000005, 1e-9)]);
    expect(multi.moves).toEqual(single.moves);
    expect(multi.meta.params?.skippedAreaCount).toBe(1);
  });
  it('refuses when all areas are too small', async () => {
    await expect(run('plane', [disk(-5.0000005, 0.0000005, 1e-9), disk(5.0000005, 0.0000005, 1e-9)]))
      .rejects.toThrow(/too small for the tool/);
  });
  it('visits the nearest next area from the preceding spiral end', async () => {
    const ir = await run('plane', [disk(0, 0, 3), disk(20, 0, 3), disk(9, 0, 3)]);
    const chains = runs(ir);
    expect(chains).toHaveLength(3);
    expect(chains.map(c => Math.round(c.at(-1)!.x))).toEqual([0, 9, 20]);
  });
  it('assigns a nested island to its immediate containing area', async () => {
    const clockwise = (ring: Float64Array) => Float64Array.from(
      Array.from({ length: ring.length / 2 }, (_, i) => [ring[2 * i], ring[2 * i + 1]]).reverse().flat());
    const ir = await run('plane', [disk(0, 0, 14), clockwise(disk(0, 0, 8)),
      disk(0, 0, 4), clockwise(disk(0, 0, 1))]);
    expect(ir.meta.params?.areaCount).toBe(2);
    expect(ir.meta.params?.islandCount).toBe(2);
    const cuts = runs(ir).flat();
    expect(cuts.some(p => Math.hypot(p.x, p.y) < 4.01)).toBe(true);
    expect(cuts.some(p => Math.hypot(p.x, p.y) > 9)).toBe(true);
    for (const p of cuts) {
      const r = Math.hypot(p.x, p.y);
      expect(r >= 8.99 || (r <= 4.01 && r >= 1.99)).toBe(true);
    }
  });
  it('production adapter reports separate spirals, island runs and skipped areas', async () => {
    const worker: WorkerLike = {
      onmessage: null, onerror: null,
      postMessage: message => { dispatcher.handle(message as Cam3dRequest); }, terminate: () => {},
    };
    const dispatcher = new Cam3dDispatcher(new BvhKernel(), message => {
      worker.onmessage?.({ data: message } as MessageEvent);
    });
    const client = new Cam3dClient(worker);
    const args = {
      client, partMesh: plane,
      tool: { id: 'wo3446', type: 'ball_end_mill', diameter: 2 } as Tool,
      params: { pathPattern: 'spiral' as const, stepover: 0.5, tolerance: 0.05, angleDeg: 0, useStockBoundary: true },
      resolvedHeights: { ...base.heights, topZ: 5, bottomZ: -30, stockTopZ: 5 },
      boundaryKind: 'stock' as const,
    };
    const separate = await computeParallel3dMoves({ ...args,
      boundary: [disk(-8, 0, 5), disk(8, 0, 5), disk(20.0000005, 0.0000005, 1e-9)] });
    expect(separate.notices).toContain('Surface spiral: 2 separate areas, cut as 2 spirals.');
    expect(separate.notices).toContain('Surface spiral: 1 areas or rings too small for the tool were skipped.');
    expect(separate.surfaceSpiralRuns).toBe(2);
    const island = await computeParallel3dMoves({ ...args, boundary: [disk(0, 0, 12), hole] });
    expect(island.notices).toContain(`Surface spiral: 1 islands, cut as ${island.surfaceSpiralRuns} separate offset-ring runs.`);
    expect(island.notices?.some(n => n.includes('cutter leaves the part'))).toBe(false);
    await client.dispose();
  });
});
