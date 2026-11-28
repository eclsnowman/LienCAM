import {describe,it,expect} from 'vitest'
import {createCutReplay} from '../../kernel/linking/cutReplay'
import {ZDexelField,removeSweep} from '../../cam3d/stock'
import type {LinearSweep} from '../../kernel/linking/runtime'

describe('batched cutting stock replay',()=>{
 it.each(['flat','ball'] as const)('preserves %s stock across corners, reversal, and changing Z',kind=>{
  const box={minX:-3,minY:-3,minZ:-2,maxX:8,maxY:6,maxZ:8},cutter={kind,diameter:2}
  const batched=ZDexelField.fromBox(box,0.05),direct=ZDexelField.fromBox(box,0.05)
  const points=[[0,0,2],[1,0,2],[2,0,2],[3,0,2],[2,0,2],[2,1,2],[2,2,2],[3,2,1],[4,2,1]]
  let queries=0
  const replay=createCutReplay(move=>{queries++;removeSweep(batched,move,cutter,'analytic')},true)
  for(let i=1;i<points.length;i++) {
   const a=points[i-1],b=points[i],move={x0:a[0],y0:a[1],z0:a[2],x1:b[0],y1:b[1],z1:b[2]}
   replay.cut(move);removeSweep(direct,move,cutter,'analytic')
  }
  replay.flush()
  expect(queries).toBe(5)
  expect(batched.top).toEqual(direct.top)
 })
 it('does not let a pending or future cut silently earn stock clearance',()=>{
  const applied:LinearSweep[]=[]
  const replay=createCutReplay(move=>applied.push(move),true)
  replay.cut({x0:0,y0:0,z0:1,x1:1,y1:0,z1:1})
  replay.cut({x0:1,y0:0,z0:1,x1:2,y1:0,z1:1})
  expect(applied).toHaveLength(0)
  replay.flush()
  expect(applied).toEqual([{x0:0,y0:0,z0:1,x1:2,y1:0,z1:1}])
  replay.cut({x0:2,y0:0,z0:1,x1:4,y1:0,z1:1})
  expect(applied).toHaveLength(1)
 })
})
