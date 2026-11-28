import type { ToolpathMove } from '../../types'

export interface HelixEntryRules {
  maxDiameterMm: number
  minRadiusMm: number
  maxRampAngleDeg: number
  /** The emitter samples inside the nominal pitch circle by this amount. */
  edgeBackoffMm: number
  /** Move roles that make up the entry. Default: helix. Adaptive 3D tags its circular entry ramp. */
  roles?: readonly string[]
}

export interface HelixEntry {
  firstMove: number
  lastMove: number
  floorFirstMove: number
  firstTurnLastMove: number
  diameterMm: number
  pitchMm: number
  rampAngleDeg: number
  floorTurns: number
  accepted: boolean
  reason: string
}

export interface MeasuredHelixEntry extends HelixEntry {
  peakRadialMm: number
  peakAngleDeg: number
  peakMove: number
  peakPhase: 'first turn' | 'later descent' | 'floor turn'
  firstTurnPeakMm: number
  floorPeakMm: number
  exitPeakMm: number
}

export function measureHelixEntries(entries: HelixEntry[], records: {move:number;maxRadialMm:number}[], toolDiameter: number): MeasuredHelixEntry[] {
  const byMove=new Map(records.map(r=>[r.move,r.maxRadialMm]))
  return entries.map(entry=>{
    let peakRadialMm=0,peakMove=entry.firstMove,firstTurnPeakMm=0,floorPeakMm=0
    for(let i=entry.firstMove;i<=entry.lastMove;i++) {
      const radial=byMove.get(i)??0
      if(radial>peakRadialMm){peakRadialMm=radial;peakMove=i}
      if(i<=entry.firstTurnLastMove)firstTurnPeakMm=Math.max(firstTurnPeakMm,radial)
      if(i>=entry.floorFirstMove)floorPeakMm=Math.max(floorPeakMm,radial)
    }
    return {...entry,peakRadialMm,peakMove,peakAngleDeg:Math.acos(Math.max(-1,Math.min(1,1-2*peakRadialMm/toolDiameter)))*180/Math.PI,
      peakPhase:peakMove>=entry.floorFirstMove?'floor turn':peakMove<=entry.firstTurnLastMove?'first turn':'later descent',
      firstTurnPeakMm,floorPeakMm,exitPeakMm:byMove.get(entry.lastMove+1)??0}
  })
}

/** Verify the emitted circle and descent, independently of planner clearance
 * credit. A role tag alone cannot exempt a straight cut, a steep ramp, a second
 * floor lap or an exit into stock from the cutting-stream ceiling.
 * Only overlapping bores (centre-circle diameter <= tool diameter) qualify:
 * their descending bottom rim can necessarily see a full leading semicircle.
 */
/** How far a fitted entry move's ends may sit off the entry circle (mm), well under a 0.25 mm cell. */
const ARC_FIT_TOL_MM=.02

export function classifyHelixEntries(moves: ToolpathMove[], toolDiameter: number, rules: HelixEntryRules): HelixEntry[] {
  const entries: HelixEntry[]=[]
  const validRules=[rules.maxDiameterMm,rules.minRadiusMm,rules.maxRampAngleDeg].every(v=>Number.isFinite(v)&&v>0)
    &&rules.maxRampAngleDeg<90&&Number.isFinite(rules.edgeBackoffMm)&&rules.edgeBackoffMm>=0
  const roles=new Set(rules.roles??['helix'])
  for(let first=1;first<moves.length;first++) {
    if(!roles.has(String(moves[first].role)))continue
    let last=first
    while(last+1<moves.length&&moves[last+1].role===moves[first].role)last++
    const entry:HelixEntry={firstMove:first,lastMove:last,floorFirstMove:last+1,firstTurnLastMove:last,diameterMm:0,pitchMm:0,rampAngleDeg:0,floorTurns:0,accepted:false,reason:'Not a circular descending entry'}
    entries.push(entry)
    const points=moves.slice(first-1,last+1),a=points[0]
    // Widely separated points avoid the ill-conditioning of three adjacent
    // chords, including entries spanning an integer number of turns.
    const b=points.reduce((best,p)=>Math.hypot(p.x-a.x,p.y-a.y)>Math.hypot(best.x-a.x,best.y-a.y)?p:best,a)
    const bx=b.x-a.x,by=b.y-a.y
    const cross=(p:ToolpathMove)=>bx*(p.y-a.y)-by*(p.x-a.x)
    const c=points.reduce((best,p)=>Math.abs(cross(p))>Math.abs(cross(best))?p:best,a)
    const cx=c.x-a.x,cy=c.y-a.y,det=2*(bx*cy-by*cx)
    if(Math.abs(det)<1e-10||points.length<5) {first=last;continue}
    const bb=bx*bx+by*by,cc=cx*cx+cy*cy
    const ox=a.x+(cy*bb-by*cc)/det,oy=a.y+(bx*cc-cx*bb)/det
    const radius=Math.hypot(a.x-ox,a.y-oy),eps=Math.max(1e-6,toolDiameter*1e-6)
    entry.diameterMm=2*radius
    // emitHelixLanding appends an at-depth radial handoff from the backed-off
    // circle to its nominal endpoint, still tagged ramp. It is an exit, not a
    // reversal of the bore. Keep it in the ordinary cutting stream so entry
    // acceptance cannot exempt stock contacted by that handoff.
    const tail=points.at(-1)!,beforeTail=points.at(-2)!
    const tailAngle=Math.atan2((beforeTail.x-ox)*(tail.y-oy)-(beforeTail.y-oy)*(tail.x-ox),
      (beforeTail.x-ox)*(tail.x-ox)+(beforeTail.y-oy)*(tail.y-oy))
    if(rules.roles?.includes(String(tail.role))&&tail.role!=='helix'&&tail.type==='feed'
      &&Math.abs(tail.z-beforeTail.z)<=eps&&Math.abs(tailAngle)<=1e-9
      &&Math.hypot(tail.x-beforeTail.x,tail.y-beforeTail.y)<=rules.edgeBackoffMm+eps
      &&Math.hypot(tail.x-ox,tail.y-oy)>radius+eps) {
      points.pop();entry.lastMove--
    }
    let descent=0,descentAngle=0,floorAngle=0,direction=0,shape=true,floor=false,ruleAngle=0
    for(let k=1;k<points.length;k++) {
      const p=points[k-1],q=points[k],dx=q.x-p.x,dy=q.y-p.y,dz=p.z-q.z
      const theta=Math.atan2((p.x-ox)*(q.y-oy)-(p.y-oy)*(q.x-ox),(p.x-ox)*(q.x-ox)+(p.y-oy)*(q.y-oy))
      // The 3D emitter fits its circular entry into short arcs and lines (P1-T2, 11-12): a move
      // whose ends sit on the circle, turning the same way, under a quarter turn, is that circle's
      // motion. Ends are held to ARC_FIT_TOL_MM there; plain helix samples keep the exact check.
      const arc=q.type==='arc_cw'||q.type==='arc_ccw'
      const fitted=rules.roles!==undefined&&rules.roles.includes(String(q.role))&&q.role!=='helix'
      const tol=fitted?Math.max(eps,ARC_FIT_TOL_MM):eps
      if((q.type!=='feed'&&!(fitted&&arc&&(q.type==='arc_ccw')===(theta>0)))||Math.abs(Math.hypot(q.x-ox,q.y-oy)-radius)>tol)shape=false
      if(!direction&&Math.abs(theta)>1e-9)direction=Math.sign(theta)
      if(theta*direction<=0||Math.abs(theta)>Math.PI/2||dz < -eps)shape=false
      if(dz>eps) {
        if(floor)shape=false
        descent+=dz;descentAngle+=Math.abs(theta)
        if(descentAngle<=2*Math.PI+1e-6)entry.firstTurnLastMove=first+k-1
        entry.rampAngleDeg=Math.max(entry.rampAngleDeg,Math.atan2(dz,Math.hypot(dx,dy))*180/Math.PI)
        ruleAngle=Math.max(ruleAngle,Math.atan2(dz,(radius+rules.edgeBackoffMm)*Math.abs(theta))*180/Math.PI)
      } else {
        floor=true;entry.floorFirstMove=Math.min(entry.floorFirstMove,first+k-1)
        floorAngle+=Math.abs(theta)
      }
    }
    entry.pitchMm=descentAngle?descent/descentAngle*2*Math.PI:0
    entry.floorTurns=floorAngle/(2*Math.PI)
    if(!shape||descent<=eps)entry.reason='Not a circular monotone descent followed by a floor turn'
    else if(!validRules)entry.reason='Invalid entry rules'
    else if(radius+rules.edgeBackoffMm<rules.minRadiusMm-eps)entry.reason='Below minimum helix radius'
    else if(2*radius>Math.min(toolDiameter,rules.maxDiameterMm)+eps)entry.reason='Outside overlapping-bore diameter rules'
    else if(ruleAngle>rules.maxRampAngleDeg+1e-5)entry.reason='Above requested ramp angle'
    else if(Math.abs(entry.floorTurns-1)>1e-5)entry.reason='Entry requires exactly one floor turn'
    else {entry.accepted=true;entry.reason='Overlapping bore within diameter and ramp rules'}
    first=last
  }
  return entries
}
