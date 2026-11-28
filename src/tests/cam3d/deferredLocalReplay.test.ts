import {it,expect} from 'vitest'
import {ZDexelField,removeSweep,maxTraverseIntrusion} from '../../cam3d/stock'
import {DeferredStockReplay} from '../../cam3d/stock/deferredReplay'

it('bounds local-query replay work and preserves the complete eager snapshot',()=>{
 const make=()=>ZDexelField.fromBox({minX:-8,minY:-8,minZ:-2,maxX:8,maxY:8,maxZ:0},.05)
 const field=make(),eager=make(),original=field.top
 let reads=0
 Object.defineProperty(field,'top',{value:new Proxy(original,{get(target,key){
  if(typeof key==='string' && /^\d+$/.test(key))reads++
  const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v
 },set(target,key,v){return Reflect.set(target,key,v,target)}})})
 const lazy=new DeferredStockReplay(field),cutter={kind:'flat' as const,diameter:.4}
 for(let i=0;i<40;i++) {
  const y=-1.6+i*.08,move={x0:-7,y0:y,z0:1,x1:7,y1:y,z1:1}
  lazy.remove(move,cutter);removeSweep(eager,move,cutter,'analytic')
 }
 const query={x0:0,y0:0,z0:0,x1:.1,y1:.1,z1:0},probe={kind:'flat' as const,diameter:.1}
 lazy.query(query,probe)
 const replayReads=reads
 expect(maxTraverseIntrusion(field,query,probe)).toEqual(maxTraverseIntrusion(eager,query,probe))
 expect(replayReads).toBeLessThan(8000)
 lazy.flush()
 expect(Buffer.from(original.buffer).equals(Buffer.from(eager.top.buffer))).toBe(true)
})

it.each(['flat','ball'] as const)('does not reread every column for dominated %s cuts',(kind)=>{
 const make=()=>ZDexelField.fromBox({minX:-8,minY:-8,minZ:-2,maxX:8,maxY:8,maxZ:10},.05)
 const field=make(),eager=make(),original=field.top
 let reads=0
 Object.defineProperty(field,'top',{value:new Proxy(original,{get(target,key){
  if(typeof key==='string' && /^\d+$/.test(key))reads++
  const v=Reflect.get(target,key,target);return typeof v==='function'?v.bind(target):v
 },set(target,key,v){return Reflect.set(target,key,v,target)}})})
 const lazy=new DeferredStockReplay(field),cutter={kind,diameter:4}
 for(let i=0;i<100;i++) {
  const z=9.9-i*.1,move={x0:-1,y0:0,z0:z,x1:1,y1:0,z1:z}
  lazy.remove(move,cutter);removeSweep(eager,move,cutter,'analytic')
 }
 const query={x0:0,y0:0,z0:1,x1:.1,y1:.1,z1:1},probe={kind:'flat' as const,diameter:.1}
 lazy.query(query,probe)
 const replayReads=reads
 expect(maxTraverseIntrusion(field,query,probe)).toEqual(maxTraverseIntrusion(eager,query,probe))
 expect(replayReads).toBeLessThan(10000)
 lazy.flush()
 expect(Buffer.from(original.buffer).equals(Buffer.from(eager.top.buffer))).toBe(true)
})

it('retains signed-zero stores when a negative flat level underflows f32',()=>{
 const make=()=>ZDexelField.fromBox({minX:-.1,minY:-.1,minZ:-1,maxX:.1,maxY:.1,maxZ:1},.05)
 const field=make(),eager=make(),lazy=new DeferredStockReplay(field),cutter={kind:'flat' as const,diameter:2}
 for(const z of [-1e-46,0]) {
  const move={x0:-1,y0:0,z0:z,x1:1,y1:0,z1:z}
  lazy.remove(move,cutter);removeSweep(eager,move,cutter,'analytic')
 }
 lazy.flush()
 expect([...eager.top].every(z=>Object.is(z,-0))).toBe(true)
 expect(Buffer.from(field.top.buffer).equals(Buffer.from(eager.top.buffer))).toBe(true)
})
