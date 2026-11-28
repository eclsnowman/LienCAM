import {it,expect} from 'vitest'
import {horizontalSweepCoversRectangle as covers} from '../../cam3d/stock/horizontalCoverage'

it('only certifies rectangles whose every scalar projection sample is inside',()=>{
 let accepted=0
 for(const scale of [1e-6,.01,1,100,1e6])for(const offset of [0,-10000,10000])for(let k=0;k<30;k++) {
  const angle=k*.39,dx=2*scale*Math.cos(angle),dy=2*scale*Math.sin(angle)
  const move={x0:offset-dx,y0:offset-dy,z0:0,x1:offset+dx,y1:offset+dy,z1:0}
  const radius=scale*(k%3===0?.07:1.1),lo=offset-scale*.1,hi=offset+scale*.1
  if(!covers(move,radius,lo,hi,lo,hi))continue
  accepted++
  const ax=move.x1-move.x0,ay=move.y1-move.y0,inv=1/(ax*ax+ay*ay)
  for(let j=0;j<=20;j++)for(let i=0;i<=20;i++) {
   const wx=lo+(hi-lo)*i/20-move.x0,wy=lo+(hi-lo)*j/20-move.y0
   let t=(wx*ax+wy*ay)*inv;t=t<0?0:t>1?1:t
   const ex=wx-t*ax,ey=wy-t*ay
   expect(ex*ex+ey*ey).toBeLessThanOrEqual(radius*radius)
  }
 }
 expect(accepted).toBeGreaterThan(100)
})

it('fails closed on partial coverage, nonfinite and unstable projection inputs',()=>{
 const move={x0:-1,y0:0,z0:0,x1:1,y1:0,z1:0}
 expect(covers(move,1,-.1,.1,-.1,.1)).toBe(true)
 expect(covers(move,1,-1.1,1.1,-1,1)).toBe(false)
 expect(covers(move,1,NaN,1,0,1)).toBe(false)
 expect(covers({...move,x1:Infinity},1,0,1,0,1)).toBe(false)
 expect(covers({...move,x0:0,x1:1e-160},1,-.1,.1,-.1,.1)).toBe(false)
 const point={...move,x0:0,x1:0}
 expect(covers(point,1,-.1,.1,-.1,.1)).toBe(true)
 expect(covers(point,1,-1,1,-1,1)).toBe(false)
})
