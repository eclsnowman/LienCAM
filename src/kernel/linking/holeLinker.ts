import { standoffMm } from './standoffs'
import { nonCuttingToolpathMove } from './toolpathMove'
import type { LiftReason, ToolpathMove } from '../../types'
import type { IrMove } from './ir'
import { planNonCuttingLink, type RasterLinkContext } from './nonCuttingLink'
import { linkRuntime, type CutterSpec, type LinearSweep } from './runtime'
import { plannerLiftReason, tagToolpathLifts } from './liftTags'

export interface HoleLinkInput {
  context: RasterLinkContext
  cutter: CutterSpec
  removalCutter?: CutterSpec
  clearanceZ: number
  retractZ: number
  materialTopZ: number
  /** Drill cycles own every peck, R-plane approach and return. */
  cycle: boolean
  /** A relieved thread profile cannot certify a whole cylindrical column
   * merely because its teeth once occupied one pose. */
  requireFullPoseProof?: boolean
  /** Existing internal holes declared by the thread operation, not removal
   * credited to a relieved thread cutter. Radius lies inside every loop edge. */
  preclearedHoles?: readonly { x: number; y: number; radius: number; bottomZ: number }[]
  linearSweeps(index: number): readonly LinearSweep[]
}

const travel = (m: ToolpathMove) => m.type === 'rapid' || m.role === 'rapid' || m.role === 'link' && !m.motionRole
const rapid = (p: { x: number; y: number; z: number }): IrMove => ({ x:p.x, y:p.y, z:p.z, t:'rapid', role:'rapid' })
const cycleMove = (m:ToolpathMove):IrMove => m.type==='feed'
  ? {...rapid(m),t:'feed',role:'link',f:m.feed} : rapid(m)

/** Hole families retain all cutting records and entry start poses. Only explicit
 * travel reaches the common planner; radial advances and engagement never do.
 * Preceding cutter poses certify vertical subset returns (including pecks),
 * never a lateral clearance. No destination cut is borrowed for proof.
 */
export function linkHoleMoves(moves: ToolpathMove[], input: HoleLinkInput): ToolpathMove[] {
  if (moves.length < 2) return moves
  const runtime = linkRuntime(), stock = runtime.stock(input.context,input.cutter)
  if (stock) for (const hole of input.preclearedHoles ?? []) {
    if (![hole.x,hole.y,hole.radius,hole.bottomZ].every(Number.isFinite) || hole.radius <= 0) {
      throw new Error('Thread mill: invalid pre-cleared hole certificate.')
    }
    runtime.remove(stock, { x0:hole.x,y0:hole.y,z0:hole.bottomZ,
      x1:hole.x,y1:hole.y,z1:hole.bottomZ }, { kind:'flat',diameter:hole.radius*2 })
  }
  // Above the complete stock ceiling, the bound itself proves travel. No
  // earlier removal can improve that proof. Keep exact pose certificates.
  const needsRemoval=moves.some(m=>travel(m)&&m.z<=input.materialTopZ)
  const poses = new Map<string, { x:number; y:number; z:number }>()
  const key = (p:{x:number;y:number}) => `${p.x},${p.y}`
  const out = [moves[0]]
  for (let i=1; i<moves.length;) {
    if (!travel(moves[i])) {
      const move=moves[i]
      const pose=poses.get(key(move))
      if (!input.requireFullPoseProof && (!pose || pose.z>move.z)) poses.set(key(move), { x:move.x,y:move.y,z:move.z })
      if (stock && input.removalCutter && needsRemoval) for (const sweep of input.linearSweeps(i)) {
        runtime.remove(stock, sweep, input.removalCutter)
      }
      out.push(move); i++; continue
    }
    let end=i
    while (end+1<moves.length && travel(moves[end+1])) end++
    const from=out[out.length-1], to=moves[end], original=moves.slice(i,end+1)
    // Spec L6 (tags only): name each rise of this run once it is emitted.
    const linkAt=out.length
    const kept=():[LiftReason,string]=>end===moves.length-1 ? ['end-of-op','final lift']
      : to.x===from.x&&to.y===from.y ? (input.cycle ? ['operator-setting','peck retract set by the drill cycle'] : ['level-change','moves to the next depth'])
      : ['no-proved-stay-down','the operation\'s own route, kept by the final stock proof']
    if(input.requireFullPoseProof && from.z<input.materialTopZ+runtime.intrusionToleranceMm) {
      const envelope={...input.cutter,diameter:input.cutter.diameter+2*(stock?.cell??0)*Math.SQRT1_2}
      if(!stock || runtime.intrusion(stock,{x0:from.x,y0:from.y,z0:from.z,x1:from.x,y1:from.y,z1:from.z},envelope).intrusionMm>runtime.intrusionToleranceMm) {
        throw new Error('Thread mill: the full cutter has no proved clearance for this link departure.')
      }
    }
    const roof=Math.max(input.retractZ,input.materialTopZ+standoffMm('standing_stock'),from.z,to.z,input.context.minimumTravelZ??-Infinity)
    // Cycles submit their exact authored candidate as the fixed alternative.
    // A rejected lateral hop can be raised without changing R or the pecks.
    const raised=[rapid({...from,z:roof}),rapid({...to,z:roof}),input.cycle?cycleMove(to):rapid(to)]
    const request={from,to,stock,cutter:input.cutter,
      operatorPlunge:input.cycle===true||input.context.operatorPlunge===true,
      clearedArrival:poses.get(key(to)),
      retractZ:input.retractZ,clearanceZ:Math.max(input.clearanceZ,roof),materialTopZ:input.materialTopZ,
      minimumTravelZ:input.context.minimumTravelZ,machine:input.context.motion}
    let result
    const arcs=original.some(m=>m.type==='arc_cw'||m.type==='arc_ccw')
    const axial=!arcs&&original.every((m,j)=>m.x===from.x&&m.y===from.y&&
      (to.z>=from.z ? m.z>=(j?original[j-1].z:from.z) : m.z<=(j?original[j-1].z:from.z)))
    // Spec L2/L6 (P1-LINK-LADDER D13): a cycle's hop to the next hole first offers
    // the ladder its lowest route, across at the next hole's R plane. Legs over
    // stock still at its top rise link_hop above the highest stock under them
    // (never above Retract); minimumTravelZ keeps typed planes when unchecked.
    // The posted cycle returns where this stream hops (cannedCycle hopPlaneZ),
    // and a hop raised over workholding keeps its own liftZ. R and pecks are fixed.
    const peakOf=(path:readonly {z:number}[])=>Math.max(...path.map(m=>m.z))
    if(input.cycle&&end<moves.length-1&&(to.x!==from.x||to.y!==from.y)&&to.z<peakOf(original)-1e-6) {
      const low=[rapid({...from,z:to.z}),rapid({...to,z:to.z})]
      try {
        const lowered=planNonCuttingLink({...request,retract:low,retractTravelCount:low.length,preserveRetract:true,preserveRetractStops:false})
        const arrival=lowered.moves.at(-1)
        if(arrival&&arrival.x===to.x&&arrival.y===to.y&&arrival.z===to.z&&peakOf(lowered.moves)<peakOf(original)-1e-6) {
          for(const m of lowered.moves.slice(0,-1)) out.push(nonCuttingToolpathMove(m))
          out.push(to)
          tagToolpathLifts(out,linkAt,...plannerLiftReason(lowered))
          i=end+1; continue
        }
      } catch(error) {
        if(!(error instanceof Error)||!error.message.startsWith('link contract:')) throw error
      }
    }
    if(input.cycle || axial) {
      try {
        result=planNonCuttingLink({...request,retract:original.map(cycleMove),retractTravelCount:original.length,preserveRetract:true})
        if(result.moves.length===original.length&&result.moves.every((m,j)=>m.x===original[j].x&&m.y===original[j].y&&m.z===original[j].z&&m.t===(original[j].type==='rapid'?'rapid':'feed'))) {
          out.push(...original); tagToolpathLifts(out,linkAt,...kept()); i=end+1; continue
        }
      } catch(error) {
        if(!input.cycle || !(error instanceof Error)||!error.message.includes('retract entry crosses remaining stock')) throw error
      }
      result??=planNonCuttingLink({...request,retract:raised,retractTravelCount:raised.length,preserveRetract:true})
    } else {
      // Families retain their circular candidate generation. Linear proof
      // samples describe the entire arc, rather than just its endpoint chord.
      const candidate=original.flatMap((m,j)=>m.type==='arc_cw'||m.type==='arc_ccw'
        ? input.linearSweeps(i+j).map(s=>rapid({x:s.x1,y:s.y1,z:s.z1})) : [rapid(m)])
      result=planNonCuttingLink({...request,retract:raised,retractTravelCount:raised.length,candidates:[candidate]})
    }
    // Preserve metadata and feed semantics when the authored candidate wins.
    const identical=!arcs&&result.moves.length===original.length&&result.moves.every((m,j)=>m.x===original[j].x&&m.y===original[j].y&&m.z===original[j].z&&m.t===(original[j].type==='rapid'?'rapid':'feed'))
    if(identical) out.push(...original)
    else for(const m of result.moves) out.push(nonCuttingToolpathMove(m))
    tagToolpathLifts(out,linkAt,...(identical ? kept() : end===moves.length-1 ? ['end-of-op','final lift'] as [LiftReason,string] : plannerLiftReason(result)))
    // Raising a rejected hop cannot change the selected R-plane feed record.
    if(input.cycle&&!identical)out[out.length-1]=to
    if(original.some(m=>m.role==='link')) out[out.length-1]={...out[out.length-1],linkArrival:'cleared-floor'}
    i=end+1
  }
  return out
}
