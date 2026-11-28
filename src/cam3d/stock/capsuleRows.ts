/** Conservative X interval of a swept disc at one grid row. Clipping the
 * segment to the row's radius band avoids a long diagonal's empty bounding
 * box corners. The existing exact distance test remains the certificate.
 */
export function capsuleRowBounds(ax:number,ay:number,bx:number,by:number,r:number,y:number): [number,number] {
  const guard=16*Number.EPSILON*(Math.abs(ax)+Math.abs(ay)+Math.abs(bx)+Math.abs(by)+r+1)
  const radius=r+guard,dy=by-ay
  // A point sweep is a disc: its bounding-square corners cannot be read by
  // the exact distance test. Pad before the square root and keep the ordinary
  // full interval on overflow; clipping only removes provably distant columns.
  if(ax===bx && ay===by && Number.isFinite(radius*radius)) {
    const off=y-ay,remaining=radius*radius-off*off
    if(remaining<0)return [Infinity,-Infinity]
    const reach=Math.sqrt(Math.max(0,remaining))+guard
    if(Number.isFinite(reach))return [ax-reach,ax+reach]
  }
  if(dy===0)return [Math.min(ax,bx)-radius,Math.max(ax,bx)+radius]
  const a=(y-radius-ay)/dy,b=(y+radius-ay)/dy
  const lo=Math.max(0,Math.min(a,b)),hi=Math.min(1,Math.max(a,b))
  if(lo>hi)return [Infinity,-Infinity]
  const x0=ax+(bx-ax)*lo,x1=ax+(bx-ax)*hi
  return [Math.min(x0,x1)-radius,Math.max(x0,x1)+radius]
}
