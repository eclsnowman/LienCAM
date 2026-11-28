import type {LinearMove} from './removeSweep'

// Outward bounds on one rounded IEEE-754 operation. EPS*abs(value) is at
// least one ulp for normal finite values; MIN_VALUE also covers underflow.
// Widen EVERY operation, rather than applying a geometric epsilon at the rim.
const down=(value:number)=>value-Math.abs(value)*Number.EPSILON-Number.MIN_VALUE
const up=(value:number)=>value+Math.abs(value)*Number.EPSILON+Number.MIN_VALUE

/** Sufficient numerical containment in the ORIGINAL horizontal sweep.
 * All grid centres in this rectangle lie between its endpoint coordinates
 * (positive cell size, monotone multiply/add). Interval evaluation bounds the
 * original rounded projection, clamp, residual and squared-distance formula.
 * Correlation loss only rejects shortcuts. Uncertain/overflow cases fall back.
 */
export function horizontalSweepCoversRectangle(move:LinearMove,radius:number,minX:number,maxX:number,minY:number,maxY:number):boolean {
  if(![radius,minX,maxX,minY,maxY,move.x0,move.x1,move.y0,move.y1].every(Number.isFinite) ||
    !(radius>0) || minX>maxX || minY>maxY)return false
  const dx=move.x1-move.x0,dy=move.y1-move.y0
  const wx0=down(minX-move.x0),wx1=up(maxX-move.x0),wy0=down(minY-move.y0),wy1=up(maxY-move.y0)
  let ex0=wx0,ex1=wx1,ey0=wy0,ey1=wy1
  if(dx!==0 || dy!==0) {
    const inv=1/(dx*dx+dy*dy)
    if(!Number.isFinite(inv) || !(inv>0))return false
    const px0=down((dx>=0?wx0:wx1)*dx),px1=up((dx>=0?wx1:wx0)*dx)
    const py0=down((dy>=0?wy0:wy1)*dy),py1=up((dy>=0?wy1:wy0)*dy)
    const t0=Math.max(0,Math.min(1,down(down(px0+py0)*inv)))
    const t1=Math.max(0,Math.min(1,up(up(px1+py1)*inv)))
    ex0=down(wx0-up((dx>=0?t1:t0)*dx));ex1=up(wx1-down((dx>=0?t0:t1)*dx))
    ey0=down(wy0-up((dy>=0?t1:t0)*dy));ey1=up(wy1-down((dy>=0?t0:t1)*dy))
  }
  const ex=Math.max(Math.abs(ex0),Math.abs(ex1)),ey=Math.max(Math.abs(ey0),Math.abs(ey1))
  const maximum=up(up(ex*ex)+up(ey*ey)),r2=radius*radius
  return Number.isFinite(maximum) && Number.isFinite(r2) && maximum<=r2
}
