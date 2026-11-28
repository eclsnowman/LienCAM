import {it,expect} from 'vitest'
import {ZDexelField,maxTraverseIntrusion} from '../../cam3d/stock'
import {capsuleRowBounds} from '../../cam3d/stock/capsuleRows'

it('clips a point sweep row to the disc instead of scanning the bounding-square corners',()=>{
 const x=.037,y=.041,r=3,row=y+2.9
 const [lo,hi]=capsuleRowBounds(x,y,x,y,r,row)
 const reach=Math.sqrt(r*r-(row-y)*(row-y))
 expect(lo).toBeLessThanOrEqual(x-reach)
 expect(hi).toBeGreaterThanOrEqual(x+reach)
 expect(hi-lo).toBeLessThan(2)
})

it('conservative row bounds contain every disc on diagonal sweeps, including endpoints and reversed paths',()=>{
 for(const [ax,ay,bx,by] of [[-40,-30,45,35],[45,35,-40,-30],[-40,35,45,-30],[0,0,0,30],[0,0,30,0]]) {
  for(const r of [0.5,3])for(let t=0;t<=100;t++)for(let a=0;a<64;a++) {
   const angle=2*Math.PI*a/64,x=ax+(bx-ax)*t/100+r*Math.cos(angle),y=ay+(by-ay)*t/100+r*Math.sin(angle)
   const [lo,hi]=capsuleRowBounds(ax,ay,bx,by,r,y)
   expect(x).toBeGreaterThanOrEqual(lo);expect(x).toBeLessThanOrEqual(hi)
  }
 }
})

it('matches an independent full-field capsule oracle for worst stock contacts and witness order',()=>{
 const field=ZDexelField.fromBox({minX:-8,minY:-7,minZ:-5,maxX:10,maxY:9,maxZ:3},0.1)
 for(let i=0;i<field.top.length;i++)field.top[i]=Math.sin(i*0.37)*3
 for(const [x0,y0,x1,y1] of [[-10,-9,12,11],[12,11,-10,-9],[-10,11,12,-9],[0,0,0,0],[0,0,10,0]])for(const kind of ['flat','ball'] as const) {
  const move={x0,y0,z0:0,x1,y1,z1:0},radius=1.5,dx=x1-x0,dy=y1-y0,length=Math.hypot(dx,dy)
  let worst=-Infinity,wx=NaN,wy=NaN,tested=0
  for(let j=0;j<field.ny;j++)for(let i=0;i<field.nx;i++) {
   const x=field.originX+(i+0.5)*field.cell,y=field.originY+(j+0.5)*field.cell
   const along=length?Math.max(0,Math.min(length,((x-x0)*dx+(y-y0)*dy)/length)):0
   const d=Math.hypot(x-(x0+(length?along*dx/length:0)),y-(y0+(length?along*dy/length:0)))
   if(d>radius)continue
   tested++
   const hit=field.top[j*field.nx+i]-(kind==='ball'?radius-Math.sqrt(Math.max(0,radius*radius-d*d)):0)
   if(hit>worst){worst=hit;wx=x;wy=y}
  }
  const hit=maxTraverseIntrusion(field,move,{kind,diameter:2*radius})
  expect(hit.intrusionMm).toBeCloseTo(worst,10);expect(hit.x).toBe(wx);expect(hit.y).toBe(wy)
  // The independent hypot oracle may classify an exact floating rim differently.
  expect(Math.abs(hit.columnsTested-tested)).toBeLessThanOrEqual(2)
 }
})
