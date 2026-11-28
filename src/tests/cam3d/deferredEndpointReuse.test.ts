import {it,expect,vi} from 'vitest'
import {ZDexelField,removeSweep,type LinearMove} from '../../cam3d/stock'
import {DeferredStockReplay} from '../../cam3d/stock/deferredReplay'

it('reuses only an already-emitted following horizontal endpoint, keeping exact field bytes',()=>{
  const make=()=>ZDexelField.fromBox({minX:-3,minY:-3,minZ:-2,maxX:7,maxY:3,maxZ:4},.05)
  const cutter={kind:'ball' as const,diameter:4}
  const history:LinearMove[]=Array.from({length:24},(_,i)=>({x0:i*.125,y0:0,z0:.25,x1:(i+1)*.125,y1:0,z1:.25}))
  const eager=make(),field=make(),deferred=new DeferredStockReplay(field)
  const spy=vi.spyOn(Math,'sqrt')
  try {
    for(const move of [...history].reverse())removeSweep(eager,move,cutter,'analytic')
    const full=spy.mock.calls.length;spy.mockClear()
    for(const move of history)deferred.remove(move,cutter)
    deferred.flush()
    expect(Buffer.from(field.top.buffer).equals(Buffer.from(eager.top.buffer))).toBe(true)
    expect(spy.mock.calls.length).toBeLessThan(full)
  } finally {spy.mockRestore()}
})

it('keeps curved chains and mixed heights/cutters equal to full reverse replay',()=>{
  const make=()=>ZDexelField.fromBox({minX:-4,minY:-4,minZ:-2,maxX:4,maxY:4,maxZ:4},.05)
  const history:Array<{move:LinearMove;cutter:{kind:'flat'|'ball';diameter:number}}>=[]
  for(const z of [.75,.25])for(let i=0;i<40;i++) {
    const a=i*Math.PI/20,b=(i+1)*Math.PI/20
    history.push({move:{x0:2*Math.cos(a),y0:2*Math.sin(a),z0:z,x1:2*Math.cos(b),y1:2*Math.sin(b),z1:z},
      cutter:{kind:i<20?'ball':'flat',diameter:i<30?2:3}})
  }
  const eager=make(),field=make(),deferred=new DeferredStockReplay(field)
  for(const h of [...history].reverse())removeSweep(eager,h.move,h.cutter,'analytic')
  for(const h of history)deferred.remove(h.move,h.cutter)
  deferred.flush()
  expect(Buffer.from(field.top.buffer).equals(Buffer.from(eager.top.buffer))).toBe(true)
})
