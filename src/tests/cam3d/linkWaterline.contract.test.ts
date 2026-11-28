import { describe, expect, it } from 'vitest'
import { linkWaterlinePasses } from '../../cam3d/strategies/waterline/link'
import type { WaterlinePass } from '../../cam3d/strategies/waterline/loops'
import { ZDexelField, maxTraverseIntrusion, removeSweep } from '../../cam3d/stock'
import { isStockCuttingRole } from '../../lib/heights/moveRoles'

const box={minX:0,minY:0,minZ:0,maxX:25,maxY:20,maxZ:10}
const cutter={kind:'ball' as const,diameter:4}
const pass=(x:number,z:number,level:number):WaterlinePass=>({
  xy:new Float64Array([x,5,x+8,5,x+8,13,x,13]),z,level,closed:true,materialInside:true,region:0,
})
const heights={clearanceZ:15,retractZ:13,feedZ:11,materialTopZ:10}
const linking={proofResolutionMm:0.05,stockBounds:box,motion:{rapidRate:6000,feedRate:800,plungeRate:200,floorHopMm:0.3}}

describe('Waterline common link contract',()=>{
  it.each([0.1,0.05])('never cuts stock or loses the 1 mm side gap, resolution %s',resolution=>{
    const moves=linkWaterlinePasses([pass(4,8,0),pass(4.5,8,0),pass(4.5,6,1)],heights,
      {stepdown:2,cutterRadiusMm:2,cutter,linking})
    const field=ZDexelField.fromBox(box,resolution)
    let travel=0
    for(let i=1;i<moves.length;i++) {
      const a=moves[i-1],b=moves[i],seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
      if(b.role==='stepover') throw new Error('an unproved distance chord escaped the contract')
      if(b.t==='rapid'||b.role==='link') {
        travel++
        if(!(a.x===b.x&&a.y===b.y&&b.z>=a.z)) {
          const lateral=a.x!==b.x||a.y!==b.y
          const envelope=lateral?{kind:'flat' as const,diameter:6-2*field.cell*Math.SQRT1_2}
            :{...cutter,diameter:4-2*field.cell*Math.SQRT1_2}
          expect(maxTraverseIntrusion(field,seg,envelope).intrusionMm).toBeLessThanOrEqual(0.05)
        }
      }
      if(b.role&&isStockCuttingRole(b.role)) removeSweep(field,seg,cutter)
    }
    expect(travel).toBeGreaterThan(0)
    expect(moves.some(m=>m.role==='cut')).toBe(true)
  })
  it('requires proof even for a sub-stepdown connection when stock is unknown',()=>{
    const moves=linkWaterlinePasses([pass(4,8,0),pass(4.5,8,0)],heights,{stepdown:2,cutterRadiusMm:2})
    expect(moves.some(m=>m.role==='stepover'||m.role==='link')).toBe(false)
    const cuts=moves.filter(m=>m.role==='cut')
    expect(cuts.length).toBeGreaterThan(6)
  })
})
