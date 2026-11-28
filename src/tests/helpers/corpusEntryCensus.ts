// Read-only P1-T measurement. Bundled into the bench page by the evidence preload;
// it imports the production replay primitives and changes no operation or score.
import {ZDexelField} from '../../cam3d/stock'
import {cutterForReplay,isReplayTravel,replayIntrusion,replayRemove} from '../../lib/analysis/toolpathReplay'
import {sampleArcMovesForLinearConsumers} from '../../lib/cam/toolpathArcSampling'
import type {Tool,ToolpathMove} from '../../types'

export function measure(input:{moves:ToolpathMove[];tool:Tool;entryType?:string;family:string;cellMm:number;
  bounds:{minX:number;minY:number;minZ:number;maxX:number;maxY:number;maxZ:number};
  prior:{moves:ToolpathMove[];tool:Tool}[]}) {
  const stock=ZDexelField.fromBox(input.bounds,input.cellMm)
  const sampled=(moves:ToolpathMove[],cell:number)=>sampleArcMovesForLinearConsumers(moves,{maxChordMm:Math.min(.25,cell),maxAngleDeg:2,maxSegmentsPerArc:65536})
  const replay=(field:ZDexelField,moves:ToolpathMove[],tool:Tool,count=false)=>{
    const cutter=cutterForReplay(tool),path=sampled(moves,field.cell)
    const contacts:{move:number;occurrence:number;x:number;y:number;fromZ:number;toZ:number;intrusionMm:number;role:string|null}[]=[]
    const seen=new Map<string,number>()
    for(let i=1;i<path.length;i++) {
      const a=path[i-1],b=path[i]
      const sweep={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
      if(count && b.z<a.z-1e-6 && Math.hypot(b.x-a.x,b.y-a.y)<1e-8) {
        const key=[b.x,b.y,a.z,b.z].join(','),occurrence=(seen.get(key)??0)+1
        seen.set(key,occurrence)
        const hit=replayIntrusion(field,sweep,cutter)
        if(hit>0.001)contacts.push({move:i,occurrence,x:b.x,y:b.y,fromZ:a.z,toZ:b.z,intrusionMm:hit,role:b.role??null})
      }
      if(!isReplayTravel(b))replayRemove(field,sweep,cutter)
    }
    return contacts
  }
  for(const earlier of input.prior)replay(stock,earlier.moves,earlier.tool)
  const contacts=replay(stock,input.moves,input.tool,true)
  const chosen=input.entryType==='plunge'||input.family==='drill'||input.family==='vcarve'
  // A coarse, conservative imprint is an alert, not proof of solid material.
  // Recheck every automatic alert at the link proof's 0.05 mm resolution in
  // a cutter-sized tile, preserving all preceding sweeps and their order.
  const refined=chosen?contacts:contacts.filter(c=>{
    const cell=.05,pad=input.tool.diameter/2+2*cell,b=input.bounds
    const minX=Math.max(b.minX,b.minX+Math.floor((c.x-pad-b.minX)/cell)*cell)
    const minY=Math.max(b.minY,b.minY+Math.floor((c.y-pad-b.minY)/cell)*cell)
    const maxX=Math.min(b.maxX,b.minX+Math.ceil((c.x+pad-b.minX)/cell)*cell)
    const maxY=Math.min(b.maxY,b.minY+Math.ceil((c.y+pad-b.minY)/cell)*cell)
    if(maxX<=minX||maxY<=minY)return false
    const fine=ZDexelField.fromBox({...b,minX,minY,maxX,maxY},cell)
    for(const earlier of input.prior)replay(fine,earlier.moves,earlier.tool)
    return replay(fine,input.moves,input.tool,true).some(p=>p.x===c.x&&p.y===c.y&&p.fromZ===c.fromZ&&p.toZ===c.toZ&&p.occurrence===c.occurrence)
  })
  return {cellMm:stock.cell,refinementCellMm:.05,contactEpsilonMm:0.001,chosen,
    coarsePlungesIntoMaterial:contacts.length,plungesIntoMaterial:refined.length,
    automaticPlungesIntoMaterial:chosen?0:refined.length,contacts:refined.slice(0,12),
    unconfirmedCoarseContacts:contacts.filter(c=>!refined.includes(c)).slice(0,12)}
}
