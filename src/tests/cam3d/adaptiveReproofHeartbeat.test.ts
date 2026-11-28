import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { bossInOpenStock } from '../../cam3d/fixtures';
import { ensureGeom2dReady } from '../../cam3d/geom2d';
import { BvhKernel } from '../../cam3d/kernel/bvhKernel';
import { computeAdaptive3dMoves, DEFAULT_ADAPTIVE3D_PARAMS } from '../../cam3d/integration/adaptive3dOperation';
import { ensureEngineClipperReady } from '../../cam3d/rough/engineEntry';
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client';
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher';
import type { Cam3dRequest, Cam3dResponse } from '../../cam3d/worker/protocol';
import { createInactivityWatchdog } from '../../store/computeWatchdog';
import { makeTool } from '../post/helpers';

// Fable's tray run (old method, 25%) died with "stalled for 180 seconds during
// Re-proving traverses": the published-path proofs after that label sent no
// progress at all, so a long but working tail looked exactly like a hang.
// Here the real engine runs; only wall time is injected, and only once the
// re-proof phase has started: every swept segment the proofs walk costs 0.3 s.
const pacing = vi.hoisted(() => ({ on: false, tick: undefined as (() => void) | undefined }));
vi.mock('../../cam3d/rough/replayStock', async importOriginal => {
  const { typedMock } = await import('../support/typedMock');
  const actual = await importOriginal<typeof import('../../cam3d/rough/replayStock')>();
  return typedMock<typeof import('../../cam3d/rough/replayStock')>({
    ...actual,
    forEachLinearSweep: ((...args: Parameters<typeof actual.forEachLinearSweep>) => {
      if (pacing.on) pacing.tick?.();
      return actual.forEachLinearSweep(...args);
    }) as typeof actual.forEachLinearSweep,
  });
});

// The default has one full-envelope proof, split by level; its inline work must keep pulsing.
const REPROOF = 'Proving links on the published path';
const WATCHDOG_MS = 5_000;

function makeClient(): Cam3dClient {
  const worker: WorkerLike = {
    onmessage: null, onerror: null,
    postMessage(message) { dispatcher.handle(message as Cam3dRequest); },
    terminate() {},
  };
  const dispatcher = new Cam3dDispatcher(new BvhKernel(), (message: Cam3dResponse) => {
    worker.onmessage?.({ data: message } as MessageEvent);
  });
  return new Cam3dClient(worker);
}

function compute(client: Cam3dClient, onProgress?: Parameters<typeof computeAdaptive3dMoves>[0]['onProgress'], signal?: AbortSignal) {
  return computeAdaptive3dMoves({
    client, onProgress, signal,
    partMesh: bossInOpenStock({ x: 24, y: 24 }, { x: 6, y: 6, z: 4 }),
    tool: makeTool({ type: 'flat_end_mill', diameter: 2 }),
    params: {
      ...DEFAULT_ADAPTIVE3D_PARAMS, useStockBoundary: false, maxStepdown: 2, stepover: 0.4,
      tolerance: 0.1, cellSize: 0.5, helixDiameter: 1.5,
      radialStockToLeave: 0, axialStockToLeave: 0,
    },
    stockBounds: { minX: 0, minY: 0, minZ: 0, maxX: 24, maxY: 24, maxZ: 4 },
    stockBoundsAreRealStock: true, reachStockEdgeBy: 1, sideEntry: true,
    resolvedHeights: { topZ: 4, bottomZ: 0, clearanceZ: 8, retractZ: 6, feedZ: 5 },
  });
}

let referenceMoves: Promise<string> | undefined;
function currentReference(): Promise<string> {
  return referenceMoves ??= (async () => {
    const client = makeClient();
    try { return JSON.stringify((await compute(client)).moves); }
    finally { await client.dispose(); }
  })();
}

beforeAll(async () => {
  await ensureGeom2dReady();
  await ensureEngineClipperReady();
});
afterEach(() => {
  pacing.on = false;
  pacing.tick = undefined;
  vi.useRealTimers();
});

describe('Adaptive 3D published-path re-proof keeps the stall watchdog fed', () => {
  it('a re-proof longer than the watchdog limit finishes while it keeps ticking, moves unchanged', async () => {
    const reference = await currentReference();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const controller = new AbortController();
    const watchdog = createInactivityWatchdog({ label: 'Re-proof', timeoutMs: WATCHDOG_MS, onTimeout: () => controller.abort() });
    watchdog.failure.catch(() => {});
    const client = makeClient();
    let reproofStartedAt: number | undefined;
    let reproofEndedAt: number | undefined;
    let reproofTicks = 0;
    pacing.tick = () => vi.advanceTimersByTime(300);
    try {
      watchdog.pulse('starting');
      const result = await Promise.race([compute(client, (_fraction, detail) => {
        watchdog.pulse(detail?.phase ?? 'computing');
        if (detail?.phase === REPROOF) {
          reproofTicks++;
          reproofStartedAt ??= performance.now();
          pacing.on = true;
        } else if (reproofStartedAt !== undefined && reproofEndedAt === undefined) {
          reproofEndedAt = performance.now();
          pacing.on = false;
        }
      }, controller.signal), watchdog.failure]);
      expect(JSON.stringify(result.moves)).toBe(reference);
      expect(reproofStartedAt).toBeDefined();
      expect(reproofEndedAt).toBeDefined();
      // The phase really outlived the limit, and it was heard from throughout.
      expect(reproofEndedAt! - reproofStartedAt!).toBeGreaterThan(WATCHDOG_MS * 3);
      expect(reproofTicks).toBeGreaterThan(3);
      console.log(`re-proof ran ${((reproofEndedAt! - reproofStartedAt!) / 1000).toFixed(1)} s of injected time with ${reproofTicks} ticks; ${result.moves.length} moves identical`);
    } finally {
      watchdog.stop();
      await client.dispose();
    }
  }, 120_000);

  it('the same long re-proof still trips the unchanged watchdog when its ticks are ignored', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const watchdog = createInactivityWatchdog({ label: 'Re-proof', timeoutMs: WATCHDOG_MS });
    watchdog.failure.catch(() => {});
    const client = makeClient();
    pacing.tick = () => vi.advanceTimersByTime(300);
    let lastPhase = '';
    let work: ReturnType<typeof compute> | undefined;
    try {
      watchdog.pulse('starting');
      work = compute(client, (_fraction, detail) => {
        const phase = detail?.phase ?? 'computing';
        if (phase === REPROOF) pacing.on = true;
        // Only a CHANGE of phase is heard: the main-thread view before this fix.
        if (phase !== lastPhase) { lastPhase = phase; watchdog.pulse(phase); }
      });
      await expect(Promise.race([work, watchdog.failure])).rejects.toThrow(`stalled for 5 seconds during ${REPROOF}`);
    } finally {
      watchdog.stop();
      pacing.on = false;
      await work;
      await client.dispose();
    }
  }, 120_000);
});
