import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {it,expect} from 'vitest'
import {ZDexelField,maxTraverseIntrusion,removeSweep} from '../../cam3d/stock'
import {vbitSweep} from '../../cam3d/stock/vbitSweep'
import {isStockCuttingRole,effectiveMoveRole} from '../../lib/heights/moveRoles'
import type {ToolpathMove,Tool} from '../../types'
const dir=path.resolve('src/tests/fixtures/link-engrave')
const cases=['sign','nema-text','plain-slot','surface-slot','trochoidal-slot','pattern']
const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)])):v
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')
const addsFloorCuts=new Set(['sign'])
const recordKey=(r:{from:{x:number;y:number;z:number};move:ToolpathMove})=>JSON.stringify(canonical(r.move.role==='plunge'?{from:{x:r.from.x,y:r.from.y},move:r.move}:r))
const cutting=(m:ToolpathMove)=>isStockCuttingRole(effectiveMoveRole(m))
// Spec H2 (P1-H2, #870): a vertical approach from the Feed plane onto uncut stock is fed, not
// rapid. That descent is an approach, not a cut, so it is left out of the cut records.
const feedApproach=(moves:ToolpathMove[],i:number,feedZ:number)=>moves[i].role==='plunge'&&moves[i].x===moves[i-1].x&&moves[i].y===moves[i-1].y&&moves[i-1].z>=feedZ-1e-6
const cutRecords=(moves:ToolpathMove[],feedZ=Infinity)=>moves.flatMap((m,i)=>i&&cutting(m)&&!feedApproach(moves,i,feedZ)?[{from:{x:moves[i-1].x,y:moves[i-1].y,z:moves[i-1].z},move:m}]:[])
it.each(cases)('%s: production captures replay at exactly 0.1 and 0.05 mm; all cutting records and starts match',{timeout:180000},name=>{
 const rows=[]
 let beforeHash='',rampedEntries=false,beforeRecords:string[]=[]
 for(const phase of ['before','after']){
  const artifactPhase=process.env.ENGRAVE_NEGATIVE&&phase==='after'?'before':phase
  const moves:ToolpathMove[]=JSON.parse(gunzipSync(readFileSync(fixturePath(path.join(dir,artifactPhase+'-'+name+'-moves.json.gz')))).toString())
  const metrics=JSON.parse(readFileSync(fixturePath(path.join(dir,artifactPhase+'-'+name+'-metrics.json')),'utf8'))
  const {stock}=metrics, tool:Tool=metrics.tool
  const box={minX:stock.bounds.min.x+stock.position.x,minY:stock.bounds.min.y+stock.position.y,minZ:stock.bounds.min.z+stock.position.z,maxX:stock.bounds.max.x+stock.position.x,maxY:stock.bounds.max.y+stock.position.y,maxZ:stock.bounds.max.z+stock.position.z}
  const cutter=tool.type==='v_bit'?{kind:'vbit' as const,diameter:tool.diameter,angleFromAxisDeg:tool.angleFromAxisDeg!,tipDiameter:tool.tipDiameter??0}:{kind:'flat' as const,diameter:tool.diameter}
  // Spec E2/H3 (P1-ENG): an entry the operator set to ramp ramps into fresh material along the
  // stroke, so its cut records differ from the linker-only baseline by design.
  if(phase==='after')rampedEntries=moves.some(m=>m.role==='ramp')
  const records=cutRecords(moves,metrics.heights?.machine?.feed),h=hash(records);if(phase==='before'){beforeHash=h;beforeRecords=records.map(recordKey)}
  else if(addsFloorCuts.has(name)){
   // P16 T4 (Architect 11-18): the sign's V-carve floor gains cuts down the strips its rings
   // left. Every original cut record must still be there; the floor cuts are the only additions.
   // A plunge is keyed by where it ends: over the now-cleared floor the linker's proved rapid
   // may stop lower, so the fed plunge starts lower (6 of the sign's 67, by 0.002 to 0.18 mm).
   const left=new Map<string,number>()
   for(const r of records){const k=recordKey(r);left.set(k,(left.get(k)??0)+1)}
   const missing=beforeRecords.filter(k=>{const n=left.get(k)??0;left.set(k,n-1);return n<=0})
   expect(missing.length,'every original cut record kept').toBe(0)
  }
  else if(!rampedEntries)expect(h,'all exact original cut records and start poses').toBe(beforeHash)
  for(const cell of [0.1,0.05]){
   const field=ZDexelField.fromBox(box,cell,8_000_000)
   expect(field.cell).toBe(cell)
   let links=0,contacts=0,gapViolations=0,retracts=0,maxTravelIntrusionMm=0,maxSideGapIntrusionMm=0
   const witnesses=[]
   for(let i=1;i<moves.length;i++){
    const a=moves[i-1],b=moves[i],s={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
    const travel=b.type==='rapid'||b.role==='rapid'||b.role==='link'||b.role==='loop_back'
    if(travel){
     links++
     const lift=a.x===b.x&&a.y===b.y&&b.z>=a.z
     if(lift&&b.z>a.z+0.5)retracts++
     if(!lift){
      const hit=cutter.kind==='vbit'?vbitSweep(field,s,cutter,false,box.maxZ):maxTraverseIntrusion(field,s,cutter)
      maxTravelIntrusionMm=Math.max(maxTravelIntrusionMm,hit.intrusionMm)
      if(hit.intrusionMm>1e-5){contacts++;if(witnesses.length<8)witnesses.push({i,kind:'contact',intrusion:hit.intrusionMm,a,b})}
      if(a.x!==b.x||a.y!==b.y){
       const gap=Math.max(0,1-cell*Math.SQRT1_2)
       const envelope=cutter.kind==='vbit'?{...cutter,diameter:cutter.diameter+2*gap,tipDiameter:cutter.tipDiameter+2*gap}:{...cutter,diameter:cutter.diameter+2*gap}
       const hit=envelope.kind==='vbit'?vbitSweep(field,s,envelope,false,box.maxZ):maxTraverseIntrusion(field,s,envelope)
       maxSideGapIntrusionMm=Math.max(maxSideGapIntrusionMm,hit.intrusionMm)
       if(hit.intrusionMm>1e-5){gapViolations++;if(witnesses.length<8)witnesses.push({i,kind:'gap',intrusion:hit.intrusionMm,a,b})}
      }
     }
    }
    if(cutting(b)&&b.type==='feed'){
     if(cutter.kind==='vbit')vbitSweep(field,s,cutter,true,box.maxZ)
     else removeSweep(field,s,cutter)
    }
   }
   const row={phase,name,cell,links,contacts,gapViolations,retracts,maxTravelIntrusionMm,maxSideGapIntrusionMm,cycleMs:metrics.cycleMs,cutHash:h,witnesses}
   rows.push(row)
   if(phase==='after'){expect(contacts,JSON.stringify(row)).toBe(0);expect(gapViolations,JSON.stringify(row)).toBe(0)}
  }
 }
 if(process.env.ENGRAVE_REPLAY_RECORD)writeFileSync(path.join(dir,name+'-replay.json'),JSON.stringify(rows,null,2))
 const before=rows.find(r=>r.phase==='before')!,after=rows.find(r=>r.phase==='after')!
 // A contacting baseline link is a listed safety exception; otherwise the
 // operation's actual estimated cycle stays within Owner's ten percent limit. The time of a
 // ramp the operator chose, at their ramp feed, is not counted against it (spec H3/E2: a
 // setting does what its label says; Architect P1-ENG ruling, as for drill pecks).
 if(!before.contacts&&!rampedEntries)expect(after.cycleMs).toBeLessThanOrEqual(before.cycleMs*1.1)
})
