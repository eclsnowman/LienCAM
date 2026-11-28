import { linkHoleMoves } from './operationManifest'
import type { DrillWorkerPayload, BoreWorkerPayload, ThreadMillWorkerPayload } from './types'
import type { ToolpathMove } from '../../types'
import type { ToolReachInputs } from './holderClearanceGate'
import { resolveFeedrates } from './feedrates'
import { minimumTravelZInFrame } from './minimumTravelZ'
import { sampleArcMovesForLinearConsumers } from './toolpathArcSampling'

type Payload = (DrillWorkerPayload | BoreWorkerPayload | ThreadMillWorkerPayload) & {
  machineRapidRate?: number
  machineMotion?: import('./runtime').CutTimeMotion | null
  machineMaxVelocityMmMin?: { x?:number; y?:number; z?:number }
}

/** Engines enter through the registry, never a direct engine -> kernel edge. */
export function proveHoleLinks(moves:ToolpathMove[], payload:Payload,
  heights:{clearanceZ:number;retractZ:number;topZ:number}, cycle=false, omitHelixRemoval=false,
  preclearedHoles: readonly {x:number;y:number;radius:number;bottomZ:number}[] = []):ToolpathMove[] {
  const block=payload.stockBlock, remaining=(payload as ToolReachInputs).remainingStock
  const authored={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity}
  if(!block)for(const loop of payload.loops)for(const p of loop.points){
    authored.minX=Math.min(authored.minX,p.x);authored.minY=Math.min(authored.minY,p.y)
    authored.maxX=Math.max(authored.maxX,p.x);authored.maxY=Math.max(authored.maxY,p.y)
  }
  const bounds=block ? {minX:block.min.x,minY:block.min.y,minZ:block.min.z,maxX:block.max.x,maxY:block.max.y,maxZ:block.max.z} : {
    minX:authored.minX-payload.tool.diameter,minY:authored.minY-payload.tool.diameter,
    maxX:authored.maxX+payload.tool.diameter,maxY:authored.maxY+payload.tool.diameter,
    minZ:moves.reduce((z,m)=>Math.min(z,m.z),Infinity)-1,maxZ:heights.topZ,
  }
  const feeds=resolveFeedrates(payload.tool,payload.feedrateOverride,payload.machineRapidRate)
  const cutter={kind:'flat' as const,diameter:payload.tool.diameter}
  return linkHoleMoves(moves,{...heights,cutter,cycle,preclearedHoles,
    requireFullPoseProof:payload.tool.type==='thread_mill'&&!!(block||remaining),
    // A drill point/thread profile cannot credit a flat cylinder of removal.
    // Exact prior poses still prove their own vertical subset returns.
    removalCutter:['flat_end_mill','face_mill'].includes(payload.tool.type)?{...cutter,diameter:Math.max(0.001,cutter.diameter-0.002)}:undefined,
    materialTopZ:Math.max(bounds.maxZ,remaining?.bounds.maxZ??-Infinity),
    context:{remaining,stockBounds:bounds,
      minimumTravelZ:!block&&!remaining ? Math.max(heights.retractZ,heights.topZ+1) : minimumTravelZInFrame(payload.heights,payload.wcsOrigin.z,0,heights.retractZ),
      motion:{rapidRate:payload.machineRapidRate??feeds.fastTraverseRate,feedRate:feeds.feedRate,plungeRate:feeds.plungeRate,
        feeds,motion:payload.machineMotion,maxVelocityMmMin:payload.machineMaxVelocityMmMin,floorHopMm:payload.linking.floorHopMm}},
    linearSweeps:index=>{
      const a=moves[index-1],b=moves[index]
      // Bore's subsequent full flat circles contain the older helix sweeps.
      // Omitting optional removal evidence can only make proof conservative.
      if(omitHelixRemoval&&b.role==='helix')return []
      const arc=b.type==='arc_cw'||b.type==='arc_ccw'
      const radius=arc?Math.hypot(a.x-b.cx!,a.y-b.cy!):0
      // A chord deviates from its arc by at most 0.0005 mm. The removal
      // radius is eroded by 0.001 mm above, so its entire swept disk remains
      // inside the real cutter sweep. Keep the existing 0.1 mm chord cap.
      const maxAngleDeg=radius>0?Math.min(5,4*Math.asin(Math.min(1,Math.sqrt(0.0005/(2*radius))))*180/Math.PI):1
      // The sampler caps work. If that cap would violate the erosion bound,
      // omit optional removal evidence rather than credit a coarse chord.
      if(arc&&(!Number.isFinite(radius)||Math.ceil(360/maxAngleDeg)>65536))return []
      const points=arc
        ? sampleArcMovesForLinearConsumers([a,b],{maxChordMm:0.1,maxAngleDeg,maxSegmentsPerArc:65536}) : [a,b]
      return points.slice(1).map((q,i)=>({x0:points[i].x,y0:points[i].y,z0:points[i].z,x1:q.x,y1:q.y,z1:q.z}))
    },
  })
}
