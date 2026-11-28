// Owner 11-04 / 11-07 / C10a (11-08): non-cutting feeds and arcs use the
// shared stock-aware link planner. Re-pin the known defects as passing safety
// controls; a local roof is allowed to replace the old clearance-plane shape.
import { expect, it } from 'vitest'
import { ZDexelField } from '../../cam3d/stock'
import { enforceTraverseSafety } from '../../cam3d/rough/traverseSafety'
import type { IrMove } from '../../cam3d/ir/types'
it('guards a non-cutting feed Link against standing stock',()=>{
  const role='link'
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:20,maxY:20,maxZ:10},.25)
  const moves:IrMove[]=[{t:'feed',x:15,y:10,z:4,role}]
  const safe=enforceTraverseSafety(moves,{stock,cutter:{kind:'flat',diameter:2},clearanceZ:15,materialTopZ:10,stockProven:true,initialTip:{x:5,y:10,z:4},sharedLinking:{motion:{rapidRate:8000,feedRate:1000,plungeRate:300}}})
  expect(safe.report.reroutedHitMaterial).toBe(1)
  expect(safe.moves.some(m=>m.z>10&&m.z<15)).toBe(true)
})
it('checks a feed arc along the arc, including stock outside its endpoint chord',()=>{
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:20,maxY:20,maxZ:10},.1)
  stock.top.fill(0)
  for(let j=0;j<stock.ny;j++)for(let i=0;i<stock.nx;i++)if(Math.hypot(stock.centerX(i)-10,stock.centerY(j)-5)<1)stock.top[j*stock.nx+i]=10
  const safe=enforceTraverseSafety([{t:'arc',x:15,y:10,z:4,i:5,j:0,cw:false,role:'link'}],{stock,cutter:{kind:'flat',diameter:1},clearanceZ:15,materialTopZ:10,stockProven:true,initialTip:{x:5,y:10,z:4},sharedLinking:{motion:{rapidRate:8000,feedRate:1000,plungeRate:300}}})
  expect(safe.report.reroutedHitMaterial).toBe(1)
})
