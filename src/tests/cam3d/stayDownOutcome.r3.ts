// Independent replay of complete published connections. No future pass grants
// removal credit. A flight's alternatives use the same endpoints and live stock.
import type { IrMove } from '../../cam3d/ir/types'
import type { PartMesh, CutterSpec } from '../../cam3d/kernel/types'
import { engagementAt, maxTraverseIntrusion, removeSweep, type ZDexelField } from '../../cam3d/stock'
import { forEachLinearSweep, replaySagittaFor } from '../../cam3d/rough/replayStock'
import { isStockCuttingRole } from '../../lib/cam/stockCuttingRoles'
import { emittedLinkTimeMs, type LinkMotionFacts } from '../../lib/cam/operationManifest'
import { planFrontierReturn, type ReturnProofBounds, returnEdgeIsCovered } from '../../cam3d/rough/returnLink'
import { finishedMaterialFilter } from '../../lib/cam/finishedMaterial'
import { splitReturnGap } from '../../lib/cam/adaptiveClearing2d/engine/boundaryReturn'
import { departureArrivalPhase, transitionLength } from '../../kernel/linking/linkPhase'

type Point = { x: number; y: number; z: number }
const rapid = (p: Point): IrMove => ({ ...p, t: 'rapid', role: 'rapid' })
export function connectionOutcome(stock: ZDexelField, cutter: CutterSpec, from: Point,
  moves: IrMove[], machine: LinkMotionFacts, coverage?: ReturnProofBounds, clearanceZ=Infinity, finishedPart?: Pick<PartMesh,'positions'|'indices'>, followingCut?: IrMove) {
  // Owner 11-07 / C10a: one millimetre is the SIDE gap. The
  // requested positive floor hop is the rapid's vertical headroom. Finished
  // solid may exempt the annulus only; the cutter body remains fully proved.
  const gapFilter=finishedPart?finishedMaterialFilter(stock,finishedPart):undefined
  const headroom=(machine.floorHopMm??.3)||.3
  const to = moves.at(-1)!
  const lowZ = Math.max(from.z, to.z) + Math.max(1, machine.floorHopMm ?? 0.3)
  const raisedMs = emittedLinkTimeMs(from, moves, machine)
  const prove = (route: IrMove[]) => {
    let a = from
    // L2/L3/E3: a bounded, fed wall transition proves the physical cutter;
    // its flight endpoint and every flight sweep still keep the full gap.
    // Use the real following cut: an arbitrary phase label grants nothing.
    const complete: IrMove[] = [{...from,t:'feed',role:'cut'},...route,...(followingCut?[followingCut]:[])]
    for (const [index,b] of route.entries()) {
      const phase=departureArrivalPhase(complete,index+1,stock.cell)
      const endpoint=phase?.flightEndpoint
      let removal = 0, gapHit = false, covered = true
      forEachLinearSweep(a, b, replaySagittaFor(stock), sweep => {
        removal += engagementAt(stock, sweep, cutter)
        const lateral=sweep.x0!==sweep.x1||sweep.y0!==sweep.y1
        const lateralRapid = b.t === 'rapid' && lateral
        const envelope = lateral && !phase
          ? { kind: 'flat' as const, diameter: cutter.diameter + 2 * (1 + stock.cell * Math.SQRT1_2) } : cutter
        const p = { x:sweep.x0, y:sweep.y0, z:sweep.z0 }, q = { x:sweep.x1, y:sweep.y1, z:sweep.z1 }
        covered &&= returnEdgeIsCovered(p, q, envelope.diameter / 2, coverage)
        gapHit ||= lateral && maxTraverseIntrusion(stock,sweep,envelope,phase?undefined:gapFilter).intrusionMm>1e-3
        if(endpoint) {
          const pose={x0:endpoint.x,y0:endpoint.y,z0:endpoint.z,x1:endpoint.x,y1:endpoint.y,z1:endpoint.z}
          const gap={kind:'flat' as const,diameter:cutter.diameter+2*(1+stock.cell*Math.SQRT1_2)}
          covered &&= returnEdgeIsCovered(endpoint,endpoint,gap.diameter/2,coverage)
          gapHit ||= maxTraverseIntrusion(stock,pose,gap,gapFilter).intrusionMm>1e-3
        }
        gapHit ||= lateralRapid && maxTraverseIntrusion(stock,sweep,cutter).intrusionMm>1e-3-(Math.min(sweep.z0,sweep.z1)<clearanceZ-1e-9?headroom:0)
      })
      if (removal > 0 || gapHit || !covered) return { legal:false, from:a, to:b, removal, gapHit, covered }
      a = b
    }
    return { legal:true }
  }
  const actualProof = prove(moves)
  // Keep the original 1.33x bow bound, but compare the FULL-GAP flight with
  // its independently proved chord. L2 requires going around standing stock;
  // a blocked chord is not a shorter legal link. Wall phases stay unchanged.
  let avoidableDetour=false
  const first=moves.findIndex((m,k)=>!m.linkPhase&&(m.t==='arc'||m.x!==(moves[k-1]??from).x||m.y!==(moves[k-1]??from).y))
  if(first>=0) {
    let end=first+1
    while(end<moves.length&&!moves[end].linkPhase&&moves[end].z===moves[first].z)end++
    const a=moves[first-1]??from,b=moves[end-1],flight=moves.slice(first,end)
    const chord=Math.hypot(b.x-a.x,b.y-a.y)
    const length=flight.reduce((sum,m,k)=>sum+transitionLength(flight[k-1]??a,m),0)
    if(a.z===b.z&&flight.every(m=>m.z===a.z)&&chord>3&&length>1.33*chord) {
      const direct:IrMove[]=[...moves.slice(0,first),{...b,t:'feed',i:undefined,j:undefined,cw:undefined},...moves.slice(end)]
      avoidableDetour=prove(direct).legal&&emittedLinkTimeMs(from,direct,machine)<=raisedMs
    }
  }
  if (Math.max(...moves.map(m => m.z)) <= lowZ + 1e-6) {
    return { kind:'stay-down' as const, raisedMs, actualProof, avoidableDetour }
  }
  // Lower the entire emitted XY route, including portal spokes, rather than
  // counting a small fragment of a flight as a kept-down connection.
  const lowered = moves.map(m => ({ ...m, z:Math.min(m.z, lowZ) }))
  const candidates: IrMove[][] = [lowered]
  const line = [{ ...from,z:lowZ }, { ...to,z:lowZ }]
  const split = splitReturnGap(line, 1, path => path.every((p,i) => i === 0 ||
    maxTraverseIntrusion(stock, {x0:path[i-1].x,y0:path[i-1].y,z0:lowZ,x1:p.x,y1:p.y,z1:lowZ},
      {kind:'flat',diameter:cutter.diameter+2*(1+stock.cell*Math.SQRT1_2)}).intrusionMm <= 1e-3))
  if (split) candidates.push([rapid({...from,z:lowZ}),
    ...split.prefix.slice(1).map(p=>({...p,z:lowZ,t:'feed' as const,role:'link' as const,f:machine.feeds?.fastTraverseRate??machine.rapidRate})),
    ...split.rapid.map(p=>rapid({...p,z:lowZ})),
    ...split.suffix.slice(1).map(p=>({...p,z:lowZ,t:'feed' as const,role:'link' as const,f:machine.feeds?.fastTraverseRate??machine.rapidRate})),rapid(to)])
  // Ask for a geometric routed challenger without the real Z-time pruning;
  // independently prove and price its complete output with the REAL machine.
  const route = planFrontierReturn({from,to,stock,cutter,coverage,hop:lowZ-Math.max(from.z,to.z),gap:1,
    clearanceZ:Math.max(lowZ+1,...moves.map(m=>m.z)),retractZ:Math.max(...moves.map(m=>m.z)),
    machine:{...machine,maxVelocityMmMin:{...machine.maxVelocityMmMin,z:0.01},
      motion:machine.motion?{...machine.motion,maxVelocityMmMin:{...machine.motion.maxVelocityMmMin,z:0.01}}:undefined},smooth:true,optimizeTime:true})
  if (route) candidates.push(route)
  const alternatives = candidates.map(moves=>({moves,proof:prove(moves),ms:emittedLinkTimeMs(from,moves,machine)}))
  const legal = alternatives.filter(a=>a.proof.legal).sort((a,b)=>a.ms-b.ms)
  return { kind:legal.length ? (legal[0].ms <= 1.1*raisedMs ? 'avoidable-lift' as const : 'slower' as const) : 'stock-or-gap' as const,
    raisedMs,actualProof,avoidableDetour,alternatives }
}

export function auditConnections(stock: ZDexelField, cutter: CutterSpec, moves: IrMove[],
  machine: LinkMotionFacts, coverage?: ReturnProofBounds, finishedPart?: Pick<PartMesh,'positions'|'indices'>) {
  const clearanceZ=Math.max(...moves.map(m=>m.z))
  const rows: (ReturnType<typeof connectionOutcome> & {startIndex:number;from:Point;moves:IrMove[]})[] = []
  let previous: Point | null = null
  let hasCut = false
  for (let i=0;i<moves.length;) {
    const m=moves[i]
    if (previous && !isStockCuttingRole(m.role ?? (m.t==='rapid'?'rapid':'cut'))) {
      let end=i
      while(end<moves.length && !isStockCuttingRole(moves[end].role ?? (moves[end].t==='rapid'?'rapid':'cut'))) end++
      const connection=moves.slice(i,end)
      // Initial positioning and the terminal withdrawal have no following pass.
      if(hasCut && end<moves.length && connection.some(p=>Math.hypot(p.x-previous!.x,p.y-previous!.y,p.z-previous!.z)>1e-6))
        rows.push({...connectionOutcome(stock,cutter,previous,connection,machine,coverage,clearanceZ,finishedPart,moves[end]),startIndex:i,from:{...previous},moves:connection})
      previous=connection.at(-1)!
      i=end
    } else {
      hasCut ||= isStockCuttingRole(m.role ?? (m.t==='rapid'?'rapid':'cut'))
      if(previous&&isStockCuttingRole(m.role??(m.t==='rapid'?'rapid':'cut'))) {
        // Enclosed arc chords under-remove; exact endpoint poses still earn
        // their full cutter footprint. Analytic linear sweeps cannot miss a
        // narrow cleared corridor between planning samples.
        const replayCutter=m.t==='arc'?{...cutter,diameter:cutter.diameter-.001}:cutter
        forEachLinearSweep(previous,m,.0005,s=>removeSweep(stock,s,replayCutter,'analytic'))
        if(m.t==='arc')removeSweep(stock,{x0:m.x,y0:m.y,z0:m.z,x1:m.x,y1:m.y,z1:m.z},cutter,'analytic')
      }
      previous=m
      i++
    }
  }
  const counts = { 'stay-down':0, 'stock-or-gap':0, slower:0, 'avoidable-lift':0 }
  for(const row of rows) counts[row.kind]++
  return {counts,rows}
}
