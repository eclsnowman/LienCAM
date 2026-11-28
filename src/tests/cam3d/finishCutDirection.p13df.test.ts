// Spec T5: replay the uncut side, not the requested direction in metadata.
import { describe, expect, it } from 'vitest';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { hemisphereOnSlab, wave } from '../../cam3d/fixtures';
import { scallopFinish } from '../../cam3d/strategies/scallop';
import { pencilFinish } from '../../cam3d/strategies/pencil';
import type { IrMove } from '../../cam3d/ir/types';

const heights = { clearanceZ: 30, retractZ: 25, feedZ: 22 };
const cutter = { kind: 'ball' as const, diameter: 4 };

function sideVotes(moves: IrMove[], uncut: (x: number, y: number) => number): number[] {
  const votes: number[] = [];
  const swept: Array<[IrMove, IrMove]> = [];
  const onSegment = (p: IrMove, a: IrMove, b: IrMove): boolean => {
    const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0;
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) < 1e-6;
  };
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i];
    if (b.role !== 'cut') continue;
    // Replaying stock in order: an exact retrace has no uncut side. Only
    // fresh cuts vote; do not mistake a cleared return for reversed milling.
    const cleared = swept.some(([c, d]) => onSegment(a, c, d) && onSegment(b, c, d));
    swept.push([a, b]);
    if (cleared) continue;
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (length < 0.05) continue;
    const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
    const left = uncut(x - dy / length * 0.1, y + dx / length * 0.1);
    const right = uncut(x + dy / length * 0.1, y - dx / length * 0.1);
    if (Math.abs(right - left) > 1e-5) votes.push(Math.sign(right - left));
  }
  return votes;
}

describe('P1-3DF finishing direction with M3', () => {
  it('keeps the later, uncut scallop levels on the chosen side around an exclusion', async () => {
    const kernel = new BvhKernel(), part = wave(30, 33);
    for (let i = 2; i < part.positions.length; i += 3) part.positions[i] = 10;
    part.bounds = { min: [0, 0, 10], max: [30, 30, 10] };
    const mesh = kernel.uploadMesh(part);
    // The field advances from BOTH the outer boundary and the excluded square.
    // Like parallelCutDirection.p1f2, later passes are the stock not cut yet.
    const later = (x: number, y: number) => Math.min(x, y, 30 - x, 30 - y,
      Math.max(Math.abs(x - 15) - 5, Math.abs(y - 15) - 5));
    try {
      for (const direction of ['climb', 'conventional'] as const) {
        const ir = await scallopFinish(kernel, { mesh, cutter, heights, zSeed: 0,
          scallopHeight: 0.1, tolerance: 0.25, direction,
          boundary: [new Float64Array([0, 0, 30, 0, 30, 30, 0, 30]),
            new Float64Array([10, 10, 10, 20, 20, 20, 20, 10])] });
        const votes = sideVotes(ir.moves, later);
        // Owner 2026-11-11 / C10a, P1-D16: long supported cuts vote once.
        expect(votes.length).toBeGreaterThan(50);
        expect(votes.every(v => v === (direction === 'climb' ? 1 : -1))).toBe(true);
      }
    } finally { kernel.releaseMesh(mesh); }
  }, 120_000);

  it('keeps the uncut boss on the chosen side of pencil cleanup', async () => {
    const kernel = new BvhKernel();
    const mesh = kernel.uploadMesh(hemisphereOnSlab(8, { x: 24, y: 24, t: 4 }));
    // The surrounding slab has been finished. Standing material at the
    // concave boss/slab junction is toward the centre, not outside the loop.
    const wall = (x: number, y: number) => -Math.hypot(x - 12, y - 12);
    try {
      for (const direction of ['climb', 'conventional'] as const) {
        const ir = await pencilFinish(kernel, { mesh, cutter, heights, zSeed: 0,
          tolerance: 0.2, direction, xyBounds: { minX: 0, minY: 0, maxX: 24, maxY: 24 } });
        const votes = sideVotes(ir.moves, wall);
        expect(votes.length).toBeGreaterThan(20);
        expect(votes.every(v => v === (direction === 'climb' ? 1 : -1))).toBe(true);
      }
    } finally { kernel.releaseMesh(mesh); }
  }, 120_000);
});
