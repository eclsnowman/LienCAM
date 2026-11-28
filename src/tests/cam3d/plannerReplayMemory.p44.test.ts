import { expect, it } from 'vitest';
import { WorkerPlannerPool, type PlannerWorkerLike, type PlannerWorkerResponse } from '../../cam3d/worker/plannerPool';
import type { LinkProofJob, LinkProofResult } from '../../cam3d/rough/levelLinkProof';

it('releases each large replay worker after delivering its result and starts the queued level on a fresh worker', async () => {
  const workers: Array<PlannerWorkerLike & { terminated: boolean; reply: (response: PlannerWorkerResponse) => void }> = [];
  const pool = new WorkerPlannerPool(() => {
    const worker: typeof workers[number] = {
      onmessage: null, onerror: null, terminated: false,
      postMessage() {},
      terminate() { this.terminated = true; },
      reply(response) { this.onmessage?.({ data: response } as MessageEvent<PlannerWorkerResponse>); },
    };
    workers.push(worker);
    return worker;
  }, 1);
  const stock = { nx: 1, ny: 1, originX: 0, originY: 0, cell: 1, top: new Float32Array([1]), bottom: 0 };
  const job: LinkProofJob = {
    moves: [], stock, cutter: { kind: 'flat', diameter: 1 }, clearanceZ: 5,
    materialTopZ: 1, stockProven: true, initialTip: null,
    motion: { rapidRate: 1000, feedRate: 500, plungeRate: 100 },
  };
  const result: LinkProofResult = { moves: [], report: {
    checked: 0, rerouted: 0, reroutedHitMaterial: 0, reroutedUnprovable: 0,
    liftedForHeadroom: 0, minLowTravelGapMm: Infinity, descentsChecked: 0,
    descentsFedDown: 0, raisedOverWorkholding: 0, worstIntrusionMm: -Infinity,
  } };
  const proof = pool.proveLinks(job);
  const feed = pool.scaleFeeds({ moves: [], stock, toolDiameterMm: 1, stepoverMm: 0.4 });
  void feed.catch(() => {}); // dispose also settles the queued task in the negative control.
  try {
    expect(workers).toHaveLength(1);
    workers[0].reply({ ok: true, kind: 'link-proof', proof: result });
    expect(await proof).toBe(result);
    expect(workers[0].terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(pool.liveWorkers).toBe(1);
    const moves = [{ t: 'feed' as const, x: 1, y: 2, z: 0, loadScale: 0.75 }];
    workers[1].reply({ ok: true, kind: 'feed-scale', moves });
    expect(await feed).toBe(moves);
    expect(workers[1].terminated).toBe(true);
    expect(pool.liveWorkers).toBe(0);
  } finally { pool.dispose(); }
});
