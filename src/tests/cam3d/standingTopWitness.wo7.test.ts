// WO-7: the link contract's raw-stock check answers with the first witness and
// the replay's top tiles. It must give the former full highest-top scan's
// answer for every field, move, threshold and tile state.
import {it,expect} from 'vitest'
import {ZDexelField} from '../../cam3d/stock/zdexel'
import {TraverseTopTiles} from '../../cam3d/stock/traverseTopTiles'
import {hasStandingTopAtOrAbove,maxTraverseIntrusionBelowCeiling} from '../../cam3d/stock/traverseClearance'

const formerScan=(f:ZDexelField,move:{x0:number;y0:number;x1:number;y1:number},diameter:number,threshold:number)=>{
  const z=(Number.isFinite(threshold) ? threshold : 0)-1
  const hit=maxTraverseIntrusionBelowCeiling(f,{...move,z0:z,z1:z},{kind:'flat',diameter},NaN)
  return Number.isFinite(hit.materialTopZ) && !(hit.materialTopZ<threshold)
}

it('matches the full highest-top scan for random fields, moves, thresholds and tile states',()=>{
  let seed=7
  const rand=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648}
  for(const offset of [0,-250,1e5]) {
    const f=ZDexelField.fromBox({minX:offset,minY:offset,minZ:-6,maxX:offset+6.4,maxY:offset+4.8,maxZ:3},.05)
    const original=Math.fround(3)
    for(let i=0;i<f.top.length;i++) {
      const r=rand()
      f.top[i]=r<.08 ? f.bottom[i] : r<.6 ? Math.fround(original-rand()*.5) : original
    }
    const fresh=new TraverseTopTiles(f)
    const measured=new TraverseTopTiles(f);measured.update(0,f.nx-1,0,f.ny-1)
    const partial=new TraverseTopTiles(f);partial.update(0,Math.floor(f.nx/2),0,f.ny-1)
    for(let n=0;n<400;n++) {
      const move={x0:offset-1+rand()*8.4,y0:offset-1+rand()*6.8,x1:offset-1+rand()*8.4,y1:offset-1+rand()*6.8}
      if(n%9===0){move.x1=move.x0;move.y1=move.y0}
      if(n%11===0)move.y1=move.y0
      if(n%13===0)move.x1=move.x0
      const diameter=[.3,1,2.5,6][n%4]
      for(const threshold of [original,Math.fround(original-.25),-Infinity,original+1]) {
        const expected=formerScan(f,move,diameter,threshold)
        for(const tiles of [undefined,fresh,measured,partial])
          expect(hasStandingTopAtOrAbove(f,move,diameter,threshold,tiles)).toBe(expected)
      }
    }
  }
})

