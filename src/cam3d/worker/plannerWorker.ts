// cam3d geometry worker (WO-2096): runs one adaptive component plan or OCL
// waterline slice at a time, for the existing bounded planner pool
// (plannerPool.ts). Spawned from the cam3d worker:
//   new Worker(new URL('./plannerWorker.ts', import.meta.url), { type: 'module' })
// The request and the result cross by structured clone, which keeps every
// number's bits and every shared reference inside the value, so the result is
// the one processFeature would return in the cam3d worker itself.

import { ensureEngineClipperReady, processFeature } from '../rough/engineEntry';
import { runLinkProofJob } from '../rough/levelLinkProof';
import { runFeedScaleJob } from './loadFeed3d';
import type { WaterlineSlicer } from '../kernel/oclWaterline';
import type { PlannerWorkerRequest, PlannerWorkerResponse } from './plannerPool';

let slicer: WaterlineSlicer | undefined;

self.onmessage = async (event: MessageEvent<PlannerWorkerRequest>) => {
  let response: PlannerWorkerResponse;
  try {
    if (event.data.kind === 'waterline') {
      slicer ??= (await import('../kernel/oclWaterline')).createOclWaterlineSlicer({retainNativeSurface:true});
      const { mesh, cutter, z, sampling } = event.data.job;
      response = { ok: true, kind: 'waterline', loops: await slicer.slice(mesh, cutter, z, sampling) };
    } else if (event.data.kind === 'feed-scale') {
      response = { ok: true, kind: 'feed-scale', moves: runFeedScaleJob(event.data.job) };
    } else if (event.data.kind === 'link-proof') {
      response = { ok: true, kind: 'link-proof', proof: runLinkProofJob(event.data.job) };
    } else {
      await ensureEngineClipperReady();
      const { feature, params } = event.data.request;
      response = { ok: true, result: processFeature(feature, params) };
    }
  } catch (error) {
    response = { ok: false, error: error instanceof Error ? error.message : String(error), name: error instanceof Error ? error.name : 'Error' };
  }
  try {
    self.postMessage(response);
  } catch (error) {
    // A result structured clone rejects (DataCloneError): the pool rejects the
    // request and the rougher plans it in-line.
    self.postMessage({ ok: false, error: String(error) });
  }
};
