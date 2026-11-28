import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// Owner 11-04: every non-cutting stock contact is a bug; 11-07: one shared
// link type, full cutter + 1 mm side gap in flight. C10a (11-08): equal quality, not
// identical vertices. These local controls retain the independently proven
// standing columns from quality-verify-2026-11-08; no future cut grants air.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { ZDexelField, maxTraverseIntrusion } from '../../cam3d/stock'
import { enforceTraverseSafety } from '../../cam3d/rough/traverseSafety'
import { forEachLinearSweep } from '../../cam3d/rough/replayStock'
import type { IrMove } from '../../cam3d/ir/types'
const dir='src/tests/fixtures/quality-verify-2026-11-08/'
type Witness={column:{x:number;y:number};stockTopZ:number;travelTipZ:number;cutterRadiusMm:number}
const read=(file:string)=>JSON.parse(readFileSync(fixturePath(dir+file),'utf8'))
const contacts:Witness[]=[...read('continuous-stock-witness.json').rows,
 ...read('plate-2d-continuous-stock-witness.json').rows,...read('plate-3d-continuous-stock-witness.json').rows]
const gaps:Witness[]=read('side-gap-witnesses.json').rows.flatMap((row:{examples:Witness[]})=>row.examples)
const motion={rapidRate:8000,feedRate:1000,plungeRate:300,floorHopMm:.3}
describe('independent standing-stock witness columns, local 0.05 mm controls',()=>{
 for(const [kind,rows] of [['contact',contacts],['side-gap',gaps]] as const) {
  it.each(rows.map((w,i)=>({w,i})))(`${kind} witness $i stays clear at departure, middle and arrival`,({w})=>{
   const {x,y}=w.column,r=w.cutterRadiusMm,z=w.travelTipZ
   // A single standing column isolates the proven material from the unrelated
   // finished model. Its centre is exactly the archived witness coordinate.
   const stock=ZDexelField.fromBox({minX:x-.025,minY:y-.025,minZ:0,maxX:x+.025,maxY:y+.025,maxZ:w.stockTopZ},.05)
   const offset=r+(kind==='contact'?-.02:.5)
   const from={x:x-offset,y:y-1,z},to={x:x-offset,y:y+1,z}
   const move:IrMove={...to,t:'feed',role:'link'}
   const input={stock,cutter:{kind:'flat' as const,diameter:2*r},clearanceZ:w.stockTopZ+10,
    materialTopZ:w.stockTopZ,stockProven:true,initialTip:from,sharedLinking:{motion}}
   const proofStock=stock.clone()
   const result=enforceTraverseSafety([move],input)
   let previous=from
   for(const m of result.moves) {
    if(m.role==='plunge') {previous=m;continue} // explicit cutting entry, never a link
    forEachLinearSweep(previous,m,.0005,sweep=>{
     const lateral=sweep.x0!==sweep.x1||sweep.y0!==sweep.y1
     if(lateral||sweep.z1<sweep.z0)expect(maxTraverseIntrusion(proofStock,sweep,
      // Architect 2026-11-11 P1-B (owner: lifts are defects): wall transitions are fed and non-cutting;
      // only their flight endpoint and the flight itself need the side gap.
      {kind:'flat',diameter:2*r+(lateral&&!m.linkPhase?2:0)}).intrusionMm).toBeLessThanOrEqual(.001)
    })
    if(m.linkPhase) {
      const p=m.linkPhase==='departure'?m:previous
      expect(maxTraverseIntrusion(proofStock,{x0:p.x,y0:p.y,z0:p.z,x1:p.x,y1:p.y,z1:p.z},
        {kind:'flat',diameter:2*r+2}).intrusionMm).toBeLessThanOrEqual(.001)
      expect(m.t).toBe('feed')
    }
    previous=m
   }
  })
 }
})

it('uses an exact preceding cutter pose for arrival without inflating its cut channel back into stock',()=>{
 const stock=ZDexelField.fromBox({minX:-5,minY:-5,minZ:0,maxX:15,maxY:5,maxZ:10},.05)
 const moves:IrMove[]=[{t:'feed',role:'cut',x:10,y:0,z:2},{t:'feed',role:'link',x:0,y:0,z:2}]
 const result=enforceTraverseSafety(moves,{stock,cutter:{kind:'flat',diameter:2},clearanceZ:20,materialTopZ:10,
  stockProven:true,initialTip:{x:0,y:0,z:2},sharedLinking:{motion}})
 expect(result.moves.filter(m=>m.role==='plunge')).toHaveLength(0)
 expect(result.moves.at(-1)).toMatchObject({x:0,y:0,z:2})
 expect(result.moves.some(m=>m.z>10&&m.z<20)).toBe(true)
})
it('never credits a destination cut that has not run yet',()=>{
 const stock=ZDexelField.fromBox({minX:-5,minY:-5,minZ:0,maxX:15,maxY:5,maxZ:10},.05)
 const result=enforceTraverseSafety([{t:'feed',role:'link',x:10,y:0,z:2},{t:'feed',role:'cut',x:0,y:0,z:2}],
  {stock,cutter:{kind:'flat',diameter:2},clearanceZ:20,materialTopZ:10,stockProven:true,
   initialTip:{x:0,y:0,z:2},sharedLinking:{motion}})
 expect(result.moves.some(m=>m.role==='plunge')).toBe(true)
 expect(result.moves.find(m=>m.x===10&&m.y===0)?.z).toBeGreaterThan(10)
})

it('recognizes an interior point of a preceding cut, not only its endpoint',()=>{
 const stock=ZDexelField.fromBox({minX:-5,minY:-5,minZ:0,maxX:15,maxY:5,maxZ:10},.05)
 const result=enforceTraverseSafety([{t:'feed',role:'cut',x:10,y:0,z:2},{t:'feed',role:'link',x:5,y:0,z:2}],
  {stock,cutter:{kind:'flat',diameter:2},clearanceZ:20,materialTopZ:10,stockProven:true,
   initialTip:{x:0,y:0,z:2},sharedLinking:{motion}})
 expect(result.moves.filter(m=>m.role==='plunge')).toHaveLength(0)
})
it('keeps a shared return clear of a jaw higher than the operation clearance plane',()=>{
 const stock=ZDexelField.fromBox({minX:-5,minY:-5,minZ:0,maxX:25,maxY:5,maxZ:2},.05)
 const result=enforceTraverseSafety([{t:'feed',role:'link',x:20,y:0,z:4}],
  {stock,cutter:{kind:'flat',diameter:2},clearanceZ:15,materialTopZ:2,stockProven:true,
   initialTip:{x:0,y:0,z:4},sharedLinking:{motion},workholdingAllowanceMm:1,
   workholding:[{originX:8,originY:-2,cell:4,nx:1,ny:1,spanStart:new Uint32Array([0,2]),spanZ:new Float64Array([0,30])}]})
 let from={x:0,y:0,z:4}
 for(const move of result.moves) {
  const steps=Math.max(1,Math.ceil(Math.hypot(move.x-from.x,move.y-from.y,move.z-from.z)/.02))
  for(let k=0;k<=steps;k++) {
   const t=k/steps,x=from.x+t*(move.x-from.x),y=from.y+t*(move.y-from.y),z=from.z+t*(move.z-from.z)
   const dx=Math.max(8-x,0,x-12),dy=Math.max(-2-y,0,y-2)
   if(Math.hypot(dx,dy)<2-1e-6)expect(z).toBeGreaterThanOrEqual(31)
  }
  from=move
 }
})

it('does not borrow stock proof beyond a retained predecessor field',()=>{
 const stock=ZDexelField.fromColumnTops({originX:0,originY:0,nx:100,ny:100,cell:.1},new Float32Array(10000),0)
 const result=enforceTraverseSafety([{t:'feed',role:'link',x:14,y:5,z:2}],
  {stock,cutter:{kind:'flat',diameter:2},clearanceZ:15,materialTopZ:10,stockProven:true,
   initialTip:{x:2,y:5,z:2},sharedLinking:{motion,stockBounds:{minX:-5,minY:-5,minZ:0,maxX:20,maxY:15,maxZ:10}}})
 expect(result.moves.some(m=>m.role==='plunge')).toBe(true)
 let from={x:2,y:5,z:2}
 for(const m of result.moves) {
  if(m.role!=='plunge'&&m.x>9&&(m.x!==from.x||m.y!==from.y))expect(Math.min(from.z,m.z)).toBeGreaterThanOrEqual(10)
  from=m
 }
})

it('proves the bulge of a full-circle Link whose endpoint equals its start',()=>{
 const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:20,maxY:20,maxZ:10},.1)
 stock.top.fill(0)
 for(let j=0;j<stock.ny;j++)for(let i=0;i<stock.nx;i++)if(Math.hypot(stock.centerX(i)-10,stock.centerY(j)-5)<.8)stock.top[j*stock.nx+i]=10
 const from={x:5,y:10,z:4},proof=stock.clone()
 const result=enforceTraverseSafety([{t:'arc',role:'link',x:5,y:10,z:4,i:5,j:0,cw:false}],
  {stock,cutter:{kind:'flat',diameter:1},clearanceZ:15,materialTopZ:10,stockProven:true,initialTip:from,sharedLinking:{motion}})
 let previous=from,worst=0
 for(const m of result.moves) {
  forEachLinearSweep(previous,m,.0005,s=>{worst=Math.max(worst,maxTraverseIntrusion(proof,s,{kind:'flat',diameter:1}).intrusionMm)})
  previous=m
 }
 expect(worst).toBeLessThanOrEqual(.001)
})

// Owner 11-07: rapids are raised off the floor, but a proved feed Link may
// stay at the floor when its complete emitted time beats the raised rapid.
it.each([0,.3])('retains the faster fully proved fed floor return with requested hop %s',floorHopMm=>{
 const stock=ZDexelField.fromBox({minX:-5,minY:-5,minZ:0,maxX:15,maxY:5,maxZ:2},.05)
 const result=enforceTraverseSafety([{t:'feed',role:'link',f:8000,x:10,y:0,z:2}],
  {stock,cutter:{kind:'flat',diameter:2},clearanceZ:20,materialTopZ:2,stockProven:true,
   initialTip:{x:0,y:0,z:2},sharedLinking:{motion:{...motion,floorHopMm}}})
 expect(result.moves).toHaveLength(1)
 expect(result.moves[0]).toMatchObject({t:'feed',role:'link',f:8000,x:10,y:0,z:2})
})
it('raises a faster lateral rapid even when the requested floor hop is zero',()=>{
 const stock=ZDexelField.fromBox({minX:-5,minY:-5,minZ:0,maxX:15,maxY:5,maxZ:2},.05)
 const result=enforceTraverseSafety([{t:'feed',role:'link',f:1000,x:10,y:0,z:2}],
  {stock,cutter:{kind:'flat',diameter:2},clearanceZ:20,materialTopZ:2,stockProven:true,
   initialTip:{x:0,y:0,z:2},sharedLinking:{motion:{...motion,floorHopMm:0}}})
 let a={x:0,y:0,z:2},laterals=0
 for(const b of result.moves) {
  if(b.t==='rapid'&&(a.x!==b.x||a.y!==b.y)) {laterals++;expect(Math.min(a.z,b.z)).toBeGreaterThanOrEqual(2.299)}
  a=b
 }
 expect(laterals).toBeGreaterThan(0)
})
it('protects retained part material outside the declared live-stock field',()=>{
 const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:20,maxY:10,maxZ:1},.05)
 const part=ZDexelField.fromBox({minX:-4,minY:4,minZ:0,maxX:-2,maxY:6,maxZ:10},.05)
 const from={x:-8,y:5,z:2},cutter={kind:'flat' as const,diameter:2}
 const result=enforceTraverseSafety([{t:'feed',role:'link',f:8000,x:8,y:5,z:2}],
  {stock,cutter,clearanceZ:15,materialTopZ:10,stockProven:true,initialTip:from,
   sharedLinking:{motion,retainedPart:part}})
 let a=from
 for(const b of result.moves) {
  if(a.x!==b.x||a.y!==b.y)expect(maxTraverseIntrusion(part,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},cutter).intrusionMm).toBeLessThanOrEqual(.001)
  a=b
 }
 expect(part.top.every(z=>z===10)).toBe(true)
})
