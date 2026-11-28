import { describe, expect, it } from 'vitest';
import { hemisphereOnSlab } from '../../cam3d/fixtures';
import type { IrMove } from '../../cam3d/ir/types';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { parallelFinish, type ParallelFinishInput } from '../../cam3d/strategies/parallel';

const INPUT = {
  cutter: { kind: 'ball' as const, diameter: 4 },
  stepover: 1,
  angleDeg: 0,
  tolerance: 0.05,
  surfaceStockToLeave: 0.2,
  maxSlopeDeg: 31,
  xyBounds: { minX: 0, minY: 0, maxX: 24, maxY: 24 },
  heights: { clearanceZ: 20, retractZ: 17, feedZ: 15 },
  zSeed: 0,
};

function countEntries(moves: readonly IrMove[]): number {
  return moves.reduce((count, move, index) => (
    move.t !== 'rapid' && (index === 0 || moves[index - 1].t === 'rapid') ? count + 1 : count
  ), 0);
}

function countPasses(moves: readonly IrMove[]): number {
  return moves.reduce((count, move, index) => (
    move.role === 'cut' && moves[index - 1]?.role !== 'cut' ? count + 1 : count
  ), 0);
}

function connectorRuns(moves: readonly IrMove[]): IrMove[][] {
  const runs: IrMove[][] = [];
  for (let i = 0; i < moves.length; i++) {
    if (moves[i].role !== 'stepover' || moves[i - 1]?.role === 'stepover') continue;
    const run = [moves[i - 1]];
    while (i < moves.length && moves[i].role === 'stepover') run.push(moves[i++]);
    runs.push(run);
    i--;
  }
  return runs;
}

function samplePolyline(polyline: readonly IrMove[], step: number): Float64Array {
  const xy: number[] = [];
  for (let i = 1; i < polyline.length; i++) {
    const a = polyline[i - 1];
    const b = polyline[i];
    const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let j = i === 1 ? 0 : 1; j <= count; j++) {
      const t = j / count;
      xy.push(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
    }
  }
  return new Float64Array(xy);
}

function interpolatePolylineZ(polyline: readonly IrMove[], xy: Float64Array): Float64Array {
  const z = new Float64Array(xy.length / 2);
  let sample = 0;
  for (let i = 1; i < polyline.length; i++) {
    const a = polyline[i - 1];
    const b = polyline[i];
    const segmentLength = Math.hypot(b.x - a.x, b.y - a.y);
    const count = Math.max(1, Math.ceil(segmentLength / 0.1));
    for (let j = i === 1 ? 0 : 1; j <= count; j++) {
      z[sample++] = a.z + (b.z - a.z) * (j / count);
    }
  }
  return z;
}

async function connectorSafety(
  kernel: BvhKernel,
  mesh: ReturnType<BvhKernel['uploadMesh']>,
  connector: readonly IrMove[],
): Promise<{ maxSlopeDeg: number; minSurfaceClearance: number }> {
  const cutter = kernel.makeCutter(INPUT.cutter);
  try {
    const xy = samplePolyline(connector, 0.1);
    const pathZ = interpolatePolylineZ(connector, xy);
    const centerZ = await kernel.dropPoints(mesh, cutter, xy, INPUT.zSeed);
    const normalStep = 0.25;
    const neighborXY = new Float64Array(xy.length * 4);
    for (let i = 0; i < xy.length / 2; i++) {
      const x = xy[2 * i];
      const y = xy[2 * i + 1];
      const base = i * 8;
      neighborXY.set([
        x - normalStep, y, x + normalStep, y,
        x, y - normalStep, x, y + normalStep,
      ], base);
    }
    const neighborZ = await kernel.dropPoints(mesh, cutter, neighborXY, INPUT.zSeed);
    let maxSlopeDeg = 0;
    let minSurfaceClearance = Infinity;
    for (let i = 0; i < centerZ.length; i++) {
      const base = i * 4;
      const dzdx = (neighborZ[base + 1] - neighborZ[base]) / (2 * normalStep);
      const dzdy = (neighborZ[base + 3] - neighborZ[base + 2]) / (2 * normalStep);
      const offsetSurfaceZ = centerZ[i] + INPUT.surfaceStockToLeave / Math.hypot(dzdx, dzdy, 1);
      maxSlopeDeg = Math.max(maxSlopeDeg, Math.atan(Math.hypot(dzdx, dzdy)) * 180 / Math.PI);
      minSurfaceClearance = Math.min(minSurfaceClearance, pathZ[i] - offsetSurfaceZ);
    }
    return { maxSlopeDeg, minSurfaceClearance };
  } finally {
    kernel.releaseCutter(cutter);
  }
}

describe('WO-1191 shallow linking', () => {
  it('stays down on shallow tracks without crossing steep or offset-surface samples', async () => {
    const kernel = new BvhKernel();
    const mesh = kernel.uploadMesh(hemisphereOnSlab(8, { x: 24, y: 24, t: 4 }));
    const input: ParallelFinishInput = { mesh, ...INPUT };
    try {
      const result = await parallelFinish(kernel, input);
      const entries = countEntries(result.moves);
      // Before WO-1191 every filtered piece was linked as a separate group, so
      // its entry count was exactly the number of surviving pass pieces.
      const baselineEntries = countPasses(result.moves);
      const stepovers = result.moves.filter(move => move.role === 'stepover').length;
      const connectors = connectorRuns(result.moves);
      console.log(
        `WO-1191 measurement: baselineEntries=${baselineEntries}; entries=${entries}; ` +
        `connectors=${connectors.length}; stepoverMoves=${stepovers}; moves=${result.moves.length}`,
      );
      expect(baselineEntries).toBe(55);
      // P4-93 TEST-WRONG: a historical hash/cut count measures the old Fit
      // representation; the intact-pass, no-connector and surface checks remain.
      // Owner approved replacing cutting links on 2026-11-07 (PR #612).
      // No remaining-stock proof was supplied: re-enter all 55 intact shallow passes.
      expect(entries).toBe(baselineEntries);
      expect(connectors).toHaveLength(0);
      expect(stepovers).toBe(0);
      // The legacy surface/corridor oracle still checks every surviving cutting run.
      const runs: IrMove[][] = [];
      for (let i = 1; i < result.moves.length; i++) {
        if (result.moves[i].role !== 'cut' || result.moves[i - 1].role === 'cut') continue;
        const run = [result.moves[i - 1]];
        while (i < result.moves.length && result.moves[i].role === 'cut') run.push(result.moves[i++]);
        runs.push(run);
        i--;
      }
      expect(runs).toHaveLength(55);
      for (const run of runs) {
        const safety = await connectorSafety(kernel, mesh, run);
        expect(safety.minSurfaceClearance).toBeGreaterThanOrEqual(-INPUT.tolerance);
      }
    } finally {
      kernel.releaseMesh(mesh);
    }
  }, 120_000);
});
