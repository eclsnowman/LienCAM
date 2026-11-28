import { standoffMm } from './standoffs'
import { nonCuttingToolpathMove } from './toolpathMove'
import type { LiftReason, ToolpathMove } from '../../types'
import { planNonCuttingLink, type RasterLinkContext } from './nonCuttingLink'
import { linkRuntime, type CutterSpec, type LinearSweep } from './runtime'
import type { IrMove } from './ir'

export interface EngraveLinkInput {
  family?: 'engrave' | 'vcarve' | 'pattern'
  context: RasterLinkContext
  proofBounds?: RasterLinkContext['stockBounds']
  clearedArrivals?: ReadonlyMap<ToolpathMove,{x:number;y:number;z:number}>
  entryContinuation?(arrival:ToolpathMove,safeZ:number,next:ToolpathMove|undefined):readonly ToolpathMove[]|undefined
  creditRemoval?: boolean
  cutter: CutterSpec
  materialTopZ: number
  clearanceZ: number
  retractZ: number
}
const travel = (m: ToolpathMove) => m.type==='rapid'||m.role==='rapid'||(m.role==='link'&&!m.motionRole)||m.role==='loop_back'||m.role==='fast_traverse'
const ir = (m: ToolpathMove): IrMove => ({x:m.x,y:m.y,z:m.z,t:m.type==='rapid'?'rapid':'feed',f:m.feed,role:m.type==='rapid'?'rapid':'link'})
const rapid = (p:{x:number;y:number;z:number}): IrMove => ({...p,t:'rapid',role:'rapid'})

/** Spec L6: the reason a planned link lifts, from the planner's own fallback reason. */
function linkLiftReason(kind:'stay-down'|'floor-hop'|'retract',fallback?:'retract-faster'|'no-proved-stay-down'):[LiftReason,string] {
  if(fallback==='retract-faster')return ['retract-faster','retract: a lower route was proved, but the retract is faster']
  if(kind==='retract')return ['no-proved-stay-down','retract: no lower route proved']
  if(kind==='floor-hop')return ['no-proved-stay-down','floor hop: no stay-down proved within the retract time']
  return ['no-proved-stay-down','stay-down route rises over standing stock']
}
/** Copies of `moves` with each rise (from the move before) tagged; motion is unchanged. */
function tagLifts(from:ToolpathMove,moves:readonly ToolpathMove[],reason:LiftReason,detail?:string):ToolpathMove[] {
  let previous=from
  return moves.map(m=>{
    const tagged=m.z>previous.z+1e-9&&!m.liftReason?{...m,liftReason:reason,...(detail?{liftReasonDetail:detail}:{})}:m
    previous=m
    return tagged
  })
}

/** Engrave/Slot/Pattern own the cuts; V-carve also owns its cone-aware
 * candidate. Prove only explicit travel, never a floor stepover or slot orbit.
 * Keep every original cutting record AND its start pose, including entries.
 */
export function linkEngraveMoves(moves: ToolpathMove[], input: EngraveLinkInput): ToolpathMove[] {
  if(moves.length<2)return moves
  const runtime=linkRuntime(), stock=runtime.stock(input.context,input.cutter,input.family)
  const out:ToolpathMove[]=[moves[0]]
  const needsRemoval=runtime.floorHop(input.context.motion)===0||moves.some(m=>travel(m)&&m.z<input.materialTopZ)
  let lastTravel=moves.length-1
  while(lastTravel>0&&travel(moves[lastTravel])&&moves[lastTravel].x===moves[lastTravel-1].x&&moves[lastTravel].y===moves[lastTravel-1].y)lastTravel--
  while(lastTravel>0&&!travel(moves[lastTravel]))lastTravel--
  let pending:LinearSweep|undefined
  const flush=()=>{
    if(stock&&pending){
      const c=input.cutter
      if(c.kind==='vbit'){
        // Credit only material cleared across the WHOLE column. The cone's
        // radial Lipschitz bound raises the credited surface by half a cell
        // diagonal / tan(angle); erode its finite outer radius as well.
        // Queries still use the exact full V-bit, including its tip flat.
        const margin=stock.cell*Math.SQRT1_2,dz=margin/Math.tan(c.angleFromAxisDeg*Math.PI/180)
        if(c.diameter/2-margin>(c.tipDiameter??0)/2)
          runtime.remove(stock,{...pending,z0:pending.z0+dz,z1:pending.z1+dz},{...c,diameter:c.diameter-2*margin})
      }else runtime.remove(stock,pending,c)
    }
    pending=undefined
  }
  const replay=(s:LinearSweep)=>{
    if(pending){
      const a=[pending.x1-pending.x0,pending.y1-pending.y0,pending.z1-pending.z0]
      const b=[s.x1-s.x0,s.y1-s.y0,s.z1-s.z0]
      if(pending.x1===s.x0&&pending.y1===s.y0&&pending.z1===s.z0&&
        a[1]*b[2]===a[2]*b[1]&&a[2]*b[0]===a[0]*b[2]&&a[0]*b[1]===a[1]*b[0]&&a[0]*b[0]+a[1]*b[1]+a[2]*b[2]>=0){
        pending={...pending,x1:s.x1,y1:s.y1,z1:s.z1};return
      }
      flush()
    }
    pending=s
  }
  for(let i=1;i<moves.length;) {
    const b=moves[i],a=moves[i-1]
    if(!travel(b)) {
      // Arcs/helixes are not credited: omission is conservative. These
      // families emit linear cuts except for intentional slot helixes.
      if(stock&&needsRemoval&&input.creditRemoval!==false&&i<lastTravel&&b.type==='feed'&&runtime.isCutting((b.motionRole??b.role)==='helix'?'ramp':(b.motionRole??b.role) as NonNullable<IrMove['role']>)&&Math.min(a.z,b.z)<input.materialTopZ) {
        replay({x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z})
      }
      out.push(b);i++;continue
    }
    flush()
    let end=i
    while(end+1<moves.length&&travel(moves[end+1]))end++
    const from=out[out.length-1],to=moves[end],original=moves.slice(i,end+1)
    if(original.every(m=>m.x===from.x&&m.y===from.y&&m.z>=from.z)) {
      // The family's own lift and return at one point: the last one ends the operation;
      // one before a deeper cut starts the next level (spec L6 tags; motion unchanged).
      const next=moves[end+1]
      const reason:LiftReason=end>=moves.length-1||i>lastTravel?'end-of-op':next&&next.z<from.z-1e-9?'level-change':'no-proved-stay-down'
      out.push(...tagLifts(from,original,reason,reason==='no-proved-stay-down'?'family lift and re-entry at the same point':undefined));i=end+1;continue
    }
    // Fresh stock starts at the original cutting entry, not the next pass.
    // The raised fallback ends at the same authored pose before that entry.
    const roof=Math.max(input.retractZ,input.materialTopZ+standoffMm('standing_stock'),from.z,to.z,input.context.minimumTravelZ??-Infinity)
    const retract=[rapid({x:from.x,y:from.y,z:roof}),rapid({x:to.x,y:to.y,z:roof}),rapid({x:to.x,y:to.y,z:to.z})]
    const request={from,to,stock,cutter:input.cutter,maximumIntrusionMm:1e-5,
      retract,retractTravelCount:3,authoredCandidates:[original.map(ir)],
      analyticArrival:input.clearedArrivals?.get(to),proofBounds:input.proofBounds,retractZ:input.retractZ,clearanceZ:Math.max(input.clearanceZ,roof),materialTopZ:input.materialTopZ,
      minimumTravelZ:input.context.minimumTravelZ,machine:input.context.motion}
    let result,entry:readonly ToolpathMove[]=[]
    try{result=planNonCuttingLink(request)}catch(error){
      if(!(error instanceof Error)||!error.message.includes('the retract entry crosses remaining stock'))throw error
      const safeZ=Math.max(input.materialTopZ+standoffMm('standing_stock'),to.z,input.context.minimumTravelZ??-Infinity)
      const selected=input.entryContinuation?.(to,safeZ,moves[end+1])
      if(!selected?.length)throw error
      if(selected.some(m=>m.type!=='feed'||(m.role!=='plunge'&&m.role!=='helix')||!(m.feed!>0)))throw new Error('Decorative link: invalid selected cutting entry')
      const last=selected[selected.length-1]
      if(last.x!==to.x||last.y!==to.y||last.z!==to.z)throw new Error('Decorative link: cutting entry lost its original start')
      entry=selected
      result=planNonCuttingLink({...request,retract:[retract[0],retract[1],rapid({x:to.x,y:to.y,z:safeZ}),
        ...entry.map(m=>({x:m.x,y:m.y,z:m.z,t:'feed' as const,role:m.role==='helix'?'ramp' as const:'plunge' as const,f:m.feed}))]})
    }
    // When the family's candidate wins preserve it byte-for-byte, including
    // its feed. All other alternatives are explicit non-cutting rapids.
    const authored=result.moves.length===original.length&&result.moves.every((m,k)=>m.t===ir(original[k]).t&&m.x===original[k].x&&m.y===original[k].y&&m.z===original[k].z)
    // Spec L6: every rise names its reason, from the planner's own choice (tags only).
    const [reason,detail]=i>lastTravel?['end-of-op' as const,undefined]:linkLiftReason(result.kind,result.fallbackReason)
    if(authored)out.push(...tagLifts(from,original.map(m=>m.type==='rapid'||m.role==='link'?m:{...m,role:'link' as const}),reason,detail))
    else out.push(...tagLifts(from,result.moves.map(m=>nonCuttingToolpathMove(m)),reason,detail))
    for(const m of entry.slice(Math.max(0,result.resumeEntryAt-3))){
      const a=out[out.length-1]
      if(stock&&input.creditRemoval!==false)replay({x0:a.x,y0:a.y,z0:a.z,x1:m.x,y1:m.y,z1:m.z})
      out.push(m)
    }
    i=end+1
  }
  return out
}
