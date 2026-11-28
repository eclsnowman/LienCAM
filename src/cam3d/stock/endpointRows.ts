// Same floating-point projection and operation order as sweepHorizontal.
function projection(i:number,origin:number,cell:number,ax:number,abx:number,rowDot:number,inverse:number):number {
  const cx=origin+(i+.5)*cell,wx=cx-ax
  return (wx*abx+rowDot)*inverse
}

/** Boundary of t>=1 in one row. Positive/zero X keeps indices BEFORE the
 * boundary; negative X keeps indices AT/AFTER it. null retains the old scan.
 * With finite arithmetic this predicate is monotone, including rounded
 * plateaus. Search its exact original expression, not a rearranged plane.
 */
export function endpointRowBoundary(lo:number,hi:number,origin:number,cell:number,ax:number,abx:number,wy:number,aby:number,inverse:number):number|null {
  if(lo>hi || !(cell>0) || !Number.isFinite(cell) || !(inverse>0) || !Number.isFinite(inverse) || !Number.isFinite(abx))return null
  const rowDot=wy*aby
  const first=projection(lo,origin,cell,ax,abx,rowDot,inverse),last=projection(hi,origin,cell,ax,abx,rowDot,inverse)
  if(!Number.isFinite(first) || !Number.isFinite(last))return null
  if(abx>=0) {
    if(first>=1)return lo
    if(last<1)return hi+1
    while(lo<hi) {
      const mid=lo+Math.floor((hi-lo)/2)
      if(projection(mid,origin,cell,ax,abx,rowDot,inverse)>=1)hi=mid
      else lo=mid+1
    }
  } else {
    if(first<1)return lo
    if(last>=1)return hi+1
    while(lo<hi) {
      const mid=lo+Math.floor((hi-lo)/2)
      if(projection(mid,origin,cell,ax,abx,rowDot,inverse)<1)hi=mid
      else lo=mid+1
    }
  }
  return lo
}
