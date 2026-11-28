import { standoffMm } from './standoffs'
import { landingIntrusion } from './landingProof'
import { stampLiftProofCell } from './liftTags'
import { nonCuttingToolpathMove } from './toolpathMove'
import type { LiftReason, ToolpathMove } from '../../types'
import type { IrMove } from './ir'
import { emittedLinkTimeMs, planNonCuttingLink, type RasterLinkContext } from './nonCuttingLink'
import { linkRuntime, type CutterSpec, type LinearSweep } from './runtime'
import type { LinkWorkholdingProof } from './workholdingProof'
import { entryFallback, zigzagEntry, reportEntry, type EntrySwitch } from '../notices/entryReport'

/** Removal evidence under-removes: the cutter 0.002 mm narrower about the same tip. A bull keeps
 *  its corner unless that exceeds the shrunk radius (a full-radius bull): then the corner is the
 *  radius, a smaller ball with the same tip, still inside the tool. */
function shrunkRemoval(cutter: CutterSpec): CutterSpec {
  const diameter=Math.max(cutter.diameter-0.002,cutter.diameter/2)
  return cutter.kind==='bull' ? {...cutter,diameter,cornerRadius:Math.min(cutter.cornerRadius,diameter/2)} : {...cutter,diameter}
}
export interface FaceLinkInput {
  context: RasterLinkContext
  cutter: CutterSpec
  removalCutter: CutterSpec | null
  clearanceZ: number
  retractZ: number
  materialTopZ: number
  /** Original family arc/line samples. Never sample a replacement as removal. */
  samples(index: number): readonly ToolpathMove[]
  isCut(move: ToolpathMove): boolean
  /** Omitting unnecessary removal evidence is conservative. */
  replayCuts?: boolean
  /** Profile entries keep their authored axial stops and exact start poses. */
  preserveAxialTravel?: boolean
  /** Final publication proof: preserve chosen routes; only raise uncertified travel. */
  preserveTravel?: boolean
  /** Finished solid is excluded from the flight gap, never from cutter clearance. */
  preserveFinishedSurfaceGap?: boolean
  /** Dropped finish runs invalidate their old rapid-arrival certificates.
   * Recreate a vertical cutting entry only when that arrival cannot be proved. */
  reentryFeed?: number
  acceptsCandidate?: (from: {x:number;y:number;z:number}, route: readonly IrMove[]) => boolean
  /** P1 D10 (rule 11): the operator's Entry type and Ramp angle, used where a pass
   * start lands in standing stock. Absent keeps the old refusal there. */
  entry?: { type: 'plunge' | 'ramp_linear'; rampAngleDeg: number }
  /** Spec S1: the setup's modelled clamps, vises and fixtures, for every link this linker proves. */
  workholding?: LinkWorkholdingProof
  /** Item (c), the owner 11-17 (spec ST5): Transition = Smooth. The family's arc turn between two
   * passes is always emitted. Proved clear of stock and workholding it is a fed link; otherwise
   * the same arcs run as cutting moves at the cutting feed. Never a hop, never a refusal. */
  keepTurns?: boolean
  /** TOOLPATH-SPEC E-NOTICE: where an entry is switched, one line per place (folded per operation). */
  onEntryNotice?: (message: string) => void
}
const travel = (m: ToolpathMove) => m.type === 'rapid' || m.role === 'rapid' || m.role === 'link' && !m.motionRole
const rapid = (p: {x:number;y:number;z:number}): IrMove => ({t:'rapid',role:'rapid',x:p.x,y:p.y,z:p.z})

/** Face owns cuts and candidate geometry; the shared contract owns travel proof
 * and choice. Ring advances/spiral attachments never enter this travel branch. */
export function linkFaceMoves(moves: ToolpathMove[], input: FaceLinkInput): ToolpathMove[] {
  if (moves.length < 2) return moves
  const runtime = linkRuntime()
  const firstCut=moves.findIndex(m=>!travel(m))
  let lastCut=moves.length-1
  while(lastCut>0&&travel(moves[lastCut]))lastCut--
  const noTransfers=!moves.some((m,i)=>i>firstCut&&i<lastCut&&travel(m))
  // A continuous Face has no between-pass link. Its original entry is already
  // above the complete material envelope; the shared unknown-field branch can
  // certify it without allocating/replaying a full dexel field.
  const envelopeEntry=noTransfers&&moves.slice(1,firstCut).every((b,i)=>{
    const a=moves[i]
    return a.x===b.x&&a.y===b.y&&b.z>=a.z || Math.min(a.z,b.z)>=input.materialTopZ+standoffMm('standing_stock')
  })
  const stock=envelopeEntry?undefined:runtime.stock(input.context,input.cutter)
  const out: ToolpathMove[] = [moves[0]]
  // Spec L6 (tags only): every rise this linker emits or keeps names why it
  // lifts. A family's own reason is kept. Never changes geometry or G-code.
  const tagLifts=(start:number,reason:LiftReason,detail:string)=>{
    for(let k=Math.max(1,start);k<out.length;k++) {
      const m=out[k]
      if(m.liftReason||!(m.z>out[k-1].z+1e-6))continue
      out[k]={...m,liftReason:reason,liftReasonDetail:detail}
    }
  }
  const resultReason=({kind,fallbackReason}:ReturnType<typeof planNonCuttingLink>):[LiftReason,string]=>kind==='retract'
    ? fallbackReason==='retract-faster' ? ['retract-faster','a lower route was proved, but the retract is faster on this machine']
      : ['no-proved-stay-down','no lower route was proved']
    : kind==='floor-hop' ? ['no-proved-stay-down','floor hop: no stay-down route was proved']
    : ['no-proved-stay-down','a stay-down route climbs over standing stock']
  const poses = new Map<string, {x:number;y:number;z:number}>()
  const key = (p:{x:number;y:number}) => `${p.x},${p.y}`
  const arrivals = new Set(moves.filter(travel).map(key))
  const remember = (p:ToolpathMove) => {
    if(!arrivals.has(key(p)) || (!input.removalCutter && input.cutter.kind!=='vbit')) return
    const previous=poses.get(key(p))
    if(!previous || p.z<previous.z) poses.set(key(p),{x:p.x,y:p.y,z:p.z})
  }
  let lastTransfer=moves.length-1
  while(lastTransfer>0 && travel(moves[lastTransfer]) && moves[lastTransfer].x===moves[lastTransfer-1].x &&
    moves[lastTransfer].y===moves[lastTransfer-1].y && moves[lastTransfer].z>=moves[lastTransfer-1].z) lastTransfer--
  while(lastTransfer>0 && !travel(moves[lastTransfer])) lastTransfer--
  const removal=input.removalCutter && shrunkRemoval(input.removalCutter)
  // As in Pocket, consecutive collinear samples have exactly the same swept
  // capsule. Coalesce only removal evidence; every emitted cut stays untouched.
  let pending:LinearSweep|undefined
  const flush=()=>{
    if(stock&&removal&&pending&&Math.min(pending.z0,pending.z1)<input.materialTopZ)runtime.remove(stock,pending,removal)
    pending=undefined
  }
  const replay=(s:LinearSweep)=>{
    if(pending&&pending.x1===s.x0&&pending.y1===s.y0&&pending.z1===s.z0){
      const a=[pending.x1-pending.x0,pending.y1-pending.y0,pending.z1-pending.z0]
      const b=[s.x1-s.x0,s.y1-s.y0,s.z1-s.z0]
      const cross=Math.hypot(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0])
      if(cross<1e-12&&a[0]*b[0]+a[1]*b[1]+a[2]*b[2]>=0){pending={...pending,x1:s.x1,y1:s.y1,z1:s.z1};return}
    }
    flush();pending=s
  }
  for(let i=1;i<moves.length;) {
    const move=moves[i]
    if(!travel(move)) {
      if(input.isCut(move)) {
        remember(move)
        if(stock && removal && input.replayCuts !== false && i<lastTransfer) {
          const points=input.samples(i)
          for(let k=1;k<points.length;k++) {
            const a=points[k-1],b=points[k]
            const sweep:LinearSweep={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
            replay(sweep)
          }
        }
      }
      out.push(move); i++; continue
    }
    flush()
    let end=i
    while(end+1<moves.length && travel(moves[end+1])) end++
    const from=out[out.length-1],to=moves[end]
    const bounds=input.context.stockBounds, prior=input.context.remaining?.bounds
    const materialBounds=bounds && prior ? {minX:Math.min(bounds.minX,prior.minX),minY:Math.min(bounds.minY,prior.minY),minZ:Math.min(bounds.minZ,prior.minZ),
      maxX:Math.max(bounds.maxX,prior.maxX),maxY:Math.max(bounds.maxY,prior.maxY),maxZ:Math.max(bounds.maxZ,prior.maxZ)} : bounds
    if(input.preserveTravel) {
      const original=moves.slice(i,end+1)
      const route=original.flatMap((move,j)=>{
        if(move.role==='link'&&(move.type==='arc_cw'||move.type==='arc_ccw')) {
          const a=moves[i+j-1]
          return [{...rapid(move),t:'arc' as const,role:'link' as const,f:move.feed,linkPhase:move.linkPhase,
            i:move.cx!-a.x,j:move.cy!-a.y,cw:move.type==='arc_cw',preserveLinkGeometry:true as const}]
        }
        return input.samples(i+j).slice(1).map(m=>({...rapid(m),
          ...(m.type==='rapid'||m.role==='rapid'?{}:{t:'feed' as const,role:'link' as const,f:m.feed,linkPhase:m.linkPhase,preserveLinkGeometry:m.preserveLinkGeometry})}))
      })
      const request:Parameters<typeof planNonCuttingLink>[0]={from,to,stock,cutter:input.cutter,retract:route,retractTravelCount:route.length,
        clearedArrival:poses.get(key(to)),materialBounds,preserveRetract:true,preserveRetractStops:false,materialTopZ:input.materialTopZ,
        preserveFinishedSurfaceGap:input.preserveFinishedSurfaceGap,
        retractZ:input.retractZ,clearanceZ:Math.max(input.clearanceZ,input.context.minimumTravelZ??-Infinity,...route.map(m=>m.z)),
        minimumTravelZ:input.context.minimumTravelZ,floorStayDown:!input.context.authoredMaterialOnly,machine:input.context.motion,acceptsCandidate:input.acceptsCandidate}

      let result:ReturnType<typeof planNonCuttingLink>,landing:ToolpathMove|undefined,leaving:ToolpathMove|undefined,raisedReturn=false,restEntry:ToolpathMove[]|undefined
      const prove=()=>{
        try {return planNonCuttingLink(request)} catch(error) {
          if(route.some(m=>m.t==='arc'&&m.linkPhase)) {
            // A retained predecessor field can reject a tangent arc which a
            // finer live field accepted. Re-prove the straight wall transition
            // before considering any additional lift or cutting re-entry.
            const straight=route.flatMap((m,j)=>m.linkPhase&&route[j+1]?.linkPhase===m.linkPhase?[]:
              [{...m,...(m.linkPhase?{t:'feed' as const,i:undefined,j:undefined,cw:undefined}:{})}])
            try {return planNonCuttingLink({...request,retract:straight,retractTravelCount:straight.length})} catch { /* normal raised proof below */ }
          }
          throw error
        }
      }
      try {result=prove()} catch(error) {
        raisedReturn=true
        // Rest removal can invalidate a neighboring flight's old phase
        // boundary. Keep its XY route above the complete stock, then descend
        // vertically into a pose independently proved with the physical tool.
        // The repaired route receives the normal full-gap and assembly checks.
        const pose={x0:to.x,y0:to.y,z0:to.z,x1:to.x,y1:to.y,z1:to.z}
        const domain=input.context.remaining?.bounds??input.context.stockBounds,r=input.cutter.diameter/2
        const covered=domain&&to.x-r>=domain.minX&&to.x+r<=domain.maxX&&to.y-r>=domain.minY&&to.y+r<=domain.maxY
        // E1 (P1-F2b): a raised return rapids only down to one standing-stock
        // gap over the material actually under the arrival, then feeds the
        // last stretch as a plunge. No rapid ends at, or in, standing stock.
        const hoverOver=(z:number):IrMove[]=>{
          const top=stock?runtime.intrusion(stock,pose,input.cutter).materialTopZ:-Infinity
          const hover=Math.min(z,Math.max(to.z,Number.isFinite(top)?top:to.z)+standoffMm('standing_stock'))
          return hover<z?[rapid({...to,z:hover})]:[]
        }
        const plunge:IrMove={...rapid(to),t:'feed',role:'plunge',f:input.context.motion.plungeRate}
        const plungeLanding:ToolpathMove={type:'feed',role:'plunge',x:to.x,y:to.y,z:to.z,feed:input.context.motion.plungeRate}
        if(stock&&covered&&original.some(m=>m.linkPhase)&&runtime.clear(stock,pose,input.cutter)) {
          const z=Math.max(request.clearanceZ,input.materialTopZ+standoffMm('standing_stock'))
          const raisedAt=(z:number)=>{
            const travel:IrMove[]=[rapid({...from,z}),...route.map(m=>rapid({...m,z})),...hoverOver(z)]
            return planNonCuttingLink({...request,retract:[...travel,plunge],retractTravelCount:travel.length,
              preserveRetractStops:true,clearedArrival:to})
          }
          // P1-LINK-LADDER (D13 follow-up): before the clearance plane, hop link_hop above
          // the highest remaining stock under the kept route's own XY legs, proved in full.
          let top=-Infinity
          for(let j=0,a:{x:number;y:number}=from;j<route.length;a=route[j],j++) {
            const b=route[j]
            top=Math.max(top,runtime.intrusion(stock,{x0:a.x,y0:a.y,z0:request.clearanceZ,x1:b.x,y1:b.y,z1:request.clearanceZ},{kind:'flat',diameter:input.cutter.diameter}).materialTopZ)
          }
          // No stock under the legs at all (a route around the block's edge): hop
          // link_hop over the route's own ends; the full proof still decides.
          const hopZ=Number.isFinite(top)?Math.max(from.z,to.z,top+standoffMm('link_hop')):Math.max(from.z,to.z)+standoffMm('link_hop')
          let hopped:ReturnType<typeof planNonCuttingLink>|undefined
          if(hopZ<z&&(!input.acceptsCandidate||input.acceptsCandidate(from,[rapid({...from,z:hopZ}),...route.map(m=>rapid({...m,z:hopZ})),plunge]))) {
            try {hopped=raisedAt(hopZ)} catch(hopError) {if(!(hopError instanceof Error)||hopError.message!=='link contract: the retract entry crosses remaining stock')throw hopError}
          }
          result=hopped??raisedAt(z)
          landing=plungeLanding
        } else if(!input.reentryFeed && error instanceof Error && error.message==='link contract: the retract entry crosses remaining stock') {
          // P1-F2b (spec S4): a link another family proved on its own stock
          // replay can fail this final proof. Do not refuse a toolpath that a
          // higher travel plane makes safe: lift to the retract plane, then the
          // clearance plane, each proved in full. When neither proves, say why:
          // setup heights at or under the stock top, or the original refusal.
          // The arrival pose itself must already be clear: cutting a fresh
          // re-entry is only allowed through reentryFeed (the branch below).
          // P1-LINK-LADDER (D13): before any plane, hop link_hop above the
          // highest remaining stock (part included) under the link line.
          const lineTop=stock?runtime.intrusion(stock,{x0:from.x,y0:from.y,z0:request.clearanceZ,x1:to.x,y1:to.y,z1:request.clearanceZ},{kind:'flat',diameter:input.cutter.diameter}).materialTopZ:NaN
          const hopZ=Number.isFinite(lineTop)?Math.max(from.z,to.z,lineTop+standoffMm('link_hop')):NaN
          const planes=stock&&runtime.clear(stock,pose,input.cutter)?[...(hopZ<input.retractZ?[hopZ]:[]),input.retractZ,request.clearanceZ].filter(z=>Number.isFinite(z)&&z>=Math.max(from.z,to.z)):[]
          let raisedResult:ReturnType<typeof planNonCuttingLink>|undefined,ownEntry:ToolpathMove|undefined
          for(const z of planes) {
            const travel:IrMove[]=[rapid({...from,z}),rapid({...to,z}),...hoverOver(z)]
            if(input.acceptsCandidate&&!input.acceptsCandidate(from,[...travel,plunge]))continue
            try {raisedResult=planNonCuttingLink({...request,retract:[...travel,plunge],retractTravelCount:travel.length,preserveRetractStops:true});break}
            catch(raisedError){if(!(raisedError instanceof Error)||raisedError.message!=='link contract: the retract entry crosses remaining stock')throw raisedError}
          }
          // Spec S4 / E1 / FD3: a finish pass starts beside the stock it finishes. When the
          // kept route ends in the operation's own fed vertical descent onto a pass start the
          // bare cutter is clear at, and only the predecessor field's cell margin reaches that
          // stock, no travel plane can prove the arrival. The route above the descent is
          // proved as travel in full; the descent is the pass's fed entry, at its own feed.
          const lastMove=original.at(-1),above=original.at(-2)??from
          if(!raisedResult&&planes.length&&lastMove&&lastMove.type==='feed'&&above.x===lastMove.x&&above.y===lastMove.y&&above.z>lastMove.z) {
            const kept=route.slice(0,route.length-(input.samples(end).length-1))
            const entry:IrMove={...plunge,f:lastMove.feed??input.context.motion.feedRate}
            // The assembly check judges the travel; the entry is a cutting move, as in the op itself.
            if(kept.length&&(!input.acceptsCandidate||input.acceptsCandidate(from,kept))) {
              try {
                raisedResult=planNonCuttingLink({...request,retract:[...kept,entry],retractTravelCount:kept.length,preserveRetractStops:true})
                raisedReturn=false
                ownEntry={type:'feed',role:'plunge',x:to.x,y:to.y,z:to.z,feed:entry.f!}
              } catch(entryError){if(!(entryError instanceof Error)||entryError.message!=='link contract: the retract entry crosses remaining stock')throw entryError}
            }
            // Rule 11 / spec S1, E1 (Architect ruling 2026-11-18 on PR #1301: Waterline after a
            // rough must generate): the kept descent can also hold a rapid that goes deeper
            // beside a wall than the landing proof allows (tray, 30 mm flute: rapid to Z -1.51
            // and a fed link to Z -5.60, 3.1 mm from a wall whose top is Z 2.0). Then the rapid
            // stops one cleared-floor standoff above where the landing proof is clear, and the
            // rest of the way down is the pass's own entry, at the slower of the feeds that
            // were on that descent.
          }
          // The pass's own plunge follows at the same place: the cutting entry simply starts higher.
          const nextMove=moves[end+1],ownPlunge=!!lastMove&&!!nextMove&&nextMove.type==='feed'&&nextMove.role==='plunge'&&nextMove.x===to.x&&nextMove.y===to.y&&nextMove.z<to.z
          // #1410 medallion (board #3): a finish pass start ON the finished surface. The bare cutter at the arrival
          // meets this field's material by less than the finish microhop band (0.127 mm; the medallion Scallop lead-in:
          // 0.003 mm in a 0.2 mm field), so no plane is offered; the descent below is still the pass's own fed entry,
          // stopped where the column above it is proved clear. Real stock above that band keeps the refusal.
          const onSurface=!planes.length&&!!stock&&runtime.intrusion(stock,pose,input.cutter).materialTopZ-to.z<=standoffMm('finished_surface')
          if(!raisedResult&&stock&&lastMove&&lastMove.type==='feed'&&above.x===lastMove.x&&above.y===lastMove.y&&above.z>lastMove.z&&(planes.length||ownPlunge||onSurface)) {
            {
              let k=route.length-1
              while(k>0&&route[k-1].x===to.x&&route[k-1].y===to.y&&route[k-1].z>=route[k].z)k--
              const over=route[k],descent=route.slice(k+1)
              if(descent.length&&over.x===to.x&&over.y===to.y&&over.z>to.z) {
                const down=(z:number)=>({x0:to.x,y0:to.y,z0:over.z,x1:to.x,y1:to.y,z1:z})
                let lo=to.z,hi=over.z
                while(hi-lo>0.05){const mid=(lo+hi)/2;if(runtime.clear(stock,down(mid),input.cutter)&&landingIntrusion(stock,down(mid),input.cutter)<=0)hi=mid;else lo=mid}
                const stopZ=Math.min(over.z,hi+standoffMm('cleared_floor'))
                const kept=[...route.slice(0,k+1),...(stopZ<over.z?[rapid({...to,z:stopZ})]:[])]
                const feeds=[lastMove.feed,...(ownPlunge?[nextMove.feed]:[])].filter((f):f is number=>f!==undefined&&f>0)
                const entry:IrMove={...plunge,f:feeds.length?Math.min(...feeds):input.context.motion.plungeRate}
                if(!input.acceptsCandidate||input.acceptsCandidate(from,kept)) {
                  try {
                    raisedResult=planNonCuttingLink({...request,retract:[...kept,entry],retractTravelCount:kept.length,preserveRetractStops:true})
                    raisedReturn=false
                    ownEntry={type:'feed',role:'plunge',x:to.x,y:to.y,z:to.z,feed:entry.f!}
                  } catch(entryError){if(!(entryError instanceof Error)||entryError.message!=='link contract: the retract entry crosses remaining stock')throw entryError}
                }
              }
            }
          }
          // LATER-5 (spec E1, E2, E-NOTICE, rule 11; Medallion Waterline after the rough): the pass start
          // itself stands in remaining stock deeper than the finished-surface band, no deeper than the
          // cutter radius, and the kept route ends in a fed vertical descent onto it. That descent is a
          // cutting entry, never travel. Owner 11-13: no automatic plunge into stock (a cutter that is not
          // centre-cutting breaks). A straight descent stays only for a rim sliver (at most 5 % of the
          // face above the start, none under the centre: OP-ADAPTIVE-3D's straight re-plunge bound) or
          // an operator-chosen Plunge. Otherwise the shared ladder: a ramp along the pass, else a side
          // entry from where the pass is clear. Every replacement is said once per operation.
          if(!raisedResult&&stock&&!planes.length&&!onSurface&&lastMove&&lastMove.type==='feed'&&above.x===lastMove.x&&above.y===lastMove.y&&above.z>lastMove.z) {
            const entered=restStockEntry(stock,input,moves,end,route,to)
            if(entered&&(!input.acceptsCandidate||input.acceptsCandidate(from,entered.travel))) {
              try {
                raisedResult=planNonCuttingLink({...request,retract:[...entered.travel,...entered.entry],retractTravelCount:entered.travel.length,preserveRetractStops:true})
                raisedReturn=false
                landing=undefined
                restEntry=entered.entry.map(m=>({type:'feed' as const,role:m.role as 'plunge'|'ramp'|'lead_in',x:m.x,y:m.y,z:m.z,feed:m.f!}))
                if(entered.report)reportEntry(input.onEntryNotice,entered.report)
              } catch(entryError){if(!(entryError instanceof Error)||entryError.message!=='link contract: the retract entry crosses remaining stock')throw entryError}
            }
          }
          // P1-39 (tray 25/40 Pencil, refused since #1445): the operation's own fed wall transitions off a pass end
          // and onto a pass start ON the finished surface. The pass end and the pass start are where the cut is: the
          // bare cutter there meets this field's material by less than the finish microhop band (tray: 0.002 and
          // 0.005 mm in a 0.23 mm field, the pocket corners Pencil finishes), so the fed transition is the pass's own
          // exit or entry, at its own feed and on its own geometry, as a vertical descent is above. The route between
          // them is proved as travel in full; real stock above that band keeps the refusal.
          if(!raisedResult&&stock&&original.length>1) {
            const band=standoffMm('finished_surface')
            const onFinish=(p:{x:number;y:number;z:number})=>runtime.intrusion(stock,{x0:p.x,y0:p.y,z0:p.z,x1:p.x,y1:p.y,z1:p.z},input.cutter).intrusionMm<=band
            const first=original[0],last=original.at(-1)!
            const exit=first.type==='feed'&&first.linkPhase==='departure'&&onFinish(from)&&onFinish(first)?first:undefined
            const enter=last.type==='feed'&&last.linkPhase==='arrival'&&onFinish(to)?last:undefined
            const head=exit?input.samples(i).length-1:0,tail=enter?input.samples(end).length-1:0
            const kept=route.slice(head,route.length-tail)
            const entry:IrMove|undefined=enter&&{...rapid(to),t:'feed',role:'lead_in',f:enter.feed??input.context.motion.feedRate}
            const start=exit?{x:exit.x,y:exit.y,z:exit.z}:from
            if((exit||enter)&&kept.length&&(!input.acceptsCandidate||input.acceptsCandidate(start,kept))) {
              try {
                raisedResult=planNonCuttingLink({...request,from:start,retract:entry?[...kept,entry]:kept,retractTravelCount:kept.length,preserveRetractStops:true})
                raisedReturn=false
                if(exit)leaving={type:'feed',role:'lead_out',x:exit.x,y:exit.y,z:exit.z,feed:exit.feed??input.context.motion.feedRate}
                if(entry)ownEntry={type:'feed',role:'lead_in',x:to.x,y:to.y,z:to.z,feed:entry.f!}
              } catch(entryError){if(!(entryError instanceof Error)||entryError.message!=='link contract: the retract entry crosses remaining stock')throw entryError}
            }
          }
          if(!raisedResult) {
            const stockTop=Math.max(input.materialTopZ,materialBounds?.maxZ??-Infinity)
            throw request.clearanceZ<=stockTop ? new Error('setup heights are below the stock') : error
          }
          result=raisedResult;landing=restEntry?undefined:ownEntry??plungeLanding
        } else {
        if(!input.reentryFeed || !Number.isFinite(input.reentryFeed) || input.reentryFeed<=0 || end+1>=moves.length ||
          !(error instanceof Error) || error.message!=='link contract: the retract entry crosses remaining stock')throw error
        // The original arrival depended on cutting that the rest pass removed.
        // Keep its XY route, prove raised travel, then feed vertically to the
        // exact original start of the next retained cutting entry/pass.
        const raised=route.slice(0,-1)
        const previous=raised.at(-1)??from
        const roof=Math.max(previous.z,to.z,input.context.minimumTravelZ??-Infinity)
        for(const p of [{...previous,z:roof},{...to,z:roof}]) {
          const a=raised.at(-1)??from
          if(a.x!==p.x||a.y!==p.y||a.z!==p.z)raised.push(rapid(p))
        }
        const entry:IrMove={...rapid(to),t:'feed',role:'plunge',f:input.reentryFeed}
        const retract=[...raised,entry]
        if(input.acceptsCandidate&&!input.acceptsCandidate(from,retract))throw error
        result=planNonCuttingLink({...request,retract,retractTravelCount:raised.length})
        landing={type:'feed',role:'plunge',x:to.x,y:to.y,z:to.z,feed:input.reentryFeed}
        }
      }
      const unchanged=!landing&&!leaving&&!restEntry&&result.moves.length===original.length&&result.moves.every((m,j)=>m.x===original[j].x&&m.y===original[j].y&&m.z===original[j].z&&m.t===(original[j].type==='rapid'?'rapid':original[j].type==='arc_cw'||original[j].type==='arc_ccw'?'arc':'feed'))
      // Spec L1 (P1 follow-up): a kept fed flight through cleared air runs as
      // G0 on the same proved straight legs. Tangent arcs and the fed wall
      // transitions (linkPhase) stay feed. Owner 11-07 time gate: the fed
      // flight stays when it is strictly faster on this machine.
      let hopped:IrMove[]|undefined
      // Only legs that do not descend, and never the arrival leg: no rapid ends at the cut (E1).
      const flight=(m:IrMove,j:number)=>j<route.length-1&&m.t==='feed'&&m.role==='link'&&!m.linkPhase&&m.z>=(j?route[j-1]:from).z
      if(unchanged&&stock&&route.some(flight)) {
        const g0=route.map((m,j)=>flight(m,j)?rapid(m):m)
        const motion=input.context.motion
        if(!(emittedLinkTimeMs(from,route,motion)<emittedLinkTimeMs(from,g0,motion))&&(!input.acceptsCandidate||input.acceptsCandidate(from,g0))) {
          try {
            const proved=planNonCuttingLink({...request,retract:g0,retractTravelCount:g0.length})
            if(proved.moves.length===g0.length&&proved.moves.every((m,j)=>m.x===g0[j].x&&m.y===g0[j].y&&m.z===g0[j].z&&m.t===g0[j].t))hopped=proved.moves
          } catch { /* the fed flight stays */ }
        }
      }
      // P1-39: the pass's own fed exit, kept as cutting (replayed) before the proved travel.
      if(leaving) {
        const previous=out.at(-1)!
        if(input.isCut(leaving)) {
          remember(leaving)
          if(stock&&removal&&input.replayCuts!==false){replay({x0:previous.x,y0:previous.y,z0:previous.z,x1:leaving.x,y1:leaving.y,z1:leaving.z});flush()}
        }
        out.push(leaving)
      }
      const linkStart=out.length
      if(hopped)for(const m of hopped)out.push(nonCuttingToolpathMove(m,out.at(-1)))
      else if(unchanged)out.push(...original)
      else for(const m of result.moves)out.push(nonCuttingToolpathMove(m,out.at(-1)))
      if(hopped)tagLifts(linkStart,'no-proved-stay-down','the operation\'s own route, kept by the final stock proof; its flight runs as G0')
      else if(unchanged)tagLifts(linkStart,'no-proved-stay-down','the operation\'s own route, kept by the final stock proof')
      else if(raisedReturn)tagLifts(linkStart,'no-proved-stay-down','the kept route crossed remaining stock, so it was raised')
      else tagLifts(linkStart,...resultReason(result))
      if(landing) {
        const previous=out.at(-1)!
        if(input.isCut(landing)) {
          remember(landing)
          if(stock&&removal&&input.replayCuts!==false)replay({x0:previous.x,y0:previous.y,z0:previous.z,x1:landing.x,y1:landing.y,z1:landing.z})
        }
        out.push(landing)
      }
      for(const m of restEntry??[]) {
        const previous=out.at(-1)!
        remember(m)
        if(stock&&removal&&input.replayCuts!==false)replay({x0:previous.x,y0:previous.y,z0:previous.z,x1:m.x,y1:m.y,z1:m.z})
        out.push(m)
      }
      if(restEntry)flush()
      i=end+1;continue
    }
    if(input.preserveAxialTravel && moves.slice(i,end+1).every(m=>m.x===from.x&&m.y===from.y)) {
      const original=moves.slice(i,end+1)
      planNonCuttingLink({from,to,stock,cutter:input.cutter,retract:original.map(rapid),retractTravelCount:original.length,
        clearedArrival:poses.get(key(to)),materialBounds,preserveRetract:true,materialTopZ:input.materialTopZ,
        retractZ:input.retractZ,clearanceZ:Math.max(input.clearanceZ,...original.map(m=>m.z)),machine:input.context.motion})
      const linkStart=out.length
      out.push(...original)
      const next=moves[end+1]
      if(!next)tagLifts(linkStart,'end-of-op','final lift')
      else if(next.z!==from.z)tagLifts(linkStart,'level-change','moves to the next depth')
      else tagLifts(linkStart,'no-proved-stay-down','the operation\'s own axial lift')
      i=end+1;continue
    }
    if(end===moves.length-1 && moves.slice(i,end+1).every(m=>m.x===from.x&&m.y===from.y&&m.z>=from.z)) {
      const linkStart=out.length
      out.push(...moves.slice(i,end+1)); tagLifts(linkStart,'end-of-op','final lift'); break
    }
    const roof=Math.max(input.retractZ,input.materialTopZ+standoffMm('standing_stock'),from.z,to.z,input.context.minimumTravelZ??-Infinity)
    if(input.keepTurns&&from.z===to.z&&moves.slice(i,end+1).every(m=>m.type!=='rapid'&&m.role==='link'&&m.z===from.z)) {
      // Item (c): the operator chose arcs. The shared contract answers one yes/no question
      // about the family's own turn (stock with the full side gap, and workholding); the
      // answer only decides whether the turn is a link or a cut, never whether it runs.
      const original=moves.slice(i,end+1)
      const route:IrMove[]=original.map((m,j)=>{
        const a=j?original[j-1]:from,base={x:m.x,y:m.y,z:m.z,role:'link' as const,f:m.feed,floorStayDown:true as const,preserveLinkGeometry:true as const}
        return m.type==='feed'?{...base,t:'feed' as const}:{...base,t:'arc' as const,i:m.cx!-a.x,j:m.cy!-a.y,cw:m.type==='arc_cw'}
      })
      let proved=false
      if(stock&&!input.context.authoredMaterialOnly) {
        const over=[rapid({...from,z:roof}),rapid({...to,z:roof}),rapid(to)]
        try {
          const result=planNonCuttingLink({from,to,stock,materialBounds,cutter:input.cutter,acceptsCandidate:input.acceptsCandidate,workholding:input.workholding,
            retractZ:input.retractZ,clearanceZ:Math.max(input.clearanceZ,roof),materialTopZ:input.materialTopZ,minimumTravelZ:input.context.minimumTravelZ,
            floorStayDown:true,machine:input.context.motion,retract:over,retractTravelCount:over.length,
            authoredCandidates:[route],authoredArcs:true,authoredOnly:true,operatorRoute:true,clearedArrival:poses.get(key(to))})
          proved=result.kind==='stay-down'&&result.moves.length===route.length&&result.moves.every((m,j)=>m.x===route[j].x&&m.y===route[j].y&&m.z===route[j].z&&m.t===route[j].t)
        } catch { /* not proved clear: the turn cuts */ }
      }
      for(let k=i;k<=end;k++) {
        if(proved){out.push({...moves[k],role:'link',floorStayDown:true});continue}
        const cut:ToolpathMove={...moves[k],role:'stepover'}
        remember(cut)
        if(stock&&removal&&input.replayCuts!==false&&k<lastTransfer) {
          const points=input.samples(k)
          for(let n=1;n<points.length;n++)replay({x0:points[n-1].x,y0:points[n-1].y,z0:points[n-1].z,x1:points[n].x,y1:points[n].y,z1:points[n].z})
        }
        out.push(cut)
      }
      i=end+1; continue
    }
    let retract=envelopeEntry ? moves.slice(i,end+1).map(rapid) : [rapid({...from,z:roof}),rapid({...to,z:roof}),rapid(to)]
    // Preserve the family's winding retrace or smooth turn as a proposal.
    // Each sampled edge still needs full-tool/side-gap proof in the contract.
    const candidate:IrMove[]=[]
    for(let k=i;k<=end;k++) candidate.push(...input.samples(k).slice(1).map(rapid))
    // A stock-clear direct roof is still a proposal against the protected part
    // and assembly. Price the family's winding route if that roof is rejected;
    // never let an unproved shortcut set the fallback or the 10 percent budget.
    if(input.acceptsCandidate && !input.acceptsCandidate(from,retract))retract=candidate
    const hop=runtime.floorHop(input.context.motion)
    const lifted=[rapid({...from,z:from.z+hop}),...candidate.map(p=>({...p,z:p.z+hop})),rapid(to)]
    const plan={from,to,stock,materialBounds,cutter:input.cutter,acceptsCandidate:input.acceptsCandidate,retractZ:input.retractZ,clearanceZ:Math.max(input.clearanceZ,roof),
      materialTopZ:input.materialTopZ,minimumTravelZ:input.context.minimumTravelZ,floorStayDown:!input.context.authoredMaterialOnly,machine:input.context.motion}
    let result:ReturnType<typeof planNonCuttingLink>,entryRoute:IrMove[]=[]
    try {
      result=planNonCuttingLink({...plan,retract,retractTravelCount:retract.length,candidates:[candidate,lifted],clearedArrival:poses.get(key(to))})
    } catch(error) {
      const entered=stock&&input.entry&&error instanceof Error&&error.message==='link contract: the retract entry crosses remaining stock'
        ? materialEntry(stock,input,from,to,roof,passAhead(moves,end,input)) : undefined
      if(!entered)throw error
      entryRoute=[...entered.travel,...entered.entry]
      result=planNonCuttingLink({...plan,retract:entryRoute,retractTravelCount:entered.travel.length,preserveRetractStops:true})
    }
    const linkStart=out.length
    // A floor stay-down was proved on the family's own samples: emit the family's
    // own turn (its arcs), not thousands of 0.1 mm chords.
    if(result.moves.length&&result.moves.every(m=>m.floorStayDown)) {
      for(const m of moves.slice(i,end+1)) out.push({...m,role:'link',feed:result.moves[0].f,floorStayDown:true})
      tagLifts(linkStart,...resultReason(result)); i=end+1; continue
    }
    for(const m of result.moves) out.push(nonCuttingToolpathMove(m,out.at(-1)))
    tagLifts(linkStart,...resultReason(result))
    for(const m of entryRoute.slice(result.resumeEntryAt)) {
      const previous=out.at(-1)!
      const move:ToolpathMove=m.t==='rapid'?nonCuttingToolpathMove(m,previous):{type:'feed',role:m.role as 'plunge'|'ramp',x:m.x,y:m.y,z:m.z,feed:m.f}
      if(move.type!=='rapid'&&stock&&removal&&input.replayCuts!==false)replay({x0:previous.x,y0:previous.y,z0:previous.z,x1:move.x,y1:move.y,z1:move.z})
      out.push(move)
    }
    i=end+1
  }
  return stampLiftProofCell(out,stock?.cell)
}

type Point3={x:number;y:number;z:number}

/** The straight start of the next pass: from its first point to the end of its first cut. */
function passAhead(moves: ToolpathMove[], end: number, input: FaceLinkInput): Point3|undefined {
  const next=moves[end+1]
  if(!next||travel(next)||!input.isCut(next))return undefined
  return {x:next.x,y:next.y,z:next.z}
}

/**
 * P1 D10 (TOOLPATH-SPEC rule 11, Architect 11-12): a pass start that lands in
 * standing stock is entered, not refused. Rapid over the roof to a standoff above
 * the replayed stock at the start, then feed in. A start in the overrun is a
 * plain plunge in air. A start in material takes the operator's Entry type: a
 * plunge, or a ramp at the Ramp angle zigzagging along the start of the pass
 * (the line the pass cuts anyway), ending exactly on the pass start.
 */
function materialEntry(stock: NonNullable<ReturnType<ReturnType<typeof linkRuntime>['stock']>>, input: FaceLinkInput,
  from: Point3, to: Point3, roof: number, ahead: Point3|undefined): {travel: IrMove[]; entry: IrMove[]} {
  const runtime=linkRuntime(),entry=input.entry!
  const pose=(p:{x:number;y:number})=>({x0:p.x,y0:p.y,z0:to.z,x1:p.x,y1:p.y,z1:to.z})
  // Read the stock top under the cutter grown by the side gap the descent is
  // proved with, so a wall the cutter only grazes still sets the standoff.
  const envelope={kind:'flat' as const,diameter:input.cutter.diameter+2*(standoffMm('standing_stock')+stock.cell*Math.SQRT1_2)}
  const topAt=(p:{x:number;y:number})=>{const top=runtime.intrusion(stock,pose(p),envelope).materialTopZ;return Number.isFinite(top)?top:to.z}
  const feeds=input.context.motion.feeds
  const standoff=(top:number)=>Math.min(roof,Math.max(to.z,top)+standoffMm('standing_stock'))
  const entryAt=(hover:number):IrMove[]=>[rapid({...from,z:roof}),rapid({...to,z:roof}),...(hover<roof?[rapid({...to,z:hover})]:[])]
  // Entries in the overrun descend in air: a plain plunge, whatever the type.
  const start=standoff(topAt(to))
  const inAir=runtime.intrusion(stock,{x0:to.x,y0:to.y,z0:start,x1:to.x,y1:to.y,z1:to.z},input.cutter).intrusionMm<=runtime.intrusionToleranceMm
  const ramped=!inAir&&entry.type==='ramp_linear'&&ahead&&Math.hypot(ahead.x-to.x,ahead.y-to.y)>1e-6?ahead:undefined
  // A ramp's standoff clears the stock under every point of the pass start it
  // zigzags over.
  let top=topAt(to)
  if(ramped)for(let k=1;k<=16;k++)top=Math.max(top,topAt({x:to.x+(ramped.x-to.x)*k/16,y:to.y+(ramped.y-to.y)*k/16}))
  const hover=ramped?standoff(top):start
  const travel=entryAt(hover)
  const plunge={travel,entry:[{...rapid(to),t:'feed',role:'plunge',f:input.context.motion.plungeRate} as IrMove]}
  if(!ramped)return plunge
  const tan=Math.tan(Math.max(0.1,Math.min(89,entry.rampAngleDeg))*Math.PI/180)
  const run=(hover-to.z)/tan,length=Math.hypot(ramped.x-to.x,ramped.y-to.y)
  if(!(run>1e-9))return plunge
  // Legs out along the pass and back, each at most the straight pass start; an
  // even count ends on the start. Every leg descends at the Ramp angle.
  let legs=Math.max(2,Math.ceil(run/length));if(legs%2)legs++
  const leg=run/legs,ux=(ramped.x-to.x)/length,uy=(ramped.y-to.y)/length
  const rate=feeds?.rampRate??input.context.motion.plungeRate
  const ramp:IrMove[]=[]
  for(let k=1;k<=legs;k++) {
    const out=k%2===1,z=k===legs?to.z:hover-(hover-to.z)*k/legs
    ramp.push({t:'feed',role:'ramp',x:out?to.x+ux*leg:to.x,y:out?to.y+uy*leg:to.y,z,f:rate})
  }
  return {travel,entry:ramp}
}

/** OP-ADAPTIVE-3D (owner 08-19): the largest share of the cutter face a straight re-plunge may meet. */
const STRAIGHT_DESCENT_FACE_SHARE=0.05

/**
 * LATER-5: the cutting entry for a pass start standing in shallow remaining stock (see the caller).
 * Returns the proved-as-travel route above the entry and the cutting entry moves, or undefined when
 * no entry fits (the caller keeps the refusal).
 */
function restStockEntry(stock: NonNullable<ReturnType<ReturnType<typeof linkRuntime>['stock']>>, input: FaceLinkInput,
  moves: ToolpathMove[], end: number, route: IrMove[], to: Point3): {travel: IrMove[]; entry: IrMove[]; report?: EntrySwitch}|undefined {
  const runtime=linkRuntime(),r=input.cutter.diameter/2,tol=runtime.intrusionToleranceMm
  const at=(p:{x:number;y:number},z0:number,z1=z0):LinearSweep=>({x0:p.x,y0:p.y,z0,x1:p.x,y1:p.y,z1})
  const topUnder=(p:{x:number;y:number},diameter:number)=>runtime.roofTopZ?runtime.roofTopZ(stock,at(p,to.z),diameter):runtime.intrusion(stock,at(p,to.z),{kind:'flat',diameter}).materialTopZ
  const buried=runtime.intrusion(stock,at(to,to.z),input.cutter).materialTopZ-to.z
  if(!(buried<=r))return
  // The kept route down to the column over the start: everything above the fed descent.
  let k=route.length-1
  while(k>0&&route[k-1].x===to.x&&route[k-1].y===to.y&&route[k-1].z>=route[k].z)k--
  const over=route[k]
  if(!over||over.x!==to.x||over.y!==to.y||!(over.z>to.z))return
  const motion=input.context.motion,feeds=motion.feeds
  const hoverOver=(top:number)=>Math.min(over.z,Math.max(to.z,top)+standoffMm('standing_stock'))
  const above=route.slice(0,k+1)
  // The face share standing above the start, read column by column on the stock's lattice.
  const cell=stock.cell,ox=stock.originX,oy=stock.originY
  let inside=0,standing=0
  if(cell>0&&ox!==undefined&&oy!==undefined) {
    for(let j=Math.floor((to.y-r-oy)/cell);j<=Math.ceil((to.y+r-oy)/cell);j++)for(let i=Math.floor((to.x-r-ox)/cell);i<=Math.ceil((to.x+r-ox)/cell);i++) {
      const c={x:ox+(i+.5)*cell,y:oy+(j+.5)*cell}
      if(Math.hypot(c.x-to.x,c.y-to.y)>r)continue
      inside++
      if(topUnder(c,cell/2)>to.z+tol)standing++
    }
  }
  const centreCovered=topUnder(to,cell)>to.z+tol
  const sliver=inside>0&&standing/inside<=STRAIGHT_DESCENT_FACE_SHARE&&!centreCovered
  const descent=():{travel:IrMove[];entry:IrMove[]}=>{
    const hover=hoverOver(runtime.intrusion(stock,at(to,to.z),input.cutter).materialTopZ)
    return {travel:[...above,...(hover<over.z?[rapid({...to,z:hover})]:[])],entry:[{...rapid(to),t:'feed',role:'plunge',f:motion.plungeRate}]}
  }
  if(input.entry?.type==='plunge')return descent()
  if(sliver)return {...descent(),report:{chosen:'Straight descent',used:'slow-descent',at:{x:to.x,y:to.y},reason:'a sliver of remaining stock stands at the edge of the pass start'}}
  // The pass this entry opens, at the start's level: its own cutter-centre path.
  const pass:Point3[]=[to]
  for(let n=end+1;n<moves.length&&!travel(moves[n])&&input.isCut(moves[n])&&Math.abs(moves[n].z-to.z)<=1e-9;n++)
    for(const p of input.samples(n).slice(1))pass.push({x:p.x,y:p.y,z:to.z})
  const tan=Math.tan(Math.max(0.1,Math.min(89,input.entry?.rampAngleDeg??3))*Math.PI/180)
  const chosen=entryFallback<{travel:IrMove[];entry:IrMove[]}>({
    ramp:()=>{
      let top=-Infinity,walked=0
      for(let n=0;n<pass.length&&walked<=20;n++){if(n)walked+=Math.hypot(pass[n].x-pass[n-1].x,pass[n].y-pass[n-1].y);top=Math.max(top,runtime.intrusion(stock,at(pass[n],to.z),input.cutter).materialTopZ)}
      const hover=hoverOver(top)
      if(!(hover>to.z))return null
      const legs=zigzagEntry(pass,hover,tan)
      if(!legs)return null
      const rate=feeds?.rampRate??motion.plungeRate
      return {travel:[...above,...(hover<over.z?[rapid({...to,z:hover})]:[])],entry:legs.map(p=>({t:'feed' as const,role:'ramp' as const,x:p.x,y:p.y,z:p.z,f:rate}))}
    },
    side:()=>{
      let walked=0
      for(let n=1;n<pass.length&&walked<=20;n++) {
        walked+=Math.hypot(pass[n].x-pass[n-1].x,pass[n].y-pass[n-1].y)
        const p=pass[n]
        if(!runtime.clear(stock,at(p,over.z,to.z),input.cutter)||landingIntrusion(stock,at(p,over.z,to.z),input.cutter)>0)continue
        const stop=Math.min(over.z,to.z+standoffMm('cleared_floor'))
        const rate=motion.feedRate
        return {travel:[...above,rapid({...p,z:over.z}),...(stop<over.z?[rapid({...p,z:stop})]:[])],
          entry:[{...rapid(p),t:'feed',role:'lead_in',f:motion.plungeRate},...pass.slice(0,n).reverse().map(q=>({...rapid(q),t:'feed' as const,role:'lead_in' as const,f:rate}))]}
      }
      return null
    },
  })
  if(!chosen)return
  return {...chosen.value,report:{chosen:'Straight descent',used:chosen.kind,at:{x:to.x,y:to.y},reason:'remaining stock stands over the pass start'}}
}
