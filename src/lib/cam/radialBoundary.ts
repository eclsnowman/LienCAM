/** Strict old hypot comparison at boundaries and extreme scales. Well-separated
 * squared values avoid the expensive norm without changing contact policy. */
export function strictlyInsideRadius(dx:number,dy:number,radius:number):boolean {
  if(Math.abs(dx)>=radius || Math.abs(dy)>=radius)return false
  const distance2=dx*dx+dy*dy,radius2=radius*radius
  // Avoid relative-error reasoning on subnormal squared values. Overflow makes
  // the interval ambiguous as well, and consequently reaches the old fallback.
  if(distance2>=1e-300 && radius2>=1e-300) {
    const error=32*Number.EPSILON*(distance2+radius2)
    if(distance2<radius2-error)return true
    if(distance2>radius2+error)return false
  }
  return radius>Math.hypot(dx,dy)
}

/** The original radial band comparison with one cheap norm per column. The
 * caller uses sqrt only for finite normal squared magnitudes. Its roundoff
 * interval selects the old hypot oracle at every nearby band boundary. */
export function radiusAtMostDistance(radius:number,distance:number,error:number,dx:number,dy:number):boolean {
  if(error>0 && Math.abs(radius-distance)<=error)return radius<=Math.hypot(dx,dy)
  return radius<=distance
}
