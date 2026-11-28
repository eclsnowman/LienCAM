// BETA-PLAN S8a (Architect 11-18): a feed edit re-runs only the links and feeds on the worker's
// kept path stage (Scallop, then Parallel). Gate: move for move identical (positions AND feeds) to a cold full Generate, and
// the kept stage is dropped on any path change.
import { describe, expect, it, vi } from 'vitest';
import { hemisphereOnSlab } from '../../cam3d/fixtures';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { computeScallop3dMoves, type ComputeScallop3dArgs } from '../../cam3d/integration/scallop3dOperation';
import { computeParallel3dMoves, type ComputeParallel3dArgs } from '../../cam3d/integration/parallel3dOperation';
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client';
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher';
import type { Cam3dRequest, Cam3dResponse } from '../../cam3d/worker/protocol';
import { PathStageCache, pathStageKey } from '../../cam3d/worker/pathStageCache';
import type { FeedrateOverride, Tool } from '../../types';

function makeClient(): { client: Cam3dClient; kernel: BvhKernel } {
  const kernel = new BvhKernel();
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message: unknown): void { dispatcher.handle(message as Cam3dRequest); },
    terminate(): void {},
  };
  const dispatcher = new Cam3dDispatcher(kernel, (message: Cam3dResponse) => {
    worker.onmessage?.({ data: message } as MessageEvent);
  });
  return { client: new Cam3dClient(worker), kernel };
}

const tool: Tool = {
  id: 's8a-ball', name: '4 mm ball', type: 'ball_end_mill', diameter: 4,
  fluteLength: 20, shankDiameter: 4, overallLength: 60, numberOfFlutes: 2,
  material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1200, plungeRate: 400, depthOfCut: 1, stepover: 0.5 } },
} as unknown as Tool;

const override = (scale: number): FeedrateOverride => ({
  enabled: true, rpm: 18000, feedRate: 1200 * scale, plungeRate: 400 * scale, rampFeedrate: 600 * scale,
  leadInFeedrate: 900 * scale, leadOutFeedrate: 900 * scale, fastTraverseFeedrate: 3000 * scale,
});

/** What the store hands the worker: the feeds price the links (nonCuttingLink), so they differ per edit. */
function args(client: Cam3dClient, scale: number, extra: Partial<ComputeScallop3dArgs> = {}): ComputeScallop3dArgs {
  const fo = override(scale);
  return {
    partMesh: hemisphereOnSlab(8, { x: 24, y: 24, t: 4 }),
    tool, feedrateOverride: fo,
    params: { scallopHeight: 0.05, tolerance: 0.2, stockToLeave: 0, useStockBoundary: false, direction: 'climb' },
    resolvedHeights: { clearanceZ: 20, retractZ: 17, feedZ: 15, topZ: 12, bottomZ: 0, stockTopZ: 12 },
    linking: {
      stockBounds: { minX: -2, minY: -2, minZ: 0, maxX: 26, maxY: 26, maxZ: 12.5 },
      motion: {
        rapidRate: 5000, feedRate: fo.feedRate, plungeRate: fo.plungeRate,
        feeds: { feedRate: fo.feedRate, plungeRate: fo.plungeRate, rampRate: fo.rampFeedrate, leadInRate: fo.leadInFeedrate,
          leadOutRate: fo.leadOutFeedrate, fastTraverseRate: fo.fastTraverseFeedrate, finishRate: fo.feedRate },
        motion: { axisAccelerations: { x: 500, y: 500, z: 300 }, stopAtAngleDeg: 90 },
      },
    },
    client,
    ...extra,
  };
}

describe('BETA-PLAN S8a: a Scallop feed edit reuses the kept path stage', () => {
  it('after a feed edit, the reused Generate equals a cold Generate move for move, feeds included', async () => {
    const warm = makeClient();
    const drops = vi.spyOn(warm.kernel, 'dropGrid');
    await computeScallop3dMoves(args(warm.client, 1, { pathStageSlot: 'op-1' }));
    const coldDrops = drops.mock.calls.length;
    expect(coldDrops, 'the cold Generate drops the field grid').toBeGreaterThan(0);

    const edited = await computeScallop3dMoves(args(warm.client, 0.5, { pathStageSlot: 'op-1' }));
    expect(drops.mock.calls.length, 'the feed-edit Generate drops no field grid again').toBe(coldDrops);

    const cold = await computeScallop3dMoves(args(makeClient().client, 0.5));
    expect(edited.moves.length).toBe(cold.moves.length);
    expect(edited.moves).toEqual(cold.moves);
    expect(new Set(edited.moves.map(m => m.feed)).size, 'the moves carry the edited feeds').toBeGreaterThan(1);
    expect(edited.moves.some(m => m.feed === 600), 'cut feed halved').toBe(true);
  }, 120_000);

  it('a path change drops the kept stage: the next Generate is cold and equals a fresh one', async () => {
    const warm = makeClient();
    const drops = vi.spyOn(warm.kernel, 'dropGrid');
    await computeScallop3dMoves(args(warm.client, 1, { pathStageSlot: 'op-1' }));
    const first = drops.mock.calls.length;
    const changed = (c: Cam3dClient, slot?: string) => {
      const a = args(c, 1, slot === undefined ? {} : { pathStageSlot: slot });
      return { ...a, params: { ...a.params, scallopHeight: 0.08 } };
    };
    const again = await computeScallop3dMoves(changed(warm.client, 'op-1'));
    expect(drops.mock.calls.length, 'a new scallop height makes the field again').toBeGreaterThan(first);
    const cold = await computeScallop3dMoves(changed(makeClient().client));
    expect(again.moves).toEqual(cold.moves);
  }, 120_000);

  it('without an operation slot nothing is kept', async () => {
    const warm = makeClient();
    const drops = vi.spyOn(warm.kernel, 'dropGrid');
    await computeScallop3dMoves(args(warm.client, 1));
    const first = drops.mock.calls.length;
    await computeScallop3dMoves(args(warm.client, 0.5));
    expect(drops.mock.calls.length).toBe(2 * first);
  }, 120_000);
});

/** The Parallel Generate the store makes, at the same feeds-priced linking as Scallop above. */
function parallelArgs(client: Cam3dClient, scale: number, extra: Partial<ComputeParallel3dArgs> = {}): ComputeParallel3dArgs {
  const shared = args(client, scale);
  return {
    partMesh: shared.partMesh, tool, feedrateOverride: shared.feedrateOverride,
    params: { stepover: 0.8, angleDeg: 0, tolerance: 0.05, useStockBoundary: false },
    resolvedHeights: shared.resolvedHeights, linking: shared.linking, client,
    startNearXY: { x: 0, y: 0 },
    ...extra,
  } as ComputeParallel3dArgs;
}

describe('BETA-PLAN S8a: a Parallel feed edit reuses the kept raster passes', () => {
  it('after a feed edit, the reused Generate equals a cold Generate move for move, feeds included', async () => {
    const warm = makeClient();
    const drops = vi.spyOn(warm.kernel, 'dropPoints');
    await computeParallel3dMoves(parallelArgs(warm.client, 1, { pathStageSlot: 'op-p' }));
    const cold1 = drops.mock.calls.length;
    const edited = await computeParallel3dMoves(parallelArgs(warm.client, 0.5, { pathStageSlot: 'op-p' }));
    const scanDrops = cold1 - (drops.mock.calls.length - cold1);
    expect(scanDrops, 'the feed-edit Generate does not sample the scanlines again').toBeGreaterThan(0);
    const cold = await computeParallel3dMoves(parallelArgs(makeClient().client, 0.5));
    expect(edited.moves).toEqual(cold.moves);
    expect(edited.moves.some(m => m.feed === 600), 'cut feed halved').toBe(true);
  }, 120_000);

  it('a new start point or cut direction relinks the kept passes; a new stepover samples again', async () => {
    const warm = makeClient();
    const drops = vi.spyOn(warm.kernel, 'dropPoints');
    await computeParallel3dMoves(parallelArgs(warm.client, 1, { pathStageSlot: 'op-p' }));
    const first = drops.mock.calls.length;
    const moved = await computeParallel3dMoves(parallelArgs(warm.client, 1, { pathStageSlot: 'op-p', startNearXY: { x: 24, y: 24 } }));
    expect(moved.moves).toEqual((await computeParallel3dMoves(parallelArgs(makeClient().client, 1, { startNearXY: { x: 24, y: 24 } }))).moves);
    const afterMove = drops.mock.calls.length;
    expect(afterMove - first, 'the start point is a link input: no scanline sampling').toBeLessThan(first);
    const p = parallelArgs(warm.client, 1, { pathStageSlot: 'op-p' });
    const wider = await computeParallel3dMoves({ ...p, params: { ...p.params, stepover: 1.2 } });
    expect(drops.mock.calls.length - afterMove, 'a new stepover samples the scanlines again').toBeGreaterThan(afterMove - first);
    const q = parallelArgs(makeClient().client, 1);
    expect(wider.moves).toEqual((await computeParallel3dMoves({ ...q, params: { ...q.params, stepover: 1.2 } })).moves);
  }, 120_000);
});

describe('BETA-PLAN S8a: the kept stages are bounded', () => {
  it('one stage per operation, a changed key drops it, the least recently used slot goes first', () => {
    const cache = new PathStageCache<{ bytes: number }>(s => s.bytes, 2, 100);
    cache.keep('a', 'k1', { bytes: 10 });
    expect(cache.take('a', 'k1')).toEqual({ bytes: 10 });
    expect(cache.take('a', 'k2'), 'a path change finds nothing').toBeUndefined();
    expect(cache.take('a', 'k1'), 'and the old stage is gone').toBeUndefined();
    cache.keep('a', 'k1', { bytes: 10 });
    cache.keep('b', 'k1', { bytes: 10 });
    cache.keep('c', 'k1', { bytes: 10 });
    expect(cache.size).toBe(2);
    expect(cache.take('a', 'k1'), 'oldest slot evicted').toBeUndefined();
    cache.keep('d', 'k1', { bytes: 95 });
    expect(cache.size, 'byte cap evicts the rest').toBe(1);
    cache.keep('e', 'k1', { bytes: 101 });
    expect(cache.take('e', 'k1'), 'a stage over the cap is never kept').toBeUndefined();
  });

  it('the key sees every byte of a typed array and every field', () => {
    const a = new Float32Array([1, 2, 3]), b = new Float32Array([1, 2, 3.0001]);
    expect(pathStageKey({ m: a })).toBe(pathStageKey({ m: new Float32Array([1, 2, 3]) }));
    expect(pathStageKey({ m: a })).not.toBe(pathStageKey({ m: b }));
    expect(pathStageKey({ x: 1, y: 2 })).toBe(pathStageKey({ y: 2, x: 1 }));
    expect(pathStageKey({ x: 1 })).not.toBe(pathStageKey({ x: 1, y: 0 }));
  });
});
