import { linkFaceMoves } from '../operationManifest'
import type { FaceWorkerPayload, ToolpathMove } from '../types'
import { linkWorkholdingProof, type ToolReachInputs } from '../holderClearanceGate'
import { resolveFeedrates } from '../feedrates'
import { resolveFloorHopMm } from '../moves'
import { minimumTravelZInFrame } from '../minimumTravelZ'
import { sampleArcMovesForLinearConsumers } from '../toolpathArcSampling'
import { createStockState } from '../stockState'
import { pointInPolygon } from '../geometry'
import { distanceToLoop } from '../spiralPlan'
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from '../../heights/moveRoles'

const area=(points:readonly {x:number;y:number}[])=>points.reduce((a,p,i)=>{const q=points[(i+1)%points.length];return a+p.x*q.y-q.x*p.y},0)

/** Value-only production services cross the existing registry boundary. */
export function proveFaceLinks(moves:ToolpathMove[],payload:FaceWorkerPayload,
  heights:{topZ:number;retractZ:number;clearanceZ:number},nonCuttingTurns:WeakSet<ToolpathMove>):ToolpathMove[] {
  moves=moves.map(move=>nonCuttingTurns.has(move)?{...move,role:'link'}:move)
  const block=payload.stockBlock
  let remaining=(payload as FaceWorkerPayload & ToolReachInputs).remainingStock
  const authoredOnly=!block&&!remaining
  const points=payload.loops.flatMap(loop=>loop.points)
  const authoredBounds={minX:Math.min(...points.map(p=>p.x)),minY:Math.min(...points.map(p=>p.y)),
    maxX:Math.max(...points.map(p=>p.x)),maxY:Math.max(...points.map(p=>p.y)),
    minZ:Math.min(...moves.map(m=>m.z))-1,maxZ:heights.topZ}
  // Direct engine callers only author a ceiling and footprint. This envelope
  // proves vertical entries; without physical stock, XY stays above that ceiling.
  const bounds=block ? {minX:block.min.x,minY:block.min.y,minZ:block.min.z,maxX:block.max.x,maxY:block.max.y,maxZ:block.max.z} : authoredBounds
  if(!block&&!remaining) {
    // Historical direct builders author the faced footprint and Top as their
    // material evidence. Keep whole intersecting cells, including boundary cells.
    // This uses the existing stock representation; physical dispatch never uses it.
    const state=createStockState(authoredBounds,0.1)
    const loops=payload.regionHoles===undefined?[payload.loops.reduce((a,b)=>Math.abs(area(a.points))>Math.abs(area(b.points))?a:b).points]:payload.loops.map(l=>l.points)
    for(let iy=0;iy<state.ny;iy++)for(let ix=0;ix<state.nx;ix++){
      const p={x:state.bounds.minX+(ix+0.5)*state.resolutionMm,y:state.bounds.minY+(iy+0.5)*state.resolutionMm}
      const edge=state.resolutionMm*Math.SQRT1_2
      if(!loops.some(loop=>pointInPolygon(p,loop)||distanceToLoop(p,loop)<=edge)||
        (payload.regionHoles??[]).some(hole=>pointInPolygon(p,hole)&&distanceToLoop(p,hole)>edge))state.topZ[iy*state.nx+ix]=state.bottomZ
    }
    remaining=state
  }
  const feeds=resolveFeedrates(payload.tool,payload.feedrateOverride,payload.machineRapidRate)
  const kind=payload.tool.type==='ball_end_mill'?'ball' as const:'flat' as const
  // Exterior turns already clear the raw envelope. Replaying every full-width
  // facing pass cannot improve that proof, so omit that optional removal work.
  const margin=payload.tool.diameter/2+1+0.1
  const near=(a:ToolpathMove,b:ToolpathMove)=>Math.max(a.x,b.x)>=bounds.minX-margin &&
    Math.min(a.x,b.x)<=bounds.maxX+margin && Math.max(a.y,b.y)>=bounds.minY-margin && Math.min(a.y,b.y)<=bounds.maxY+margin
  const materialTopZ=Math.max(heights.topZ,bounds.maxZ,remaining?.bounds.maxZ??-Infinity)
  const hop=resolveFloorHopMm(payload.linking)
  const minimumTravelZ=authoredOnly?Math.max(heights.retractZ,heights.topZ+1):minimumTravelZInFrame(payload.heights,payload.wcsOrigin.z,0,heights.retractZ)
  const replayCuts=moves.some((b,i)=>i>0 && b.role==='link' && Math.min(moves[i-1].z,b.z)+hop<materialTopZ &&
    sampleArcMovesForLinearConsumers([moves[i-1],b],{maxChordMm:0.1,maxAngleDeg:1}).some((p,k,points)=>k>0 && near(points[k-1],p)))
  // Spec S1: the setup's modelled workholding joins the turn proof.
  const workholding=linkWorkholdingProof({...(payload as FaceWorkerPayload & ToolReachInputs),operation:'Face link',moves,plungeRate:feeds.plungeRate})
  // A link beside a fixture that the linker can neither keep down nor re-enter from above
  // must not refuse the operation: that one program is linked as before the workholding
  // proof existed, and the tool-reach stage that follows raises its travel over the fixture
  // (WO-1577), exactly as it always has.
  const link=(holding:typeof workholding)=>linkFaceMoves(moves,{replayCuts,workholding:holding,keepTurns:payload.params.transition==='smooth',
    entry:{type:payload.linking.entryType==='plunge'?'plunge':'ramp_linear',rampAngleDeg:payload.linking.rampAngle},
    ...heights,materialTopZ,
    cutter:{kind,diameter:payload.tool.diameter},
    removalCutter:['flat_end_mill','face_mill','ball_end_mill'].includes(payload.tool.type)?{kind,diameter:payload.tool.diameter}:null,
    context:{remaining,stockBounds:bounds,
      minimumTravelZ,authoredMaterialOnly:authoredOnly,
      motion:{rapidRate:payload.machineRapidRate??feeds.fastTraverseRate,feedRate:feeds.feedRate,plungeRate:feeds.plungeRate,
        feeds,motion:payload.machineMotion,maxVelocityMmMin:payload.machineMaxVelocityMmMin,floorHopMm:payload.linking.floorHopMm}},
    samples:index=>sampleArcMovesForLinearConsumers([moves[index-1],moves[index]],{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536}),
    isCut:move=>isStockCuttingRole(motionRoleClass(effectiveMoveRole(move),move.motionRole)),
  })
  if(!workholding)return link(undefined)
  try {return link(workholding)} catch(error) {
    if(!(error instanceof Error)||error.message!=='link contract: the retract entry crosses remaining stock')throw error
    return link(undefined)
  }
}
