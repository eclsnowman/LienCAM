import { linkProfileMoves } from './operationManifest'
import type { ChamferWorkerPayload, ContourWorkerPayload, ToolpathMove } from './types'
import { prepareProfileClearSpace, profileLinkTravelCheck, type ToolReachInputs } from './holderClearanceGate'
import { proveProfileWorkholding } from './profileEntry'
import { resolveFeedrates } from './feedrates'
import { minimumTravelZInFrame } from './minimumTravelZ'
import { sampleArcMovesForLinearConsumers } from './toolpathArcSampling'
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from '../heights/moveRoles'

/** Profiles own tabs, bridges, leads and ramp entries. Only explicit travel is
 * submitted through the existing registry boundary; no cutting record is edited. */
export function proveProfileLinks(moves:ToolpathMove[],payload:ContourWorkerPayload|ChamferWorkerPayload,
  heights:{topZ:number;retractZ:number;clearanceZ:number}, options?:{afterReach?:boolean}):ToolpathMove[] {
  if(moves.length<2)return moves
  const {tool}=payload,block=payload.stockBlock,remaining=(payload as ToolReachInputs).remainingStock
  const extent=moves.reduce((b,m)=>({minX:Math.min(b.minX,m.x),minY:Math.min(b.minY,m.y),minZ:Math.min(b.minZ,m.z),
    maxX:Math.max(b.maxX,m.x),maxY:Math.max(b.maxY,m.y)}),{minX:Infinity,minY:Infinity,minZ:heights.topZ,maxX:-Infinity,maxY:-Infinity})
  // Isolated builders author a Top plane. It permits only raised lateral travel;
  // production requests carry physical stock and predecessor replay instead.
  const pad=tool.diameter+2
  const bounds=block?{minX:block.min.x,minY:block.min.y,minZ:block.min.z,maxX:block.max.x,maxY:block.max.y,maxZ:block.max.z}
    :remaining?.bounds??{minX:extent.minX-pad,minY:extent.minY-pad,minZ:extent.minZ-1,
      maxX:extent.maxX+pad,maxY:extent.maxY+pad,maxZ:heights.topZ}
  const feeds=resolveFeedrates(tool,payload.feedrateOverride,payload.machineRapidRate)
  const kind=tool.type==='ball_end_mill'?'ball' as const:'flat' as const
  const cutter=tool.angleFromAxisDeg&&['v_bit','chamfer_mill'].includes(tool.type)
    ? {kind:'vbit' as const,diameter:tool.diameter,angleFromAxisDeg:tool.angleFromAxisDeg,tipDiameter:tool.tipDiameter}
    : {kind,diameter:tool.diameter}
  // Cone removal is optional evidence. Omit it rather than credit a flat full-
  // diameter column to a Chamfer cut. Predecessor replay remains usable.
  const removalCutter=['flat_end_mill','face_mill'].includes(tool.type)?{kind:'flat' as const,diameter:tool.diameter}
    :['ball_end_mill','bull_nose'].includes(tool.type)?{kind:'ball' as const,diameter:tool.diameter}:null
  const materialTopZ=Math.max(heights.topZ,bounds.maxZ,remaining?.bounds.maxZ??-Infinity)
  const result = linkProfileMoves(moves,{...heights,materialTopZ,cutter,removalCutter,preserveAxialTravel:true,
    acceptsCandidate:profileLinkTravelCheck({...payload,operation:'Profile link',moves,plungeRate:feeds.plungeRate}),
    replayCuts:moves.some(m=>(m.type==='rapid'||m.role==='link'&&!m.motionRole)&&m.z<materialTopZ),
    context:{remaining,stockBounds:bounds,
      minimumTravelZ:!block&&!remaining?Math.max(heights.retractZ,materialTopZ+1)
        :minimumTravelZInFrame(payload.heights,payload.wcsOrigin.z,0,heights.retractZ),
      motion:{rapidRate:payload.machineRapidRate??feeds.fastTraverseRate,feedRate:feeds.feedRate,plungeRate:feeds.plungeRate,
        feeds,motion:payload.machineMotion,maxVelocityMmMin:payload.machineMaxVelocityMmMin,floorHopMm:payload.linking.floorHopMm}},
    samples:index=>sampleArcMovesForLinearConsumers([moves[index-1],moves[index]],{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536}),
    isCut:move=>isStockCuttingRole(motionRoleClass(effectiveMoveRole(move),move.motionRole)),
  })
  // Clear-space entries retain their stronger, existing fixture enclosure proof
  // after final travel selection as well as during the authored entry planning.
  if(options?.afterReach && payload.params.entryPolicy==='clear_space' && payload.workholding?.length) {
    const prepared=prepareProfileClearSpace(payload)
    if(!prepared.input)throw new Error(`Profile link workholding proof unavailable: ${prepared.reason}`)
    proveProfileWorkholding(result,prepared.input)
  }
  return result
}
