// Exact finite V-bit envelope, including the tip flat, for a linear tip move.
// This uses the production dexel field. No cylindrical removal approximation.
import type { CutterSpec } from '../kernel/types'
import type { ZDexelField } from './zdexel'
import type { LinearMove } from './removeSweep'
import { nativeConeSweep } from './coneWasm'

type VBit = Extract<CutterSpec, {kind: 'vbit'}>

export function vbitSweep(field: ZDexelField, move: LinearMove, cutter: VBit, remove = false, maximumTopZ?: number): {
  intrusionMm: number; materialTopZ: number
} {
  const fullRadius = cutter.diameter / 2, tip = (cutter.tipDiameter ?? 0) / 2
  const tan = Math.tan(cutter.angleFromAxisDeg * Math.PI / 180)
  if (![...Object.values(move), fullRadius, tip, tan].every(Number.isFinite) || !(fullRadius > 0) || tip < 0 || tip >= fullRadius || !(tan > 0) || cutter.angleFromAxisDeg >= 90) {
    throw new Error('V-bit sweep requires finite motion and a valid exact cutter profile')
  }
  const native = nativeConeSweep(field, move, fullRadius, tip, tan, maximumTopZ, remove)
  if (native) return native
  if(maximumTopZ!==undefined&&Math.min(move.z0,move.z1)>=maximumTopZ)return {intrusionMm:0,materialTopZ:maximumTopZ}
  // A cone cannot meet stock farther out than its radius at the highest
  // possible material top. The caller's immutable upper bound is optional;
  // omitting it inspects the entire finite profile.
  const R=maximumTopZ===undefined ? fullRadius : Math.min(fullRadius,tip+Math.max(0,maximumTopZ-Math.min(move.z0,move.z1))*tan)
  const dx = move.x1-move.x0, dy = move.y1-move.y0, dz = move.z1-move.z0
  const L = Math.hypot(dx,dy), ux = L ? dx/L : 0, uy = L ? dy/L : 0
  const q = L ? dz/L : 0
  const i0 = Math.max(0,Math.floor((Math.min(move.x0,move.x1)-R-field.originX)/field.cell-0.5))
  const i1 = Math.min(field.nx-1,Math.ceil((Math.max(move.x0,move.x1)+R-field.originX)/field.cell-0.5))
  const j0 = Math.max(0,Math.floor((Math.min(move.y0,move.y1)-R-field.originY)/field.cell-0.5))
  const j1 = Math.min(field.ny-1,Math.ceil((Math.max(move.y0,move.y1)+R-field.originY)/field.cell-0.5))
  const lowestTip=Math.min(move.z0,move.z1)
  let intrusionMm = -Infinity, materialTopZ = -Infinity
  for(let j=j0;j<=j1;j++) for(let i=i0;i<=i1;i++) {
    const k=j*field.nx+i, top=field.top[k]
    if(top<=field.bottom[k]||top<=lowestTip) continue
    const x=field.originX+(i+0.5)*field.cell-move.x0, y=field.originY+(j+0.5)*field.cell-move.y0
    let envelope: number
    if(!L) {
      const r=Math.hypot(x,y)
      if(r>R) continue
      envelope=Math.min(move.z0,move.z1)+Math.max(0,r-tip)/tan
    } else if(dz===0) {
      // Horizontal cone sweeps have a closed-form minimum at the nearest
      // point on the segment. Most engraving samples are on a flat floor;
      // do not solve the general sloping-cone problem for every column.
      const t=Math.max(0,Math.min(L,x*ux+y*uy))
      const r=Math.hypot(x-t*ux,y-t*uy)
      if(r>R)continue
      envelope=move.z0+Math.max(0,r-tip)/tan
    } else {
      const s=x*ux+y*uy, h=Math.abs(x*uy-y*ux)
      if(h>R) continue
      const reach=Math.sqrt(Math.max(0,R*R-h*h))
      const lo=Math.max(0,s-reach), hi=Math.min(L,s+reach)
      if(lo>hi) continue
      const at=(t:number)=>move.z0+q*t+Math.max(0,Math.hypot(t-s,h)-tip)/tan
      envelope=Math.min(at(lo),at(hi))
      // Convex cone envelope: endpoints, cone's stationary point and both
      // tip-flat corners are the complete set of possible minima.
      const slope=q*tan
      if(Math.abs(slope)<1) {
        const t=s-slope*h/Math.sqrt(1-slope*slope)
        if(t>=lo&&t<=hi) envelope=Math.min(envelope,at(t))
      }
      if(h<=tip) {
        const half=Math.sqrt(Math.max(0,tip*tip-h*h))
        for(const t of [s-half,s+half]) if(t>=lo&&t<=hi) envelope=Math.min(envelope,at(t))
      }
    }
    if(top-envelope>intrusionMm) {intrusionMm=top-envelope;materialTopZ=top}
    if(remove&&envelope<top) field.top[k]=Math.max(field.bottom[k],envelope)
  }
  return {intrusionMm,materialTopZ}
}
