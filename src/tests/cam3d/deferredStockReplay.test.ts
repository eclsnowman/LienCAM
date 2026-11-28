import {describe,it,expect,vi} from 'vitest'
import {ZDexelField,removeSweep,maxTraverseIntrusion} from '../../cam3d/stock'
import {DeferredStockReplay} from '../../cam3d/stock/deferredReplay'
import type {CutterSpec} from '../../cam3d/kernel/types'
import type {LinearMove} from '../../cam3d/stock/removeSweep'
const box={minX:-5,minY:-5,minZ:-3,maxX:25,maxY:10,maxZ:12}
describe('deferred fine stock replay',()=>{
 it('reuses frozen prefix work across private suffixes without crediting future cuts',()=>{
  const original=ZDexelField.fromBox(box,.05),prefix=new DeferredStockReplay(original),cutter={kind:'flat' as const,diameter:3}
  for(let i=0;i<60;i++)prefix.remove({x0:-2,y0:-1+i*.1,z0:6+i*.01,x1:22,y1:-1+i*.1,z1:6+i*.01},cutter)
  const a=original.clone(),b=original.clone(),oracleA=original.clone(),oracleB=original.clone()
  const left=prefix.fork(a,true),right=prefix.fork(b,true),coldA=prefix.fork(oracleA),coldB=prefix.fork(oracleB)
  const cutA={x0:2,y0:7,z0:3,x1:4,y1:7,z1:3},cutB={...cutA,x0:15,x1:17,z0:2,z1:2}
  left.remove(cutA,cutter);coldA.remove(cutA,cutter)
  right.remove(cutB,cutter);coldB.remove(cutB,cutter)
  const query={x0:8,y0:2,z0:8,x1:8.1,y1:2.1,z1:8}
  const lattice=vi.spyOn(Math,'floor')
  try {
   left.query(query,cutter)
   const first=lattice.mock.calls.length;lattice.mockClear()
   right.query(query,cutter)
   expect(first).toBeGreaterThan(0)
   expect(lattice.mock.calls.length).toBeLessThan(first)
  } finally {lattice.mockRestore()}
  coldA.query(query,cutter);coldB.query(query,cutter)
  expect(Buffer.from(a.top.buffer).equals(Buffer.from(oracleA.top.buffer))).toBe(true)
  expect(Buffer.from(b.top.buffer).equals(Buffer.from(oracleB.top.buffer))).toBe(true)
  left.flush();right.flush();coldA.flush();coldB.flush()
  expect(Buffer.from(a.top.buffer).equals(Buffer.from(oracleA.top.buffer))).toBe(true)
  expect(Buffer.from(b.top.buffer).equals(Buffer.from(oracleB.top.buffer))).toBe(true)
  // A parent that subsequently receives a cut is no longer this frozen prefix.
  const stale=original.clone(),oracle=original.clone(),branch=prefix.fork(stale,true),cold=prefix.fork(oracle)
  const future={x0:18,y0:6,z0:0,x1:20,y1:6,z1:0}
  prefix.remove(future,cutter);prefix.query(future,cutter)
  branch.query(future,cutter);cold.query(future,cutter)
  expect(Buffer.from(stale.top.buffer).equals(Buffer.from(oracle.top.buffer))).toBe(true)
 })
 it.each(['flat','ball'] as const)('returns identical %s query footprints and complete snapshot columns',kind=>{
  const field=ZDexelField.fromBox(box,0.05),direct=ZDexelField.fromBox(box,0.05),lazy=new DeferredStockReplay(field),cutter={kind,diameter:3}
  const points=[[0,0,8],[8,0,8],[8,4,5],[0,4,5],[0,0,5],[20,0,5],[20,4,3],[5,4,3],[5,4,1]]
  let previous:LinearMove|undefined
  for(let i=1;i<points.length;i++) {
   const a=points[i-1],b=points[i],move={x0:a[0],y0:a[1],z0:a[2],x1:b[0],y1:b[1],z1:b[2]}
   lazy.remove(move,cutter)
   const cleared=!!previous&&previous.x1===move.x0&&previous.y1===move.y0&&previous.z1===move.z0
   removeSweep(direct,move,cutter,'analytic',cleared);previous=move
   const query={x0:b[0],y0:b[1],z0:b[2]+0.3,x1:b[0]-0.5,y1:b[1],z1:b[2]+0.3},envelope={kind:'flat' as const,diameter:5}
   lazy.query(query,envelope)
   expect(maxTraverseIntrusion(field,query,envelope)).toEqual(maxTraverseIntrusion(direct,query,envelope))
  }
  lazy.flush()
  expect(field.top).toEqual(direct.top)
 })
 // WO-3: coarse proof fields defer too, replaying the eager path's sampled sweeps.
 it.each(['flat','ball'] as const)('replays the eager sampled %s sweeps exactly on a 0.1 mm field',kind=>{
  const field=ZDexelField.fromBox(box,0.1),direct=ZDexelField.fromBox(box,0.1),lazy=new DeferredStockReplay(field,'sampled'),cutter={kind,diameter:3}
  const points=[[0,0,8],[8,0,8],[8,4,5],[0,4,5],[0,0,5],[20,0,5],[20,4,3],[5,4,3],[5,4,1],[12,9,6]]
  for(let i=1;i<points.length;i++) {
   const a=points[i-1],b=points[i],move={x0:a[0],y0:a[1],z0:a[2],x1:b[0],y1:b[1],z1:b[2]}
   lazy.remove(move,cutter);removeSweep(direct,move,cutter)
   const query={x0:b[0],y0:b[1],z0:b[2]+0.3,x1:b[0]-0.5,y1:b[1],z1:b[2]+0.3},envelope={kind:'flat' as const,diameter:5}
   lazy.query(query,envelope)
   expect(maxTraverseIntrusion(field,query,envelope)).toEqual(maxTraverseIntrusion(direct,query,envelope))
  }
  lazy.flush()
  expect(field.top).toEqual(direct.top)
 })
 it('keeps unqueried tiles deferred and never credits a future cut',()=>{
  const field=ZDexelField.fromBox(box,0.05),lazy=new DeferredStockReplay(field),cutter={kind:'flat' as const,diameter:2}
  const cut={x0:0,y0:0,z0:2,x1:20,y1:0,z1:2}
  lazy.remove(cut,cutter)
  const query={x0:0,y0:0,z0:2.3,x1:0,y1:0,z1:2.3}
  lazy.query(query,cutter)
  const at=(x:number)=>Math.floor((0-field.originY)/field.cell)*field.nx+Math.floor((x-field.originX)/field.cell)
  expect(field.top[at(0)]).toBe(2)
  expect(field.top[at(20)]).toBe(12)
  const future={x0:0,y0:8,z0:2.3,x1:0,y1:8,z1:2.3}
  lazy.query(future,cutter)
  expect(maxTraverseIntrusion(field,future,cutter).intrusionMm).toBeGreaterThan(1)
  lazy.flush()
  expect(field.top[at(20)]).toBe(2)
 })
 it('leaves a diagonal query\'s distant bounding-box corners deferred',()=>{
  const bounds={minX:0,minY:0,minZ:-3,maxX:64,maxY:64,maxZ:12}
  const field=ZDexelField.fromBox(bounds,.1),direct=field.clone(),lazy=new DeferredStockReplay(field)
  const cut={x0:0,y0:32,z0:2,x1:64,y1:32,z1:2},wide={kind:'flat' as const,diameter:100}
  lazy.remove(cut,wide);removeSweep(direct,cut,wide,'analytic')
  const query={x0:1,y0:1,z0:3,x1:63,y1:63,z1:3},cutter={kind:'flat' as const,diameter:2}
  lazy.query(query,cutter)
  expect(maxTraverseIntrusion(field,query,cutter)).toEqual(maxTraverseIntrusion(direct,query,cutter))
  const corner=Math.floor(52/field.cell)*field.nx+Math.floor(10/field.cell)
  expect(field.top[corner]).toBe(12)
  lazy.flush();expect(field.top).toEqual(direct.top)
 })
 it('stores cutter values at emission and observes later cutter changes separately',()=>{
  const field=ZDexelField.fromBox(box,0.05),direct=ZDexelField.fromBox(box,0.05),lazy=new DeferredStockReplay(field)
  const cutter:CutterSpec={kind:'flat',diameter:2},a={x0:0,y0:0,z0:4,x1:8,y1:0,z1:4},b={x0:8,y0:0,z0:4,x1:8,y1:4,z1:4}
  lazy.remove(a,cutter);removeSweep(direct,a,{kind:'flat',diameter:2},'analytic')
  cutter.diameter=4
  lazy.remove(b,cutter);removeSweep(direct,b,{kind:'flat',diameter:4},'analytic')
  lazy.flush();expect(field.top).toEqual(direct.top)
 })
})
// S6 (speed plan): the deferred replay evaluates a sampled ramp only at the poses
// next to each column's convex minimum; the tops must equal the eager per-pose stamps.
describe('deferred sampled ramp tops (speed S6)',()=>{
 it.each(['flat','ball'] as const)('equals per-pose %s stamping on short sloped moves, bit for bit',kind=>{
  const field=ZDexelField.fromBox(box,0.1),direct=ZDexelField.fromBox(box,0.1),lazy=new DeferredStockReplay(field,'sampled')
  let seed=7
  const rand=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648}
  let p=[2,2,9]
  for(let i=0;i<400;i++) {
   const cutter={kind,diameter:i%3===0?6:2+rand()*3}
   const len=i%5===0?rand()*6:0.05+rand()*1.2,angle=rand()*2*Math.PI
   const q=[Math.min(22,Math.max(-2,p[0]+len*Math.cos(angle))),Math.min(8,Math.max(-3,p[1]+len*Math.sin(angle))),Math.min(11,Math.max(-2,p[2]+(rand()-0.55)*len*1.5))]
   const move={x0:p[0],y0:p[1],z0:p[2],x1:q[0],y1:q[1],z1:q[2]}
   lazy.remove(move,cutter);removeSweep(direct,move,cutter)
   if(i%37===0)lazy.query({x0:q[0],y0:q[1],z0:12,x1:q[0],y1:q[1],z1:12},{kind:'flat',diameter:4})
   p=q
  }
  lazy.flush()
  expect(Buffer.from(field.top.buffer).equals(Buffer.from(direct.top.buffer))).toBe(true)
 })
})
