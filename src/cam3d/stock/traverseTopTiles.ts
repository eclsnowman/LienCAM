import type {ZDexelField} from './zdexel'
import type {LinearMove} from './removeSweep'

/** Lowering-only stock metadata. Unmeasured tiles are +Infinity (never clear). */
export class TraverseTopTiles {
  readonly pitch=8
  readonly nx:number
  readonly maxima:Float32Array
  private readonly field:ZDexelField
  constructor(field:ZDexelField) {
    this.field=field
    this.nx=Math.ceil(field.nx/this.pitch)
    this.maxima=new Float32Array(this.nx*Math.ceil(field.ny/this.pitch)).fill(Infinity)
  }
  belongsTo(field:ZDexelField):boolean {return field===this.field}
  update(i0:number,i1:number,j0:number,j1:number):void {
    const {top:tops,nx,ny}=this.field,p=this.pitch
    for(let y=Math.floor(j0/p);y<=Math.floor(j1/p);y++) {
      const jEnd=Math.min(ny,(y+1)*p)
      for(let x=Math.floor(i0/p);x<=Math.floor(i1/p);x++) {
        const iEnd=Math.min(nx,(x+1)*p)
        let top=-Infinity
        for(let j=y*p;j<jEnd;j++)for(let c=j*nx+x*p,last=j*nx+iEnd;c<last;c++)top=Math.max(top,tops[c])
        this.maxima[y*this.nx+x]=top
      }
    }
  }
  /** Sufficient all-column proof only; the ordinary fine query handles doubt.
   * A tile's maximum bounds every top. Distance from its centre to the swept
   * segment minus the tile half diagonal bounds every column's radial distance.
   * Roundoff padding shrinks permission, including near the ball's steep rim.
   */
  clear(x:number,y:number,move:LinearMove,radius:number,isBall:boolean,tolerance:number):boolean {
    const top=this.maxima[y*this.nx+x]
    if(!Number.isFinite(top))return top===-Infinity
    const f=this.field,p=this.pitch
    const x0=f.originX+(x*p+.5)*f.cell,x1=f.originX+(Math.min(f.nx,(x+1)*p)-.5)*f.cell
    const y0=f.originY+(y*p+.5)*f.cell,y1=f.originY+(Math.min(f.ny,(y+1)*p)-.5)*f.cell
    const cx=(x0+x1)/2,cy=(y0+y1)/2,dx=move.x1-move.x0,dy=move.y1-move.y0
    const scale=Math.max(1,Math.abs(cx),Math.abs(cy),Math.abs(move.x0),Math.abs(move.x1),Math.abs(move.y0),Math.abs(move.y1),radius)
    if(scale>1e6)return false
    const padding=128*Number.EPSILON*scale
    const length2=dx*dx+dy*dy
    const t=length2>0 ? Math.max(0,Math.min(1,((cx-move.x0)*dx+(cy-move.y0)*dy)/length2)) : 0
    const distance=Math.hypot(cx-move.x0-t*dx,cy-move.y0-t*dy)
    const lower=Math.max(0,distance-Math.hypot(x1-x0,y1-y0)/2-padding)
    if(lower>radius)return true
    const height=isBall ? radius-Math.sqrt(Math.max(0,radius*radius-lower*lower)) : 0
    const tip=Math.min(move.z0,move.z1)
    const guard=padding+128*Number.EPSILON*(Math.abs(tip)+Math.abs(top)+radius+1)
    return top-(tip+height)<=tolerance-guard
  }
}
