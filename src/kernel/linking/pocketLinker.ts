import { standoffMm } from './standoffs'
import { nonCuttingToolpathMove } from './toolpathMove'
import type { LiftReason, ToolpathMove } from '../../types'
import { planNonCuttingLink, type RasterLinkContext } from './nonCuttingLink'
import { linkRuntime, type CutterSpec, type LinearSweep } from './runtime'
import type { IrMove } from './ir'
import {entryFallback,reportEntry,zigzagEntry} from '../notices/entryReport'
import {sampleArcMovesForLinearConsumers} from '../estimators/time/arcSampling'
import { openAirFeedProved } from './openAirCrossing'
import { workholdingClear, type LinkWorkholdingProof } from './workholdingProof'
import { cuttingTransitionSync, readLocalStock, resample, sequentialEngagement } from './cuttingTransition'

export interface PocketCutSweep extends LinearSweep { proofOnly?: boolean }

export interface PocketLinkInput {
  context: RasterLinkContext
  cutter: CutterSpec
  /** Conservative removal profile; null means this tool cannot credit removal. */
  removalCutter?: CutterSpec | null
  clearanceZ: number
  retractZ: number
  materialTopZ: number
  entryRampTan?: number
  onEntryNotice?(message:string):void
  /** Family supplies conservative linear sweeps for its original arcs. */
  cutSweeps(index: number): readonly PocketCutSweep[]
  /** Family-declared radial/wall-stock advances are cutting pass geometry. */
  isCuttingAdvance?(move:ToolpathMove):boolean
  /** Only the family may extend its selected cutting entry into fresh stock. */
  entryContinuation?(arrival:ToolpathMove,safeZ:number):readonly ToolpathMove[]|undefined
  /** Spec S1: the setup's modelled clamps, vises and fixtures, for every link this linker proves. */
  workholding?: LinkWorkholdingProof
  /** Spec ST6: a stretch of ring cutting that the live stock proves cuts nothing (open air
   *  beyond the stock edge, or space already emptied) is crossed through the shared open-air
   *  crossing proof. False keeps every such stretch as authored feed. */
  openAirCrossings?: boolean
  /** False when the operator set Step lead-in to None: every ring-to-ring step stays the
   *  family's own straight step, never a mix of straight and bridged. Default true. */
  ringStepLeads?: boolean
  /** Exact family geometry protects allowance that the stock grid cannot resolve. */
  ringStepPreservesAllowance?(from: ToolpathMove, pieces: readonly IrMove[]): boolean
}

/** Spec LK9 / FD2: a short air stretch keeps the cutting feed. Inside a pocket a G0 is only
 *  worth its stop and start over a stretch at least two cutter diameters long (never under 2 mm). */
const minOpenAirStretchMm = (cutterDiameter: number) => Math.max(2, 2 * cutterDiameter)

/** LK9 (TOOLPATH-SPEC 4.4, Architect 11-12): a short stay-down under 2 mm keeps the cut feed. */
export const STEADY_FEED_RUN_MM = 2

/**
 * G22 (P4-3): which pieces of a ring-step bridge fly at the fast traverse feed. A wholly
 * proved bridge flies end to end. Otherwise each stretch of consecutive pieces that is
 * itself proved in open air (the shared proof, pieces checked against the stock as it stands
 * before the bridge, so the bridge's own cut never credits it) flies when it is at least
 * LK9's 2 mm; the pieces that bite stock, and any shorter air stretch, keep the cutting feed.
 */
export function ringStepAirPieces(sweeps: readonly LinearSweep[], wholeAir: boolean, proved?: (run: readonly LinearSweep[]) => boolean): boolean[] {
  if (wholeAir) return sweeps.map(() => true)
  const flies = sweeps.map(() => false)
  if (!proved) return flies
  const length = (run: readonly LinearSweep[]) => run.reduce((s, q) => s + Math.hypot(q.x1 - q.x0, q.y1 - q.y0, q.z1 - q.z0), 0)
  for (let a = 0; a < sweeps.length;) {
    if (!proved([sweeps[a]])) { a++; continue }
    let b = a
    while (b + 1 < sweeps.length && proved([sweeps[b + 1]])) b++
    const run = sweeps.slice(a, b + 1)
    // The run as a whole: the workholding is proved over the stretch the machine actually flies.
    if (length(run) >= STEADY_FEED_RUN_MM && proved(run)) for (let k = a; k <= b; k++) flies[k] = true
    a = b + 1
  }
  return flies
}

/** How far a ring point may sit off the published arc, mm (well inside the 1 mm gap the air link is proved with). */
const AIR_ARC_FIT_MM = 0.005
/** The one circle through a run of level chords, when every point lies on it within 5 microns
 *  and the run turns one way through less than a full turn; otherwise nothing. */
function airArc(from: {x:number;y:number;z:number}, run: readonly ToolpathMove[]): {type:'arc_cw'|'arc_ccw';cx:number;cy:number}|undefined {
  const pts=[from,...run],a=pts[0],b=pts[pts.length>>1],c=pts[pts.length-1]
  if(pts.some(p=>p.z!==a.z))return undefined
  const d=2*(a.x*(b.y-c.y)+b.x*(c.y-a.y)+c.x*(a.y-b.y))
  if(Math.abs(d)<1e-9)return undefined
  const aa=a.x*a.x+a.y*a.y,bb=b.x*b.x+b.y*b.y,cc=c.x*c.x+c.y*c.y
  const cx=(aa*(b.y-c.y)+bb*(c.y-a.y)+cc*(a.y-b.y))/d,cy=(aa*(c.x-b.x)+bb*(a.x-c.x)+cc*(b.x-a.x))/d,r=Math.hypot(a.x-cx,a.y-cy)
  if(!(r>0.05)||!Number.isFinite(r))return undefined
  let total=0,sign=0
  for(let k=1;k<pts.length;k++) {
    const p=pts[k-1],q=pts[k]
    if(Math.abs(Math.hypot(q.x-cx,q.y-cy)-r)>AIR_ARC_FIT_MM)return undefined
    const turn=Math.atan2((p.x-cx)*(q.y-cy)-(p.y-cy)*(q.x-cx),(p.x-cx)*(q.x-cx)+(p.y-cy)*(q.y-cy))
    if(Math.abs(turn)<1e-12)return undefined
    if(sign&&Math.sign(turn)!==sign)return undefined
    sign=Math.sign(turn);total+=Math.abs(turn)
  }
  if(total>=2*Math.PI-1e-3)return undefined
  return {type:sign>0?'arc_ccw':'arc_cw',cx,cy}
}

/** Test and report seam: each ring-to-ring step, bridged or refused by name. */
export const pocketRingStepProbe: { on?: (outcome: { bridged: boolean; refusal?: string; detail?: string; air?: boolean; airMm?: number }) => void } = {}


const isArc = (m: ToolpathMove) => (m.type === 'arc_cw' || m.type === 'arc_ccw') && m.cx !== undefined && m.cy !== undefined
/** XY direction of travel where move a -> m ends (atEnd) or starts. */
function headingOf(a: {x:number;y:number}, m: ToolpathMove, atEnd: boolean): {x:number;y:number} {
  if (!isArc(m)) return {x:m.x-a.x,y:m.y-a.y}
  const at=atEnd?m:a,x=at.x-m.cx!,y=at.y-m.cy!,sign=m.type==='arc_cw'?-1:1
  return {x:-y*sign,y:x*sign}
}

const explicitTravel = (m: ToolpathMove) => m.type === 'rapid' || m.role === 'rapid' ||
  (m.role === 'link' && !m.motionRole) || m.role === 'fast_traverse'
const rapid = (p: {x: number; y: number; z: number}): IrMove => ({x:p.x,y:p.y,z:p.z,t:'rapid',role:'rapid'})
const cuttingEntry = (m: ToolpathMove) => m.type === 'feed' &&
  (m.role === 'plunge' || m.role === 'helix' || m.role === 'ramp')
const entryMove = (m: ToolpathMove): IrMove => ({x:m.x,y:m.y,z:m.z,t:'feed',
  role:m.role==='plunge'?'plunge':'ramp',f:m.feed})

/** Spec L6: diagnostic tags only; shared proof and time comparison own motion. */
function linkLiftReason(kind:'stay-down'|'floor-hop'|'retract'):[LiftReason,string] {
  if(kind==='retract')return ['no-proved-stay-down','retract: no lower route proved, or none within the retract time']
  if(kind==='floor-hop')return ['no-proved-stay-down','floor hop: no stay-down proved within the retract time']
  return ['no-proved-stay-down','stay-down route rises over standing stock']
}
function tagLifts(from:ToolpathMove,moves:readonly ToolpathMove[],reason:LiftReason,detail?:string):ToolpathMove[] {
  let previous=from
  return moves.map(m=>{
    const tagged=m.z>previous.z+1e-9&&!m.liftReason?{...m,liftReason:reason,...(detail?{liftReasonDetail:detail}:{})}:m
    previous=m
    return tagged
  })
}

/**
 * Pocket owns cutting rings, stepover advances, entries and candidate endpoints.
 * Only travel is replaced. Replay is strictly before each decision, never a
 * future ring, and deliberate cutting stepovers retain their original records.
 */
export function linkPocketMoves(moves: ToolpathMove[], input: PocketLinkInput): ToolpathMove[] {
  if (moves.length < 2) return moves
  const runtime = linkRuntime(), stock = runtime.stock(input.context,input.cutter)
  const out: ToolpathMove[] = [moves[0]]
  const poses = new Map<string, Array<{x:number;y:number;z:number}>>()
  const key = (p:{x:number;y:number}) => `${Math.round(p.x*1e8)},${Math.round(p.y*1e8)}`
  const candidate=(m:ToolpathMove)=>explicitTravel(m)||(m.role==='stepover'&&!input.isCuttingAdvance?.(m))
  const arrivals=new Map<number,Set<number>>()
  for(const m of moves)if(candidate(m)||cuttingEntry(m)){
    const x=Math.round(m.x*1e8),y=Math.round(m.y*1e8)
    for(let dx=-1;dx<=1;dx++){const row=arrivals.get(x+dx)??new Set<number>();for(let dy=-1;dy<=1;dy++)row.add(y+dy);arrivals.set(x+dx,row)}
  }
  const remember = (p:{x:number;y:number;z:number}) => {
    if(!arrivals.get(Math.round(p.x*1e8))?.has(Math.round(p.y*1e8)))return
    const k=key(p)
    // Only an authored arrival can use a prior-pose certificate.
    const list=poses.get(k)??[]
    const same=list.find(q=>Math.abs(q.x-p.x)<1e-9&&Math.abs(q.y-p.y)<1e-9)
    if(same)same.z=Math.min(same.z,p.z)
    else list.push(p)
    poses.set(k,list)
  }
  // No later decision can use removal after the final transfer. The final
  // vertical exit is already a subset of the actual cutter pose.
  let lastTransfer=moves.length-1
  while(lastTransfer>0&&explicitTravel(moves[lastTransfer])&&moves[lastTransfer].x===moves[lastTransfer-1].x&&
    moves[lastTransfer].y===moves[lastTransfer-1].y&&moves[lastTransfer].z>=moves[lastTransfer-1].z)lastTransfer--
  while(lastTransfer>0&&!candidate(moves[lastTransfer]))lastTransfer--
  const clearedPose = (to:{x:number;y:number;z:number}) => {
    // A trigonometric endpoint can straddle a bucket boundary by one ulp.
    // Search adjacent buckets, then require the original geometric tolerance.
    const x=Math.round(to.x*1e8),y=Math.round(to.y*1e8)
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
      const pose=poses.get(`${x+dx},${y+dy}`)?.find(p=>Math.abs(p.x-to.x)<1e-9&&Math.abs(p.y-to.y)<1e-9&&p.z<=to.z)
      if(pose)return pose
    }
    return undefined
  }
  // Consecutive collinear cut samples describe the same exact swept capsule.
  // Coalesce their replay only; saved/emitted cutting records stay untouched.
  let pending:LinearSweep|undefined
  // Chord replay under-approximates arc removal by 0.001 mm in radius.
  // The engine samples arcs at <=0.1 mm / 1 degree (sagitta <0.00022 mm).
  const removal=input.removalCutter===undefined?input.cutter:input.removalCutter
  const replayCutter=removal&&{...removal,diameter:Math.max(removal.diameter-0.002,removal.diameter/2)}
  const flush=()=>{if(stock&&pending&&replayCutter&&Math.min(pending.z0,pending.z1)<input.materialTopZ)runtime.remove(stock,pending,replayCutter);pending=undefined}
  const replay=(s:LinearSweep)=>{
    remember({x:s.x1,y:s.y1,z:s.z1})
    if(pending){
      const contiguous=pending.x1===s.x0&&pending.y1===s.y0&&pending.z1===s.z0
      if(contiguous&&pending.z0===pending.z1&&s.z0===s.z1&&
        ((pending.x0===pending.x1&&s.x0===s.x1&&(pending.y1-pending.y0)*(s.y1-s.y0)>=0)||
         (pending.y0===pending.y1&&s.y0===s.y1&&(pending.x1-pending.x0)*(s.x1-s.x0)>=0))){
        pending={...pending,x1:s.x1,y1:s.y1,z1:s.z1};return
      }
      const a=[pending.x1-pending.x0,pending.y1-pending.y0,pending.z1-pending.z0]
      const b=[s.x1-s.x0,s.y1-s.y0,s.z1-s.z0]
      const cross=Math.hypot(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0])
      if(pending.x1===s.x0&&pending.y1===s.y0&&pending.z1===s.z0&&cross<1e-12&&a[0]*b[0]+a[1]*b[1]+a[2]*b[2]>=0){
        pending={...pending,x1:s.x1,y1:s.y1,z1:s.z1};return
      }
      flush()
    }
    pending=s
  }
  const stepovers=new Map<number,boolean>()
  const travel = (index:number):boolean => {
    const b=moves[index]
    if(explicitTravel(b)){flush();return true}
    if(!stock||b.role!=='stepover'||b.type!=='feed'||input.isCuttingAdvance?.(b))return false
    const known=stepovers.get(index)
    if(known!==undefined)return known
    flush()
    let end=index
    while(end+1<moves.length&&moves[end+1].role==='stepover'&&moves[end+1].type==='feed'&&!input.isCuttingAdvance?.(moves[end+1]))end++
    // A Bezier/radial advance is one deliberate cutting transition. If ANY
    // piece bites stock, keep the whole transition exactly, including air pieces.
    // Only a wholly empty transition is a non-cutting candidate.
    let empty=true
    for(let i=index;i<=end&&empty;i++){
      const a=moves[i-1],b=moves[i]
      empty=runtime.intrusion(stock,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},
        {...input.cutter,diameter:input.cutter.diameter+2*stock.cell*Math.SQRT1_2}).intrusionMm<=runtime.intrusionToleranceMm
    }
    for(let i=index;i<=end;i++)stepovers.set(i,empty)
    return empty
  }
  // Spec ST6 (item a): which ring moves cut nothing is the family's material question,
  // answered from the live stock with the cutter grown by the grid's half-cell diagonal
  // (the same test the stepover advances use above). Whether such a stretch may be crossed
  // at speed is the shared linker's one open-air proof (openAirFeedProved): stock gap,
  // G0 at the lower end, workholding. No Pocket-local proof.
  const stockBottomZ=Math.max(input.context.remaining?.bottomZ??-Infinity,input.context.stockBounds?.minZ??-Infinity)
  const crossings=input.openAirCrossings!==false&&!!stock&&!!replayCutter&&Number.isFinite(stockBottomZ)
  const replayUntil=crossings?moves.length:lastTransfer
  const airCut=(index:number):boolean=>{
    const b=moves[index]
    if(!stock||b.role!=='cut'||b.motionRole||(b.type!=='feed'&&b.type!=='arc_cw'&&b.type!=='arc_ccw')||candidate(b))return false
    const sweeps=input.cutSweeps(index)
    if(!sweeps.length||sweeps.some(sweep=>sweep.proofOnly))return false
    const grown={...input.cutter,diameter:input.cutter.diameter+2*stock.cell*Math.SQRT1_2}
    return sweeps.every(sweep=>runtime.intrusion(stock,sweep,grown).intrusionMm<=runtime.intrusionToleranceMm)
  }
  const pushCut=(index:number)=>{
    if(stock&&index<replayUntil) for(const sweep of input.cutSweeps(index)) {
      if(sweep.proofOnly)remember({x:sweep.x1,y:sweep.y1,z:sweep.z1})
      else replay(sweep)
    }
    out.push(...tagLifts(out[out.length-1],[moves[index]],'level-change'))
  }
  // The owner 2026-11-18 ("Why are some straight lines and some sweeping lead-out/lead-in between
  // rings"), Architect ruling the same hour: every ring-to-ring step is ONE shape, the shared
  // stay-down bridge (cuttingTransitionSync): it leaves the ring it ends along that ring's
  // tangent and joins the next along its tangent. Proved here before it replaces the family's
  // step: its bite is no deeper than the step it replaces or the ring it joins; it cuts nothing
  // that step and that ring would not cut (so walls, islands and the final stock are the same);
  // the whole assembly clears the workholding. A step that cuts runs at the cutting feed; a step
  // proved in open air runs at the fast traverse feed like the air part of a ring. A refusal is
  // named and the family's own step (or the planner's link) stays.
  const ringStep=(first:number,last:number,arrival:number,cuttingAdvance:boolean):boolean=>{
    const report=(refusal:string,detail?:string)=>{pocketRingStepProbe.on?.({bridged:false,refusal,...(detail?{detail}:{})});return false}
    const from=out[out.length-1],before=out[out.length-2],to=moves[arrival],next=moves[arrival+1]
    if(input.ringStepLeads===false||!stock||!replayCutter||!before||!next)return false
    if(from.type==='rapid'||explicitTravel(next)||next.role!=='cut'||next.z!==to.z)return false
    if(to.z!==from.z)return false
    // A step the family wrote as lift, cross and plunge has no path at depth of its own.
    // Only the family's own cutting advance is credited as a cut; a link or a lift removes nothing.
    const level=cuttingAdvance&&arrival===last&&moves.slice(first,last+1).every(m=>m.z===from.z&&m.type!=='rapid')
    if(Math.hypot(to.x-from.x,to.y-from.y)<1e-6)return false
    flush()
    const authored=(level?[from,...moves.slice(first,last+1)]:[from]).map(p=>({x:p.x,y:p.y,z:p.z}))
    // The next ring from where the step joins it: its first stretch for the bite, all of it near the curve for the proof.
    let ringEnd=arrival
    while(ringEnd+1<moves.length&&moves[ringEnd+1].role==='cut'&&!explicitTravel(moves[ringEnd+1])&&moves[ringEnd+1].z===to.z)ringEnd++
    const stretch=[{x:to.x,y:to.y,z:to.z}]
    for(let k=arrival+1,run=0;k<=ringEnd&&run<2*input.cutter.diameter;k++)for(const sweep of input.cutSweeps(k)){
      run+=Math.hypot(sweep.x1-sweep.x0,sweep.y1-sweep.y0);stretch.push({x:sweep.x1,y:sweep.y1,z:sweep.z1})
    }
    const stepBite=level?sequentialEngagement(stock,input.cutter,resample(authored)):{worstMm:0},ringBite=sequentialEngagement(stock,input.cutter,resample(stretch))
    if(!stepBite||!ringBite)return report('too-long')
    const feeds=input.context.motion.feeds,cutFeed=feeds?.feedRate??input.context.motion.feedRate
    // A symmetric biarc can bow beyond the next ring beside a corner. Try
    // unequal tangent distances in the shared curve builder, retaining the
    // original landing and both tangents. Only level cutting advances try these
    // alternatives; lifted/non-cutting links retain their existing route.
    // Every candidate owes the SAME cut,
    // engagement, allowance and workholding proofs; no refused curve is credited.
    let accepted: {result: Extract<ReturnType<typeof cuttingTransitionSync>, {ok:true}>;
      points: {x:number;y:number;z:number}[]; sweeps: LinearSweep[]} | undefined
    let refusal: {name:string;detail?:string} = {name:'no-tangent-curve'}
    for(const tangentRatio of level?[1,0.5,2,0.25,4]:[1]) {
      const result=cuttingTransitionSync({tangentRatio,from:{x:from.x,y:from.y,z:from.z,heading:headingOf(before,from,true)},
        to:{x:to.x,y:to.y,z:to.z,heading:headingOf(to,next,false)},cutter:input.cutter,stock,cutFeed,rampAngleDeg:10,
        engagementLimitMm:Math.max(stepBite.worstMm,ringBite.worstMm)+runtime.intrusionToleranceMm})
      if(!result.ok){refusal={name:result.refusal,detail:result.detail};continue}
      if (input.ringStepPreservesAllowance && !input.ringStepPreservesAllowance(from, result.moves)) {
        refusal={name:'island-allowance'};continue
      }
      const points=[{x:from.x,y:from.y,z:from.z},...result.moves.map(m=>({x:m.x,y:m.y,z:m.z}))]
      const sweeps=points.slice(1).map((b,k)=>({x0:points[k].x,y0:points[k].y,z0:points[k].z,x1:b.x,y1:b.y,z1:b.z}))
      // Cuts nothing new: on a local copy of the stock with the family's step and the next ring
      // removed, the bridge meets no standing material.
      const reach=input.cutter.diameter,box=points.reduce((b,p)=>({minX:Math.min(b.minX,p.x),minY:Math.min(b.minY,p.y),maxX:Math.max(b.maxX,p.x),maxY:Math.max(b.maxY,p.y)}),
        {minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity})
      const near=(s:LinearSweep)=>Math.max(s.x0,s.x1)>=box.minX-reach&&Math.min(s.x0,s.x1)<=box.maxX+reach&&Math.max(s.y0,s.y1)>=box.minY-reach&&Math.min(s.y0,s.y1)<=box.maxY+reach
      const local=readLocalStock(stock,input.cutter,[...points,...authored])
      const field=local&&runtime.stock({remaining:local},input.cutter)
      if(!field){refusal={name:'too-long'};continue}
      for(let k=1;k<authored.length;k++)runtime.remove(field,{x0:authored[k-1].x,y0:authored[k-1].y,z0:authored[k-1].z,x1:authored[k].x,y1:authored[k].y,z1:authored[k].z},replayCutter)
      for(let k=arrival+1;k<=ringEnd;k++)for(const sweep of input.cutSweeps(k))if(!sweep.proofOnly&&near(sweep))runtime.remove(field,sweep,replayCutter)
      const worstOutside=sweeps.reduce((w,sweep)=>Math.max(w,runtime.intrusion(field,sweep,input.cutter).intrusionMm),0)
      if(worstOutside>runtime.intrusionToleranceMm){refusal={name:'outside-cut',detail:`from (${from.x.toFixed(2)}, ${from.y.toFixed(2)}, ${from.z.toFixed(2)}) role ${from.role} to (${to.x.toFixed(2)}, ${to.y.toFixed(2)}): ${worstOutside.toFixed(3)} mm, curve ${result.lengthMm.toFixed(2)} mm, ring ${ringEnd-arrival} moves, credited ${level}`};continue}
      if(!workholdingClear(input.workholding,points[0],points.slice(1))){refusal={name:'workholding'};continue}
      accepted={result,points,sweeps};break
    }
    if(!accepted)return report(refusal.name,refusal.detail)
    const {result,points,sweeps}=accepted
    const airProof={cutter:input.cutter,stock,stockBottomZ,workholding:input.workholding}
    const air=crossings&&openAirFeedProved(sweeps,airProof)
    const flies=ringStepAirPieces(sweeps,air,crossings?(run:readonly LinearSweep[])=>openAirFeedProved(run,airProof):undefined)
    const fast=feeds?.fastTraverseRate??input.context.motion.rapidRate
    // P1-48: with Minimize Z travel off the fixed heights raise every low link to Retract. A
    // G22 middle between two stepover pieces is part of the step, and openAirFeedProved is the
    // full standing-stock gap at its own height plus the workholding, which is the Architect
    // 11-13 floor stay-down proof: it stays at the level (no lift and no rapid back down).
    // Only the partly-air step is marked; Minimize on keeps its moves byte for byte.
    const stayDown=!air&&input.context.minimumTravelZ!==undefined?{floorStayDown:true as const}:{}
    // Pieces of one arc are published as that arc (AR5); replay keeps the short chords.
    let at=from
    for(let k=0;k<result.moves.length;) {
      const m=result.moves[k]
      // A step that cuts keeps the family's own role for a ring step (the feed pass and the
      // Pocket checks read 'stepover') at the cutting feed; a stretch in open air is travel.
      const role=flies[k]?'fast_traverse' as const:'stepover' as const
      const feed=flies[k]?fast:cutFeed
      let n=1
      if(m.t==='arc') {
        const cx=points[k].x+m.i!,cy=points[k].y+m.j!
        let sweep=Math.abs(Math.atan2((points[k].x-cx)*(m.y-cy)-(points[k].y-cy)*(m.x-cx),(points[k].x-cx)*(m.x-cx)+(points[k].y-cy)*(m.y-cy)))
        for(;k+n<result.moves.length;n++) {
          const q=result.moves[k+n],a=points[k+n]
          if(flies[k+n]!==flies[k])break
          if(q.t!=='arc'||!!q.cw!==!!m.cw||Math.abs(a.x+q.i!-cx)>1e-7||Math.abs(a.y+q.j!-cy)>1e-7)break
          const turn=Math.abs(Math.atan2((a.x-cx)*(q.y-cy)-(a.y-cy)*(q.x-cx),(a.x-cx)*(q.x-cx)+(a.y-cy)*(q.y-cy)))
          if(sweep+turn>=Math.PI)break
          sweep+=turn
        }
        const end=result.moves[k+n-1]
        at={type:m.cw?'arc_cw':'arc_ccw',x:end.x,y:end.y,z:end.z,cx,cy,role,feed,...(flies[k]?stayDown:{})}
      } else at={type:'feed',x:m.x,y:m.y,z:m.z,role,feed,...(flies[k]?stayDown:{})}
      out.push(at)
      if(!flies[k])for(let j=k;j<k+n;j++)replay(sweeps[j])
      k+=n
    }
    pocketRingStepProbe.on?.({bridged:true,air,...(!air&&flies.some(Boolean)?{airMm:+sweeps.reduce((s,q,j)=>s+(flies[j]?Math.hypot(q.x1-q.x0,q.y1-q.y0):0),0).toFixed(3)}:{})})
    return true
  }
  for (let i=1;i<moves.length;) {
    if (!travel(i)) {
      if(crossings)flush()
      if(moves[i].role==='stepover'&&moves[i].type==='feed') {
        let end=i
        while(end+1<moves.length&&moves[end+1].role==='stepover'&&moves[end+1].type==='feed'&&!travel(end+1))end++
        if(ringStep(i,end,end,true)){i=end+1;continue}
        for(;i<=end;i++)pushCut(i)
        continue
      }
      if(crossings&&airCut(i)) {
        // Air removes nothing, so the stock is the same for every move of the stretch.
        let end=i,length=Math.hypot(moves[i].x-moves[i-1].x,moves[i].y-moves[i-1].y)
        while(end+1<moves.length&&!travel(end+1)&&airCut(end+1)){end++;length+=Math.hypot(moves[end].x-moves[end-1].x,moves[end].y-moves[end-1].y)}
        // Architect ruling 2026-11-18 on PR #1309 (quality first; spec ST5, L1): the stretch is
        // the ring itself, followed through the air as a fed link at the fast traverse feed.
        // No G0 at depth and no corner where it leaves or joins the cut. A move that is not
        // proved with the full gap (the ends, beside the stock) keeps its cutting feed.
        if(length>=minOpenAirStretchMm(input.cutter.diameter)) {
          const fast=input.context.motion.feeds?.fastTraverseRate??input.context.motion.rapidRate
          let run:ToolpathMove[]=[]
          // A run of proved chords that lie on one circle is published as that arc (owner
          // 11-14, AR5: true arcs in the kernel), so the machine holds the fast feed round it.
          const flushRun=()=>{
            // Longest arc first from each point; what fits no circle stays the ring's own chords.
            for(let k=0;k<run.length;) {
              const from=out[out.length-1]
              let n=0,best:ReturnType<typeof airArc>
              for(let m=3;k+m<=run.length;m++){const arc=airArc(from,run.slice(k,k+m));if(!arc)break;best=arc;n=m}
              if(best){out.push({...run[k+n-1],...best,role:'fast_traverse',feed:fast});k+=n}
              else{out.push({...run[k],role:'fast_traverse',feed:fast});k++}
            }
            run=[]
          }
          for(;i<=end;i++) {
            const sweeps=input.cutSweeps(i)
            if(!openAirFeedProved(sweeps,{cutter:input.cutter,stock,stockBottomZ,workholding:input.workholding})){flushRun();pushCut(i);continue}
            if(moves[i].type!=='feed'){flushRun();out.push({...moves[i],role:'fast_traverse',feed:fast});continue}
            run.push(moves[i])
          }
          flushRun()
          continue
        }
        for(;i<=end;i++)pushCut(i)
        continue
      }
      pushCut(i); i++; continue
    }
    let end=i
    while(end+1<moves.length && travel(end+1)) end++
    const from=out[out.length-1]
    let travelTo=moves[end]
    // The final exit has no next pass to link to. Its authored vertical lift
    // occupies a subset of the just-cut pose and stays exactly as authored.
    if(end===moves.length-1 && moves.slice(i,end+1).every(m=>m.x===from.x&&m.y===from.y&&m.z>=from.z)) {
      out.push(...tagLifts(from,moves.slice(i,end+1),'end-of-op')); break
    }
    // L1/L2: price the complete transfer, including its original cutting entry.
    // A retract-plane endpoint hides the next ring's already-cleared arrival
    // from the shared planner and forces a redundant lift followed by a plunge.
    // Only the shared stock proof may omit an air prefix of this entry.
    let entryEnd=end
    while(entryEnd+1<moves.length && cuttingEntry(moves[entryEnd+1]) &&
      moves[entryEnd+1].z<=moves[entryEnd].z)entryEnd++
    let authoredEntry=moves.slice(end+1,entryEnd+1)
    // A step between rings on one level that the family or the stock judged empty, or wrote as
    // lift, cross and plunge: the same bridge first.
    if(ringStep(i,end,entryEnd,false)){i=entryEnd+1;continue}
    const down=authoredEntry[0]
    if(!input.context.operatorPlunge && down?.role==='plunge' && down.x===travelTo.x && down.y===travelTo.y
      && down.z<travelTo.z && (!stock || runtime.intrusion(stock,
        {x0:down.x,y0:down.y,z0:travelTo.z,x1:down.x,y1:down.y,z1:down.z},input.cutter).intrusionMm>1e-3)) {
      // These re-entries were authored by ring/island/finish linking, not by an
      // operator choosing Plunge. Only the family's actual next cutter path is
      // available as geometry evidence; never invent a helix through its islands.
      const next:ToolpathMove[]=[down]
      for(let k=entryEnd+1;k<moves.length&&next.length<256;k++) {
        const m=moves[k]
        if(explicitTravel(m)||m.z!==down.z)break
        next.push(m)
      }
      const path=sampleArcMovesForLinearConsumers(next,{maxChordMm:.1,maxAngleDeg:1,maxSegmentsPerArc:65536})
      const startZ=Math.max(travelTo.z,input.materialTopZ+standoffMm('material_top'))
      const choice=entryFallback({ramp:()=>zigzagEntry(path,startZ,input.entryRampTan??Math.tan(3*Math.PI/180))})
      const notice={chosen:'Straight descent' as const,at:{x:down.x,y:down.y},reason:'remaining stock blocks the planned descent'}
      reportEntry(input.onEntryNotice,{...notice,used:choice?choice.kind:'skip'})
      if(!choice) {
        i=entryEnd+1
        while(i<moves.length&&!explicitTravel(moves[i]))i++
        continue
      }
      // x/y/z only: the zigzag's closing vertex copies the authored plunge, role and all.
      authoredEntry=choice.value.map(p=>({type:'feed',role:'ramp',x:p.x,y:p.y,z:p.z,
        feed:input.context.motion.feeds?.rampRate??input.context.motion.feedRate}))
      travelTo={...travelTo,z:startZ}
    }
    // A sampled helix can straddle the previous floor. Offer that exact point
    // on the original segment, avoiding a gratuitous rise to the sample above
    // it. This splits a linear entry segment without changing its geometry.
    for(let k=0;k<authoredEntry.length;k++){
      const a=authoredEntry[k-1]??travelTo,b=authoredEntry[k]
      if(a.z>from.z&&b.z<from.z){
        const t=(from.z-a.z)/(b.z-a.z)
        authoredEntry.splice(k,0,{...b,x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y),z:from.z})
        break
      }
    }
    const to=authoredEntry.at(-1)??travelTo
    const roof=Math.max(input.retractZ,input.materialTopZ+standoffMm('standing_stock'),from.z,travelTo.z,to.z,input.context.minimumTravelZ??-Infinity)
    const retract=[rapid({...from,z:roof}),rapid({...travelTo,z:roof}),rapid(travelTo),...authoredEntry.map(entryMove)]
    const request={from,to,stock,cutter:input.cutter,retract,retractTravelCount:3,
      candidates:authoredEntry.length
        ?[{moves:moves.slice(i,end+1).map(rapid),resumeEntryAt:3}]
        :[moves.slice(i,end+1).map(rapid)],
      // A fed straight link needs no floor hop. The shared linker still proves
      // the whole cutter and standing-stock gap, then prices it on this machine.
      authoredCandidates:[[{...to,t:'feed' as const,role:'link' as const,
        f:input.context.motion.feeds?.fastTraverseRate??input.context.motion.rapidRate}]],
      clearedArrival:clearedPose(to)??clearedPose(travelTo),
      retractZ:input.retractZ,clearanceZ:Math.max(input.clearanceZ,roof),materialTopZ:input.materialTopZ,
      minimumTravelZ:input.context.minimumTravelZ,machine:input.context.motion,workholding:input.workholding}
    let result,entry:readonly ToolpathMove[]=authoredEntry
    try {result=planNonCuttingLink(request)}catch(error){
      if(!(error instanceof Error)||!error.message.includes('the retract entry crosses remaining stock'))throw error
      const safeZ=Math.max(input.materialTopZ+standoffMm('standing_stock'),travelTo.z,input.context.minimumTravelZ??-Infinity)
      const continuation=input.entryContinuation?.(travelTo,safeZ)
      if(!continuation?.length)throw error
      if(continuation.some(m=>m.type!=='feed'||(m.role!=='helix'&&m.role!=='plunge')||!(m.feed!>0)))throw new Error('Pocket: invalid cutting entry continuation')
      const last=continuation[continuation.length-1]
      if(last.x!==travelTo.x||last.y!==travelTo.y||last.z!==travelTo.z)throw new Error('Pocket: entry continuation lost the original start')
      entry=[...continuation,...authoredEntry]
      const alternative=[rapid({...from,z:roof}),rapid({...travelTo,z:roof}),rapid({...travelTo,z:safeZ}),
        ...entry.map(entryMove)]
      result=planNonCuttingLink({...request,retract:alternative,retractTravelCount:3})
    }
    const [reason,detail]=linkLiftReason(result.kind)
    const published:ToolpathMove[]=[]
    for(const m of result.moves)published.push(nonCuttingToolpathMove(m,published.at(-1)??from))
    out.push(...tagLifts(from,published,reason,detail))
    if(entry.length)for(const m of entry.slice(Math.max(0,result.resumeEntryAt-3))){
      const a=out[out.length-1]
      if(stock)replay({x0:a.x,y0:a.y,z0:a.z,x1:m.x,y1:m.y,z1:m.z})
      out.push(m)
    }
    i=entryEnd+1
  }
  return out
}
