// Spec FD9/FD10: the chip a ball or cone cutter takes along one straight segment, from the
// standing stock. Shared by the quality score (measurement) and the ball-finish chip-feed pass.
import { estimateProgrammedCut } from '../../kernel/estimators/cuttingLoad'
import type { ZDexelField, LinearMove } from '../../cam3d/stock'
import type { CutterSpec } from '../../cam3d/kernel/types'

/** Spec FD9/FD10, ball and cone cutters: the chip at the highest point of the edge in contact with
 *  stock along the segment (the effective diameter at the contact depth). A ball's edge there leans by
 *  sin k = D_eff / D, so h = fz x D_eff / D: shallow contact near the tip rubs. A cone's edge leans by its
 *  angle from the axis, h = fz x cos(angle); its tip flat cuts at fz. Times the radial thinning factor at
 *  the effective diameter, from the deepest radial depth of the touching material; a descending move's
 *  tip chip counts too. Null when nothing touches. */
export function shapedChipMm(field: ZDexelField, seg: LinearMove, cutter: CutterSpec, fz: number): number|null {
  if(cutter.kind==='flat'||!(fz>0))return null
  const R=cutter.diameter/2
  const cone=cutter.kind==='vbit',tan=cone?Math.tan(cutter.angleFromAxisDeg*Math.PI/180):0,rt=cone?(cutter.tipDiameter??0)/2:0
  const cap=cone?(tan>0?(R-rt)/tan:0):R
  const edge=(d:number)=>cone?(d<=rt?0:d<=R&&tan>0?(d-rt)/tan:Infinity):d<=R?R-Math.sqrt(R*R-d*d):Infinity
  const dx=seg.x1-seg.x0,dy=seg.y1-seg.y0,xy2=dx*dx+dy*dy
  const i0=Math.max(0,Math.floor((Math.min(seg.x0,seg.x1)-R-field.originX)/field.cell)),i1=Math.min(field.nx-1,Math.floor((Math.max(seg.x0,seg.x1)+R-field.originX)/field.cell))
  const j0=Math.max(0,Math.floor((Math.min(seg.y0,seg.y1)-R-field.originY)/field.cell)),j1=Math.min(field.ny-1,Math.floor((Math.max(seg.y0,seg.y1)+R-field.originY)/field.cell))
  // Slice radius at a height above the tip; a touching column's radial depth is how far inside the
  // slice at its own material height it stands (a side step leaves the stepover there).
  const slice=(h:number)=>cone?Math.min(R,rt+h*tan):Math.sqrt(Math.max(0,R*R-(R-Math.min(h,R))**2))
  // Material on both sides of the cut line is a slot-like cut: its engagement is the touching span.
  const len=Math.sqrt(xy2)
  let ap=-1,ae=0,sMin=Infinity,sMax=-Infinity
  for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++) {
    const c=j*field.nx+i,top=field.top[c]
    if(!(top>field.bottom[c]))continue
    const x=field.centerX(i)-seg.x0,y=field.centerY(j)-seg.y0
    const t=xy2>0?Math.max(0,Math.min(1,(x*dx+y*dy)/xy2)):0
    const d=Math.hypot(x-t*dx,y-t*dy),tip=seg.z0+t*(seg.z1-seg.z0),above=top-tip
    if(!(above>edge(d)+1e-6))continue
    const h=Math.min(above,cap)
    ap=Math.max(ap,h);ae=Math.max(ae,slice(h)-d)
    const side=len>0?(x*dy-y*dx)/len:0
    sMin=Math.min(sMin,side);sMax=Math.max(sMax,side)
  }
  if(ap<0)return null
  if(len>0&&sMin<-field.cell/4&&sMax>field.cell/4)ae=Math.max(ae,sMax-sMin+field.cell)
  const lean=cone?(ap<=0||rt>=R?1:Math.cos(cutter.angleFromAxisDeg*Math.PI/180)):Math.min(1,slice(ap)/R)
  const effective=2*slice(ap)
  // The feed per tooth splits into a sideways part, cut by the edge at the effective diameter, and a
  // descending part, cut by the tip (a ball's tip and a cone's tip flat take it whole, a sharp cone's
  // flank by sin of its angle). The chip is the larger of the two.
  const len3=Math.hypot(Math.sqrt(xy2),seg.z1-seg.z0)
  const fxy=len3>0?fz*Math.sqrt(xy2)/len3:0,down=len3>0?fz*Math.max(0,seg.z0-seg.z1)/len3:0
  const axial=down*(cone&&rt<=0?Math.sin(cutter.angleFromAxisDeg*Math.PI/180):1)
  if(!(effective>0)||!(fxy>0))return Math.max(axial,fxy*lean)
  // Radial thinning at the effective diameter, the flat model's (kernel estimateProgrammedCut).
  const thin=estimateProgrammedCut({toolType:'flat_end_mill',diameterMm:effective,flutes:1,rpm:1,feedMmMin:fxy,axialDepthMm:0,radialDepthMm:Math.min(ae,effective)}).maxChipMm
  return Math.max(axial,thin.status==='available'?thin.value*lean:0)
}
