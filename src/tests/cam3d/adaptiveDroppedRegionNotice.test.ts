import { expect, it, vi } from 'vitest';
import * as planner from '../../cam3d/rough/engineEntry';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { pocketBox } from '../../cam3d/fixtures';
import { computeAdaptive3dMoves, DEFAULT_ADAPTIVE3D_PARAMS } from '../../cam3d/integration/adaptive3dOperation';
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client';
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher';
import type { Cam3dRequest, Cam3dResponse } from '../../cam3d/worker/protocol';
import { aggregateEntryNotices } from '../../kernel/notices/entryReport';
import { makeTool } from '../post/helpers';

it('keeps the useful rough and reports the box and standing depth when the planner refuses re-entry', { timeout: 120_000 }, async () => {
  const worker: WorkerLike = {
    onmessage: null, onerror: null,
    postMessage(message: unknown) { dispatcher.handle(message as Cam3dRequest); },
    terminate() {},
  };
  const dispatcher = new Cam3dDispatcher(new BvhKernel(), (message: Cam3dResponse) => {
    worker.onmessage?.({ data: message } as MessageEvent);
  });
  const client = new Cam3dClient(worker);
  const originalPlan = planner.processFeature;
  const refused = vi.spyOn(planner, 'processFeature').mockImplementation((feature, params, progress) => {
    const result = originalPlan(feature, params, progress);
    // Force the planner's old unsafe-re-entry outcome for the interior pocket.
    // Keep the real adapter, worker channel, region discovery and stock replay.
    if (feature.boundary.every(point => point.x > 0 && point.x < 20)) {
      return { ...result, passes: [], stats: { ...result.stats, aborted: 'unsafe-re-entry' } };
    }
    return result;
  });
  try {
    const mesh = pocketBox({ x: 20, y: 16, z: 8 }, { x: 8, y: 8, depth: 4 });
    const result = await computeAdaptive3dMoves({
      partMesh: mesh,
      tool: makeTool({ id: 'flat3', name: '3 mm flat', type: 'flat_end_mill', diameter: 3, toolNumber: 1 }),
      stockBounds: { minX: -4, minY: -4, minZ: 0, maxX: 24, maxY: 20, maxZ: 8 },
      stockBoundsAreRealStock: true,
      params: { ...DEFAULT_ADAPTIVE3D_PARAMS, maxStepdown: 4, stepover: 0.25, tolerance: 0.05,
        helixDiameter: 1, radialStockToLeave: 0, axialStockToLeave: 0 },
      resolvedHeights: { clearanceZ: 15, retractZ: 12, feedZ: 10, topZ: 8, stockTopZ: 8, bottomZ: 4 },
      client,
    });
    expect(result.moves.length).toBeGreaterThan(0);
    const notices = aggregateEntryNotices(result.notices ?? []);
    console.log('DROPPED_REGION_CAPTURE', JSON.stringify({ notices, diagnostics: result.diagnostics }));
    expect(result.diagnostics?.adaptiveRough?.reasonCounts['unsafe-re-entry']).toBe(1);
    // The strategy's conservative 0.25 mm grid resolves this 8 mm pocket
    // to X 6.25..13.75, Y 4.25..11.75. Stock top 8 minus target Z 4 is 4 mm.
    expect(notices.filter(line => line.includes('X 6.'))).toEqual([
      '3D Adaptive left stock in X 6.25 to 13.75, Y 4.25 to 11.75 at Z 4.00 mm: up to 4.00 mm depth remains; the cutter could not safely get back into this area.',
    ]);
  } finally {
    refused.mockRestore();
    await client.dispose();
  }
});
