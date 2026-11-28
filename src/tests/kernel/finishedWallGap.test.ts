import {irToToolpathMoves} from '../../cam3d/ir/toToolpathMoves'
import {sampleArcMovesForLinearConsumers} from '../../lib/cam/toolpathArcSampling'
import {linkFaceMoves} from '../../lib/cam/operationManifest'
import {describe,it,expect} from 'vitest'
import {linkRuntime,type FinishedPartMesh} from '../../kernel/linking/runtime'
import {planNonCuttingLink} from '../../kernel/linking/nonCuttingLink'
import {standoffMm} from '../../kernel/linking/standoffs'

function box(x0:number,x1:number,y0:number,y1:number,z0:number,z1:number):FinishedPartMesh {
 return {positions:new Float32Array([x0,y0,z0,x1,y0,z0,x1,y1,z0,x0,y1,z0,x0,y0,z1,x1,y0,z1,x1,y1,z1,x0,y1,z1]),
 indices:new Uint32Array([0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7])}
}
const bounds={minX:-4,minY:-4,minZ:-2,maxX:4,maxY:8,maxZ:10}
const from={x:1,y:0,z:2},to={x:1,y:4,z:2},cutter={kind:'flat' as const,diameter:2}
const machine={rapidRate:6000,feedRate:800,plungeRate:200,floorHopMm:0.3}
function field(part:FinishedPartMesh,domain=bounds) {
 const stock=linkRuntime().stock({stockBounds:domain,proofResolutionMm:0.05,finishedPart:part})!
 const f=stock as unknown as {nx:number;ny:number;originX:number;cell:number;top:Float32Array;bottom:Float32Array}
 for(let j=0;j<f.ny;j++)for(let i=0;i<f.nx;i++)if(f.originX+(i+0.5)*f.cell>=0)f.top[j*f.nx+i]=f.bottom[j*f.nx+i]
 return stock
}
const route=(stock:ReturnType<typeof field>)=>planNonCuttingLink({from,to,cutter,stock,clearanceZ:15,machine,retractTravelCount:2,
 retract:[{...from,z:15,t:'rapid',role:'rapid'},{...to,z:15,t:'rapid',role:'rapid'},{...to,t:'feed',role:'plunge'}]})
// Architect 2026-11-11 P1-B (owner: lifts are defects) replaces the old forced-roof pins: withdraw in
// proved air, keep the full gap in flight, and approach without cutting.
function proveRoute(stock:ReturnType<typeof field>,result:ReturnType<typeof route>) {
 let a=from,flights=0
 for(const b of result.moves) {
  const seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
  expect(linkRuntime().intrusion(stock,seg,cutter).intrusionMm).toBeLessThanOrEqual(.001)
  if(a.x!==b.x||a.y!==b.y) {
   if(b.linkPhase) {
    expect(b.t).toBe('feed')
    const p=b.linkPhase==='departure'?b:a
    expect(linkRuntime().intrusion(stock,{x0:p.x,y0:p.y,z0:p.z,x1:p.x,y1:p.y,z1:p.z},
     {kind:'flat',diameter:4}).intrusionMm).toBeLessThanOrEqual(.001)
   } else {
    flights++
    expect(linkRuntime().intrusion(stock,seg,{kind:'flat',diameter:4}).intrusionMm).toBeLessThanOrEqual(.001)
   }
  }
  a=b
 }
 expect(flights).toBeGreaterThan(0)
 expect(Math.max(...result.moves.map(m=>m.z))).toBeLessThan(10)
}
describe('side gap from standing stock, not the finished wall',()=>{
 it('continues the cut tangents into proved curved wall transitions without adding lift or time',()=>{
  const domain={...bounds,maxX:10},stock=field(box(-4,0,-4,8,-2,9),domain),destination={x:4,y:4,z:2}
  const knownMachine={...machine,feedRate:400,motion:{axisAccelerations:{x:500,y:500,z:500},stopAtAngleDeg:89}}
  const proofMarginMm=stock.cell*Math.SQRT1_2+.0005
  const request={from,to:destination,cutter,stock,proofMarginMm,clearanceZ:15,machine:knownMachine,retractTravelCount:2,
   retract:[{...from,z:15,t:'rapid' as const,role:'rapid' as const},{...destination,z:15,t:'rapid' as const,role:'rapid' as const},{...destination,t:'feed' as const,role:'plunge' as const}]}
  const base=planNonCuttingLink(request)
  const result=planNonCuttingLink({...request,departureTangent:{x:0,y:1},arrivalTangent:{x:1,y:0}})
  const published=irToToolpathMoves({moves:[{...from,t:'rapid'},...result.moves],meta:{strategyId:'test',cutterId:'test'}})
  const sampled=sampleArcMovesForLinearConsumers(published,{maxChordMm:.05,maxAngleDeg:1})
  expect(sampled[1].y-from.y).toBeGreaterThan(0)
  expect(Math.abs(sampled[1].x-from.x)/(sampled[1].y-from.y)).toBeLessThan(.1)
  expect(result.emittedTimeMs).toBeLessThanOrEqual(base.emittedTimeMs)
  const reproved=planNonCuttingLink({from,to:result.moves.at(-1)!,cutter,stock,clearanceZ:15,machine:knownMachine,
   refineOnly:true,proofMarginMm,retract:result.moves,retractTravelCount:result.moves.length,
   departureTangent:{x:0,y:1},arrivalTangent:{x:1,y:0}})
  expect(reproved.moves.every(m=>m.z===from.z)).toBe(true)
  expect(result.moves.every(m=>m.z===from.z)).toBe(true)
  let a=from,u={x:0,y:1}
  for(const b of sampled.slice(1)){
   expect(linkRuntime().intrusion(stock,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},cutter).intrusionMm).toBeLessThanOrEqual(.001)
   const v={x:b.x-a.x,y:b.y-a.y}
   expect((u.x*v.x+u.y*v.y)/(Math.hypot(u.x,u.y)*Math.hypot(v.x,v.y)),JSON.stringify({a,b,u,v})).toBeGreaterThan(Math.cos(Math.PI/2))
   u=v;a=b
  }
  const end=result.moves.at(-1)!
  const placed=[{...published[0],type:'feed' as const,role:'cut' as const,feed:400},...published.slice(1),
   {type:'feed' as const,role:'cut' as const,x:end.x+1,y:end.y,z:end.z,feed:400}]
  const checked=linkFaceMoves(placed,{context:{remaining:linkRuntime().snapshot(stock),stockBounds:domain,motion:knownMachine},
   cutter,removalCutter:cutter,materialTopZ:10,retractZ:15,clearanceZ:15,preserveTravel:true,
   isCut:m=>m.role==='cut',samples:i=>sampleArcMovesForLinearConsumers([placed[i-1],placed[i]],{maxChordMm:.05,maxAngleDeg:1})})
  expect(checked.filter(m=>m.type==='arc_cw'||m.type==='arc_ccw')).toEqual(published.filter(m=>m.type==='arc_cw'||m.type==='arc_ccw'))
  expect(checked.every(m=>m.z===from.z)).toBe(true)
 })
 it('hops just above an untouched finished top beneath the actual cutter',()=>{
  const stock=linkRuntime().stock({stockBounds:bounds,proofResolutionMm:0.05,finishedPart:box(-4,4,-4,8,-2,10)})!
  const a={...from,z:10.3},b={...to,z:10.3}
  const result=planNonCuttingLink({from:a,to:b,cutter,stock,clearanceZ:15,retractZ:15,machine,retractTravelCount:3,
   retract:[{...a,z:15,t:'rapid',role:'rapid'},{...b,z:15,t:'rapid',role:'rapid'},{...b,t:'rapid',role:'rapid'}]})
  // TEST-WRONG under P1-LINK-LADDER (D13, Architect 11-12): a link over an
  // untouched finished top hops link_hop above that top, never down to it and
  // no longer to the retract plane.
  expect(result.kind).toBe('floor-hop')
  expect(Math.max(...result.moves.map(m=>m.z))).toBeCloseTo(10+standoffMm('link_hop'),6)
 })
 it('keeps the cutter beside a finished wall while still proving actual cutter contact',()=>{
  const stock=field(box(-4,0,-4,8,-2,10)),seg={x0:1,y0:0,z0:2.3,x1:1,y1:4,z1:2.3}
  expect(linkRuntime().intrusion(stock,seg,{kind:'flat',diameter:4}).intrusionMm).toBeGreaterThan(0)
  expect(linkRuntime().intrusion(stock,seg,cutter).intrusionMm).toBeLessThanOrEqual(0.001)
  const result=route(stock)
  expect(result.kind).toBe('floor-hop')
  expect(Math.max(...result.moves.map(m=>m.z))).toBeCloseTo(2.3)
  expect(linkRuntime().intrusion(stock,{...seg,x0:0.9,x1:0.9},cutter).intrusionMm).toBeGreaterThan(0.001)
 })
 it('never crosses a finished solid when its side-gap material is exempt',()=>{
  const stock=field(box(-4,0,-4,8,-2,10)),end={x:-5,y:0,z:2}
  const result=planNonCuttingLink({from,to:end,cutter,stock,clearanceZ:15,machine,retractTravelCount:2,
   retract:[{...from,z:15,t:'rapid',role:'rapid'},{...end,z:15,t:'rapid',role:'rapid'},{...end,t:'feed',role:'plunge'}]})
  let a=from
  for(const b of result.moves) {
   if(a.x!==b.x||a.y!==b.y||b.z<a.z)expect(linkRuntime().intrusion(stock,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},cutter).intrusionMm).toBeLessThanOrEqual(0.001)
   a=b
  }
 })
 it('retains the one millimetre gap to excess stock sitting on that same finished part',()=>{
  const part=box(-4,0,-4,8,-2,9),stock=field(part),result=route(stock)
  proveRoute(stock,result)
 })
 it('does not let a finished bridge hide stock in the void below it',()=>{
  const a=box(-4,0,-4,8,-2,0),b=box(-4,0,-4,8,8,10)
  const positions=new Float32Array([...a.positions,...b.positions]),indices=new Uint32Array([...a.indices,...Array.from(b.indices,i=>i+8)])
  const stock=field({positions,indices}),result=route(stock)
  proveRoute(stock,result)
 })
 it('cannot exempt an open surface as a finished solid',()=>{
  const part=box(-4,0,-4,8,-2,10)
  const stock=field({...part,indices:part.indices.slice(0,12)}),result=route(stock)
  proveRoute(stock,result)
 })
})
