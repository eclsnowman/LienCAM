import { beforeAll, expect, it, vi } from 'vitest';
import { bossInOpenStock } from '../../cam3d/fixtures';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { exactAdaptiveRequestKey, type AdaptiveLevelPlanRequest, type AdaptivePlannerPool } from '../../cam3d/rough/adaptivePlanCache';
import { adaptiveRough, type AdaptiveRoughInput } from '../../cam3d/strategies/adaptiveRough';
import { resolveFeedrates } from '../../lib/cam/feedrates';
import { makeTool } from '../post/helpers';

const observation = vi.hoisted(() => ({ inline: [] as AdaptiveLevelPlanRequest[] }));
vi.mock('../../cam3d/rough/engineEntry', async importOriginal => {
  const actual = await importOriginal<typeof import('../../cam3d/rough/engineEntry')>();
  const { typedMock } = await import('../support/typedMock');
  return typedMock<typeof import('../../cam3d/rough/engineEntry')>({ ...actual, processFeature: (...args: Parameters<typeof actual.processFeature>) => {
    observation.inline.push(structuredClone({ feature: args[0], params: args[1] }));
    return actual.processFeature(...args);
  } });
});
let engine: typeof import('../../cam3d/rough/engineEntry');
beforeAll(async () => {
  engine = await vi.importActual('../../cam3d/rough/engineEntry');
  await engine.ensureEngineClipperReady();
});
function fixture() {
  const kernel = new BvhKernel();
  const part = bossInOpenStock({ x: 24, y: 24 }, { x: 12, y: 12, z: 6 });
  const tool = makeTool({ diameter: 2, type: 'flat_end_mill' });
  const input: AdaptiveRoughInput = {
    mesh: kernel.uploadMesh(part), cutter: { kind: 'flat', diameter: 2 },
    stockBounds: { minX: 0, minY: 0, minZ: 0, maxX: 24, maxY: 24, maxZ: 6 },
    cellSize: 0.5, maxStepdown: 2, stepover: 0.4, tolerance: 0.1,
    helixDiameter: 1.5, floorZ: 0, reachStockEdgeBy: 1, sideEntry: true,
    heights: { clearanceZ: 10, retractZ: 8, feedZ: 6.5 }, materialTopZ: 6,
    stockBoundsAreRealStock: true,
    returnTiming: { rapidRate: 5000, feeds: resolveFeedrates(tool, undefined, 5000) },
  };
  return { kernel, input };
}
it('reuses exactly keyed stock predictions and keeps complete IR and carved stock identical', async () => {
  const { kernel, input } = fixture();
  try {
    observation.inline = [];
    let referenceStock: number[] = [];
    const reference = await adaptiveRough(kernel, input, { onCarvedStock: field => { referenceStock = [...field.top]; } });
    const expectedRequests = observation.inline;
    expect(expectedRequests.length).toBeGreaterThan(1);
    expect(expectedRequests.at(-1)!.params.repositionTime!.rough3d!.stock.tops)
      .not.toEqual(expectedRequests[0].params.repositionTime!.rough3d!.stock.tops);
    const received: AdaptiveLevelPlanRequest[] = [];
    const pool: AdaptivePlannerPool = { plan: async request => {
      const copy = structuredClone(request);
      received.push(structuredClone(request));
      await Promise.resolve();
      return structuredClone(engine.processFeature(copy.feature, copy.params));
    } };
    observation.inline = [];
    let actualStock: number[] = [];
    const actual = await adaptiveRough(kernel, input, { plannerPool: pool,
      onCarvedStock: field => { actualStock = [...field.top]; } });
    expect(JSON.stringify(actual)).toBe(JSON.stringify(reference));
    expect(actualStock).toEqual(referenceStock);
    expect(observation.inline).toHaveLength(0);
    const keys = received.map(exactAdaptiveRequestKey);
    expect(new Set(keys).size).toBe(keys.length);
    for (const request of expectedRequests) expect(keys).toContain(exactAdaptiveRequestKey(request));
  } finally { kernel.releaseMesh(input.mesh); }
}, 120_000);
it('falls back to the original planner when live worker requests fail', async () => {
  const { kernel, input } = fixture();
  try {
    const reference = await adaptiveRough(kernel, input);
    const pool: AdaptivePlannerPool = { plan: async () => { throw new Error('worker unavailable'); } };
    const actual = await adaptiveRough(kernel, input, { plannerPool: pool });
    expect(JSON.stringify(actual)).toBe(JSON.stringify(reference));
  } finally { kernel.releaseMesh(input.mesh); }
}, 120_000);

it('uses current-stock prediction keys and never publishes provisional moves or stock', async () => {
  const { kernel, input } = fixture();
  try {
    observation.inline = [];
    const reference = await adaptiveRough(kernel, input);
    const liveKeys = new Set(observation.inline.map(exactAdaptiveRequestKey));
    let discardedSeeds = 0;
    const pool: AdaptivePlannerPool = { plan: async request => {
      const copy = structuredClone(request);
      const result = engine.processFeature(copy.feature, copy.params);
      // Corrupt only speculative requests, never a key the real current-stock planner needs.
      // Predicted-level planning no longer seeds lower levels with an untouched box.
      if (!liveKeys.has(exactAdaptiveRequestKey(copy))) {
        discardedSeeds++;
        return { ...structuredClone(result), passes: [] };
      }
      return structuredClone(result);
    } };
    const published = vi.fn();
    const actual = await adaptiveRough(kernel, input, { plannerPool: pool, onCarvedStock: published });
    // The default conservative predictions use live keys on this fixture, with no obsolete box seeds.
    expect(discardedSeeds).toBe(0);
    expect(JSON.stringify(actual)).toBe(JSON.stringify(reference));
    expect(published).toHaveBeenCalledOnce();
  } finally { kernel.releaseMesh(input.mesh); }
}, 120_000);

it('cancels the prediction and queued plans without publishing a partial result', async () => {
  const { kernel, input } = fixture();
  const controller = new AbortController();
  const published = vi.fn();
  let cancelled = 0;
  const pool: AdaptivePlannerPool = { plan: (_request, signal) => new Promise((_resolve, reject) => {
    signal!.addEventListener('abort', () => {
      cancelled++;
      reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
    }, { once: true });
    queueMicrotask(() => controller.abort());
  }) };
  try {
    await expect(adaptiveRough(kernel, input, {
      plannerPool: pool, signal: controller.signal, onCarvedStock: published,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toBeGreaterThan(0);
    expect(published).not.toHaveBeenCalled();
  } finally { kernel.releaseMesh(input.mesh); }
}, 120_000);
