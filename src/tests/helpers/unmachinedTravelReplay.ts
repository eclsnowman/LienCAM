import {ZDexelField,maxTraverseIntrusion,removeSweep} from '../../cam3d/stock'
import {vbitSweep} from '../../cam3d/stock/vbitSweep'
import {sampleArcMovesForLinearConsumers} from '../../lib/cam/toolpathArcSampling'
import {effectiveMoveRole,isStockCuttingRole,motionRoleClass} from '../../lib/heights/moveRoles'
import type {Tool,ToolpathMove} from '../../types'
import type {StockBox} from '../../kernel/linking/runtime'
import type {CutterSpec} from '../../cam3d/kernel/types'
import {departureArrivalPhase} from '../../kernel/linking/linkPhase'
import {standoffMm} from '../../kernel/linking/standoffs'
export const nonCutting=(m:ToolpathMove)=>m.type==='rapid'||m.role==='rapid'||m.role==='link'&&!m.motionRole||m.role==='loop_back'||m.role==='fast_traverse'
const cutterOf=(tool:Tool):CutterSpec=>tool.angleFromAxisDeg&&['v_bit','chamfer_mill'].includes(tool.type)
 ?{kind:'vbit',diameter:tool.diameter,tipDiameter:tool.tipDiameter,angleFromAxisDeg:tool.angleFromAxisDeg}
 :{kind:tool.type==='ball_end_mill'?'ball':'flat',diameter:tool.diameter}
/** Independent replay: interrogate original surface columns BEFORE each travel.
 * Retain the original published move index even when an arc has many samples. */
export function auditUnmachinedTravel(moves:ToolpathMove[],bounds:StockBox,tool:Tool,cell:number,retractZ:number,
 predecessors:readonly {moves:ToolpathMove[];tool:Tool}[]=[]) {
 const field=ZDexelField.fromBox(bounds,cell,Math.max(8_000_000,Math.ceil((bounds.maxX-bounds.minX)/cell)*Math.ceil((bounds.maxY-bounds.minY)/cell)))
 if(field.cell!==cell)throw Error('unmachined replay resolution changed')
 const removal=(a:ToolpathMove,b:ToolpathMove,cutter:CutterSpec)=>{
  if(Math.min(a.z,b.z)>=bounds.maxZ)return
  const seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
  if(cutter.kind==='vbit')vbitSweep(field,seg,cutter,true,bounds.maxZ)
  else removeSweep(field,seg,cutter)
 }
 const samples=(a:ToolpathMove,b:ToolpathMove)=>sampleArcMovesForLinearConsumers([a,b],{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536})
 const replay=(program:ToolpathMove[],cutter:CutterSpec)=>{
  for(let i=1;i<program.length;i++)if(!nonCutting(program[i])&&isStockCuttingRole(motionRoleClass(effectiveMoveRole(program[i]),program[i].motionRole))) {
   const points=samples(program[i-1],program[i])
   for(let j=1;j<points.length;j++)removal(points[j-1],points[j],cutter)
  }
 }
 for(const prior of predecessors)replay(prior.moves,cutterOf(prior.tool))
 const cutter=cutterOf(tool),rawTop=Math.fround(bounds.maxZ)
 let contacting=0,gapViolations=0,links=0,retracts=0
 const witnesses:Array<{index:number;z:number;surfaceZ:number;surface:string;from:ToolpathMove;to:ToolpathMove}>=[]
 for(let i=1;i<moves.length;i++) {
  const points=samples(moves[i-1],moves[i]);let violation=false
  for(let j=1;j<points.length;j++) {
   const a=points[j-1],b=points[j]
   if(nonCutting(b)) {
    links++
    const lateral=a.x!==b.x||a.y!==b.y,lift=!lateral&&b.z>=a.z
    const seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
    const expanded=(amount:number):CutterSpec=>cutter.kind==='vbit'
      ?{...cutter,diameter:cutter.diameter+2*amount,tipDiameter:Math.max(0,(cutter.tipDiameter??0)+2*amount)}
      :{...cutter,diameter:cutter.diameter+2*amount}
    const query=(c:CutterSpec,sweep=seg)=>c.kind==='vbit'?vbitSweep(field,sweep,c,false,bounds.maxZ):maxTraverseIntrusion(field,sweep,c)
    if(!lift&&query(expanded(-cell*Math.SQRT1_2)).intrusionMm>0.05)contacting++
    const gap=cutter.kind==='vbit'?expanded(1-cell*Math.SQRT1_2):{kind:'flat' as const,diameter:cutter.diameter+2*(1-cell*Math.SQRT1_2)}
    if(lateral&&query(gap).intrusionMm>0.05) {
     // L1/L2: a proved short fed wall phase can reach the flight's full gap.
     // Keep the independent physical-cutter query above; validate the phase
     // boundary and independently check its flight footprint before exempting it.
     const phase=departureArrivalPhase(moves,i,cell),p=phase?.flightEndpoint
     if(!p||query(gap,{x0:p.x,y0:p.y,z0:p.z,x1:p.x,y1:p.y,z1:p.z}).intrusionMm>0.05)gapViolations++
    }
    if(b.type==='rapid'&&!lateral&&b.z>a.z+0.5)retracts++
    // P1-LINK-LADDER (D13, Architect 11-12): over the loaded top a link may hop
    // at the declared top + the shared link_hop margin, never lower.
    if((a.x!==b.x||a.y!==b.y)&&Math.min(a.z,b.z)<Math.min(retractZ,rawTop+standoffMm('link_hop'))-1e-7) {
     const hit=maxTraverseIntrusion(field,{x0:a.x,y0:a.y,z0:rawTop-1,x1:b.x,y1:b.y,z1:rawTop-1},
      {kind:'flat',diameter:Math.max(0.001,cutter.diameter-2*cell*Math.SQRT1_2)})
     if(hit.materialTopZ>=rawTop)violation=true
    }
   }else if(isStockCuttingRole(motionRoleClass(effectiveMoveRole(b),b.motionRole)))removal(a,b,cutter)
  }
  if(violation)witnesses.push({index:i,z:Math.min(moves[i-1].z,moves[i].z),surfaceZ:bounds.maxZ,surface:'original stock top; no preceding cut lowered these columns',from:moves[i-1],to:moves[i]})
 }
 return {cell,retractZ,links,contacting,gapViolations,retracts,unmachinedCrossings:witnesses.length,witnesses}
}
