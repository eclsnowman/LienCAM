import {describe,it,expect} from 'vitest'
import {ZDexelField} from '../../cam3d/stock/zdexel'
import {isTraverseClear,maxTraverseIntrusion,maxTraverseIntrusionBelowCeiling} from '../../cam3d/stock/traverseClearance'
import {DeferredStockReplay} from '../../cam3d/stock/deferredReplay'
import type {CutterSpec} from '../../cam3d/kernel/types'

const flat:CutterSpec={kind:'flat',diameter:8}
const move={x0:.5,y0:.5,z0:0,x1:3.5,y1:.5,z1:0}
function field(tops:number[]) {
  return ZDexelField.fromColumnTops({originX:0,originY:0,nx:tops.length,ny:1,cell:1},tops,-10)
}
function equal(f:ZDexelField,m=move,c:CutterSpec=flat,cap=f.coverageMaxTopZ!,ignore?:Parameters<typeof maxTraverseIntrusion>[3]) {
  const full=maxTraverseIntrusion(f,m,c,ignore),fast=maxTraverseIntrusionBelowCeiling(f,m,c,cap,ignore)
  const {columnsTested:count,...actual}=fast,{columnsTested:all,...expected}=full
  expect(actual).toEqual(expected);expect(count).toBeLessThanOrEqual(all)
  return {fast,full}
}
describe('lowering-only flat stock maximum certificate',()=>{
  it('stops at an exact ceiling but retains the original first tied witness',()=>{
    const f=field([1,2,2,0]),a=equal(f)
    expect(a.fast.columnsTested).toBeLessThan(a.full.columnsTested)
    const tied=equal(f,{...move,z0:-(2**54),z1:-(2**54)})
    expect(tied.fast.materialTopZ).toBe(1)
  })
  it('falls through for removed, outside, empty or ignored ceiling columns',()=>{
    const f=field([1,2,0,2]);f.top[1]=f.bottom[1];f.top[3]=0
    equal(f);equal(f,{...move,x1:.5},{kind:'flat',diameter:.1})
    const g=field([1,2,0,2])
    equal(g,move,flat,2,(_x,_y,top)=>top===2)
    equal(field([-10,-10,-10,-10]))
  })
  it('preserves horizontal, vertical, varying Z and signed zero results',()=>{
    for(const z of [-4,-0,0,2,8])for(const z1 of [z,z+1]) {
      equal(field([0,2,1,2]),{...move,z0:z,z1})
      equal(field([0,2,1,2]),{...move,x1:.5,z0:z,z1})
    }
  })
  it('narrows raw constructor maxima to stored Float32, with nonfinite fallback',()=>{
    for(const tops of [[1.00000007,1.00000008,0],[1.00000001,1.00000002,0],[-9.99999999,-9.99999998,-10]])equal(field(tops))
    for(const cap of [NaN,Infinity,-Infinity]) {
      const f=field([1,2,0,2]);expect(equal(f,move,flat,cap).fast).toEqual(maxTraverseIntrusion(f,move,flat))
    }
    const f=ZDexelField.fromBox({minX:0,minY:0,minZ:-10,maxX:4,maxY:1,maxZ:1.00000007},1)
    equal(f,move,flat,f.top[0])
  })
  it('does not apply a top-only stop to ball profiles',()=>{
    const f=field([2,1.9,1.8,2]),ball:CutterSpec={kind:'ball',diameter:8}
    expect(equal(f,move,ball).fast).toEqual(maxTraverseIntrusion(f,move,ball))
  })
  it('materializes deferred removal before using the construction certificate',()=>{
    const f=field([2,2,2,2]),lazy=new DeferredStockReplay(f)
    lazy.remove({...move,z0:0,z1:0},flat);lazy.query(move,flat)
    expect(equal(f).fast.intrusionMm).toBe(0)
  })
  it('requires the caller to certify an actual field-wide upper bound',()=>{
    const f=field([1,2,3,4])
    // Deliberately invalid certificate documents why this is an internal port.
    expect(maxTraverseIntrusionBelowCeiling(f,move,flat,1).intrusionMm).not.toBe(maxTraverseIntrusion(f,move,flat).intrusionMm)
  })
})

it('Boolean axial rejection matches the untouched full scan over both profiles and varied tolerances',()=>{
  for(let seed=0;seed<150;seed++) {
    const f=field(Array.from({length:12},(_,i)=>Math.fround(5*Math.sin(i*3.17+seed))))
    for(const c of [flat,{kind:'ball',diameter:8} as CutterSpec])for(const tolerance of [-1,0,.001,1]) {
      const m={x0:seed%4-.5,y0:-.1,z0:seed%7-3,x1:seed%11+.5,y1:.8,z1:seed%5-2}
      for(const ignore of [undefined,((x:number,_y:number,top:number)=>x>3&&top>1)])
        expect(isTraverseClear(f,m,c,tolerance,ignore)).toBe(maxTraverseIntrusion(f,m,c,ignore).intrusionMm<=tolerance)
    }
  }
})
