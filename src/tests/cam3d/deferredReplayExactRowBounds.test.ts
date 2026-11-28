// Stock replay speed (tray Waterline): every sweep keeps the replay window's row bounds EXACT, so the
// replay reads the window maximum from them instead of rescanning the window. Stored tops never change.
import {describe,it,expect} from 'vitest'
import {ZDexelField,removeSweep} from '../../cam3d/stock'
import {DeferredStockReplay} from '../../cam3d/stock/deferredReplay'
import type {CutterSpec} from '../../cam3d/kernel/types'
import type {LinearMove} from '../../cam3d/stock/removeSweep'

const box={minX:-5,minY:-5,minZ:-3,maxX:25,maxY:10,maxZ:12}
const rowMaxima=(field:ZDexelField,i0:number,i1:number,j0:number,j1:number)=>{
  const out=new Float64Array(j1-j0+1)
  for(let j=j0;j<=j1;j++){let m=-Infinity;for(let i=i0;i<=i1;i++)m=Math.max(m,field.top[j*field.nx+i]);out[j-j0]=m}
  return out
}
// Horizontal passes, ramps, a plunge and a diagonal, in both ramp models.
const moves:LinearMove[]=[
  {x0:-2,y0:0,z0:8,x1:22,y1:0,z1:8},{x0:22,y0:0,z0:8,x1:22,y1:3,z1:6},{x0:22,y0:3,z0:6,x1:0,y1:3,z1:6},
  {x0:0,y0:3,z0:6,x1:6,y1:5,z1:2},{x0:6,y0:5,z0:2,x1:6,y1:5,z1:0.5},{x0:6,y0:5,z0:0.5,x1:18,y1:1,z1:0.5},
  {x0:3,y0:-2,z0:9,x1:12,y1:7,z1:4},{x0:-2,y0:2,z0:7.5,x1:12,y1:2,z1:5},
]
const cutters:CutterSpec[]=[{kind:'flat',diameter:3},{kind:'ball',diameter:3},{kind:'bull',diameter:4,cornerRadius:0.5}]

describe('stock replay: exact row bounds',()=>{
  for(const rampMode of ['sampled','analytic'] as const) for(const cutter of cutters) {
    it(`${cutter.kind} ${rampMode}: each sweep leaves every window row bound equal to the stored row maximum`,()=>{
      const field=ZDexelField.fromBox(box,0.1)
      const i0=60,i1=100,j0=50,j1=90
      const window={i0,i1,j0,j1,rowMaxima:rowMaxima(field,i0,i1,j0,j1)}
      for(const move of moves) {
        removeSweep(field,move,cutter,rampMode,false,window,false,true)
        expect([...window.rowMaxima]).toEqual([...rowMaxima(field,i0,i1,j0,j1)])
      }
    })
    it(`${cutter.kind} ${rampMode}: the deferred replay stores the same tops as the eager sweeps`,()=>{
      const eager=ZDexelField.fromBox(box,0.05),field=ZDexelField.fromBox(box,0.05),lazy=new DeferredStockReplay(field,rampMode)
      for(const move of moves){removeSweep(eager,move,cutter,rampMode);lazy.remove(move,cutter)}
      // Query a few places first (partial tiles), then the whole field.
      lazy.query({x0:5,y0:4,z0:10,x1:7,y1:4,z1:10},cutter)
      lazy.query({x0:20,y0:1,z0:10,x1:20,y1:1,z1:10},cutter)
      lazy.flush()
      expect(Buffer.from(field.top.buffer).equals(Buffer.from(eager.top.buffer))).toBe(true)
    })
  }
})
