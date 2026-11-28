// WO-3085: unchanged finish-link calculations, shared by the page fallback and postprocess worker.
import { operatorText } from '../i18n/locales/en/console-and-operator-messages'
import type { Operation, Tool, ToolpathMove } from '../types'
import type { StockState } from '../lib/cam/stockState'
import type { ClearanceMesh } from '../lib/cam/holderClearance'
import { clearanceAllowanceMmOf } from '../lib/cam/holderClearanceGate'
import { lowerFinishLinksOverRemovedStock } from '../cam3d/integration/finishLinksOverRemovedStock'
import { dropFinishRunsEarlierSweepsReached, rapidAirFeedsOverRemovedStock } from '../cam3d/integration/airFeedOverRemovedStock'
import { resolveFeedrates } from '../lib/cam/feedrates'
import {linkFaceMoves,type RasterLinkContext} from '../lib/cam/operationManifest'
import {toolToCutterSpec} from '../cam3d/integration/cutterSpec'
import {sampleArcMovesForLinearConsumers} from '../lib/cam/toolpathArcSampling'
import {effectiveMoveRole,isStockCuttingRole,motionRoleClass} from '../lib/heights/moveRoles'
import {trimToToolReachInPartFrame,type ToolReachInPartFrameInput} from './toolReachCalculation'

/**
 * Spec S2/L6: the final proof leaves the finished solid out of a flight's side gap, as the family's own
 * candidate proof does (the physical cutter is still proved against it).
 * - Owner 2026-11-12 T5: Parallel and Steep and Shallow keep One way output; only zigzag is renewed.
 * - Board #4 (knob Waterline, 15 level-seam lifts): Waterline's seam step runs a few tenths of a mm off
 *   the finished wall it just cut. Held to the standing-stock gap from that wall, every seam was raised
 *   although the cutter and the stock were clear.
 */
export function finishedSurfaceGapInFinalProof(op: Pick<Operation,'type'|'params'>): boolean {
  if(op.type==='waterline_3d') return true
  return (op.type==='parallel_3d'||op.type==='steep_shallow_3d') &&
    ((op.params as {direction?:string}).direction??'zigzag')==='zigzag'
}

/**
 * Board #24 (one field, one proof). The one context every finish's final travel proof reads, at every store
 * site: the op's own link context with the finished part. The finished solid is left out of a flight's side
 * gap only; the physical cutter is still proved against it. Before this, Parallel, Scallop and Pencil proved
 * without it and Steep and Shallow and Waterline with it (store/index.ts, two sites).
 */
export function finalTravelProofContext(context: RasterLinkContext, finishedPart: NonNullable<RasterLinkContext['finishedPart']>): RasterLinkContext {
  return {...context,finishedPart}
}

export function lowerFinishLinksAfterEarlierOperations(input: {
  op: Operation
  tool: Tool
  moves: ToolpathMove[]
  /** What the earlier operations left, in the moves' frame (earlierMaterialInPartFrame). */
  remaining: StockState | undefined
  preceding?: Parameters<typeof rapidAirFeedsOverRemovedStock>[0]['preceding']
  clearanceZ: number
  workholding: readonly ClearanceMesh[]
  operationLabel: string
  /** Actual machine/stock facts for final shared proof after air conversion. */
  travelProof?: {context:RasterLinkContext;retractZ:number;reach:Omit<ToolReachInPartFrameInput,'moves'>}
  /** The tool-reach trim changed the op's linked path before it reached here (its `trimmed`). */
  reachTrimmed?: boolean
  /**
   * The remaining-stock field the op's own linker was handed (the store's link context). The final proof
   * is skipped only when this is the very field above; absent or different, the path is proved here.
   */
  opLinkedAgainst?: StockState
}): { moves: ToolpathMove[]; dependsOnEarlierOperations: boolean; notices?: string[] } {
  const { op, tool, moves, remaining } = input
  const unchanged = { moves, dependsOnEarlierOperations: false }
  if (!remaining) return unchanged
  let result=unchanged
  let reentryFeed:number|undefined
  let passesFailed=false
  try {
    // WO-3136 (owner D5): only where the earlier, bigger tool could not reach - the
    // runs it already finished to this finish's tolerance are left out, and the
    // links that replace them are lowered below with the finish's own.
    const tolerance = (op.params as { tolerance?: unknown }).tolerance
    const reached = dropFinishRunsEarlierSweepsReached({
      moves, tool, remaining, preceding: input.preceding, clearanceZ: input.clearanceZ,
      toleranceMm: typeof tolerance === 'number' ? tolerance : 0,
      plungeFeed: resolveFeedrates(tool, op.feedrateOverride).plungeRate,
      // Spec ST8: Scallop's "Skip rough-finished areas", off unless the operator turns it on.
      earlierRoughsCount: op.type === 'scallop_3d' && (op.params as { skipRoughFinished?: unknown }).skipRoughFinished === true,
    })
    if(reached.dropped>0)reentryFeed=resolveFeedrates(tool,op.feedrateOverride).plungeRate
    // Raster connections were already proved and timed by the shared contract.
    // The old untimed lowering pass would change the selected route afterwards.
    const raster = op.type === 'parallel_3d' || op.type === 'scallop_3d' || op.type === 'pencil_3d' || op.type === 'waterline_3d' || op.type === 'steep_shallow_3d'
    const lowered = raster ? { moves: reached.moves, candidates: 0, lowered: 0 } : lowerFinishLinksOverRemovedStock({
      moves: reached.moves, tool, remaining, clearanceZ: input.clearanceZ,
      ...(input.workholding.length > 0
        ? { workholding: input.workholding, workholdingAllowanceMm: clearanceAllowanceMmOf(op.params) }
        : {}),
    })
    if (lowered.candidates > 0) {
      console.info(
        operatorText('index40', { value1: String(input.operationLabel), value2: String(lowered.lowered), value3: String(lowered.candidates) }),
      )
    }
    // WO-1641: and no fed move travels through material that is already gone.
    const air = rapidAirFeedsOverRemovedStock({
      moves: lowered.moves, tool, remaining, preceding: input.preceding,
    })
    if (air.rapided > 0) {
      console.info(
        operatorText('index41', { value1: String(input.operationLabel), value2: String(air.rapided), value3: String(air.candidates) }),
      )
    }
    // Each change is only safe given what the earlier operations removed.
    result = { moves: air.moves, dependsOnEarlierOperations: reached.dropped > 0 || lowered.lowered > 0 || air.rapided > 0 }
  } catch (err) {
    console.warn(operatorText('index42', { value1: String(input.operationLabel) }), err)
    passesFailed=true
  }
  // Board #24: the final path is proved ONCE, after every change made to it. When the op's own linker
  // proved its links against THIS field and neither the reach trim nor the passes above changed a move,
  // that proof is the proof of the final path, and a second one could only disagree with it (#1418, #1423).
  // Fail closed: a change (a dropped run, a feed made a rapid, a trimmed reach), passes that threw, or an
  // op linker not handed this very field sends the whole final path through the shared proof once.
  const opProvedThisField=input.opLinkedAgainst!==undefined&&input.opLinkedAgainst===remaining
  const changed=passesFailed||!opProvedThisField||input.reachTrimmed===true||
    result.moves.length!==moves.length||result.moves.some((m,i)=>m!==moves[i])
  const proof=changed?input.travelProof:undefined
  if(proof) {
    const cutter=toolToCutterSpec(tool)
    // LATER-5 (E-NOTICE): entries the final proof replaces are said, one line per operation.
    const notices:string[]=[]
    const linking=(op as {linking?:{entryType?:string;rampAngle?:number}}).linking
    const checked=linkFaceMoves(result.moves,{context:proof.context,cutter,onEntryNotice:m=>notices.push(m),
      entry:{type:linking?.entryType==='plunge'?'plunge':'ramp_linear',rampAngleDeg:linking?.rampAngle??3},
      removalCutter:cutter.kind==='flat'||cutter.kind==='ball'||cutter.kind==='bull'?cutter:null,
      materialTopZ:Math.max(remaining.bounds.maxZ,proof.context.stockBounds?.maxZ??-Infinity),
      clearanceZ:input.clearanceZ,retractZ:proof.retractZ,preserveTravel:true,reentryFeed,
      preserveFinishedSurfaceGap:finishedSurfaceGapInFinalProof(op),
      samples:i=>sampleArcMovesForLinearConsumers([result.moves[i-1],result.moves[i]],{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536}),
      isCut:m=>isStockCuttingRole(motionRoleClass(effectiveMoveRole(m),m.motionRole)),
      acceptsCandidate:(from,route)=>!trimToToolReachInPartFrame({...proof.reach,
        moves:[from,...route].map(p=>({...p,type:'rapid' as const,role:'rapid' as const}))}).trimmed,
    })
    return {...result,moves:checked,...(notices.length?{notices}:{})}
  }
  return result
}

