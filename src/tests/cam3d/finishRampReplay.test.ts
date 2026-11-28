import {describe,it,expect} from 'vitest'
import {ZDexelField,removeSweep} from '../../cam3d/stock'

describe('analytic finish ramp stock replay',()=>{
 it.each(['flat','ball'] as const)('holds the known %s linear-sweep envelope',kind=>{
  const field=ZDexelField.fromBox({minX:-0.5,minY:-0.5,minZ:-2,maxX:4.5,maxY:0.5,maxZ:10},1)
  removeSweep(field,{x0:0,y0:0,z0:2,x1:4,y1:0,z1:6},{kind,diameter:2},'analytic')
  expect(field.top[2]).toBeCloseTo(kind==='flat'?3:5-Math.SQRT2,5)
 })
 it.each(['flat','ball'] as const)('matches a dense independent disc-sampling control for %s ramps',kind=>{
  const box={minX:-2,minY:-2,minZ:-2,maxX:6,maxY:5,maxZ:10},cutter={kind,diameter:2}
  for(const end of [{x:4,y:0,z:6},{x:4,y:3,z:-1},{x:0.1,y:0.2,z:7}]) {
   const field=ZDexelField.fromBox(box,0.2),sampled=ZDexelField.fromBox(box,0.2)
   const move={x0:0,y0:0,z0:2,x1:end.x,y1:end.y,z1:end.z}
   removeSweep(field,move,cutter,'analytic')
   for(let i=0;i<=4000;i++) {
    const t=i/4000,x=t*end.x,y=t*end.y,z=2+t*(end.z-2)
    removeSweep(sampled,{x0:x,y0:y,z0:z,x1:x,y1:y,z1:z},cutter)
   }
   for(let i=0;i<field.top.length;i++) {
    expect(field.top[i]).toBeLessThanOrEqual(sampled.top[i]+0.00001)
    if(sampled.top[i]<10)expect(sampled.top[i]-field.top[i]).toBeLessThan(0.02)
   }
   const reversed=ZDexelField.fromBox(box,0.2)
   removeSweep(reversed,{x0:end.x,y0:end.y,z0:end.z,x1:0,y1:0,z1:2},cutter,'analytic')
   for(let i=0;i<field.top.length;i++)expect(field.top[i]).toBeCloseTo(reversed.top[i],5)
  }
 })
 it.each(['flat','ball'] as const)('keeps %s horizontal replay byte-identical when the departure pose is already cut',kind=>{
  const box={minX:-6,minY:-6,minZ:-2,maxX:6,maxY:6,maxZ:10},cutter={kind,diameter:2}
  const direct=ZDexelField.fromBox(box,0.05),fast=ZDexelField.fromBox(box,0.05)
  let a={x:3,y:0,z:2}
  for(let i=1;i<=240;i++) {
   const angle=2*Math.PI*i/240,b={x:3*Math.cos(angle),y:3*Math.sin(angle),z:2}
   const move={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
   removeSweep(direct,move,cutter)
   removeSweep(fast,move,cutter,'analytic',i>1)
   a=b
  }
  expect(fast.top).toEqual(direct.top)
 })

})
