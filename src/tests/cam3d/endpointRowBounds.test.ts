import {it,expect} from 'vitest'
import {endpointRowBoundary} from '../../cam3d/stock/endpointRows'
import {ZDexelField,removeSweep} from '../../cam3d/stock'

it('does not read columns in an already-cleared endpoint region',()=>{
  const field=ZDexelField.fromBox({minX:-3,minY:-3,minZ:-2,maxX:3,maxY:3,maxZ:0},.05)
  const original=field.top
  let reads=0
  const counted=new Proxy(original,{get(target,key){
    if(typeof key==='string' && /^\d+$/.test(key))reads++
    const value=Reflect.get(target,key,target)
    return typeof value==='function' ? value.bind(target) : value
  },set(target,key,value){return Reflect.set(target,key,value,target)}})
  Object.defineProperty(field,'top',{value:counted})
  const move={x0:-1,y0:0,z0:1,x1:0,y1:0,z1:1},r=2
  const lo=(v:number,o:number)=>Math.max(0,Math.floor((v-o)/field.cell-.5))
  const hi=(v:number,o:number,n:number)=>Math.min(n-1,Math.ceil((v-o)/field.cell-.5))
  const rectangle=(hi(2,field.originX,field.nx)-lo(-3,field.originX)+1)*
    (hi(2,field.originY,field.ny)-lo(-2,field.originY)+1)
  expect(removeSweep(field,move,{kind:'ball',diameter:2*r},'analytic',false,undefined,true)).toEqual({removedVolumeMm3:0,columnsChanged:0})
  expect(reads).toBeLessThan(rectangle)
})

it('retains exactly the old predicate survivors for signs, axes, tiny/large scales and rounded plateaus',()=>{
  for(const origin of [-1e6,0,1e6])for(const cell of [Number.EPSILON,.05,.125,1e4])
    for(const abx of [-1e6,-1,-.125,-1e-300,0,1e-300,.125,1,1e6])for(const aby of [0,.125,-2])for(const wy of [-1,.5,2]) {
      const ax=origin+cell*16, inverse=1/(abx*abx+aby*aby),lo=3,hi=35
      const boundary=endpointRowBoundary(lo,hi,origin,cell,ax,abx,wy,aby,inverse)
      const first=boundary===null || abx>=0 ? lo : boundary,last=boundary===null || abx<0 ? hi : boundary-1
      const predicate=(i:number)=>((((origin+(i+.5)*cell)-ax)*abx+wy*aby)*inverse)>=1
      const indices=Array.from({length:hi-lo+1},(_,i)=>i+lo)
      expect(indices.filter(i=>i>=first&&i<=last&&!predicate(i))).toEqual(indices.filter(i=>!predicate(i)))
    }
})
it('keeps exact t==1 and its neighbouring floating values, and falls back on nonfinite projections',()=>{
  for(const sign of [-1,1])for(const delta of [-Number.EPSILON,0,Number.EPSILON]) {
    const origin=delta-.5,abx=sign,inverse=1,lo=0,hi=4
    const boundary=endpointRowBoundary(lo,hi,origin,1,0,abx,0,0,inverse)
    const first=abx<0?boundary!:lo,last=abx<0?hi:boundary!-1
    for(let i=lo;i<=hi;i++)expect(i>=first&&i<=last).toBe(!(((origin+(i+.5))*abx)>=1))
  }
  expect(endpointRowBoundary(0,10,0,1,0,Infinity,0,1,1)).toBeNull()
  expect(endpointRowBoundary(0,10,0,1,0,1,0,1,Infinity)).toBeNull()
  expect(endpointRowBoundary(0,10,1e308,1e308,-1e308,1,0,1,1)).toBeNull()
})
