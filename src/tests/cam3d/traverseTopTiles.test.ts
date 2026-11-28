import {it,expect,vi} from 'vitest'
import {ZDexelField} from '../../cam3d/stock/zdexel'
import {TraverseTopTiles} from '../../cam3d/stock/traverseTopTiles'
import {DeferredStockReplay} from '../../cam3d/stock/deferredReplay'
import {isTraverseClear,maxTraverseIntrusion,maxTraverseTopZ,traverseRoofExceeds} from '../../cam3d/stock/traverseClearance'
import type {CutterSpec} from '../../cam3d/kernel/types'

it('bounds a thin diagonal Boolean query without visiting its empty rectangle corners',()=>{
  const f=ZDexelField.fromBox({minX:0,minY:0,minZ:-1,maxX:64,maxY:64,maxZ:1},.1),tiles=new TraverseTopTiles(f)
  const move={x0:1,y0:1,z0:0,x1:63,y1:63,z1:0},cutter:CutterSpec={kind:'flat',diameter:1}
  const ignore=()=>true
  const full=maxTraverseIntrusion(f,move,cutter,ignore).intrusionMm<=.001
  const hypot=vi.spyOn(Math,'hypot')
  try {
    expect(isTraverseClear(f,move,cutter,.001,ignore,tiles)).toBe(full)
    const rectangleTiles=Math.ceil(f.nx/tiles.pitch)*Math.ceil(f.ny/tiles.pitch)
    expect(hypot.mock.calls.length).toBeLessThan(rectangleTiles/2)
  } finally {hypot.mockRestore()}
  // A column just inside the diagonal's radial edge still rejects; the next
  // column outside it cannot become a false collision through the coarse band.
  f.top.fill(f.bottom[0]);f.top[307*f.nx+300]=1
  expect(isTraverseClear(f,move,cutter,.001,undefined,tiles)).toBe(false)
  expect(isTraverseClear(f,move,cutter,.001,undefined,tiles)).toBe(maxTraverseIntrusion(f,move,cutter).intrusionMm<=.001)
  f.top[307*f.nx+300]=f.bottom[0];f.top[308*f.nx+300]=1
  expect(isTraverseClear(f,move,cutter,.001,undefined,tiles)).toBe(true)
})

it('skips fine radial tests only after an independent all-column ball proof',()=>{
  const f=ZDexelField.fromBox({minX:1,minY:0,minZ:-2,maxX:2.6,maxY:1.6,maxZ:.1},.05),tiles=new TraverseTopTiles(f)
  tiles.update(0,f.nx-1,0,f.ny-1)
  const m={x0:0,y0:0,z0:0,x1:0,y1:0,z1:0},c:CutterSpec={kind:'ball',diameter:4}
  const spy=vi.spyOn(Math,'sqrt')
  try {
    expect(maxTraverseIntrusion(f,m,c).intrusionMm).toBeLessThan(0)
    const full=spy.mock.calls.length;spy.mockClear()
    expect(isTraverseClear(f,m,c,0,undefined,tiles)).toBe(true)
    expect(spy.mock.calls.length).toBeLessThan(full)
  } finally {spy.mockRestore()}
})
it('matches full fine-column results for both profiles, diagonal/vertical/ramp moves and ignored material',()=>{
  for(const offset of [0,-1000,1e6,1e8]) {
    const f=ZDexelField.fromBox({minX:offset,minY:offset,minZ:-8,maxX:offset+2.4,maxY:offset+1.6,maxZ:4},.1)
    for(let i=0;i<f.top.length;i++)f.top[i]=i%13===0 ? f.bottom[i] : 3*Math.sin(i*.17)
    const tiles=new TraverseTopTiles(f);tiles.update(0,f.nx-1,0,f.ny-1)
    for(let seed=0;seed<35;seed++)for(const c of [{kind:'flat',diameter:2},{kind:'ball',diameter:2}] as CutterSpec[]) {
      const m={x0:offset+seed%4-.5,y0:offset-.1,z0:seed%5-2,x1:offset+seed%3,y1:offset+1.5,z1:seed%7-3}
      for(const tolerance of [-.1,0,.001,.1])for(const ignore of [undefined,((x:number)=>x>offset+1)])
        expect(isTraverseClear(f,m,c,tolerance,ignore,tiles)).toBe(maxTraverseIntrusion(f,m,c,ignore).intrusionMm<=tolerance)
    }
  }
})
it('fails closed for unmeasured tiles, rim/equality neighbours and another field certificate',()=>{
  const f=ZDexelField.fromBox({minX:0,minY:0,minZ:-1,maxX:2,maxY:2,maxZ:1},.1),tiles=new TraverseTopTiles(f)
  const c:CutterSpec={kind:'ball',diameter:2}
  for(const dz of [-Number.EPSILON,0,Number.EPSILON]) {
    const m={x0:1,y0:1,z0:1+dz,x1:1,y1:1,z1:1+dz}
    expect(isTraverseClear(f,m,c,0,undefined,tiles)).toBe(maxTraverseIntrusion(f,m,c).intrusionMm<=0)
  }
  const other=ZDexelField.fromBox({minX:0,minY:0,minZ:-1,maxX:2,maxY:2,maxZ:-.5},.1),wrong=new TraverseTopTiles(other)
  wrong.update(0,other.nx-1,0,other.ny-1)
  const m={x0:1,y0:1,z0:0,x1:1,y1:1,z1:0}
  expect(isTraverseClear(f,m,c,0,undefined,wrong)).toBe(false)
})
it('refreshes maxima only after preceding deferred sweeps materialize',()=>{
  const f=ZDexelField.fromBox({minX:0,minY:0,minZ:-2,maxX:4,maxY:4,maxZ:2},.1),lazy=new DeferredStockReplay(f)
  const c:CutterSpec={kind:'ball',diameter:2}
  for(let i=0;i<12;i++) {
    const m={x0:0,y0:i*.3,z0:i*.05,x1:4,y1:i*.3,z1:i*.05}
    lazy.remove(m,c);lazy.query(m,c)
    expect(isTraverseClear(f,m,c,.001,undefined,lazy.topTiles)).toBe(maxTraverseIntrusion(f,m,c).intrusionMm<=.001)
  }
})
it('roof top and roof test: the full scan\'s material top and witness, with stale tiles, empty columns and rounding ties',()=>{
  const same=(a:number,b:number)=>Object.is(a,b) || Number.isNaN(a)&&Number.isNaN(b)
  for(const offset of [0,-1000,1e6]) {
    const f=ZDexelField.fromBox({minX:offset,minY:offset,minZ:-8,maxX:offset+6.4,maxY:offset+4.8,maxZ:4},.05),lazy=new DeferredStockReplay(f)
    for(let i=0;i<f.top.length;i++)f.top[i]=i%11===0 ? f.bottom[i] : 3*Math.sin(i*.013)+(i%7)*1e-6
    for(let k=0;k<20;k++)lazy.remove({x0:offset,y0:offset+k*.25,z0:2-k*.1,x1:offset+6.4,y1:offset+k*.25,z1:2-k*.1},{kind:'ball',diameter:1})
    for(let seed=0;seed<60;seed++) {
      // A huge tip makes distinct float32 tops subtract to the same double.
      const z=seed%3===0 ? 1e17 : 10
      const m={x0:offset+(seed*.37)%6.4,y0:offset+(seed*.53)%4.8,z0:z,x1:offset+(seed*.71)%7-.3,y1:offset+(seed*.29)%5-.2,z1:z}
      const diameter=.4+(seed%5)*.7
      lazy.query(m,{kind:'flat',diameter})
      expect(same(maxTraverseTopZ(f,m,diameter,lazy.topTiles),maxTraverseIntrusion(f,m,{kind:'flat',diameter}).materialTopZ)).toBe(true)
      const full=maxTraverseIntrusion(f,m,{kind:'flat',diameter}).materialTopZ
      for(const z of [-9,-2,0,1.5,3,4.5,full,full+1,Math.fround(full)+1-1e-9])
        expect(traverseRoofExceeds(f,m,diameter,1,z,lazy.topTiles)).toBe(Number.isFinite(full) ? full+1>z : undefined)
    }
    const away={x0:offset-50,y0:offset-50,z0:0,x1:offset-40,y1:offset-50,z1:0}
    expect(maxTraverseTopZ(f,away,1,lazy.topTiles)).toBeNaN()
    expect(traverseRoofExceeds(f,away,1,1,0,lazy.topTiles)).toBeUndefined()
  }
})
