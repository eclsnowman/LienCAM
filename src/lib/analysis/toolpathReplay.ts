// Shared with the profile-link regression replay. Measurement only.
import type { Tool, ToolpathMove } from '../../types'
import type { CutterSpec } from '../../cam3d/kernel/types'
import { toolToCutterSpec } from '../../cam3d/integration/cutterSpec'
import { maxTraverseIntrusion, removeSweep, type LinearMove, type ZDexelField } from '../../cam3d/stock'
import { vbitSweep } from '../../cam3d/stock/vbitSweep'
import { buildToolProfile, radiusAtZ } from '../tool/toolProfile'
import { isLoadTravel } from '../../kernel/proof/loadSteps'

// Historical profile regression classification, kept stable for its receipts.
export const isProfileTravelMove = (m: ToolpathMove) => m.type === 'rapid' || m.role === 'rapid' || m.role === 'link' && !m.motionRole

export const isReplayTravel = isLoadTravel

/** A cutter whose body above its cutting length is narrower than the cut (a
 * necked thread mill). The tooth is a cylinder of the cutting diameter for
 * `toothLengthMm` above the tip; above it only the neck radius reaches out. */
export type ReplayUndercut = { toothLengthMm: number; neckRadiusMm: number; tooth: readonly {z:number;r:number}[] }
export type ReplayCutter = CutterSpec & { undercut?: ReplayUndercut }

/** Thread mill: the crest diameter over the teeth, the product's own tool
 * profile above them (neck, then shank; the assembly sweep checks the shank). */
function threadMillForReplay(tool: Tool): ReplayCutter {
  const profile=buildToolProfile(tool),crest=tool.diameter/2,length=profile.cuttingMaxZ
  const neck=radiusAtZ(profile,length+1e-6)
  if(!(length>0)||!(neck>0)||neck>=crest)return {kind:'flat',diameter:tool.diameter}
  const tooth=profile.vertices.filter(v=>v.z<=length+1e-9)
  return {kind:'flat',diameter:tool.diameter,undercut:{toothLengthMm:length,neckRadiusMm:neck,tooth}}
}

export function cutterForReplay(tool: Tool): ReplayCutter {
  if (['v_bit', 'chamfer_mill', 'drill'].includes(tool.type)) return {
    kind: 'vbit', diameter: tool.diameter, tipDiameter: tool.tipDiameter,
    angleFromAxisDeg: tool.angleFromAxisDeg ?? (tool.type === 'drill' ? 59 : 45),
  }
  if (tool.type === 'thread_mill') return threadMillForReplay(tool)
  if (tool.type === 'bull_nose') return toolToCutterSpec(tool)
  if (!['flat_end_mill', 'face_mill', 'ball_end_mill'].includes(tool.type)) throw new Error(`Unsupported replay tool: ${tool.type}`)
  return { kind: tool.type === 'ball_end_mill' ? 'ball' : 'flat', diameter: tool.diameter }
}

type Ignore = (x:number,y:number,top:number,tip:number)=>boolean

/** Material above the tip: the neck radius reaches all the way up, the tooth
 * annulus only for its own length (max over columns of min(top-tip, L) is
 * min(max(top-tip), L), so two flat scans give it exactly). */
function undercutIntrusion(field: ZDexelField, move: LinearMove, cutter: ReplayCutter & {undercut: ReplayUndercut}, ignore?: Ignore) {
  const {toothLengthMm,neckRadiusMm}=cutter.undercut
  const neck=maxTraverseIntrusion(field,move,{kind:'flat',diameter:2*neckRadiusMm},ignore).intrusionMm
  const tooth=maxTraverseIntrusion(field,move,{kind:'flat',diameter:cutter.diameter},ignore).intrusionMm
  return Math.max(neck,Math.min(tooth,toothLengthMm))
}

export function replayIntrusion(field: ZDexelField, move: LinearMove, cutter: ReplayCutter, ignore?: Ignore) {
  if (cutter.undercut) return undercutIntrusion(field, move, cutter as ReplayCutter & {undercut: ReplayUndercut}, ignore)
  return cutter.kind === 'vbit' ? vbitSweep(field, move, cutter).intrusionMm
    : maxTraverseIntrusion(field, move, cutter, ignore).intrusionMm
}

/** Heights above the tip where the tooth profile reaches radius `d`, as
 * [bottom, top] bands from the highest down (a V tooth is narrower at its crest). */
function toothBands(tooth: readonly {z:number;r:number}[], d: number): [number,number][] {
  const bands:[number,number][]=[]
  let open:number|null=tooth[0].r>=d?tooth[0].z:null
  for(let k=1;k<tooth.length;k++) {
    const a=tooth[k-1],b=tooth[k]
    const cross=a.r===b.r?a.z:a.z+(b.z-a.z)*(d-a.r)/(b.r-a.r)
    if(open===null&&b.r>=d)open=b.r===a.r||a.r>=d?a.z:cross
    else if(open!==null&&b.r<d){bands.push([open,a.r===b.r?a.z:cross]);open=null}
  }
  if(open!==null)bands.push([open,tooth[tooth.length-1].z])
  return bands.reverse()
}

/** A heightfield cannot hold a groove under standing material. The tooth
 * lowers a column only where its profile at that radius reaches the column
 * top; a band cut below the top (a thread in a bore wall) leaves the column
 * standing, the thread's crest envelope as any later tool in the hole meets it. */
function removeUndercut(field: ZDexelField, move: LinearMove, cutter: ReplayCutter & {undercut: ReplayUndercut}) {
  const R=cutter.diameter/2,tooth=cutter.undercut.tooth
  const dx=move.x1-move.x0,dy=move.y1-move.y0,xy2=dx*dx+dy*dy
  const ix=(x:number)=>Math.floor((x-field.originX)/field.cell)
  const iy=(y:number)=>Math.floor((y-field.originY)/field.cell)
  for(let j=Math.max(0,iy(Math.min(move.y0,move.y1)-R));j<=Math.min(field.ny-1,iy(Math.max(move.y0,move.y1)+R));j++)
    for(let i=Math.max(0,ix(Math.min(move.x0,move.x1)-R));i<=Math.min(field.nx-1,ix(Math.max(move.x0,move.x1)+R));i++) {
      const c=j*field.nx+i,bottom=field.bottom[c]
      let top=field.top[c]
      if(top<=bottom)continue
      const x=field.centerX(i)-move.x0,y=field.centerY(j)-move.y0
      // Closest pass of the axis to this column; the tip there (moves are sampled short).
      const t=xy2?Math.max(0,Math.min(1,(x*dx+y*dy)/xy2)):0
      const d=Math.hypot(x-t*dx,y-t*dy)
      if(d>R)continue
      const tip=move.z0+(move.z1-move.z0)*t
      for(const [lo,hi] of toothBands(tooth,d))if(top>tip+lo&&top<=tip+hi+1e-9)top=tip+lo
      field.top[c]=Math.max(bottom,Math.min(field.top[c],top))
    }
}

/** Normal penetration of a swept ball (and its cylindrical continuation) into
 * the standing column tops. Vertical envelope overlap exaggerates a shallow
 * side contact near the equator; it is not a distance to compare with a normal
 * machining tolerance. This is measurement only, not a clearance permission.
 */
export function replayBallContactDepth(field: ZDexelField, move: LinearMove, radius: number): number {
  const dx=move.x1-move.x0,dy=move.y1-move.y0,dz=move.z1-move.z0
  const xy2=dx*dx+dy*dy,len2=xy2+dz*dz
  const ix=(x:number)=>Math.floor((x-field.originX)/field.cell)
  const iy=(y:number)=>Math.floor((y-field.originY)/field.cell)
  let depth=0
  for(let j=Math.max(0,iy(Math.min(move.y0,move.y1)-radius));j<=Math.min(field.ny-1,iy(Math.max(move.y0,move.y1)+radius));j++)
    for(let i=Math.max(0,ix(Math.min(move.x0,move.x1)-radius));i<=Math.min(field.nx-1,ix(Math.max(move.x0,move.x1)+radius));i++) {
      const c=j*field.nx+i,top=field.top[c]
      if(top<=field.bottom[c])continue
      const x=field.centerX(i)-move.x0,y=field.centerY(j)-move.y0,z=top-move.z0-radius
      // Distance to the downward ray at this column top. On either side of
      // centre Z = top the squared distance is a quadratic in move parameter.
      // Test both stationary points plus that seam and the segment endpoints.
      const candidates=[0,1]
      if(xy2)candidates.push(Math.max(0,Math.min(1,(x*dx+y*dy)/xy2)))
      if(len2)candidates.push(Math.max(0,Math.min(1,(x*dx+y*dy+z*dz)/len2)))
      if(dz)candidates.push(Math.max(0,Math.min(1,z/dz)))
      for(const t of candidates)depth=Math.max(depth,radius-Math.hypot(x-t*dx,y-t*dy,Math.max(0,t*dz-z)))
    }
  return depth
}

export function replayRemove(field: ZDexelField, move: LinearMove, cutter: ReplayCutter) {
  if (cutter.undercut) removeUndercut(field, move, cutter as ReplayCutter & {undercut: ReplayUndercut})
  else if (cutter.kind === 'vbit') vbitSweep(field, move, cutter, true)
  else removeSweep(field, move, cutter)
}

/** Parallel radial offset of a cutter footprint, including a cone's tip flat. */
export function expandReplayCutter(cutter: ReplayCutter, radialMm: number): ReplayCutter {
  if(cutter.undercut)return {...cutter,diameter:cutter.diameter+2*radialMm,
    undercut:{...cutter.undercut,neckRadiusMm:Math.max(0,cutter.undercut.neckRadiusMm+radialMm)}}
  return cutter.kind==='vbit'
    ?{...cutter,diameter:cutter.diameter+2*radialMm,tipDiameter:Math.max(0,(cutter.tipDiameter??0)+2*radialMm)}
    :{...cutter,diameter:cutter.diameter+2*radialMm}
}
