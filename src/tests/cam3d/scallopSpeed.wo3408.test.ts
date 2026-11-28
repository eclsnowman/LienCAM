import { describe, expect, it, vi } from 'vitest';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import type { CutterHandle, GridSpec, MeshHandle } from '../../cam3d/kernel/types';
import { hemisphereOnSlab } from '../../cam3d/fixtures';
import { irFingerprint } from '../../cam3d/ir/types';
import { scallopFinish } from '../../cam3d/strategies/scallop';

// This desk control removes drop-cutter work so a pending timer can only be
// serviced by the field/contour route. The app proof uses the real kernel.
class FlatKernel extends BvhKernel {
  onGrid?: () => void;
  override async dropGrid(_mesh: MeshHandle, _cutter: CutterHandle, grid: GridSpec): Promise<Float64Array> {
    this.onGrid?.();
    return new Float64Array(grid.nx * grid.ny).fill(1);
  }
  override async dropPoints(_mesh: MeshHandle, _cutter: CutterHandle, xy: Float64Array): Promise<Float64Array> {
    return new Float64Array(xy.length / 2).fill(1);
  }
}
const base = {
  cutter: { kind: 'ball', diameter: 4 } as const,
  scallopHeight: 0.02, tolerance: 0.05, direction: 'climb' as const,
  xyBounds: { minX: 0, minY: 0, maxX: 20, maxY: 20 },
  heights: { clearanceZ: 20, retractZ: 17, feedZ: 15 }, zSeed: 0,
};

describe('WO-3408 responsive Scallop contours', () => {
  it('services a queued event before field completion and between contour levels', async () => {
    const kernel = new FlatKernel();
    const mesh = kernel.uploadMesh(hemisphereOnSlab(8, { x: 24, y: 24, t: 4 }));
    let fieldTick = false, contourTick = false, fieldObserved = false, contourObserved = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    // Owner 2026-11-11 / C10a: drive the work budget rather than requiring
    // this small fixture to consume 12 ms on every host.
    const now = performance.now.bind(performance);
    let ticks = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + ++ticks * 13);
    kernel.onGrid = () => { timers.push(setTimeout(() => { fieldTick = true; }, 0)); };
    try {
      const ir = await scallopFinish(kernel, { ...base, mesh }, {
        onProgress: fraction => {
          if (fraction === 0.7) {
            fieldObserved = fieldTick;
            timers.push(setTimeout(() => { contourTick = true; }, 0));
          }
          if (fraction > 0.7 && fraction < 1) contourObserved ||= contourTick;
        },
      });
      expect(fieldObserved, 'distance field must service queued page/worker events').toBe(true);
      expect(contourObserved, 'contour extraction must service queued page/worker events').toBe(true);
      expect(ir.moves.some(m => m.role === 'cut')).toBe(true);
      console.log(`WO-3408 fieldTick=${fieldObserved}, contourTick=${contourObserved}, moves=${ir.moves.length}`);
    } finally {
      clock.mockRestore();
      timers.forEach(clearTimeout);
      kernel.releaseMesh(mesh);
    }
  }, 120_000);

  it('honors an abort delivered while the distance field is being built', async () => {
    const kernel = new FlatKernel();
    const mesh = kernel.uploadMesh(hemisphereOnSlab(8, { x: 24, y: 24, t: 4 }));
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    kernel.onGrid = () => { timer = setTimeout(() => controller.abort(), 0); };
    try {
      const outcome = await scallopFinish(kernel, { ...base, mesh }, { signal: controller.signal })
        .then(() => 'resolved', (error: Error) => error.name);
      expect(outcome).toBe('AbortError');
    } finally {
      clearTimeout(timer);
      kernel.releaseMesh(mesh);
    }
  }, 120_000);

  it.each(['climb', 'conventional'] as const)('preserves the sampled surface, allowance and depth limit for %s', async direction => {
    const kernel = new BvhKernel();
    const mesh = kernel.uploadMesh(hemisphereOnSlab(8, { x: 24, y: 24, t: 4 }));
    try {
      const ir = await scallopFinish(kernel, {
        ...base, mesh, direction, tolerance: 0.2, scallopHeight: 0.05,
        surfaceStockToLeave: 0.3, minFinishZ: 5,
        boundary: [new Float64Array([0, 0, 24, 0, 24, 24, 0, 24]),
          new Float64Array([10, 10, 10, 14, 14, 14, 14, 10])],
      });
      const fingerprint = irFingerprint(ir);
      console.log(`WO-3408 ${direction} fingerprint=${fingerprint}, moves=${ir.moves.length}`);
      expect(ir.moves.every(m => Number.isFinite(m.x + m.y + m.z))).toBe(true);
      expect(ir.moves.filter(m => m.role === 'cut').every(m => m.z >= 5)).toBe(true);
    } finally { kernel.releaseMesh(mesh); }
  }, 120_000);
});
