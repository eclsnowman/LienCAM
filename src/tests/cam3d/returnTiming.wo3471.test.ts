import { expect, it } from 'vitest'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher'
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client'
import type { Cam3dRequest, Cam3dResponse } from '../../cam3d/worker/protocol'
import { hemisphereOnSlab } from '../../cam3d/fixtures'
import { computeAdaptive3dMoves, stockBoundsFromMesh, DEFAULT_ADAPTIVE3D_PARAMS } from '../../cam3d/integration/adaptive3dOperation'
import { exactAdaptiveRequestKey, type AdaptiveLevelPlanRequest } from '../../cam3d/rough/adaptivePlanCache'
import { setProcessFeatureRequestRecorder } from '../../lib/cam/adaptiveClearing2d/engine/processFeature'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { makeTool } from '../post/helpers'

it('carries target-machine timing through the operation, client, dispatcher, and exact pooled request key', async () => {
  const sent: Cam3dRequest[] = []
  const worker: WorkerLike = {
    onmessage:null,onerror:null,terminate() {},
    postMessage(message: unknown) { sent.push(structuredClone(message as Cam3dRequest)); dispatcher.handle(message as Cam3dRequest) },
  }
  const dispatcher = new Cam3dDispatcher(new BvhKernel(), (msg: Cam3dResponse) => worker.onmessage?.({data:msg} as MessageEvent))
  const client = new Cam3dClient(worker)
  const tool = makeTool({id:'timing-tool',type:'flat_end_mill',diameter:3,toolNumber:1})
  const returnTiming = {
    floorHopMm:0.4,rapidRate:5000,feeds:resolveFeedrates(tool,undefined,5000),
    motion:{axisAccelerations:{x:150,y:140,z:20},maxVelocityMmMin:{x:5000,y:4000,z:300}},
  }
  const mesh = hemisphereOnSlab(4,{x:20,y:20,t:2})
  const requests: AdaptiveLevelPlanRequest[] = []
  setProcessFeatureRequestRecorder(request => requests.push(structuredClone(request)))
  try {
    const result = await computeAdaptive3dMoves({
      partMesh:mesh,tool,returnTiming,feedrateOverride:undefined,
      params:{...DEFAULT_ADAPTIVE3D_PARAMS,maxStepdown:3,stepover:0.4,tolerance:0.2,helixDiameter:2},
      stockBounds:stockBoundsFromMesh(mesh),stockBoundsAreRealStock:true,
      resolvedHeights:{clearanceZ:20,retractZ:15,feedZ:12,topZ:6,bottomZ:0},client,
    })
    expect(result.moves.length).toBeGreaterThan(0)
    expect(sent.find(msg=>msg.kind==='adaptiveRough')).toMatchObject({returnTiming})
    expect(requests.length).toBeGreaterThan(0)
    for(const request of requests) {
      expect(request.params.repositionTime).toMatchObject({
        rapidRate:returnTiming.rapidRate,motion:returnTiming.motion,ctx:{feeds:returnTiming.feeds,floorHopMm:returnTiming.floorHopMm},
      })
      expect(request.params.repositionTime!.rough3d!.stock.tops.length).toBeGreaterThan(0)
      const clone = structuredClone(request)
      expect(exactAdaptiveRequestKey(clone)).toBe(exactAdaptiveRequestKey(request))
      clone.params.repositionTime!.rapidRate += 1
      expect(exactAdaptiveRequestKey(clone)).not.toBe(exactAdaptiveRequestKey(request))
    }
  } finally { setProcessFeatureRequestRecorder(null); await client.dispose() }
},120_000)
