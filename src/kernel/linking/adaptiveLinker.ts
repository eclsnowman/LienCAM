import { ADAPTIVE_3D_ACTIVE } from '../ops/adaptive/mode'
import { standoffMm } from './standoffs'
import { clampLinkFeeds } from './axisFeed'
import { chooseFasterLinkRefinements, LINK_CHOICE_WINDOW_MOVES, type LinkRefinement } from './timeChoice'
// Owner 11-04 / 11-07 / C10a (11-08): links never remove stock. All Adaptive
// returns share the non-cutting planner, with live predecessor stock and the
// complete cutter plus the one millimetre radial envelope. Price whole runs,
// so a sampled return gets one roof rather than a retract at each vertex.
import type { IrMove } from './ir'
import type { LiftReason } from '../../types'
import { planNonCuttingLink } from './nonCuttingLink'
import { proposeCuttingTransition } from './adaptiveBridge'
// Pack v4 (B), opt-in: a link that would rise over standing stock is also offered the shared cutting transition (a fed
// bridge over cut floor, cutting role), priced against the hop. The Freeform dome kept its stay-downs only this way.
const BRIDGE = import.meta.env.VITE_ADAPTIVE_3D_BRIDGE === '1'
// Pack v4, opt-in: the shared linker's routed stay-down (a fed cut through cleared stock) for links that would rise.
const ROUTED = import.meta.env.VITE_ADAPTIVE_3D_ROUTED === '1'
// Pack v4, opt-in (Architect 11-19, #1412): a link that would climb is also offered a FED low join at the real cutter's
// roof along its own line (realCutterRoofZ, shared with the finish microhop), priced with the other options.
const REAL_ROOF = import.meta.env.VITE_ADAPTIVE_3D_ROOF === 'real'
import { realCutterRoofZ } from './realCutterRoof'
import { createDetachedLinks } from './detachedLink'
import { wallTransitionLengthMm } from './linkPhase'
import { DEFAULT_FLOOR_HOP_MM } from './primitives'
import { cutTangent } from './tangentTransition'
import { joinTangentPaths, pathMoves, pathPoint, pathSpans, straightPath, tangentLinkPaths, type TangentLinkPath } from './tangentLink'
import { IR_ROLE_TO_RATE } from './roles'
import { plannerLiftReason, tagIrLifts } from './liftTags'
import { linkRuntime, type CutterSpec, type LinkMotionFacts, type LinearSweep, type StockField, type StockBox } from './runtime'
type Point={x:number;y:number;z:number}
const rapid=(p:Point):IrMove=>({x:p.x,y:p.y,z:p.z,t:'rapid',role:'rapid',preserveLinkGeometry:true})
/** Exact replay boundary, including analytic occupied-pose certificates. */
export interface AdaptiveLinkCheckpoint {
 previous:Point|null
 context:IrMove[]
 history:Array<{from:Point;move:IrMove}>
 cutCells:Map<number,number[]>
 pointCap:number;pointCount:number
 pointX:Float64Array;pointY:Float64Array;pointZ:Float64Array;pointUsed:Uint8Array
}
export interface AdaptiveLinkProgramInput {
 /** Select the 3D Adaptive method; other callers keep main's motion. */
 adaptive3d?:boolean
 /** false: no routed stay-down here (a planning or pricing proof); only the published path takes it. */
 routedStayDown?:boolean
 /** Called as the program is walked (fraction 0..1), so a long proof still reports that it is alive. */
 onProgress?:(fraction:number)=>void
 stock:StockField; cutter:CutterSpec; clearanceZ:number; materialTopZ:number; machine:LinkMotionFacts
 proofBounds?:StockBox
 materialBounds?:StockBox
 stockProven?:boolean
 acceptsCandidate?:(from:Point,route:readonly IrMove[])=>boolean
 initialTip?:Point|null
 isCutting:(move:IrMove)=>boolean
 sweeps:(from:Point,move:IrMove,visit:(sweep:LinearSweep)=>void)=>void
 /** Arc chords must under-remove rather than credit the inside of their bow. */
 arcSagittaMm:number
 onRoute?:(from:Point,original:readonly IrMove[],chosen:readonly IrMove[])=>void
 /** Minimize Z unchecked (owner 9A): every non-cutting XY travel stays at or above this plane. */
 minimumTravelZ?:number
 /** G21: an authored tangent return (the 2D engine's wall loopback) kept as is when proved clear. */
 keepAuthored?:(route:readonly IrMove[])=>boolean
 /** Pack v4 (link proof by level): moves before this index are replayed exactly as authored (their cuts carve the
  *  proof stock and enter the cut history; their links are not planned again). Must be the start of a non-cutting span. */
 replayOnlyBefore?:number
 /** Called once with the output length when the replayed prefix ends. */
 onReplayed?:(outputLength:number)=>void
 /** Resume only from a replay-only prefix, on a private fork of its stock. */
 resume?:AdaptiveLinkCheckpoint
 onReplayCheckpoint?:(checkpoint:AdaptiveLinkCheckpoint)=>void
}
/** Architect 11-12 (with #914's rule): a stay-down shorter than this keeps the cut feed. */
const STEADY_FEED_RUN_MM=2
/** G21 evidence: authored tangent returns kept, and refused by the link proof (re-planned). */
export const authoredStats={kept:0,outsideCleared:0,tangent:0,tangentTried:0,tangentProbes:0}
/** G21b: tangent link radii tried, largest first (a larger arc peels off the wall more gently). */
const TANGENT_RADII_MM=[2.5,2,1.6,1.25,1,.75,.5]
/** G21b: a link turns no further than its heading change plus this (no hooks). */
const TANGENT_EXCESS_RAD=10*Math.PI/180
const SHARP_COS=Math.cos(45*Math.PI/180)
/** The quality scorer's tiny fed segment (F4): a tangent link adds none. */
const TINY_SEGMENT_MM=.1
export function linkAdaptiveProgram(program:readonly IrMove[],input:AdaptiveLinkProgramInput):IrMove[] {
 const {stock,cutter}=input,runtime=linkRuntime(),out:IrMove[]=input.resume?.context.slice()??[]
 const new3d=ADAPTIVE_3D_ACTIVE&&input.adaptive3d===true
 const machine=runtime.floorHop(input.machine)===0?{...input.machine,floorHopMm:DEFAULT_FLOOR_HOP_MM}:input.machine
 let previous:Point|null=input.resume?.previous??input.initialTip??null
 const proposals:LinkRefinement[]=[],reports:Array<{from:Point;original:readonly IrMove[];start:number;end:number}>=[]
 let airTimeCreditMs=0,feedChangeCredit=0
 // A complete cutter pose previously occupied by a real cut is an analytic
 // certificate for a vertical subset descent. Do not inflate that known cut
 // channel back into fictional stock. Exact XY only; proximity grants nothing.
 const history:Array<{from:Point;move:IrMove}>=input.resume?.history.slice()??[]
 // Pack v4 (serial tail): onPriorCut asked every earlier cut about every candidate point, so the
 // work grew with links x cuts (tray: 300,000 cuts, minutes on one core). Each cut is filed under the
 // 2 mm cells its centreline crosses; a point asks only the cuts filed under its own cell. The test
 // applied to each candidate is unchanged, so the answer is the same.
 const CUT_CELL=2
 const cutCells=new Map<number,number[]>([...(input.resume?.cutCells??[])].map(([key,indices])=>[key,indices.slice()]))
 const cellOf=(v:number)=>Math.floor(v/CUT_CELL)
 const cellKey=(ix:number,iy:number)=>(ix+0x4000)+(iy+0x4000)*0x8000 // below 2^30: a small integer key
 const fileCut=(index:number,a:Point,b:IrMove)=>{
  const add=(ix:number,iy:number)=>{const k=cellKey(ix,iy),list=cutCells.get(k);if(!list)cutCells.set(k,[index]);else if(list[list.length-1]!==index)list.push(index)}
  // Every cell within one cell of a sample taken each half cell along the centreline (an arc is walked on its circle).
  const around=(x:number,y:number)=>{const ix=cellOf(x),iy=cellOf(y);for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)add(ix+dx,iy+dy)}
  if(b.t==='arc'&&b.i!==undefined&&b.j!==undefined) {
   // Only the arc's own span, start to end in its own direction (a full turn when it ends where it starts,
   // as onPriorCut reads it). A fitted arc can have a radius of metres; its full circle is not the cut.
   const cx=a.x+b.i,cy=a.y+b.j,r=Math.hypot(b.i,b.j),start=Math.atan2(a.y-cy,a.x-cx),turn=b.cw?-1:1
   let sweep=(Math.atan2(b.y-cy,b.x-cx)-start)*turn
   while(sweep<0)sweep+=2*Math.PI
   if(sweep===0)sweep=2*Math.PI
   const n=Math.max(1,Math.ceil(r*sweep/(CUT_CELL/2)))
   for(let k=0;k<=n;k++){const at=start+turn*sweep*k/n;around(cx+r*Math.cos(at),cy+r*Math.sin(at))}
  } else {
   const n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/(CUT_CELL/2)))
   for(let k=0;k<=n;k++)around(a.x+(b.x-a.x)*k/n,a.y+(b.y-a.y)*k/n)
  }
 }
 // Lowest Z a real cut has occupied at an exact XY: the same exact-equality lookup as a string key of both
 // numbers. Held as one open-addressed table of numbers (28 bytes a point). A map per distinct X held a map
 // object for nearly every cut point: hundreds of megabytes on the tray, in every per-level proof job at once.
 let pointCap=input.resume?.pointCap??(1<<16),pointCount=input.resume?.pointCount??0
 let pointX=input.resume?.pointX.slice()??new Float64Array(pointCap),pointY=input.resume?.pointY.slice()??new Float64Array(pointCap),pointZ=input.resume?.pointZ.slice()??new Float64Array(pointCap),pointUsed=input.resume?.pointUsed.slice()??new Uint8Array(pointCap)
 const hashFloats=new Float64Array(2),hashWords=new Uint32Array(hashFloats.buffer)
 const pointSlot=(x:number,y:number)=>{
  hashFloats[0]=x+0;hashFloats[1]=y+0 // -0 and 0 are one key, as in a Map
  let i=((Math.imul(hashWords[0]^Math.imul(hashWords[1],0x9E3779B1),0x85EBCA6B)^Math.imul(hashWords[2]^Math.imul(hashWords[3],0xC2B2AE35),0x27D4EB2F))>>>0)&(pointCap-1)
  while(pointUsed[i]&&!(pointX[i]===x&&pointY[i]===y))i=(i+1)&(pointCap-1)
  return i
 }
 const occupiedZ=(p:Point)=>{const i=pointSlot(p.x,p.y);return pointUsed[i]?pointZ[i]:undefined}
 const remember=(p:Point)=>{
  if(pointCount*2>=pointCap) {
   const oldX=pointX,oldY=pointY,oldZ=pointZ,oldUsed=pointUsed,oldCap=pointCap
   pointCap*=2;pointX=new Float64Array(pointCap);pointY=new Float64Array(pointCap);pointZ=new Float64Array(pointCap);pointUsed=new Uint8Array(pointCap)
   for(let k=0;k<oldCap;k++)if(oldUsed[k]){const i=pointSlot(oldX[k],oldY[k]);pointUsed[i]=1;pointX[i]=oldX[k];pointY[i]=oldY[k];pointZ[i]=oldZ[k]}
  }
  const i=pointSlot(p.x,p.y)
  if(!pointUsed[i]){pointUsed[i]=1;pointX[i]=p.x;pointY[i]=p.y;pointZ[i]=p.z;pointCount++}
  else if(p.z<pointZ[i])pointZ[i]=p.z
 }
 const emit=(m:IrMove)=>{
  if(previous&&input.isCutting(m)) {
   remember(previous);remember(m)
   history.push({from:previous,move:m})
   fileCut(history.length-1,previous,m)
   const replayCutter=m.t==='arc'?{...cutter,diameter:Math.max(.001,cutter.diameter-2*input.arcSagittaMm)}:cutter
   input.sweeps(previous,m,sweep=>runtime.remove(stock,sweep,replayCutter))
   // P1-DEP (D1): the arc's end lies exactly on the arc, so the whole cutter
   // occupied that pose. Without this stamp the sagitta-reduced chords leave a
   // rim column standing inside the end pose, and no withdrawal can start.
   if(m.t==='arc')runtime.remove(stock,{x0:m.x,y0:m.y,z0:m.z,x1:m.x,y1:m.y,z1:m.z},cutter)
  }
  out.push(m);previous=m
 }
 // A point on a preceding centreline has occupied the complete cutter pose,
 // including line interiors and real helical arcs. Near a centreline is not
 // on it: a nanometre numeric slack cannot hide a stock column at tool radius.
 const onPriorCut=(p:Point)=>(cutCells.get(cellKey(cellOf(p.x),cellOf(p.y)))??[]).some(index=>{
  const {from:a,move:b}=history[index]
  let t:number
  if(b.t==='arc'&&b.i!==undefined&&b.j!==undefined) {
   const cx=a.x+b.i,cy=a.y+b.j,r=Math.hypot(b.i,b.j)
   if(Math.abs(Math.hypot(p.x-cx,p.y-cy)-r)>1e-9)return false
   const start=Math.atan2(a.y-cy,a.x-cx),angle=(x:number,y:number)=>{
    let d=(Math.atan2(y-cy,x-cx)-start)*(b.cw?-1:1)
    while(d<0)d+=2*Math.PI
    return d
   }
   const end=angle(b.x,b.y)||2*Math.PI,at=angle(p.x,p.y)
   if(at>end+1e-12)return false
   t=at/end
  } else {
   const dx=b.x-a.x,dy=b.y-a.y,n=dx*dx+dy*dy
   if(n===0)return p.x===a.x&&p.y===a.y&&p.z>=Math.min(a.z,b.z)
   t=((p.x-a.x)*dx+(p.y-a.y)*dy)/n
   if(t<0||t>1||Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)>1e-9)return false
  }
  return p.z>=a.z+t*(b.z-a.z)
 })
 const margin=stock.cell*Math.SQRT1_2+input.arcSagittaMm
 const actual={...cutter,diameter:cutter.diameter+2*margin}
 const {detachedLinks,cutterPose,plan}=createDetachedLinks({stock,cutter,machine,margin,materialTopZ:input.materialTopZ,
  proofBounds:input.proofBounds,materialBounds:input.materialBounds,allowLocalRoof:true,acceptsCandidate:input.acceptsCandidate})
 let pulsedAt=0
 for(let i=0;i<program.length;) {
  if(input.onProgress&&i-pulsedAt>=2000){pulsedAt=i;input.onProgress(i/program.length)}
  if(input.replayOnlyBefore!==undefined&&i<input.replayOnlyBefore){emit(program[i++]);if(i===input.replayOnlyBefore){
   input.onReplayed?.(out.length)
   input.onReplayCheckpoint?.({previous:previous?{...previous}:null,context:out.slice(-LINK_CHOICE_WINDOW_MOVES).map(m=>({...m})),
    history:history.map(h=>({from:{...h.from},move:{...h.move}})),
    cutCells:new Map([...cutCells].map(([key,indices])=>[key,indices.slice()])),
    pointCap,pointCount,pointX:pointX.slice(),pointY:pointY.slice(),pointZ:pointZ.slice(),pointUsed:pointUsed.slice()})
  }continue}
  if(!previous||input.isCutting(program[i])) {emit(program[i++]);continue}
  const begin=i,from:Point=previous
  while(i<program.length&&!input.isCutting(program[i]))i++
  const original=program.slice(begin,i),to=original.at(-1)!
  const lastCut=history.at(-1)
  const departureTangent=lastCut?cutTangent(lastCut.from,lastCut.move,true):undefined
  let arrivalTangent:ReturnType<typeof cutTangent>|undefined,at:Point=to
  for(let j=i;j<program.length&&input.isCutting(program[j]);j++) {
   const tangent=cutTangent(at,program[j],false)
   if(Math.hypot(tangent.x,tangent.y)>1e-6){arrivalTangent=tangent;break}
   at=program[j]
  }
  if(original.every(m=>m.t!=='arc'&&m.x===from.x&&m.y===from.y&&m.z>=from.z)) {
   // Spec L6 / L1: straight up and straight back down where it rose moves nothing sideways, so it needs no
   // height. The tool stays where it is (11 such lifts on the Shapes CommaSpiral and Kidney).
   if(new3d&&to.z===from.z&&program[i]&&program[i].z===from.z)continue
   // Spec L6 (tags only): the family's own vertical lift.
   const liftAt=out.length,next=program[i]
   for(const m of original)emit(m)
   const [why,detail]:[LiftReason,string]=!next ? ['end-of-op','final lift'] : next.z!==from.z ? ['level-change','moves to the next depth']
    : ['no-proved-stay-down','the operation\'s own vertical lift']
   tagIrLifts(out,liftAt,why,detail)
   continue
  }
  const clearanceZ=Math.max(input.clearanceZ,from.z,to.z,input.materialTopZ+standoffMm('standing_stock'))
  // G21b (Architect 11-14): leave the cut on its own tangent, peel out to the full side gap
  // within the wall transition, fly at the gap and arrive on the next cut's tangent. Arcs of
  // bounded radius join the cut tangents to the proved flight (or to each other), so the link
  // has no corner at either cut and no hook. Tried only where the proved return meets a cut at
  // 45 degrees or more; planNonCuttingLink's own route proof decides, as for every link.
  const nextCut=program[i],authoredEnd=to
  const tangentLink=(reference:readonly IrMove[]):IrMove[]|undefined=>{
   // The proved return may arrive level below a raised authored end (a lead-in follows): use its end.
   const end=reference.at(-1)
   if(!end||end.x!==authoredEnd.x||end.y!==authoredEnd.y)return
   const to:Point={x:end.x,y:end.y,z:end.z}
   if(input.stockProven===false||!departureTangent||!arrivalTangent||from.z!==to.z||!nextCut||nextCut.z!==to.z)return
   // An arrival lacking full cutter clearance is a cutting re-entry (the rule below): never a link.
   const touch=runtime.intrusion(stock,{x0:to.x,y0:to.y,z0:to.z,x1:to.x,y1:to.y,z1:to.z},actual).intrusionMm
   if(touch>-.05&&!((occupiedZ(to)??Infinity)<=to.z||onPriorCut(to)))return
   // The time budget every link is held to: no slower than a full retract (planner rule L1/L2).
   const proofRetract:IrMove[]=[rapid({...from,z:clearanceZ}),rapid({...to,z:clearanceZ}),{...to,t:'feed',role:'plunge',f:machine.plungeRate,preserveLinkGeometry:true}]
   const unit=(t:{x:number;y:number})=>{const n=Math.hypot(t.x,t.y);return n>1e-12?{x:t.x/n,y:t.y/n}:undefined}
   const u=unit(departureTangent),v=unit(arrivalTangent)
   // A proved step-off is a cut (Architect 11-13 ruling 1): never replace stock removal with air.
   if(!u||!v||!reference.length||reference.some(m=>m.role==='stepover'||input.isCutting(m)))return
   // Feeds: a uniform-feed return (a short stay-down keeps the cut feed, Architect 11-12) keeps
   // its feed; otherwise the whole tangent link flies at the proved flight feed. Its departure
   // and arrival are proved non-cutting like the flight, and with no corner there is no sharp
   // reversal to slow for (the lead-out feed rule is for the sharp straight fallback).
   const feeds=reference.filter(m=>m.t!=='rapid').map(m=>m.f??0)
   const level=reference.every(m=>m.t!=='rapid'&&m.t!=='arc'&&m.z===from.z)
   const first=unit({x:reference[0].x-from.x,y:reference[0].y-from.y}),prior=reference.at(-2)??from,last=unit({x:to.x-prior.x,y:to.y-prior.y})
   if(level&&first&&last&&u.x*first.x+u.y*first.y>=SHARP_COS&&last.x*v.x+last.y*v.y>=SHARP_COS)return
   authoredStats.tangentTried++
   const sideGap=stock.cell<=.05?standoffMm('standing_stock'):Math.max(standoffMm('standing_stock'),runtime.floorHop(machine))
   const lateral:CutterSpec={kind:'flat',diameter:cutter.diameter+2*(sideGap+margin)}
   const pose=(p:Point)=>({x0:p.x,y0:p.y,z0:p.z,x1:p.x,y1:p.y,z1:p.z})
   const gapAt=(p:Point)=>runtime.clearGap?runtime.clearGap(stock,pose(p),lateral):runtime.clear(stock,pose(p),lateral)
   const bareAt=(p:Point)=>runtime.clear(stock,pose(p),cutter)
   const limit=wallTransitionLengthMm(Math.max(stock.cell,margin/Math.SQRT1_2))
   // The proved flight, without its transitions: waypoints the arcs may join.
   const flight:Point[]=level?[from,...reference].filter((m,k,all)=>k===0||k===all.length-1||!(m as IrMove).linkPhase):[]
   const along=(pts:readonly Point[],d:number):{p:Point;h:{x:number;y:number};k:number}|undefined=>{
    for(let k=1;k<pts.length;k++){const a=pts[k-1],b=pts[k],l=Math.hypot(b.x-a.x,b.y-a.y);if(l<1e-9)continue;if(d<=l)return{p:{x:a.x+(b.x-a.x)*d/l,y:a.y+(b.y-a.y)*d/l,z:from.z},h:{x:(b.x-a.x)/l,y:(b.y-a.y)/l},k};d-=l}
   }
   // A ride end against standing stock pins that end: its tangent cannot start without cutting.
   const step=.1,headFree=bareAt({x:from.x+u.x*step,y:from.y+u.y*step,z:from.z}),tailFree=bareAt({x:to.x-v.x*step,y:to.y-v.y*step,z:to.z})
   if(!headFree&&!tailFree)return
   const paths:Array<TangentLinkPath&{r:number;rank:number}>=[]
   // The proved return as a polyline, with its departure end and arrival start.
   const refPoly:Point[]=[from,...reference]
   const dEnd=reference.findIndex(m=>m.linkPhase!=='departure'),arrivalAt=reference.findIndex(m=>m.linkPhase==='arrival')
   const aStart=arrivalAt<0?refPoly.length-1:arrivalAt
   for(const r of TANGENT_RADII_MM) {
    for(const p of tangentLinkPaths(from,u,to,v,r))paths.push({...p,r,rank:0})
    if(flight.length<2)continue
    const back=[...flight].reverse()
    for(const d of [r*1.5,r*3]) {
     const w1=along(flight,d),w2r=along(back,d)
     if(!w1||!w2r)continue
     const w2={p:w2r.p,h:{x:-w2r.h.x,y:-w2r.h.y},k:flight.length-w2r.k}
     if(w1.k>w2.k||(w1.k===w2.k&&(w2.p.x-w1.p.x)*w1.h.x+(w2.p.y-w1.p.y)*w1.h.y<=1e-6))continue
     const mid:TangentLinkPath[]=[],pts=[w1.p,...flight.slice(w1.k,w2.k),w2.p]
     for(let k=1;k<pts.length;k++)if(Math.hypot(pts[k].x-pts[k-1].x,pts[k].y-pts[k-1].y)>1e-9)mid.push(straightPath(pts[k-1],pts[k]))
     const head=tangentLinkPaths(from,u,w1.p,w1.h,r).filter(p=>p.excessRad<=TANGENT_EXCESS_RAD)[0]
     const tail=tangentLinkPaths(w2.p,w2.h,to,v,r).filter(p=>p.excessRad<=TANGENT_EXCESS_RAD)[0]
     const joined=head&&tail&&joinTangentPaths([head,...mid,tail])
     if(joined)paths.push({...joined,r,rank:0})
    }
    // One end pinned (a ride end against standing stock cannot leave on its tangent without
    // cutting): keep the proved transition at that end and make the other end tangent.
    if(!level||dEnd<0||aStart<dEnd)continue
    const core=refPoly.slice(dEnd,aStart+1),coreBack=[...core].reverse()
    const polyline=(pts:readonly Point[])=>pts.flatMap((q,k)=>k&&Math.hypot(q.x-pts[k-1].x,q.y-pts[k-1].y)>1e-9?[straightPath(pts[k-1],q)]:[])
    for(const d of [r*1.5,r*3]) {
     const w2r=along(coreBack,d)
     if(w2r) {
      const k=core.length-w2r.k,tail=tangentLinkPaths(w2r.p,{x:-w2r.h.x,y:-w2r.h.y},to,v,r).filter(p=>p.excessRad<=TANGENT_EXCESS_RAD)[0]
      const joined=tail&&joinTangentPaths([...polyline([...refPoly.slice(0,dEnd+1),...core.slice(1,k),w2r.p]),tail])
      if(joined)paths.push({...joined,r,rank:1})
     }
     const w1=along(core,d)
     if(w1) {
      const head=tangentLinkPaths(from,u,w1.p,w1.h,r).filter(p=>p.excessRad<=TANGENT_EXCESS_RAD)[0]
      const joined=head&&joinTangentPaths([head,...polyline([w1.p,...core.slice(w1.k),...refPoly.slice(aStart+1)])])
      if(joined)paths.push({...joined,r,rank:2})
     }
    }
   }
   const direct=Math.hypot(to.x-from.x,to.y-from.y)
   const ranked=paths.filter(p=>(p.rank===1||headFree)&&(p.rank===2||tailFree)&&p.excessRad<=TANGENT_EXCESS_RAD&&p.turnRad<=2*Math.PI+TANGENT_EXCESS_RAD&&p.length<=direct+4*Math.PI)
    .sort((p,q)=>p.rank-q.rank||q.r-p.r||p.length-q.length)
   let probes=0
   for(const path of ranked) {
    if(probes>=3)break
    // The departure ends at the first sample with the full side gap; the arrival starts at the last.
    const samples=Math.max(2,Math.ceil(path.length/.1)),at=(k:number)=>pathPoint(path,k*path.length/samples)
    let kd=-1,ka=-1
    for(let k=0;k<=samples&&k*path.length/samples<=limit;k++){if(gapAt(at(k))){kd=k;break}if(!bareAt(at(k)))break}
    if(kd<0)continue
    for(let k=samples;k>=kd&&path.length-k*path.length/samples<=limit;k--){if(gapAt(at(k))){ka=k;break}if(!bareAt(at(k)))break}
    if(ka<kd)continue
    let flies=true
    for(let k=kd;k<=ka&&flies;k=k<ka&&k+5>ka?ka:k+5)flies=gapAt(at(k))
    if(!flies)continue
    // A phase boundary never leaves a straight piece shorter than a tiny segment (F4): slide it
    // to that piece's end when the gap (and the transition length) still holds there.
    const spans=pathSpans(path)
    const snap=(s:number,departure:boolean)=>{
     const span=spans.find(q=>!q.arc&&s>q.s0&&s<q.s1)
     if(!span)return s
     for(const t of [s-span.s0<TINY_SEGMENT_MM?span.s0:undefined,span.s1-s<TINY_SEGMENT_MM?span.s1:undefined])
      if(t!==undefined&&(departure?t<=limit:path.length-t<=limit)&&gapAt(pathPoint(path,t)))return t
     return s
    }
    const sd=snap(kd*path.length/samples,true),sa=Math.max(sd,snap(ka*path.length/samples,false))
    const base={role:'link' as const,preserveLinkGeometry:true as const}
    // LK9 / FD2: measure the complete tangent run, including both curved transitions.
    const flightFeed=path.length<STEADY_FEED_RUN_MM?Math.min(lastCut?.move.f??machine.feedRate,nextCut.f??machine.feedRate):
     feeds.length&&feeds.every(f=>f>0&&f===feeds[0])?feeds[0]:
     Math.max(0,...reference.filter(m=>!m.linkPhase&&m.t!=='rapid').map(m=>m.f??0))||machine.feeds?.fastTraverseRate||machine.rapidRate
    const moves=[...pathMoves(path,0,sd,{...base,f:flightFeed,linkPhase:'departure'}),...pathMoves(path,sd,sa,{...base,f:flightFeed}),...pathMoves(path,sa,path.length,{...base,f:flightFeed,linkPhase:'arrival'})]
    let tail:Point=from
    if(!moves.length||moves.some(m=>{const l=m.t==='feed'?Math.hypot(m.x-tail.x,m.y-tail.y):1;tail=m;return l<TINY_SEGMENT_MM}))continue
    const end=moves[moves.length-1];end.x=to.x;end.y=to.y;end.z=to.z
    const sameRoute=(r:readonly IrMove[])=>r.length===moves.length&&r.every((m,k)=>m.x===moves[k].x&&m.y===moves[k].y&&m.z===moves[k].z&&m.t===moves[k].t)
    probes++;authoredStats.tangentProbes++
    try {
     const probe=planNonCuttingLink({from,to,cutter,stock,machine,clearanceZ,materialTopZ:input.materialTopZ,
      retract:proofRetract,retractTravelCount:2,proofBounds:input.proofBounds,materialBounds:input.materialBounds,authoredCandidates:[moves],authoredArcs:true,authoredOnly:true,
      allowLocalRoof:true,proofMarginMm:margin,minimumStockGapMm:machine.floorHopMm??DEFAULT_FLOOR_HOP_MM,minimumTravelZ:input.minimumTravelZ,
      acceptsCandidate:(start,r)=>sameRoute(r)&&(!input.acceptsCandidate||input.acceptsCandidate(start,r))})
     if(sameRoute(probe.moves)){authoredStats.tangent++;return probe.moves}
    } catch { /* keep the proved reference */ }
   }
  }
  const emitTangent=(moves:IrMove[])=>{const linkAt=out.length;for(const m of moves)emit(m);reports.push({from,original,start:linkAt,end:out.length})}
  // G21 (owner 11-14): the engine's loopback is the tangent solve. Its fillets meet the exit and
  // entry rides at contacts slid along them, so it leaves and joins the wall tangent. It is kept,
  // level at the pass depth, under the same link proof as every other return (P1-B): a short
  // departure off the ride and arrival onto the next one (linkPhase, at most the wall-transition
  // length, ending where the full side gap holds), and a flight between them that keeps the full
  // side gap. planNonCuttingLink's own route proof decides; nothing else may stand in for it.
  // An arrival lacking full cutter clearance is a cutting re-entry (rule below): an authored
  // return is never kept as a link into it.
  const arrivalTouches=input.stockProven!==false&&runtime.intrusion(stock,{x0:to.x,y0:to.y,z0:to.z,x1:to.x,y1:to.y,z1:to.z},actual).intrusionMm>-.05&&
   !((occupiedZ(to)??Infinity)<=to.z||onPriorCut(to))
  if(input.stockProven!==false&&!arrivalTouches&&input.keepAuthored?.(original)&&original.every(m=>m.t==='feed'&&m.z===from.z)) {
   const sideGap=stock.cell<=.05?standoffMm('standing_stock'):Math.max(standoffMm('standing_stock'),runtime.floorHop(machine))
   const lateral:CutterSpec={kind:'flat',diameter:cutter.diameter+2*(sideGap+margin)}
   // Finished walls are exempt from the side gap, standing stock is not (the planner's own rule).
   const gapAt=(p:Point)=>{const pose={x0:p.x,y0:p.y,z0:p.z,x1:p.x,y1:p.y,z1:p.z};return runtime.clearGap?runtime.clearGap(stock,pose,lateral):runtime.clear(stock,pose,lateral)}
   const limit=wallTransitionLengthMm(Math.max(stock.cell,margin/Math.SQRT1_2))
   const span=(k0:number,k1:number)=>{let s=0;for(let k=k0;k<=k1;k++)s+=Math.hypot(original[k].x-(original[k-1]??from).x,original[k].y-(original[k-1]??from).y);return s}
   let dep=-1,arr=-1
   for(let k=0;k<original.length-1&&span(0,k)<=limit;k++)if(gapAt(original[k])){dep=k;break}
   for(let k=original.length-1;k>dep+1&&span(k,original.length-1)<=limit;k--)if(gapAt(original[k-1])){arr=k;break}
   if(dep>=0&&arr>dep) {
    const steadyFeed=span(0,original.length-1)<STEADY_FEED_RUN_MM?lastCut?.move.f??machine.feedRate:undefined
    const labeled:IrMove[]=original.map((m,k)=>({x:m.x,y:m.y,z:m.z,t:'feed' as const,role:'link' as const,f:steadyFeed??m.f,preserveLinkGeometry:true as const,
     ...(k<=dep?{linkPhase:'departure' as const}:k>=arr?{linkPhase:'arrival' as const}:{})}))
    const sameRoute=(r:readonly IrMove[])=>r.length===labeled.length&&r.every((m,k)=>m.x===labeled[k].x&&m.y===labeled[k].y&&m.z===labeled[k].z)
    let proved=false
    try {
     const probe=planNonCuttingLink({from,to,cutter,stock,machine,clearanceZ,materialTopZ:input.materialTopZ,
      retract:[rapid({...from,z:clearanceZ}),rapid({...to,z:clearanceZ}),{...to,t:'feed',role:'plunge',f:machine.plungeRate,preserveLinkGeometry:true}],retractTravelCount:2,proofBounds:input.proofBounds,materialBounds:input.materialBounds,authoredCandidates:[labeled],authoredOnly:true,
      allowLocalRoof:true,proofMarginMm:margin,minimumStockGapMm:machine.floorHopMm??DEFAULT_FLOOR_HOP_MM,minimumTravelZ:input.minimumTravelZ,
      acceptsCandidate:(start,r)=>sameRoute(r)&&(!input.acceptsCandidate||input.acceptsCandidate(start,r))})
     proved=sameRoute(probe.moves)
    } catch { proved=false }
    // Architect 11-13 ruling 1: travel that only the bare cutter proves (not the proof margin)
    // may remove what the field hides, so it is a cutting step, never a link. Keep the authored
    // return only where its wall transitions clear the margin too; otherwise re-plan as on main.
    if(proved) {let a:Point=from;proved=labeled.every(m=>{const ok=!m.linkPhase||runtime.clear(stock,{x0:a.x,y0:a.y,z0:a.z,x1:m.x,y1:m.y,z1:m.z},actual);a=m;return ok})}
    if(proved) {
     const tangent=tangentLink(labeled)
     if(tangent){emitTangent(tangent);continue}
     authoredStats.kept++
     const linkAt=out.length
     for(const m of labeled)emit(m)
     reports.push({from,original,start:linkAt,end:out.length})
     continue
    }
   }
   authoredStats.outsideCleared++
  }
  // An arrival lacking full cutter clearance is a cutting re-entry. Stop the
  // rapid above its standing stock, retain its exact endpoint as an explicit
  // plunge, and charge that entry in both alternatives. Never call it a Link.
  const hit=runtime.intrusion(stock,{x0:to.x,y0:to.y,z0:to.z,x1:to.x,y1:to.y,z1:to.z},actual)
  const knownArrival=(occupiedZ(to)??Infinity)<=to.z||(hit.intrusionMm>-.05&&onPriorCut(to))
  const bound=input.proofBounds,r=actual.diameter/2,material=input.materialBounds
  const outsideProof=bound&&(to.x-r<bound.minX||to.x+r>bound.maxX||to.y-r<bound.minY||to.y+r>bound.maxY)
  const outsideMaterial=material&&(to.x+r<=material.minX||to.x-r>=material.maxX||to.y+r<=material.minY||to.y-r>=material.maxY||to.z>=material.maxZ)
  const arrivalZ=input.stockProven===false?clearanceZ:outsideProof&&!outsideMaterial&&!knownArrival?Math.max(to.z,input.materialTopZ+.05):!knownArrival&&hit.intrusionMm>-.05?Math.max(to.z,to.z+hit.intrusionMm+.05):to.z
  const retract:IrMove[]=[rapid({...from,z:clearanceZ}),rapid({...to,z:clearanceZ}),rapid({...to,z:arrivalZ})]
  if(arrivalZ>to.z)retract.push({...to,t:'feed',role:'plunge',f:machine.plungeRate,preserveLinkGeometry:true})
  // Prove the emitted arc, never its endpoint chord. These chords are routing
  // candidates only; physical removal remains confined to cutting moves.
  const authored:IrMove[]=[]
  let a=from
  for(const m of original) {
   input.sweeps(a,m,sweep=>{
    const b={x:sweep.x1,y:sweep.y1,z:sweep.z1}
    authored.push({...m,...b,t:m.t==='arc'?'feed':m.t,i:undefined,j:undefined,cw:undefined})
   });a=m
  }
  const route=planNonCuttingLink({from,to,cutter,stock:input.stockProven===false?undefined:stock,machine,clearanceZ,materialTopZ:input.materialTopZ,
   retract,retractTravelCount:3,proofBounds:input.proofBounds,materialBounds:input.materialBounds,authoredCandidates:[authored],
   allowLocalRoof:true,proofMarginMm:margin,minimumStockGapMm:machine.floorHopMm??DEFAULT_FLOOR_HOP_MM,clearedArrival:knownArrival?to:undefined,acceptsCandidate:input.acceptsCandidate,minimumTravelZ:input.minimumTravelZ,
   ...(new3d&&ROUTED&&input.routedStayDown!==false?{fedCorridorFeedMmMin:lastCut?.move.f??machine.feedRate}:{})})
  let chosen=[...route.moves,...retract.slice(route.resumeEntryAt)]
  // WO-2. A pass that ends against a wall cannot keep the 1 mm side gap, so
  // its low flight climbs over the wall; a slice that starts with a feed plunge
  // from the stock top re-enters a channel that is already cleared below it.
  // Alternatives, each proved: step off the wall along a short feed the bare
  // cutter proves empty and link low; or descend clear of the wall beside the
  // plunge bottom and feed on; or arrive at the plunge bottom when it is clear.
  // The fastest complete continuation, plunge included, is kept.
  const next=program[i]
  const plunge=next&&next.t==='feed'&&next.role==='plunge'&&next.x===to.x&&next.y===to.y&&next.z<to.z?next:undefined
  const target=plunge??to
  const arrival:IrMove[]=[]
  let steppedOff=false
  const bridgeOption=():IrMove[]|undefined=>{
   if(!new3d||!BRIDGE||input.stockProven===false||plunge||!chosen.some(m=>m.z>Math.max(from.z,to.z)+1e-6))return undefined
   if(!departureTangent||!arrivalTangent)return undefined
   const result=proposeCuttingTransition({from:{...from,heading:departureTangent},to:{...to,heading:arrivalTangent},cutter,stock,
    cutFeed:lastCut?.move.f??machine.feedRate,rampAngleDeg:Number(import.meta.env.VITE_ADAPTIVE_3D_BRIDGE_RAMP??2),maxLengthMm:Number(import.meta.env.VITE_ADAPTIVE_3D_BRIDGE_LEN??10)*cutter.diameter,engagementLimitMm:margin})
   if(!result.ok)return undefined
   return !input.acceptsCandidate||input.acceptsCandidate(from,result.moves)?result.moves:undefined
  }
  // The fed low join: up off the pass end to the real cutter's roof along the join's own line plus the cleared-floor
  // standoff, across, down onto the next start, at the cutting feed. Proved as the finish microhop proves its crossing:
  // the bare cutter clear across at that height and straight down onto the start. Only a LOW join (within the floor
  // hop); a fed climb over a column is not offered. Rapids keep the side gap; nothing rapid comes closer to a wall.
  const realRoofJoin=():IrMove[]|undefined=>{
   if(!new3d||!REAL_ROOF||input.stockProven===false)return undefined
   const ends=Math.max(from.z,to.z),tol=runtime.intrusionToleranceMm
   const z=realCutterRoofZ(stock,from,to,ends,cutter)+standoffMm('cleared_floor')
   if(z-ends>runtime.floorHop(machine)+1e-9)return undefined
   if(runtime.intrusion(stock,{x0:from.x,y0:from.y,z0:z,x1:to.x,y1:to.y,z1:z},cutter).intrusionMm>tol)return undefined
   if(runtime.intrusion(stock,{x0:to.x,y0:to.y,z0:z,x1:to.x,y1:to.y,z1:to.z},cutter).intrusionMm>tol)return undefined
   const f=lastCut?.move.f??machine.feedRate
   // Onto an entry that plunges, the join comes down onto the plunge's top and the engine's own plunge follows.
   const moves:IrMove[]=[{x:from.x,y:from.y,z,t:'feed',role:'link',f},{x:to.x,y:to.y,z,t:'feed',role:'link',f},{x:to.x,y:to.y,z:to.z,t:'feed',role:'link',f},...(plunge?[plunge]:[])]
   return !input.acceptsCandidate||input.acceptsCandidate(from,moves)?moves:undefined
  }
  if(input.stockProven!==false&&(plunge||chosen.some(m=>m.z>Math.max(from.z,to.z)+runtime.floorHop(machine)+1e-6))) {
   let best=runtime.price(from,plunge?[...chosen,plunge]:chosen,machine),replaced=false
   const options=detachedLinks(from,target,clearanceZ,!!plunge)
   const bridge=bridgeOption();if(bridge)options.push(bridge)
   const join=realRoofJoin();if(join)options.push(join)
   if(plunge&&cutterPose(plunge)) {const direct=plan(from,plunge,clearanceZ);if(direct)options.push(direct.moves)}
   // Architect 11-13 ruling 1: a level step along a wall the bare cutter just
   // cut. The bare cutter proves it, the proof margin does not: it may remove
   // what the field hides, so it is a stepover (a cutting role) at the cutting
   // feed, never a non-cutting link. Its radial bite is at most the proof
   // margin. Priced by time with the other options. Spec DI1: being a cut, it never runs
   // back against the cut it leaves or the cut it joins (no cutting on a loop-back).
   const forward=(t:{x:number,y:number}|undefined)=>!t||(target.x-from.x)*t.x+(target.y-from.y)*t.y>=0
   if(Math.abs(target.z-from.z)<=1e-9&&Math.hypot(target.x-from.x,target.y-from.y)>1e-9&&forward(departureTangent)&&forward(arrivalTangent)&&
    (!bound||!(Math.min(from.x,target.x)-r<bound.minX||Math.max(from.x,target.x)+r>bound.maxX||Math.min(from.y,target.y)-r<bound.minY||Math.max(from.y,target.y)+r>bound.maxY))) {
    const wall={x0:from.x,y0:from.y,z0:from.z,x1:target.x,y1:target.y,z1:target.z}
    const step:IrMove={x:target.x,y:target.y,z:target.z,t:'feed',role:'stepover',f:lastCut?.move.f??machine.feedRate}
    if(runtime.intrusion(stock,wall,cutter).intrusionMm<=runtime.intrusionToleranceMm&&
     runtime.intrusion(stock,wall,actual).intrusionMm>runtime.intrusionToleranceMm&&
     (!input.acceptsCandidate||input.acceptsCandidate(from,[step])))options.push([step])
   }
   for(const option of options) {
    const time=runtime.price(from,option,machine)
    if(time<best){best=time;chosen=option;replaced=true;steppedOff=true}
   }
   if(plunge) {
    i++
    // The engine's entry stub sits within float noise of the plunge bottom the
    // route ends on; keeping it adds a sub-micron back-step. Drop it whichever
    // route won, so cuts never depend on the link (WO-1579).
    if(!replaced)arrival.push(plunge)
    const stub=program[i]
    if(stub&&stub.t==='feed'&&Math.hypot(stub.x-plunge.x,stub.y-plunge.y,stub.z-plunge.z)<1e-6)i++
   }
  } else {
   // A floor hop (rising no more than the floor hop) is offered the bridge too, priced against it.
   const bridge=bridgeOption()
   if(bridge&&runtime.price(from,bridge,machine)<runtime.price(from,chosen,machine)){chosen=bridge;steppedOff=true}
  }
  // Keep the complete round-1 route/entry choice first. Shape refinement must
  // never make a small lifted arrival beat an already proved lower return.
  let unrefined=chosen
  if(input.stockProven!==false) {
   const prefix=chosen.findIndex(input.isCutting),count=prefix<0?chosen.length:prefix
   if(count>0) {
    const feedOf=(move:IrMove|undefined):number|undefined=>{
     if(!move||move.t==='rapid')return
     return move.f??(move.role&&move.role!=='rapid'?machine.feeds?.[IR_ROLE_TO_RATE[move.role]]:undefined)??
      (move.role==='plunge'?machine.plungeRate:machine.feedRate)
    }
    const previousFeed=feedOf(lastCut?.move),followingFeed=feedOf(arrival[0]??program[i])
    const changes=(route:readonly IrMove[])=>{
     let last=previousFeed,total=0
     for(const feed of [...route.map(feedOf),followingFeed])if(feed!==undefined){if(last!==undefined&&Math.abs(feed-last)>.01)total++;last=feed}
     return total
    }
    const baseChanges=changes(chosen)
    const endpoint=chosen[count-1],baseline=runtime.price(from,chosen,machine)
    const next=count<chosen.length?cutTangent(endpoint,chosen[count],false):arrivalTangent
    try {
     const refined=planNonCuttingLink({from,to:endpoint,cutter,stock,machine,clearanceZ,materialTopZ:input.materialTopZ,
      retract:chosen,retractTravelCount:count,refineOnly:true,departureTangent,arrivalTangent:next,
      maximumTimeMs:baseline+airTimeCreditMs,
      proofBounds:input.proofBounds,materialBounds:input.materialBounds,allowLocalRoof:true,proofMarginMm:margin,
      clearedArrival:cutterPose(endpoint)?endpoint:undefined,minimumStockGapMm:machine.floorHopMm??DEFAULT_FLOOR_HOP_MM,minimumTravelZ:input.minimumTravelZ,
      acceptsCandidate:(start,moves)=>{
       if(input.acceptsCandidate&&!input.acceptsCandidate(start,moves))return false
       const option=retainFeeds([...moves,...chosen.slice(count)])
       return changes(option)<=changes(chosen)&&runtime.price(from,option,machine)<=baseline+airTimeCreditMs
      }})
     // Spend only time already saved by earlier proved refinements. Uniform
     // air links retain the cutting feed when faster phase feeds would add
     // switches. This lets a rounded minimum-gap apex replace a cusp without
     // increasing the program's air time, lifts or feed changes.
     function retainFeeds(moves:IrMove[]):IrMove[] {
      return changes(moves)>changes(chosen)&&moves.every(m=>m.t!=='rapid'&&m.role==='link')
       ?moves.map(m=>({...m,f:previousFeed??machine.feedRate})):moves
     }
     const option=retainFeeds([...refined.moves,...chosen.slice(count)]),time=runtime.price(from,option,machine)
     const lift=(moves:readonly IrMove[])=>moves.reduce((n,m,k)=>n+(m.role==='link'||m.t==='rapid'?Math.max(0,m.z-(moves[k-1]??from).z):0),0)
     if(time<=baseline+airTimeCreditMs&&lift(option)<=lift(chosen)+1e-9&&changes(option)<=changes(chosen)) {
      chosen=option;airTimeCreditMs+=time<=baseline?(baseline-time)*.25:baseline-time
     }
    } catch { /* Retain the independently proved original route. */ }
    const feed=previousFeed??machine.feedRate,time=runtime.price(from,chosen,machine)
    if(chosen.length&&chosen.every(m=>m.t!=='rapid'&&m.role==='link')) {
     const uniform=chosen.map(m=>({...m,f:feed})),cost=runtime.price(from,uniform,machine)-time
     // Architect 11-12: no feed change on a run under about 2 mm. A short level
     // stay-down keeps the cut feed it leaves without spending time credit.
     const shortLevel=(route:readonly IrMove[])=>{
      let run=0,at:Point=from
      for(const m of route){run+=Math.hypot(m.x-at.x,m.y-at.y);at=m}
      return run<STEADY_FEED_RUN_MM&&route.every(m=>Math.abs(m.z-from.z)<=1e-9)
     }
     const short=shortLevel(chosen)
     // The rule is a rule, not a time trade: whole-operation pricing (where the faster feed
     // always wins) compares the baseline with this proposal, so the proved baseline route
     // keeps the cut feed as well when it is itself a short level stay-down. Feeds only.
     if(unrefined.length&&unrefined.every(m=>m.t!=='rapid'&&m.role==='link')&&shortLevel(unrefined)) {
      const steady=unrefined.map(m=>({...m,f:feed}))
      if(changes(steady)<changes(unrefined))unrefined=steady
     }
     if((short||cost<=airTimeCreditMs)&&changes(uniform)<changes(chosen)){
      chosen=uniform;if(!short)airTimeCreditMs-=Math.max(0,cost)
     }
    }
    // A sharp straight fallback uses the operator's lead-out feed when the
    // saved time and avoided switches can pay for it. Retain most of both
    // savings; never increase the program's total feed-switch count.
    feedChangeCredit+=Math.max(0,baseChanges-changes(chosen))*.25
    const departure=chosen[0],leadOut=machine.feeds?.leadOutRate
    if(departure?.linkPhase==='departure'&&departureTangent&&leadOut&&previousFeed&&leadOut<previousFeed*.9) {
     const heading=cutTangent(from,departure,false)
     if(heading.x*departureTangent.x+heading.y*departureTangent.y<0) {
      const slow=chosen.map(m=>m.linkPhase==='departure'?{...m,f:Math.min(feedOf(m)??previousFeed,leadOut)}:m)
      const extraTime=runtime.price(from,slow,machine)-runtime.price(from,chosen,machine),extraChanges=changes(slow)-changes(chosen)
      if(extraTime<=airTimeCreditMs&&extraChanges<=feedChangeCredit) {
       chosen=slow;airTimeCreditMs-=Math.max(0,extraTime);feedChangeCredit-=Math.max(0,extraChanges)
      }
     }
    }
   }
  }
  // Prove proposals against stock at this point, but replay only the baseline
  // cuts. Refinement cannot change a cutting move or its starting pose: later
  // stock certificates must remain valid whichever proposals win on time.
  const base=clampLinkFeeds(from,[...unrefined,...arrival],machine)
  const option=clampLinkFeeds(from,[...chosen,...arrival],machine)
  const cuts=(moves:readonly IrMove[])=>moves.flatMap((m,k)=>input.isCutting(m)?[{move:m,from:moves[k-1]??from}]:[])
  const oldCuts=cuts(base),newCuts=cuts(option)
  const lastBase=base.at(-1)??from,lastOption=option.at(-1)??from
  const sameCuts=lastBase.x===lastOption.x&&lastBase.y===lastOption.y&&lastBase.z===lastOption.z&&oldCuts.length===newCuts.length&&oldCuts.every((old,k)=>{
   const next=newCuts[k]
   return old.from.x===next.from.x&&old.from.y===next.from.y&&old.from.z===next.from.z&&
    Object.keys({...old.move,...next.move}).every(key=>old.move[key as keyof IrMove]===next.move[key as keyof IrMove])
  })
  // A refinement that cuts (the proved wall step-off) stays a choice for whole-program pricing.
  if(!arrival.length&&!option.some(m=>m.role==='stepover'||input.isCutting(m))) {
   const tangent=tangentLink(base)
   if(tangent){emitTangent(tangent);continue}
  }
  const linkAt=out.length
  for(const m of base)emit(m)
  if(sameCuts&&JSON.stringify(base)!==JSON.stringify(option))proposals.push({start:linkAt,end:out.length,moves:option})
  reports.push({from,original,start:linkAt,end:out.length})
  const [liftReason,liftDetail]=steppedOff
   ? ['no-proved-stay-down','a proved step-off or side descent beat climbing over the wall'] as const
   : plannerLiftReason(route)
  tagIrLifts(out,linkAt,liftReason,liftDetail)
  const proposal=proposals.at(-1)
  if(proposal?.start===linkAt) {
   const tagged=[rapid(from),...proposal.moves]
   tagIrLifts(tagged,1,liftReason,liftDetail);proposal.moves=tagged.slice(1)
  }
 }
 const selected=chooseFasterLinkRefinements(out,proposals,machine)
 // Report the route that actually won, after complete-operation pricing.
 let offset=0
 for(const report of reports) {
  const proposal=proposals.find(p=>p.start===report.start)
  const start=report.start+offset
  // Accepted proposals retain their move object identities through the splice.
  const accepted=proposal&&selected[start]===proposal.moves[0]
  const count=accepted?proposal.moves.length:report.end-report.start
  input.onRoute?.(report.from,report.original,selected.slice(start,start+count))
  offset+=count-(report.end-report.start)
 }
 return selected
}
