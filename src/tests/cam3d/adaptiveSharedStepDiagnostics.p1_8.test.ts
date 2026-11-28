import { expect, it, vi } from 'vitest';
import { bossInOpenStock } from '../../cam3d/fixtures';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { ensureGeom2dReady } from '../../cam3d/geom2d';
import { ensureEngineClipperReady } from '../../cam3d/rough/engineEntry';
import * as load from '../../cam3d/rough/pathEngagement';
import { adaptiveRough, type AdaptiveRoughInput } from '../../cam3d/strategies/adaptiveRough';

it('only replays shared-step load when the caller requests diagnostics, without changing moves', { timeout: 120_000 }, async () => {
  await ensureGeom2dReady();
  await ensureEngineClipperReady();
  const kernel = new BvhKernel();
  const mesh = kernel.uploadMesh(bossInOpenStock({ x: 24, y: 24 }, { x: 12, y: 12, z: 2 }));
  const input: AdaptiveRoughInput = {
    mesh, cutter: { kind: 'flat', diameter: 2 },
    stockBounds: { minX: 0, minY: 0, minZ: 0, maxX: 24, maxY: 24, maxZ: 2 },
    cellSize: 0.5, maxStepdown: 2, stepover: 0.4, tolerance: 0.1,
    helixDiameter: 1.5, floorZ: 0, reachStockEdgeBy: 1, sideEntry: true,
    heights: { clearanceZ: 6, retractZ: 4, feedZ: 2.5 },
    materialTopZ: 2, stockBoundsAreRealStock: true,
  };
  const replay = vi.spyOn(load, 'measurePathLoad');
  const warning = vi.spyOn(console, 'warn');
  const onDiagnostics = vi.fn();
  try {
    // The production worker already receives ordinary operation diagnostics.
    const normal = await adaptiveRough(kernel, input, { onDiagnostics });
    expect(normal.moves.some(m => m.role === 'cut')).toBe(true);
    expect(onDiagnostics).toHaveBeenCalledOnce();
    expect(replay).not.toHaveBeenCalled();
    expect(warning.mock.calls.some(args => String(args[0]).startsWith('[adaptive-load] '))).toBe(false);

    const observed = await adaptiveRough(kernel, input, { onDiagnostics, diagnostics: { sharedStepLoad: true } });
    expect(replay).toHaveBeenCalledOnce();
    expect(warning.mock.calls.some(args => /^\[adaptive-load\] \d+\/\d+ bulk steps above /.test(String(args[0])))).toBe(true);
    expect(JSON.stringify(observed.moves)).toBe(JSON.stringify(normal.moves));
  } finally {
    replay.mockRestore();
    warning.mockRestore();
    kernel.releaseMesh(mesh);
  }
});
