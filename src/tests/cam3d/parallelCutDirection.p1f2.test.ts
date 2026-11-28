// P1-F2 (spec T5): one-way parallel finishing cuts climb unless the operator
// chose conventional; zigzag only when chosen. Climb with an M3 (clockwise)
// spindle keeps the material still to cut on the cutter's RIGHT (G41 = climb).
// Replayed in cut order: after each pass, the material not cut yet is the
// region later passes visit. Its side relative to the pass's travel direction
// is the cut direction.

import { describe, expect, it } from 'vitest';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { wave } from '../../cam3d/fixtures';
import { parallelFinish, type ParallelFinishInput } from '../../cam3d/strategies/parallel';
import type { IrMove } from '../../cam3d/ir/types';

const kernel = new BvhKernel();
const mesh = kernel.uploadMesh(wave(20, 65));
const base: ParallelFinishInput = {
  mesh,
  cutter: { kind: 'ball', diameter: 6 },
  stepover: 2,
  angleDeg: 30,
  tolerance: 0.05,
  xyBounds: { minX: 0, minY: 0, maxX: 20, maxY: 20 },
  heights: { clearanceZ: 25, retractZ: 16, feedZ: 16 },
  zSeed: 0,
};

function cutRuns(moves: readonly IrMove[]): IrMove[][] {
  const runs: IrMove[][] = [];
  let cur: IrMove[] | null = null;
  for (const m of moves) {
    if (m.role !== 'cut') { cur = null; continue; }
    if (cur === null) runs.push((cur = []));
    cur.push(m);
  }
  return runs.filter(r => r.length > 1);
}

/** +1 = material still to cut lies left of travel (conventional), -1 = right (climb), per pass. */
function uncutSides(moves: readonly IrMove[]): number[] {
  const runs = cutRuns(moves);
  const mid = (r: IrMove[]) => ({ x: (r[0].x + r[r.length - 1].x) / 2, y: (r[0].y + r[r.length - 1].y) / 2 });
  const sides: number[] = [];
  for (let i = 0; i < runs.length - 1; i++) {
    const r = runs[i], m = mid(r);
    const later = runs.slice(i + 1).map(mid);
    const lx = later.reduce((s, p) => s + p.x, 0) / later.length;
    const ly = later.reduce((s, p) => s + p.y, 0) / later.length;
    const dx = r[r.length - 1].x - r[0].x, dy = r[r.length - 1].y - r[0].y;
    sides.push(Math.sign(dx * (ly - m.y) - dy * (lx - m.x)));
  }
  return sides;
}

describe('P1-F2 parallel cut direction (spec T5)', () => {
  it('cuts climb by default, conventional when chosen, and both ways only for zigzag', { timeout: 120_000 }, async () => {
    const climb = uncutSides((await parallelFinish(kernel, base)).moves);
    expect(climb.length).toBeGreaterThan(5);
    expect(climb.every(s => s === -1)).toBe(true);

    // Starting from the far corner reverses the order, never the cut direction.
    const far = uncutSides((await parallelFinish(kernel, { ...base, startNearXY: { x: 30, y: 30 } })).moves);
    expect(far.every(s => s === -1)).toBe(true);

    const conventional = uncutSides((await parallelFinish(kernel, { ...base, direction: 'conventional' })).moves);
    expect(conventional.every(s => s === 1)).toBe(true);

    const zigzag = uncutSides((await parallelFinish(kernel, { ...base, zigzag: true })).moves);
    expect(zigzag.some(s => s === 1) && zigzag.some(s => s === -1)).toBe(true);
  });
});
