// Exact kernel contact at sampled tool-tip poses, independent of the stock grid.
import type { ToolpathMove } from '../../types'
import type { CutterSpec, GeometryKernel, MeshHandle } from '../../cam3d/kernel/types'
import { sampleArcMovesForLinearConsumers } from '../cam/toolpathArcSampling'
import { expandReplayCutter } from './toolpathReplay'
import { PART_CONTACT_RADIAL_SLACK_MM, PART_SAFETY_DEPTH_MM } from '../../kernel/proof/partSafetyPolicy'
export interface PartSafety {partContactMoves:number;maxGougeMm:number;allowanceViolationMm:number}
export async function measurePartSafety(kernel: GeometryKernel,mesh: MeshHandle,cutter: CutterSpec,
  moves: ToolpathMove[],stepMm:number,zSeed:number,radialLeaveMm:number,axialLeaveMm:number,stockTopZ?:number):Promise<PartSafety> {
  if(!Number.isFinite(stepMm)||stepMm<=0||!Number.isFinite(zSeed))throw new Error('Contact sampling requires a finite positive step and seed')
  if(stockTopZ!==undefined&&!Number.isFinite(stockTopZ))throw new Error('Allowance stock top must be finite')
  // Nominal side-wall tangency is contact, not material penetration. The same
  // radial slack is used for actual and allowance queries; it is reported.
  const contactCutter=expandReplayCutter(cutter,-PART_CONTACT_RADIAL_SLACK_MM)
  const origins:number[]=[]
  const sampled=sampleArcMovesForLinearConsumers(moves,{maxChordMm:stepMm,maxAngleDeg:2,maxSegmentsPerArc:65536},origins)
  const poses:{x:number;y:number;z:number;origin:number}[]=[]
  for(let i=1;i<sampled.length;i++) {
    const a=sampled[i-1],b=sampled[i]
    const steps=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)/stepMm))
    for(let k=0;k<=steps;k++) {
      const t=k/steps
      poses.push({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t,origin:origins[i]})
    }
  }
  const xy=new Float64Array(poses.length*2)
  poses.forEach((p,i)=>{xy[2*i]=p.x;xy[2*i+1]=p.y})
  const actual=kernel.makeCutter(contactCutter),protectedTool=kernel.makeCutter(expandReplayCutter(contactCutter,radialLeaveMm))
  try {
    const surface=await kernel.dropPath(mesh,actual,xy,zSeed)
    const allowance=radialLeaveMm?await kernel.dropPath(mesh,protectedTool,xy,zSeed):surface
    const contact=new Set<number>()
    let maxGougeMm=0,allowanceViolationMm=0
    poses.forEach((p,i)=>{
      if(surface[i]>zSeed) {
        const depth=surface[i]-p.z
        if(depth>PART_SAFETY_DEPTH_MM){contact.add(p.origin);maxGougeMm=Math.max(maxGougeMm,depth)}
      }
      if(allowance[i]>zSeed) {
        // T3 protects material that exists. Growing a top face by the axial
        // leave cannot invent skin above the operation's original stock.
        // Keep the uncapped part-contact query and all below-stock checks.
        const depth=Math.min(allowance[i]+axialLeaveMm,stockTopZ??Infinity)-p.z
        if(depth>PART_SAFETY_DEPTH_MM)allowanceViolationMm=Math.max(allowanceViolationMm,depth)
      }
    })
    return {partContactMoves:contact.size,maxGougeMm,allowanceViolationMm}
  } finally {kernel.releaseCutter(actual);kernel.releaseCutter(protectedTool)}
}
