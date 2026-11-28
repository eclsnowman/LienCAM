import { standoffMm } from '../../kernel/linking/standoffs'
// Entry, component and wall-cleanup producers all own cutting geometry. Their
// complete non-cutting connections share this final stock/gap/time decision.
import type { IrMove } from '../ir/types'
import type { CutterSpec } from '../kernel/types'
import { engagementAt, maxTraverseIntrusion, type ZDexelField } from '../stock'
import { replayMovesIntoStock, forEachLinearSweep, replaySagittaFor } from './replayStock'
import { emittedLinkTimeMs, isStockCuttingRole, type LinkMotionFacts } from '../../lib/cam/operationManifest'
import { splitReturnGap } from '../../lib/cam/adaptiveClearing2d/engine/boundaryReturn'
import { LOW_TRAVEL_HEADROOM_MM, TRAVERSE_INTRUSION_TOLERANCE_MM } from './traverseSafety'
import { planFrontierReturn, returnEdgeIsCovered, type ReturnProofBounds } from './returnLink'

type Point = {x:number;y:number;z:number}
const rapid = (p:Point):IrMove => ({x:p.x,y:p.y,z:p.z,t:'rapid',role:'rapid',preserveLinkGeometry:true})
export function reprovePublishedReturns(input: {
  moves:IrMove[]; stock:ZDexelField; cutter:CutterSpec; machine:LinkMotionFacts;
  clearanceZ:number; coverage?:ReturnProofBounds;
  /** Stall-watchdog heartbeat from inside the proof; never changes the output. */
  onTick?:()=>void;
}):IrMove[] {
  const {moves,cutter,machine,clearanceZ,coverage}=input
  const tick=input.onTick??(()=>{})
  const stock=input.stock.clone(), output:IrMove[]=[]
  const gap=Math.max(standoffMm('standing_stock'),machine.floorHopMm??standoffMm('cleared_floor'))
  const lateral={kind:'flat' as const,diameter:cutter.diameter+2*(gap+stock.cell*Math.SQRT1_2)}
  const safe = (from:Point,route:readonly IrMove[]):boolean => {
    let a=from
    for(const b of route) {
      tick()
      let legal=true
      forEachLinearSweep(a,b,replaySagittaFor(stock),sweep=>{
        const side=b.t==='rapid'&&(sweep.x0!==sweep.x1||sweep.y0!==sweep.y1)
        const envelope=side?lateral:cutter
        legal &&= engagementAt(stock,sweep,cutter)===0
          && maxTraverseIntrusion(stock,sweep,envelope).intrusionMm<=TRAVERSE_INTRUSION_TOLERANCE_MM
          && (!side || maxTraverseIntrusion(stock,sweep,cutter).intrusionMm<=TRAVERSE_INTRUSION_TOLERANCE_MM
            -(Math.min(sweep.z0,sweep.z1)<clearanceZ-1e-9?LOW_TRAVEL_HEADROOM_MM:0))
          && returnEdgeIsCovered({x:sweep.x0,y:sweep.y0,z:sweep.z0},{x:sweep.x1,y:sweep.y1,z:sweep.z1},envelope.diameter/2,coverage)
      })
      if(!legal)return false
      a=b
    }
    return true
  }
  let previous:Point|null=null, hasCut=false
  for(let i=0;i<moves.length;) {
    tick()
    const move=moves[i]
    if(previous&&!isStockCuttingRole(move.role??(move.t==='rapid'?'rapid':'cut'))) {
      let end=i
      while(end<moves.length&&!isStockCuttingRole(moves[end].role??(moves[end].t==='rapid'?'rapid':'cut')))end++
      const original=moves.slice(i,end), last=original.at(-1)!, to={x:last.x,y:last.y,z:last.z}, from=previous
      let chosen=original
      if(hasCut&&end<moves.length&&original.some(m=>Math.hypot(m.x-from.x,m.y-from.y,m.z-from.z)>1e-9)) {
        const lowZ=Math.max(from.z,to.z)+gap
        const originalSafe=safe(from,original)
        const hit=maxTraverseIntrusion(stock,{x0:from.x,y0:from.y,z0:lowZ,x1:to.x,y1:to.y,z1:lowZ},lateral)
        const flightZ=Math.min(clearanceZ,Math.max(lowZ,
          Number.isFinite(hit.contactTipZ)?hit.contactTipZ+gap:lowZ,
          !returnEdgeIsCovered(from,to,lateral.diameter/2,coverage)?coverage!.materialTopZ+gap:lowZ))
        const flight=[rapid({...from,z:flightZ}),rapid({...to,z:flightZ}),rapid(to)]
        const originalMs=emittedLinkTimeMs(from,original,machine)
        const flightMs=emittedLinkTimeMs(from,flight,machine), flightSafe=safe(from,flight)
        if(!originalSafe&&!flightSafe)throw new Error('published return: no stock-clear raised connection')
        const baseline=originalSafe&&(!flightSafe||originalMs<=flightMs)?original:flight
        const budget=1.1*emittedLinkTimeMs(from,baseline,machine)
        const candidates:IrMove[][]=[]
        const line=[{...from,z:lowZ},{...to,z:lowZ}]
        const split=lowZ<clearanceZ?splitReturnGap(line,gap,path=>path.every((p,k)=>k===0||
          maxTraverseIntrusion(stock,{x0:path[k-1].x,y0:path[k-1].y,z0:lowZ,x1:p.x,y1:p.y,z1:lowZ},lateral).intrusionMm<=1e-3)):null
        if(split)candidates.push([rapid({...from,z:lowZ}),
          ...split.prefix.slice(1).map(p=>({...p,z:lowZ,t:'feed' as const,role:'link' as const,f:machine.feeds?.fastTraverseRate??machine.rapidRate,preserveLinkGeometry:true as const})),
          ...split.rapid.map(p=>rapid({...p,z:lowZ})),
          ...split.suffix.slice(1).map(p=>({...p,z:lowZ,t:'feed' as const,role:'link' as const,f:machine.feeds?.fastTraverseRate??machine.rapidRate,preserveLinkGeometry:true as const})),rapid(to)])
        const routed=planFrontierReturn({from,to,stock,cutter,coverage,hop:gap,gap,clearanceZ,retractZ:flightZ,machine,smooth:true,optimizeTime:true})
        if(routed)candidates.push(routed.map(m=>({...m,preserveLinkGeometry:true})))
        if(originalSafe&&original.every(m=>m.z<=lowZ+1e-6))candidates.push(original)
        // Couple Z only on the already-fed frontier spokes. The rapid
        // interior keeps its raised full-gap plane. Each diagonal is proved
        // in 3D before it may replace the original orthogonal connector.
        const variants=candidates.flatMap(route=>{
          const base=route.filter((p,k,all)=>{
            const a=k?all[k-1]:from
            return Math.hypot(p.x-a.x,p.y-a.y,p.z-a.z)>1e-9
          })
          const depart=base.length>1 && base[0].t==='rapid' && base[0].x===from.x && base[0].y===from.y
            && base[0].z>from.z && base[1].t==='feed' && base[1].role==='link'
          const n=base.length, arrival=n>1 && base[n-1].t==='rapid' && base[n-1].x===base[n-2].x
            && base[n-1].y===base[n-2].y && base[n-1].z<base[n-2].z && base[n-2].t==='feed' && base[n-2].role==='link'
          const out=[base]
          for(const first of depart?[false,true]:[false])for(const last of arrival?[false,true]:[false]) {
            if(!first&&!last)continue
            let next=base.slice(first?1:0)
            if(last)next=[...next.slice(0,-2),{...next.at(-2)!,z:next.at(-1)!.z}]
            out.push(next)
          }
          return out
        })
        const low=variants.filter(route=>safe(from,route)&&emittedLinkTimeMs(from,route,machine)<=budget)
          .sort((a,b)=>emittedLinkTimeMs(from,a,machine)-emittedLinkTimeMs(from,b,machine))[0]
        const alreadyLow=originalSafe&&original.every(m=>m.z<=lowZ+1e-6)&&originalMs<=budget
        chosen=low && (!alreadyLow || emittedLinkTimeMs(from,low,machine)<originalMs)
          ?low:alreadyLow?original:baseline
      }
      output.push(...chosen)
      previous=to;i=end
    } else {
      hasCut ||= isStockCuttingRole(move.role??(move.t==='rapid'?'rapid':'cut'))
      replayMovesIntoStock(stock,cutter,[move],previous)
      output.push(move);previous={x:move.x,y:move.y,z:move.z};i++
    }
  }
  return output
}
