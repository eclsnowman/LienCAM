// Measurement only: continuous flat-cutter stock history for the quality bench.
import { sinCosInto } from '../math/deterministicMath'
import type { CutterSpec } from '../../cam3d/kernel/types'
import type { LinearMove, ZDexelField } from '../../cam3d/stock'

export const ENGAGEMENT_RAYS = 180
const EPS = .05

// Consecutive samples of a straight sweep share their rim directions. Retain the
// exact trig results (same angles and arithmetic), rather than recomputing 180
// sine/cosine pairs at every sample. Only one heading is retained; no path history.
// P1-42: one argument reduction per sine/cosine pair (sinCosInto gives the same bits as Math.sin and
// Math.cos under deterministicMath); this loop is about 22 million trig calls per Generate of AC1.
let rimHeading = NaN
const rimCos = new Float64Array(ENGAGEMENT_RAYS), rimSin = new Float64Array(ENGAGEMENT_RAYS)
const rimOffset = Float64Array.from({ length: ENGAGEMENT_RAYS }, (_, k) => (k + .5) * Math.PI / ENGAGEMENT_RAYS)
function rimDirections(heading: number): void {
  if (heading === rimHeading) return
  const base = heading - Math.PI / 2
  for (let k = 0; k < ENGAGEMENT_RAYS; k++) sinCosInto(base + rimOffset[k], rimCos, rimSin, k)
  rimHeading = heading
}

/** Occupied angle on the actual leading rim, expressed as equivalent one-sided
 * radial immersion R*(1-cos(phi)). Disjoint contact is an angle-equivalent width,
 * not removed volume or a force estimate. Pure axial travel has no radial width. */
export function radialEngagement(field: ZDexelField, x: number, y: number, z: number,
  dx: number, dy: number, cutter: CutterSpec, cleared?: (x:number,y:number,z:number)=>boolean, rimOffsetMm = 0): number {
  if(cutter.kind!=='flat')throw new Error('Radial engagement requires a flat cutter profile')
  if(!Math.hypot(dx,dy))return 0
  const R=cutter.diameter/2, heading=Math.atan2(dy,dx)
  // A numerical offset breaks tangency with the preceding endpoint disc. A
  // cell-sized offset instead queries stock the physical cutter never touches.
  // rimOffsetMm: a caller reading a field the cutter itself has carved looks that far past the rim,
  // so a rim point is never answered by a column the cutter's own disc just emptied.
  const r=R*(1+1e-9)+rimOffsetMm
  rimDirections(heading)
  let occupied=0
  for(let k=0;k<ENGAGEMENT_RAYS;k++) {
    const qx=x+r*rimCos[k], qy=y+r*rimSin[k]
    const i=Math.floor((qx-field.originX)/field.cell),j=Math.floor((qy-field.originY)/field.cell)
    if(i<0||j<0||i>=field.nx||j>=field.ny)continue
    const c=j*field.nx+i
    if(field.top[c]>field.bottom[c]&&field.top[c]>z+EPS&&!cleared?.(qx,qy,z))occupied++
  }
  return R*(1-Math.cos(occupied/ENGAGEMENT_RAYS*Math.PI))
}

/** The initial dexel field supplies stock, including pre-cleared/rest columns.
 * Prior flat sweeps are continuous capsules with a linear tip Z. Ray queries use
 * those sweeps directly, avoiding the self-imprint/expanded-probe ambiguity of
 * querying a repeatedly rasterized cutter rim. Arcs use the scorecard's declared
 * chord sampling; no move.engagement value or planner clearance credit is used. */
export class FlatEngagementReplay {
  private readonly sweeps: LinearMove[]=[]
  private readonly bins=new Map<string,number[]>()
  private readonly radius: number
  private readonly binSize: number
  private readonly initial: ZDexelField
  private readonly cutter: CutterSpec
  constructor(initial: ZDexelField, cutter: CutterSpec) {
    if(cutter.kind!=='flat')throw new Error('Continuous engagement requires a flat cutter')
    if(!(cutter.diameter>0)||!Number.isFinite(cutter.diameter))throw new Error('Continuous engagement requires a finite positive diameter')
    this.radius=cutter.diameter/2
    this.binSize=cutter.diameter
    this.initial=initial
    this.cutter=cutter
  }
  private key(x:number,y:number) { return `${Math.floor(x/this.binSize)},${Math.floor(y/this.binSize)}` }
  /** Exact minimum tip height over the part of a preceding linear sweep whose
   * cutter disc contains this XY: solve A*t^2+B*t+C <= 0, then minimize Z(t). */
  private cleared=(x:number,y:number,z:number): boolean => {
    const candidates=this.bins.get(this.key(x,y))??[]
    for(let k=candidates.length-1;k>=0;k--) {
      const s=this.sweeps[candidates[k]],dz=s.z1-s.z0
      if(Math.min(s.z0,s.z1)>z+EPS)continue
      const dx=s.x1-s.x0,dy=s.y1-s.y0,ux=s.x0-x,uy=s.y0-y
      const A=dx*dx+dy*dy,C=ux*ux+uy*uy-this.radius*this.radius
      if(A===0) { if(C<=0)return true;continue }
      const B=2*(ux*dx+uy*dy),discriminant=B*B-4*A*C
      if(discriminant<0)continue
      const root=Math.sqrt(discriminant)
      const lo=Math.max(0,(-B-root)/(2*A)),hi=Math.min(1,(-B+root)/(2*A))
      if(lo<=hi&&s.z0+dz*(dz>=0?lo:hi)<=z+EPS)return true
    }
    return false
  }
  measure(x:number,y:number,z:number,dx:number,dy:number): number {
    return radialEngagement(this.initial,x,y,z,dx,dy,this.cutter,this.cleared)
  }
  remove(sweep: LinearMove): void {
    const id=this.sweeps.length
    this.sweeps.push({...sweep})
    const R=this.radius,S=this.binSize
    for(let y=Math.floor((Math.min(sweep.y0,sweep.y1)-R)/S);y<=Math.floor((Math.max(sweep.y0,sweep.y1)+R)/S);y++)
      for(let x=Math.floor((Math.min(sweep.x0,sweep.x1)-R)/S);x<=Math.floor((Math.max(sweep.x0,sweep.x1)+R)/S);x++) {
        const key=`${x},${y}`,bin=this.bins.get(key)
        if(bin)bin.push(id);else this.bins.set(key,[id])
      }
  }
}
