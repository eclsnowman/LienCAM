import { expect, it } from 'vitest';

import { engagementPocket } from '../../cam3d/fixtures';
import { stockBoundsFromMesh } from '../../cam3d/integration/adaptive3dOperation';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { measurePathEngagement } from '../../cam3d/rough/pathEngagement';
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client';
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher';
import type { Cam3dRequest } from '../../cam3d/worker/protocol';

it('keeps an interior cleanup from slotting the unentered band beside the island', async () => {
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: message => dispatcher.handle(message as Cam3dRequest),
    terminate() {},
  };
  const dispatcher = new Cam3dDispatcher(new BvhKernel(), message => {
    worker.onmessage?.({ data: message } as MessageEvent);
  });
  const client = new Cam3dClient(worker);
  const partMesh = engagementPocket();
  const stockBounds = stockBoundsFromMesh(partMesh);
  const cutter = { kind: 'flat' as const, diameter: 8 };
  try {
    // The bulk pass cannot enter the band between the island and the left
    // wall. Whole-edge averaging hid its full-width bite inside a long finish
    // move, so the final 75% / 2 mm gate refused after two futile refinements.
    const result = await client.generateAdaptiveRough({
      partMesh, cutter, stockBounds, cellSize: 1,
      maxStepdown: 6, stepover: 0.4, tolerance: 0.2,
      helixDiameter: 2, helixAngleDeg: 10,
      heights: { clearanceZ: 26, retractZ: 18, feedZ: 18 }, materialTopZ: 16,
    });
    expect(result.ir.moves.some(move => move.role === 'cut')).toBe(true);
    // Independent, finer replay of the delivered path, with the same physical
    // cap and transient allowance. Do not turn the refusal into an exemption.
    const load = measurePathEngagement(result.ir.moves, stockBounds, 0.25, cutter,
      { sampling: 'spatial', layeredColumns: true, capFraction: 0.75 });
    expect(load.longestOverCapRunMm).toBeLessThanOrEqual(2);
    const left = dispatcher.peekStock(result.carvedStockHandle!);
    expect(left.top[left.colIndex(14, 30)]).toBe(16);
  } finally {
    await client.dispose();
  }
}, 120_000);
