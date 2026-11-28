// All engine -> kernel access crosses the established operation manifest.
import { linkEngraveMoves, type EngraveLinkInput } from './operationManifest'
import type { Tool, ToolpathMove, HeightParams, FeedrateOverride } from '../../types'
import type { HolderClearanceInputs } from './types'
import { resolveFeedrates } from './feedrates'
import type { CutTimeMotion } from './runtime'

export interface EngraveLinkFacts {
  /** Existing world-frame predecessor replay already carried by the worker. */
  remainingStock?: import('./stockState').StockState
  machineRapidRate?: number
  machineMotion?: CutTimeMotion | null
  machineMaxVelocityMmMin?: { x?: number; y?: number; z?: number }
  floorHopMm?: number
}
export function proveEngraveLinks(family:'engrave'|'vcarve'|'pattern',moves:ToolpathMove[],payload:HolderClearanceInputs & EngraveLinkFacts & {
  tool:Tool;heights:HeightParams;feedrateOverride?:FeedrateOverride;linking?:{floorHopMm?:number}
},planes:{materialTopZ:number;clearanceZ:number;retractZ:number},clearedArrivals?:EngraveLinkInput['clearedArrivals'],entries?:ReadonlyMap<ToolpathMove,(safeZ:number)=>ToolpathMove[]>):ToolpathMove[] {
  const {tool}=payload, block=payload.stockBlock
  const feeds=resolveFeedrates(tool,payload.feedrateOverride,payload.machineRapidRate)
  const rapidRate=payload.machineRapidRate ?? (feeds.fastTraverseRate>0 ? feeds.fastTraverseRate : feeds.feedRate)
  feeds.fastTraverseRate=feeds.fastTraverseRate>0 ? feeds.fastTraverseRate : rapidRate
  // An isolated builder declares a material plane instead of a physical block.
  // Model that plane over the entire tool footprint of its authored program;
  // the contract forbids low candidates leaving this proof domain.
  const extent=moves.reduce((b,m)=>({minX:Math.min(b.minX,m.x),minY:Math.min(b.minY,m.y),minZ:Math.min(b.minZ,m.z),maxX:Math.max(b.maxX,m.x),maxY:Math.max(b.maxY,m.y)}),{minX:Infinity,minY:Infinity,minZ:planes.materialTopZ,maxX:-Infinity,maxY:-Infinity})
  const pad=tool.diameter/2+2
  const declared=!block&&!payload.remainingStock&&moves.length ? {
    minX:extent.minX-pad,minY:extent.minY-pad,
    minZ:extent.minZ-1,
    maxX:extent.maxX+pad,maxY:extent.maxY+pad,maxZ:planes.materialTopZ,
  }:undefined
  const cutter:EngraveLinkInput['cutter']=tool.angleFromAxisDeg&&['v_bit','chamfer_mill'].includes(tool.type)
    ? {kind:'vbit',diameter:tool.diameter,angleFromAxisDeg:tool.angleFromAxisDeg,tipDiameter:tool.tipDiameter}
    : {kind:tool.type==='ball_end_mill'?'ball':'flat',diameter:tool.diameter}
  const linked=linkEngraveMoves(moves,{...planes,family,cutter,creditRemoval:cutter.kind==='vbit'||['flat_end_mill','ball_end_mill'].includes(tool.type),clearedArrivals,proofBounds:declared,
    entryContinuation:(arrival,safeZ,next)=>{
      const selected=entries?.get(arrival)
      if(selected)return selected(safeZ)
      // Extend only the family's existing straight plunge, preserving its
      // original starting pose and every original cutting record.
      if(next?.type==='feed'&&next.role==='plunge'&&next.x===arrival.x&&next.y===arrival.y&&next.z<=arrival.z&&next.feed!>0)
        return [{type:'feed',role:'plunge',x:arrival.x,y:arrival.y,z:arrival.z,feed:next.feed}]
      return undefined
    },context:{
    ...(payload.remainingStock?{remaining:payload.remainingStock}:{}),
    ...(block?{stockBounds:{minX:block.min.x,minY:block.min.y,minZ:block.min.z,maxX:block.max.x,maxY:block.max.y,maxZ:block.max.z}}:declared?{stockBounds:declared}:{}),
    ...(!payload.heights.minimizeZTravel&&payload.heights.minimizeZTravel!==undefined?{minimumTravelZ:planes.retractZ}:{}),
    motion:{rapidRate,feedRate:feeds.feedRate,plungeRate:feeds.plungeRate,
      feeds,motion:payload.machineMotion,maxVelocityMmMin:payload.machineMaxVelocityMmMin,floorHopMm:payload.linking?.floorHopMm??payload.floorHopMm},
  }})
  // P1-PACKV4-RAMPS: the stock proof above owns a ramp/helix's rapid arrival.
  // Keep the downstream height guard from reintroducing a Feed-plane air descent.
  return linked.map((m,i)=>{
    const next=linked[i+1]
    const entry=next?.role==='lead_in'&&next.x===m.x&&next.y===m.y&&next.z<=m.z
      ? linked[i+2]:next
    return m.type==='rapid'&&['ramp','helix'].includes(entry?.role??'')
      ? {...m,preserveLinkGeometry:true}:m
  })
}
