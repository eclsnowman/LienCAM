import '../../lib/cam/operationManifest'
import {describe,it,expect} from 'vitest'
import {vbitSweep} from '../../cam3d/stock/vbitSweep'
import {ZDexelField} from '../../cam3d/stock'
import {linkEngraveMoves} from '../../kernel/registry'
import type {ToolpathMove} from '../../types'
const bit={kind:'vbit' as const,diameter:6,angleFromAxisDeg:30,tipDiameter:0.4}
const box={minX:-10,minY:-10,minZ:-5,maxX:20,maxY:10,maxZ:3}
describe('decorative shared link contract',()=>{
 it('uses the exact cone and tip flat rather than a cylindrical removal envelope',()=>{
  const field=ZDexelField.fromBox(box,0.1)
  vbitSweep(field,{x0:0,y0:0,z0:0,x1:0,y1:0,z1:0},bit,true)
  for(const [x,y] of [[0.05,0.05],[1.05,0.05],[2.95,0.05]]){
   const i=Math.floor((x-field.originX)/field.cell),j=Math.floor((y-field.originY)/field.cell)
   const expected=Math.min(3,Math.max(0,Math.hypot(x,y)-0.2)/Math.tan(Math.PI/6))
   expect(field.top[j*field.nx+i]).toBeCloseTo(expected,5)
  }
 })
 it.each([2,-1])('minimizes the full cone sweep to Z%s, including a truncated flat tip',(z1)=>{
  const move={x0:-3,y0:-1,z0:-1,x1:4,y1:2,z1}
  const field=ZDexelField.fromBox(box,0.25)
  vbitSweep(field,move,bit,true)
  for(let j=0;j<field.ny;j+=3)for(let i=0;i<field.nx;i+=3){
   const x=field.originX+(i+0.5)*field.cell,y=field.originY+(j+0.5)*field.cell
   let expected=3
   for(let k=0;k<=20000;k++){
    const t=k/20000,r=Math.hypot(x-(move.x0+t*(move.x1-move.x0)),y-(move.y0+t*(move.y1-move.y0)))
    if(r<=3)expected=Math.min(expected,move.z0+t*(move.z1-move.z0)+Math.max(0,r-0.2)/Math.tan(Math.PI/6))
   }
   expect(field.top[j*field.nx+i]).toBeLessThanOrEqual(expected+1e-6)
   expect(field.top[j*field.nx+i]).toBeGreaterThan(expected-0.002)
  }
 })
 it('rejects a family candidate through standing stock and retains every cut and entry start pose',()=>{
  const moves:ToolpathMove[]=[{x:0,y:0,z:5,type:'rapid',role:'rapid'},
   {x:0,y:0,z:0,type:'feed',role:'plunge',feed:100},
   {x:5,y:0,z:0,type:'feed',role:'cut',feed:300},
   {x:5,y:0,z:1,type:'feed',role:'link',feed:300},
   {x:10,y:0,z:1,type:'feed',role:'link',feed:300},
   {x:0,y:0,z:1,type:'feed',role:'link',feed:300},
   {x:0,y:0,z:0,type:'feed',role:'plunge',feed:100},
   {x:12,y:0,z:0,type:'feed',role:'cut',feed:300}]
  // The exact analytic family arrival proof applies only to vertical arrival;
  // it cannot certify the lateral candidate through uncut stock.
  const out=linkEngraveMoves(moves,{cutter:bit,materialTopZ:3,retractZ:5,clearanceZ:8,
   clearedArrivals:new Map([[moves[5],{x:0,y:0,z:1}]]),
   context:{stockBounds:box,motion:{rapidRate:3000,feedRate:300,plungeRate:100,floorHopMm:0.3}}})
  const cuts=(ms:ToolpathMove[])=>ms.flatMap((m,i)=>m.role==='cut'||m.role==='plunge'?[[ms[i-1],m]]:[])
  expect(cuts(out).map(([a,b])=>[a.x,a.y,a.z,b])).toEqual(cuts(moves).map(([a,b])=>[a.x,a.y,a.z,b]))
  expect(out.filter(m=>m.x===0&&m.type==='rapid').some(m=>m.z>3)).toBe(true)
 })
})

it('preserves the proved low arrival and original cutting entry through the unchecked travel-floor guard',async()=>{
 const {enforceOperationTravel}=await import('../../lib/heights/minimumTravelZ')
 const moves:ToolpathMove[]=[{x:0,y:0,z:8,type:'rapid',role:'rapid'},
  {x:0,y:0,z:0,type:'feed',role:'plunge',feed:100},
  {x:5,y:0,z:0,type:'feed',role:'cut',feed:300},
  {x:5,y:0,z:1,type:'feed',role:'link',feed:300},
  {x:0,y:0,z:1,type:'feed',role:'loop_back',feed:300},
  {x:0,y:0,z:0,type:'feed',role:'plunge',feed:100},
  {x:4,y:0,z:0,type:'feed',role:'cut',feed:300},
  {x:4,y:0,z:8,type:'rapid',role:'rapid'}]
 const linked=linkEngraveMoves(moves,{cutter:bit,materialTopZ:3,retractZ:5,clearanceZ:8,
  clearedArrivals:new Map([[moves[4],{x:0,y:0,z:1}]]),
  context:{stockBounds:box,minimumTravelZ:5,motion:{rapidRate:3000,feedRate:300,plungeRate:100}}})
 const guarded=enforceOperationTravel(linked,{minimizeZTravel:false,retractHeight:5,clearanceHeight:8,feedHeight:4} as import('../../types').HeightParams,0,0,undefined,'vcarve')
 const cuts=(ms:ToolpathMove[])=>ms.flatMap((m,i)=>m.role==='cut'||m.role==='plunge'?[[ms[i-1].x,ms[i-1].y,ms[i-1].z,m]]:[])
 expect(cuts(guarded)).toEqual(cuts(moves))
 for(let i=1;i<guarded.length;i++)if(guarded[i].type==='rapid'&&(guarded[i].x!==guarded[i-1].x||guarded[i].y!==guarded[i-1].y)){
  expect(Math.min(guarded[i].z,guarded[i-1].z)).toBeGreaterThanOrEqual(5)
 }
})

it('keeps an uncut below-stock arrival out of the rapid prefix and extends only the selected cutting entry',()=>{
 const moves:ToolpathMove[]=[{x:0,y:0,z:8,type:'rapid',role:'rapid'},
  {x:10,y:0,z:8,type:'rapid',role:'rapid'},
  {x:10,y:0,z:1,type:'rapid',role:'rapid'},
  {x:10,y:0,z:-1,type:'feed',role:'plunge',feed:100},
  {x:15,y:0,z:-1,type:'feed',role:'cut',feed:300}]
 const input={cutter:{kind:'flat' as const,diameter:2},materialTopZ:3,retractZ:5,clearanceZ:8,
  context:{stockBounds:box,motion:{rapidRate:3000,feedRate:300,plungeRate:100}}}
 expect(()=>linkEngraveMoves(moves,input)).toThrow('the retract entry crosses remaining stock')
 const out=linkEngraveMoves(moves,{...input,entryContinuation:(arrival,safeZ,next)=>{
  expect(safeZ).toBe(4);expect(next).toBe(moves[3])
  return [{...arrival,type:'feed',role:'plunge',feed:next!.feed}]
 }})
 const entry=out.findIndex(m=>m===moves[3])
 expect(entry).toBeGreaterThan(1)
 expect(out[entry-1]).toEqual({...moves[2],type:'feed',role:'plunge',feed:100})
 expect(out[entry-2]).toMatchObject({x:10,y:0,z:4,type:'rapid'})
 expect(out.slice(entry)).toEqual(moves.slice(3))
 // No rapid endpoint below the raw-stock roof; material is removed at entry feed.
 expect(out.filter(m=>m.type==='rapid').every(m=>m.z>=4)).toBe(true)
})

it('extends a below-stock trochoidal entry with the selected helix instead of a plunge',async()=>{
 const {buildEngraveToolpath}=await import('../../lib/cam/engrave2d')
 const {maxTraverseIntrusion,removeSweep}=await import('../../cam3d/stock')
 const input:import('../../lib/cam/types').EngraveWorkerPayload={
  opId:'entry',setupId:'setup',wcsOrigin:{x:0,y:0,z:0},
  params:{geometryId:'line',loopIds:['line'],includeOpen:true,includeClosed:true,
   mode:'trace',depthModel:'constant',side:'center',sideOffset:0,axialOffset:0,
   targetLineWidth:0,useWidthForDepth:false,direction:'as_drawn',tolerance:0.01,
   engraveStyle:'trochoidal',trochoidalWidth:1.5,trochoidalAdvance:0.1},
  tool:{id:'tool',name:'1mm',type:'flat_end_mill',diameter:1,fluteLength:10,shankDiameter:1,overallLength:30,
   numberOfFlutes:2,material:'carbide',coating:'none',notes:'',
   feedsAndSpeeds:{default:{rpm:18000,feedRate:600,plungeRate:100,depthOfCut:1,stepover:0.3}}} as import('../../types').Tool,
  heights:{clearanceHeight:8,clearanceHeightMode:'absolute',retractHeight:5,feedHeight:1,
   topHeight:0,topHeightMode:'absolute',bottomHeight:-1,bottomHeightMode:'absolute'},
  passes:{stepdown:2,stepover:0.3,stockToLeave:0,finishPasses:0,springPasses:0},
  linking:{entryType:'ramp_linear',rampAngle:3,rampLength:0,leadInRadius:0,leadOutRadius:0,},
  loops:[{id:'line',closed:false,type:'open',points:[{x:0,y:0},{x:6,y:0}]}],
  stockBlock:{min:{x:-5,y:-5,z:-3},max:{x:10,y:5,z:3}},
 }
 const moves=buildEngraveToolpath(input),field=ZDexelField.fromBox({minX:-5,minY:-5,minZ:-3,maxX:10,maxY:5,maxZ:3},0.05)
 expect(moves.some(m=>m.role==='helix'&&m.z>1&&m.z<3)).toBe(true)
 expect(moves.some(m=>m.role==='plunge')).toBe(false)
 for(let i=1;i<moves.length;i++){
  const a=moves[i-1],b=moves[i],s={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
  if(b.type==='rapid'){
   if(a.x!==b.x||a.y!==b.y||b.z<a.z)expect(maxTraverseIntrusion(field,s,{kind:'flat',diameter:1}).intrusionMm).toBeLessThanOrEqual(0.05)
  }else removeSweep(field,s,{kind:'flat',diameter:1})
 }
})


it('keeps exact analytic arrival certificates separate from tolerant replayed Pocket poses',async()=>{
 const {planNonCuttingLink}=await import('../../kernel/linking/nonCuttingLink')
 const to={x:0,y:0,z:0}
 const input={from:{x:0,y:0,z:5},to,cutter:bit,stock:ZDexelField.fromBox(box,0.25),
  retract:[{...to,t:'rapid' as const,role:'rapid' as const}],retractTravelCount:1,
  preserveRetract:true,clearanceZ:8,machine:{rapidRate:3000,feedRate:300,plungeRate:100}}
 expect(()=>planNonCuttingLink(input)).toThrow('retract entry crosses remaining stock')
 expect(planNonCuttingLink({...input,analyticArrival:to}).moves).toHaveLength(1)
 expect(()=>planNonCuttingLink({...input,analyticArrival:{...to,x:1e-12}})).toThrow('arrival proof has a different XY')
 expect(planNonCuttingLink({...input,clearedArrival:{...to,x:1e-12}}).moves).toHaveLength(1)
})


it('preserves legacy floor hops while proving explicit authored transfers at their original depth',async()=>{
 const {planNonCuttingLink}=await import('../../kernel/linking/nonCuttingLink')
 const stock=ZDexelField.fromBox(box,0.25)
 stock.top.fill(-5)
 const from={x:0,y:0,z:0},to={x:1,y:0,z:0}
 const rapid=(p:typeof from)=>({...p,t:'rapid' as const,role:'rapid' as const})
 const candidate=[rapid(to)]
 const input={from,to,cutter:{kind:'flat' as const,diameter:2},stock,materialTopZ:3,
  retract:[rapid({...from,z:5}),rapid({...to,z:5}),rapid(to)],retractTravelCount:3,
  clearanceZ:8,machine:{rapidRate:3000,feedRate:300,plungeRate:100,floorHopMm:0.3}}
 const legacy=planNonCuttingLink({...input,candidates:[candidate]})
 expect(legacy.moves.some(m=>m.z>=0.3)).toBe(true)
 const authored=planNonCuttingLink({...input,authoredCandidates:[candidate]})
 expect(authored.moves.every(m=>m.z===0)).toBe(true)
 expect(authored.alternativeTimeMs).toBeLessThan(legacy.alternativeTimeMs)
})
