// SPDX-License-Identifier: LGPL-2.1-or-later
// Ported from FreeCAD's Adaptive2d (src/Mod/CAM/libarea/Adaptive.cpp and Path Adaptive Python), Copyright (c) 2018 Kresimir Tusek.
// This file remains under LGPL-2.1-or-later; the rest of LienCAM is Apache-2.0 (see /NOTICE).
// Phase 5 emit layer: turn a 2D FeatureResult (processFeature output) into Z-aware
// ToolpathMove[]. Port of FreeCAD GenerateGCode.py, but emitting our move vocabulary
// (ADR-0001: ToolpathMove only, no gcode) with resolved heights (ADR-0002) and
// feedrates (ADR-0004).
//
// Structure mirrors GenerateGCode.GenerateGCode:
//   for each depth level (topZ -> bottomZ in stepdown steps):
//     replay the ordered `passes` stream at that level's end depth:
//       entry -> a helix ramp (or straight plunge) down to the level depth
//       cut   -> feed moves along the dense polyline at the level depth
//       link  -> jumpType 1 keep-down feed through cleared / jumpType 2 lift+rapid+plunge
//
// The 2D path is computed ONCE by processFeature; the depth loop replays it, re-boring
// each region's helix from the previous level's depth to this level's depth. v1 keeps
// the safe-approach simple (lift to clearance before each entry); keep-down between
// depth levels is a later optimization.
//
// No general arc/spline smoothing here (deliberate, per the user's Phase-5 decision):
// emit the clean dense polyline as controlled geometry. The only native arcs are explicit,
// configured wall-finish lead-in/out moves. A toleranced smoothing stage may slot in before
// the postprocessor later; the postprocessor itself re-segments per controller.

// WO-3018: every sampling, steering, sharpening and cap number comes from the policy record.
import { ADAPTIVE_POLICY as AP } from '../../../../kernel/ops/adaptive/policy'
import { entryFallback, reportEntry, zigzagEntry } from '../../../../kernel/notices/entryReport'
import type { EntryChoice, LiftReason, ToolpathMove } from '../../../../types'
import type { AdaptiveMillingDirection } from '../../types'
import { materialSideFor, type MaterialSide } from '../../millingDirection'
import type { ResolvedHeights } from '../../heights'
import type { ResolvedFeedrates } from '../../feedrates'
import type { FeatureResult, AdaptivePass, FinishApproach } from './processFeature'
import { ENTRY_CHOICE, MIN_DESCENT_HELIX_RADIUS } from './processFeature'
import { CLEAR_AIR_STAYED_LEADS, DEPARTURE_LEAD_LOADS, PINNED_FILLET_LEADS, departureFeed } from './departureLoad'
import { cutterRouteCutsWall } from './cutterRouteCutsWall'
import { FILLET_ARC_MAX_DEVIATION_MM, inheritFilletChainMark, markFilletChain, withFilletArcs } from './filletArcs'
import { offsetClosed, type Loops } from './clipperEngine'
import { operatorNotice } from './operatorNotices'
import { entryAbove, floorHop, floorHopAlong, helixDescent, helixFits, rapidEntryAt } from '../../moves'
import { returnSideGapMm } from './boundaryReturn'
import { makeFloorHopCorridorProof } from './rapidCorridor'
import { createDetachedLinks } from '../../../../kernel/linking/detachedLink'
import { pathMoves, tangentLinkPaths } from '../../../../kernel/linking/tangentLink'
import { cutTangent, tangentTransition, transitionChords } from '../../../../kernel/linking/tangentTransition'
import { departureArrivalPhase, wallTransitionLengthMm } from '../../../../kernel/linking/linkPhase'
import { standoffMm } from '../../../../kernel/linking/standoffs'
import type { IrMove } from '../../../../kernel/linking/ir'
import type { LinkMotionFacts } from '../../../../kernel/linking/runtime'
import { withNativeStockProofScope } from '../../rasterLinkRuntime'
// Fable order 11-15: the loop-back link, the proven floor hop and the choice between them are
// the shared linker's Adaptive toolbox. The emitter calls it where it always decided them.
import {
  corridorIsClear, CutTrackProof, emitProvedLandingLink, withoutZeroLengthArrivalFeeds, emitTangentStayDownTransfer, emitKeepDownLink, emitLoopbackLink, floorHopHeight, linkEntryRecovery, isReferenceReturn, markReferenceReturn, loopbackDepartureFeed, markLinkEntryRecovery, markWallCleanupReturn, provenFloorHop, foldsBack, raisedHopAlong, wallCleanupReturn, wallCleanupReturnFeed, type AdaptiveLinkEnv,
} from '../../../../kernel/linking/adaptive'
import { effectiveMoveRole, isStockCuttingRole } from '../../stockCuttingRoles'
import { maxTraverseIntrusion, removeSweep, ZDexelField } from '../../../../cam3d/stock'
import { isTraverseClear } from '../../../../cam3d/stock/traverseClearance'
import type { LinearMove } from '../../../../cam3d/stock/removeSweep'
import { LazyTopTiles } from './lazyTopTiles'
import { forEachLinearSweep, replaySagittaFor, toolpathMovesToLinearSweeps } from '../../../../cam3d/rough/replayStock'
import {
  LOW_TRAVEL_HEADROOM_MM, TRAVERSE_INTRUSION_TOLERANCE_MM,
} from '../../../../cam3d/rough/traverseSafety'

/** Material side of travel for the context's direction (./millingDirection, WO-1896). */
function materialSideOf(ctx: EmitContext): MaterialSide {
  return materialSideFor(ctx.millingDirection ?? 'climb')
}

/** The cleared side of travel is the side the material is not on. */
function clearedSideOf(ctx: EmitContext): MaterialSide {
  return materialSideOf(ctx) === 'right' ? 'left' : 'right'
}

/** Expected candidate infeasibility; final emission still refuses the move. */
export class AdaptiveReturnRefusal extends Error {
  constructor(message: string) { super(message); this.name = 'AdaptiveReturnRefusal' }
}

export interface EmitContext {
  /** Shared linker flight above the complete physical envelope; 2D only. */
  connectionClearanceZ?: number
  /** Resolved machine time for a complete level-entry continuation. */
  linkTimeMs?: (moves: ToolpathMove[]) => number
  linkArcTolerance?: number
  entryToolRadius?: number
  automaticEntryRamps?: WeakMap<object, { x: number; y: number }[]>
  /** Original feature walls, before tool-center offsets or link tolerances. */
  wallBoundary?: Loops
  /** Authored wall allowance; it is retained material, never unfinished removal. */
  wallStockToLeaveMm?: number
  heights: ResolvedHeights
  feeds: ResolvedFeedrates
  /** mm axial per depth level (PassParams.stepdown). Clamped to >= 0.1. */
  stepdown: number
  /** Helix ramp pitch in degrees (entry HelixAngle). Clamped to >= 1. */
  helixAngleDeg: number
  /** Physical milling direction for a clockwise spindle. Missing is climb (material
   *  on the right, WO-1896), which is the historical emission. */
  millingDirection?: AdaptiveMillingDirection
  /** Below this radius (mm), require a prepared ramp or skip. Default 0.2. */
  minHelixRadius?: number
  /** Wall-finish DEPTH SCHEDULE. 'final' and WO-1043's 'final_to_size' both run the lap
   *  once, at the bottom level; 'each_stepdown' runs it at every level. The two 'final*'
   *  values are indistinguishable HERE by design: what separates them is the lap's radial
   *  offset, which processFeature owns (ProcessParams.wallFinishToNet, resolved in
   *  engine/index.ts). The emitter schedules laps; it never moves them. Default 'final'. */
  wallFinishMode?: 'final' | 'each_stepdown' | 'final_to_size'
  /** Optional tangent lead radii for dedicated wall-finish contours. Zero/undefined
   *  preserves the legacy finish move stream byte-for-byte. */
  finishLeadInRadius?: number
  finishLeadOutRadius?: number
  /** True floor Z for an optional one-time adaptive floor cleanup replay. Undefined
   *  selects the byte-identical legacy emitter. */
  floorFinishDepth?: number
  /** WO-2835: the operation's floor-hop height, in mm above the level floor. A reposition
   *  over a cleared floor (a jumpType-1 keep-down, or a jumpType-2 link the planner proved
   *  clear for a micro-lift) leaves the cut in one rapid that rises while it starts the XY
   *  move, holds this height, and descends while it finishes the XY move (moves/ floorHop).
   *  Undefined keeps the legacy shapes: the keep-down traverses at floor depth and the
   *  micro-lift goes straight up to link.microLift.z, across, and down. */
  floorHopMm?: number
  /** Actual cutter/defined shank, supplied by the production entry. */
  floorHopToolRadius?: number
  /** P1-ADP3 (spec E2): areas earlier operations already cleared down to `clearedFloorZ`,
   *  in this feature's frame (engine/index clearedHolesAt). The stay-down proof starts
   *  with them empty, so a return across air a previous operation removed stays down. */
  clearedHoles?: Loops
  clearedFloorZ?: number
  floorHopAssemblyRadius?: number
  /** Lateral gap a stay-down return reserves from standing stock. Absent: the shared
   *  standing-stock standoff. 2D Adaptive supplies the shared linker's Adaptive setting. */
  returnSideGapMm?: number
  /** Emission-local physical proof. Candidate-only shape/timing controls omit it;
   * the complete feature always installs it before emitting any motion. */
  floorHopIsClear?: (moves: ToolpathMove[], route: readonly { x: number; y: number }[], z: number) => boolean
}

const HELIX_FI_STEP = Math.PI / AP.helix.angularStepDivisor     // FreeCAD spiral angular step
const HELIX_EDGE_BACKOFF = AP.helix.edgeBackoffMm        // FreeCAD: r = helixRadius - 0.01
const MAX_HELIX_POINTS = AP.helix.maxPoints          // safety cap so a tiny angle cannot explode the loop
// One floor for planner and both emitters (processFeature.MIN_DESCENT_HELIX_RADIUS). Read at
// call time, not bound to a module constant: processFeature reaches this file through
// repositionTime.ts (WO-2787 round 6), so on that import order processFeature's export is not
// yet initialised while this module body runs.
const defaultMinHelixRadius = (): number => MIN_DESCENT_HELIX_RADIUS
const FINISH_LEAD_SWEEP = Math.PI / AP.sharpening.finishLeadMaxSweepDivisor   // tangent gate: explicit finish leads never exceed 90 deg
const FINISH_LEAD_FIT_SAMPLES = AP.sampling.finishLeadFitSamples
const XY_EPS = 1e-9

// Whole-continuation pricing re-emits many alternatives with the same context.
// Share exact geometric calculations, while the proof keeps a separate physical
// ledger for each actual move array. Replacing stock/passes cannot grant credit
// for any move absent from that emission. Changed cutter/envelope starts fresh.
const corridorProofs = new WeakMap<EmitContext, {
  toolRadius: number; assemblyRadius: number; proof: ReturnType<typeof makeFloorHopCorridorProof>
}>()

function corridorProof(ctx: EmitContext) {
  const toolRadius = ctx.floorHopToolRadius ?? 0
  const assemblyRadius = (ctx.floorHopAssemblyRadius ?? toolRadius) + returnSideGapMm(ctx)
  let cached = corridorProofs.get(ctx)
  if (!cached || !Object.is(cached.toolRadius, toolRadius) || !Object.is(cached.assemblyRadius, assemblyRadius)) {
    cached = { toolRadius, assemblyRadius, proof: makeFloorHopCorridorProof(toolRadius, assemblyRadius) }
    corridorProofs.set(ctx, cached)
  }
  return cached.proof
}

/** Convert one feature's processFeature result into a full multi-depth ToolpathMove[]. */
export function emitFeature(result: FeatureResult, ctx: EmitContext): ToolpathMove[] {
  const floor = floorReplayDepth(ctx)
  const prepared=prepareEntryRamps(result.passes,ctx,i=>finishApproachFor(result,i))
  if(prepared.unenterable)result=withoutSkippedVisits(result,prepared)
  const guarded = { ...prepared.ctx, floorHopIsClear: corridorProof(ctx) }
  const moves = floor === undefined ? emitFeatureLegacy(result, guarded) : emitFeatureWithFloorFinish(result, guarded, floor)
  const proved = liftLinksOverUnclearedStock(moves, ctx)
  return ctx.returnSideGapMm === undefined ? proved : withoutZeroLengthArrivalFeeds(proved)
}

/** Shared by real emission and continuation pricing: an unavailable entry has
 * no finite price. Never price a cheaper path by silently omitting its tail.
 *
 * A visit with no fitting entry is skipped ALONE (one notice line), up to the
 * next pass that makes its own descent from clearance: a region entry, a
 * lifted link, or a wall-finish lap reached by retract. Every later visit and
 * the finish still run. A lifted link that resumes after a skipped visit starts
 * where the tool really stands and keeps no micro-lift proved for the old
 * corridor, so it rises straight up and crosses at clearance. */
export function prepareEntryRamps(passes:AdaptivePass[],ctx:EmitContext,
  approachFor:(i:number)=>FinishApproach|undefined=()=>undefined,report=true):
  {passes:AdaptivePass[];ctx:EmitContext;unenterable:boolean;kept?:boolean[]} {
  const ramps=new WeakMap<object,{x:number;y:number}[]>()
  const min=finitePositive(ctx.minHelixRadius)||defaultMinHelixRadius()
  const out=passes.slice()
  const kept=passes.map(()=>true)
  let skipped=false
  const freshDescent=(j:number):boolean=>{
    const pass=out[j]
    return pass.type==='entry' || pass.type==='link' && pass.jumpType===2
      || pass.type==='finish' && approachFor(j)?.tier==='retract'
  }
  for(let i=0;i<out.length;i++) {
    const pass=out[i]
    const approach=pass.type==='finish'?approachFor(i):undefined
    const needs=pass.type==='entry' && pass.mode==='helix' && !helixFits(pass.radius,min)
      || pass.type==='link' && pass.jumpType===2 && !pass.clearAirLanding && !(pass.helixDescent && pass.helixDescent.radius>=min)
      || approach?.tier==='retract' && !approach.clearAirLanding && !(approach.helix && approach.helix.radius>=min)
    if(!needs)continue
    const start=pass.type==='entry'?pass.point:pass.type==='link'?pass.points[1]:approach!.descent
    const next=pass.type==='finish'?pass:out[i+1]
    const path=next && 'points' in next ? [start,...next.points.slice(0,256)] : []
    const radius=ctx.entryToolRadius??ctx.floorHopToolRadius
    const choice=entryFallback({ramp:()=>ctx.wallBoundary && radius && path.length>1
      && !cutterRouteCutsWall(path,ctx.wallBoundary,radius)
      && zigzagEntry(path.map(p=>({...p,z:ctx.heights.bottomZ})),ctx.heights.topZ+1,Math.tan(ctx.helixAngleDeg*Math.PI/180)) ? path:null})
    if(report)reportEntry(operatorNotice,{chosen:'Helix',used:choice?choice.kind:'skip',at:{x:start.x,y:start.y},reason:'no room for the helix'})
    if(choice) { ramps.set(approach??pass,choice.value); continue }
    skipped=true
    // A link right before an entry only leads to that entry: it goes with it.
    let first=i
    if(pass.type==='entry' && i>0 && out[i-1].type==='link' && kept[i-1]) first=i-1
    let j=i+1
    while(j<out.length && !freshDescent(j))j++
    for(let k=first;k<j;k++)kept[k]=false
    const resume=out[j]
    if(resume?.type==='link') {
      let at:{x:number;y:number}|undefined
      for(let k=first-1;k>=0 && !at;k--) if(kept[k]) at=passEnd(out[k])
      if(at) {
        const { microLift: _corridorProof, ...rest } = resume
        out[j]={...rest,points:[at,resume.points[1]]}
      }
    }
    i=j-1
  }
  return {passes:skipped?out.filter((_,i)=>kept[i]):out,ctx:{...ctx,automaticEntryRamps:ramps},unenterable:skipped,
    ...(skipped?{kept}:{})}
}

/** Where the tool stands after a pass. */
function passEnd(pass:AdaptivePass):{x:number;y:number}|undefined {
  if(pass.type==='entry')return pass.point
  return 'points' in pass ? pass.points[pass.points.length-1] : undefined
}

/** The feature without its skipped visits; each kept lap keeps its own approach. */
function withoutSkippedVisits(result:FeatureResult,prepared:{passes:AdaptivePass[];kept?:boolean[]}):FeatureResult {
  const kept=prepared.kept
  if(!kept)return {...result,passes:prepared.passes}
  let ordinal=0
  const approaches:(FinishApproach|undefined)[]=[]
  result.passes.forEach((pass,i)=>{
    if(pass.type!=='finish')return
    const approach=result.finishApproaches?.[ordinal++]
    if(kept[i])approaches.push(approach)
  })
  return {...result,passes:prepared.passes,
    ...(result.finishApproaches?{finishApproaches:approaches}:{})}
}

/** The Z the pass stream is replayed at once more for floor finishing, or undefined when no
 *  replay is emitted. */
function floorReplayDepth(ctx: EmitContext): number | undefined {
  // Load-bearing identity branch: omitted/disabled floor finishing executes the exact
  // pre-feature emitter below, preserving the existing move stream byte-for-byte.
  if (!Number.isFinite(ctx.floorFinishDepth)) return undefined
  // WO-2038: no floor stock left (rough bottom already at the true floor) means the last
  // rough level cleared the floor; a replay there would cut the whole level again in air.
  // Clear the final depth once, exactly as with floor finishing off.
  if (Math.abs((ctx.floorFinishDepth as number) - ctx.heights.bottomZ) <= 1e-6) return undefined
  return ctx.floorFinishDepth as number
}

/** One depth level the pass stream is emitted at: the level's start and cutting Z, and
 *  whether it is the floor-finish replay (cuts and wall rides there carry role 'finish'). */
export interface EmitLevel { startZ: number; z: number; floorReplay: boolean }

/** Multi-depth: descend from the stock top to the final depth in stepdown bites. */
function roughLevels(topZ: number, bottomZ: number, stepdown: number): EmitLevel[] {
  const step = Math.max(stepdown, AP.sampling.minStepdownMm)
  const levels: EmitLevel[] = []
  let passStartDepth = topZ
  let guard = 0
  while (passStartDepth > bottomZ + 1e-6 && guard++ < AP.sampling.maxDepthLevels) {
    const passEndDepth = Math.max(passStartDepth - step, bottomZ)
    levels.push({ startZ: passStartDepth, z: passEndDepth, floorReplay: false })
    passStartDepth = passEndDepth
  }
  return levels
}

/** WO-2787 round 6: every level emitFeature writes the pass stream at, in emit order -- the
 *  rough levels, then the floor replay when one is scheduled. The reposition time model
 *  prices a candidate over exactly this schedule. */
export function emitLevelSchedule(ctx: EmitContext): EmitLevel[] {
  const levels = roughLevels(ctx.heights.topZ, ctx.heights.bottomZ, ctx.stepdown)
  const floor = floorReplayDepth(ctx)
  if (floor === undefined) return levels
  // Capping the start at topZ covers an axial-stock value larger than the total depth
  // without emitting above the stock top.
  levels.push({ startZ: Math.max(floor, Math.min(ctx.heights.bottomZ, ctx.heights.topZ)), z: floor, floorReplay: true })
  return levels
}

/** WO-2787 round 6: ONE mapping from a connection pass ('cut', 'lead', 'wallfollow',
 *  'loopback', 'link') to the moves -- roles and feeds -- it is written as at one level. Both
 *  level loops emit through it and the reposition time model (repositionTime.ts) prices every
 *  candidate through it, so a ride is ranked at the roles the program will carry: at the floor
 *  replay a wall ride is 'finish' at the finishing feed, not the roughing feed. Entries and
 *  dedicated finish contours stay in the loops. */
export function emitConnectionPass(
  moves: ToolpathMove[], passes: AdaptivePass[], i: number,
  level: EmitLevel, ctx: EmitContext,
): void {
  const pass = passes[i]
  const z = level.z
  const firstMove = moves.length
  if (pass.type === 'cut') {
    if (level.floorReplay) emitFloorFinishCut(moves, pass.points, z)
    else emitCut(moves, pass.points, z, ctx.feeds.feedRate)
  } else if (pass.type === 'lead') {
    const base = leadFeedRate(passes, i, ctx)
    // The floor replay re-runs cleared ground: no departure load there.
    const loads = level.floorReplay ? undefined : DEPARTURE_LEAD_LOADS.get(pass)
    // P1-T4a: a departure head off a wall is fed so its load never exceeds a normal cut's.
    // One feed for the whole lead, set by its heaviest step: a feed per step would add a
    // feed change at nearly every step.
    const feed = loads ? departureFeed(ctx.feeds.feedRate, base, Math.max(0, ...loads)) : base
    if (!(PINNED_FILLET_LEADS.has(pass) && emitLeadArc(moves, pass.points, z, feed))) emitLead(moves, pass.points, z, feed)
  } else if (pass.type === 'wallfollow') {
    // Wall-follow polylines still contact and clean the floor during the replay. They
    // therefore use the same finish role/rate as the primary adaptive cuts.
    if (level.floorReplay) emitFloorFinishCut(moves, pass.points, z)
    else emitWallFollow(moves, pass.points, z, ctx.feeds.feedRate)
  } else if (pass.type === 'loopback') {
    const first = moves.length
    emitLoopback(moves, pass.points, z, floorHopAt(ctx, z), ctx, pass.departurePointCount)
    markFilletChain(moves, first)
    if (pass.referenceReturn) markReferenceReturn(moves, first)
    if (pass.wallCleanupFallback) markWallCleanupReturn(moves, first, ctx.feeds.feedRate,
      pass.wallCleanupFallback, pass.wallCleanupFallback === pass.points)
  } else if (pass.type === 'link') {
    // A link immediately before an entry is superseded by the entry's own safe
    // approach (the entry owns the reposition to the helix start), so skip it.
    const next = passes[i + 1]
    if (next && next.type === 'entry') return
    const minHelixR = finitePositive(ctx.minHelixRadius) || defaultMinHelixRadius()
    const helixAngleRad = Math.max(ctx.helixAngleDeg, AP.helix.minAngleDeg) * Math.PI / 180
    emitLink(moves, pass, level.startZ, z, ctx, helixAngleRad, minHelixR)
    markFilletChain(moves, firstMove)
  }
  if ('fallbackHelix' in pass && pass.fallbackHelix && 'points' in pass) {
    markLinkEntryRecovery(moves, firstMove, { ...pass.fallbackHelix, landing: pass.points[pass.points.length - 1] })
  }
}

function emitFeatureLegacy(result: FeatureResult, ctx: EmitContext): ToolpathMove[] {
  const moves: ToolpathMove[] = []
  if (!result.startPoint || result.passes.length === 0) return moves

  const { clearanceZ, topZ, bottomZ } = ctx.heights
  const minHelixR = finitePositive(ctx.minHelixRadius) || defaultMinHelixRadius()
  const helixAngleRad = Math.max(ctx.helixAngleDeg, AP.helix.minAngleDeg) * Math.PI / 180
  const passes = result.passes

  for (const level of roughLevels(topZ, bottomZ, ctx.stepdown)) {
    const { startZ: passStartDepth, z: passEndDepth } = level

    for (let i = 0; i < passes.length; i++) {
      const pass = passes[i]
      if (pass.type === 'entry') {
        emitEntry(moves, pass, passStartDepth, passEndDepth, ctx, helixAngleRad, minHelixR)
      } else if (pass.type === 'finish') {
        // Dedicated wall-finishing contour (wallFinish feature). Roughing passes emit at
        // every level; the finish contour is depth-gated by wallFinishMode:
        //   'final' (default) -> only at the last/bottom level (passEndDepth at bottomZ)
        //   'final_to_size'   -> same schedule as 'final' (WO-1043); its lap cuts to size
        //                        because processFeature planned it on the true wall, not
        //                        because anything here treats it differently
        //   'each_stepdown'   -> at every level
        // No feedrate is baked here -- the move carries role 'finish'; feed-by-role is a
        // later commit. The postprocessor / runtime estimate resolves the feed by role.
        const isBottom = passEndDepth <= bottomZ + 1e-6
        if ((ctx.wallFinishMode ?? 'final') === 'each_stepdown' || isBottom) {
          // WO-449: the gated connection INTO this lap, emitted at THIS level's depth. The
          // plan is XY-only and depth-independent, so one planned connection serves every
          // level -- plan once (processFeature), emit per level (here).
          const approach = finishApproachFor(result, i)
          emitFinishApproach(moves, approach, passStartDepth, passEndDepth, ctx, helixAngleRad, minHelixR)
          emitFinish(
            moves,
            pass.points,
            finishClearedRegion(result, i),
            result.finishFitRegion,
            passEndDepth,
            ctx,
            approach,
          )
        }
      } else {
        emitConnectionPass(moves, passes, i, level, ctx)
      }
    }
  }

  // Final retract to clearance.
  const last = moves[moves.length - 1]
  if (last) moves.push({ type: 'rapid', x: last.x, y: last.y, z: clearanceZ, role: 'rapid', liftReason: 'end-of-op' })

  return moves
}

/** Floor finishing keeps the existing processFeature stream and rough depth loop, then
 *  replays that stream exactly once at the true floor. Adaptive `cut` moves in the replay
 *  carry role `finish` with no baked feed, so the resolved finish feed applies. Dedicated
 *  wall-finish contours are scheduled separately so final-only runs at trueBottom and
 *  each-stepdown never duplicates a contour when roughBottom already equals trueBottom. */
function emitFeatureWithFloorFinish(
  result: FeatureResult,
  ctx: EmitContext,
  trueBottom: number,
): ToolpathMove[] {
  const moves: ToolpathMove[] = []
  if (!result.startPoint || result.passes.length === 0) return moves

  const { clearanceZ, topZ, bottomZ: roughBottom } = ctx.heights
  if (trueBottom > roughBottom + 1e-6) {
    throw new Error(`[floorFinish] true bottom ${trueBottom} is above rough bottom ${roughBottom}`)
  }
  if (trueBottom < topZ - 1e-6 && roughBottom >= topZ - 1e-6) {
    throw new Error(
      '[floorFinish] axial floor stock leaves no rough depth before the true-bottom cleanup; reduce floor stock below the total cut depth',
    )
  }

  const minHelixR = finitePositive(ctx.minHelixRadius) || defaultMinHelixRadius()
  const helixAngleRad = Math.max(ctx.helixAngleDeg, AP.helix.minAngleDeg) * Math.PI / 180
  const passes = result.passes
  const wallFinishMode = ctx.wallFinishMode ?? 'final'

  let lastRoughDepth: number | undefined
  for (const level of roughLevels(topZ, roughBottom, ctx.stepdown)) {
    const { startZ: passStartDepth, z: passEndDepth } = level

    for (let i = 0; i < passes.length; i++) {
      const pass = passes[i]
      if (pass.type === 'entry') {
        emitEntry(moves, pass, passStartDepth, passEndDepth, ctx, helixAngleRad, minHelixR)
      } else if (pass.type === 'finish') {
        // With a floor replay, both final-only modes ('final' and WO-1043's
        // 'final_to_size') belong to trueBottom. The each-stepdown mode still runs at
        // every rough depth.
        if (wallFinishMode === 'each_stepdown') {
          const approach = finishApproachFor(result, i)
          emitFinishApproach(moves, approach, passStartDepth, passEndDepth, ctx, helixAngleRad, minHelixR)
          emitFinish(
            moves,
            pass.points,
            finishClearedRegion(result, i),
            result.finishFitRegion,
            passEndDepth,
            ctx,
            approach,
          )
        }
      } else {
        emitConnectionPass(moves, passes, i, level, ctx)
      }
    }

    lastRoughDepth = passEndDepth
  }

  // One spring/cleanup replay at the true floor. Capping the start at topZ covers an
  // axial-stock value larger than the total depth without emitting above the stock top.
  const floorStartDepth = Math.max(trueBottom, Math.min(roughBottom, topZ))
  const floorLevel: EmitLevel = { startZ: floorStartDepth, z: trueBottom, floorReplay: true }
  const roughWallFinishAlreadyAtFloor =
    wallFinishMode === 'each_stepdown' &&
    lastRoughDepth !== undefined &&
    Math.abs(lastRoughDepth - trueBottom) <= 1e-6

  for (let i = 0; i < passes.length; i++) {
    const pass = passes[i]
    if (pass.type === 'entry') {
      emitEntry(moves, pass, floorStartDepth, trueBottom, ctx, helixAngleRad, minHelixR)
    } else if (pass.type === 'finish') {
      // WO-1043: 'final_to_size' schedules exactly like 'final', so the test is
      // "not each_stepdown" rather than a list of final-ish names. Byte-identical for
      // the two pre-existing modes: roughWallFinishAlreadyAtFloor is already gated on
      // each_stepdown, so this reads the same for 'final' as `mode === 'final'` did.
      if (wallFinishMode !== 'each_stepdown' || !roughWallFinishAlreadyAtFloor) {
        const approach = finishApproachFor(result, i)
        emitFinishApproach(moves, approach, floorStartDepth, trueBottom, ctx, helixAngleRad, minHelixR)
        emitFinish(
          moves,
          pass.points,
          finishClearedRegion(result, i),
          result.finishFitRegion,
          trueBottom,
          ctx,
          approach,
        )
      }
    } else {
      emitConnectionPass(moves, passes, i, floorLevel, ctx)
    }
  }

  const last = moves[moves.length - 1]
  if (last) moves.push({ type: 'rapid', x: last.x, y: last.y, z: clearanceZ, role: 'rapid', liftReason: 'end-of-op' })
  return moves
}

/** Spec L6 (P1-T4a/L6, 11-11): name the reason on every move from `from` on that rises and
 *  has none yet. Each emitter that can lift states why it lifts; a rise left without a
 *  reason is a defect the scorecard reports. */
function tagLifts(moves: ToolpathMove[], from: number, reason: LiftReason, detail?: string): void {
  for (let k = Math.max(1, from); k < moves.length; k++) {
    const m = moves[k]
    if (m.liftReason || !(m.z > moves[k - 1].z + 1e-6)) continue
    m.liftReason = reason
    if (detail) m.liftReasonDetail = detail
  }
}

/** Spec E2: the entry's choice rides on its first emitted move. */
function markEntry(moves: ToolpathMove[], from: number, choice: EntryChoice | undefined): void {
  if (choice && from < moves.length) moves[from].entryChoice = choice
}

/** The planner's lift attribution (processFeature WO-435) as a spec L6 reason: a
 *  'timed-return' lift won on machine time; every other one had no proved stay-down. */
function linkLiftReason(link: Extract<AdaptivePass, { type: 'link' }>): LiftReason {
  return link.liftReason?.startsWith('timed-return') ? 'retract-faster' : 'no-proved-stay-down'
}

/** A lift out of a level the tool has finished is a level change, not a refused stay-down. */
function leavesLevel(moves: ToolpathMove[], z: number): boolean {
  const last = moves[moves.length - 1]
  return !!last && last.z > z + 1e-6
}

export function emitEntry(
  moves: ToolpathMove[], entry: Extract<AdaptivePass, { type: 'entry' }>,
  passStartDepth: number, passEndDepth: number,
  ctx: EmitContext,
  helixAngleRad = Math.max(ctx.helixAngleDeg, AP.helix.minAngleDeg) * Math.PI / 180,
  minHelixR = finitePositive(ctx.minHelixRadius) || defaultMinHelixRadius(),
): void {
  const k = moves.length
  const levelChange = leavesLevel(moves, passEndDepth)
  emitEntryMoves(moves, entry, passStartDepth, passEndDepth, ctx, helixAngleRad, minHelixR)
  markFilletChain(moves, k)
  markEntry(moves, k, ENTRY_CHOICE.get(entry))
  if (levelChange) tagLifts(moves, k, 'level-change', 'next depth level starts at a new entry')
  else tagLifts(moves, k, 'no-proved-stay-down', `new region entry (${entry.mode}): no connected route at depth`)
}

function emitLink(
  moves: ToolpathMove[], link: Extract<AdaptivePass, { type: 'link' }>,
  passStartDepth: number, z: number,
  ctx: EmitContext, helixAngleRad: number, minHelixR: number,
): void {
  const k = moves.length
  emitLinkMoves(moves, link, passStartDepth, z, ctx, helixAngleRad, minHelixR)
  // A lifted link lands back in material: that landing is an entry (spec E2).
  if (link.jumpType === 2) markEntry(moves, k, link.clearAirLanding
    ? { used: 'side-air', rejected: [] }
    : link.helixDescent && link.helixDescent.radius >= minHelixR
      ? { used: 'helix', rejected: [{ kind: 'side-air', reason: 'the landing disk is not entirely in cleared air' }, { kind: 'cleared-hole', reason: 'the landing shaft is not proved cleared' }] }
      : { used: 'plunge', rejected: [
        { kind: 'side-air', reason: 'the landing disk is not entirely in cleared air' },
        { kind: 'cleared-hole', reason: 'the landing shaft is proved only within the landing cap, not empty' },
        { kind: 'helix', reason: link.helixDescent ? 'the descent helix is below the minimum radius' : 'the landing gate proved this shaft nearly cleared; no helix was planned' },
        { kind: 'ramp', reason: 'Adaptive 2D has no ramp entry' }] })
  if (link.jumpType === 1) tagLifts(moves, k, 'operator-setting', 'floor hop over cleared floor (operation setting)')
  else tagLifts(moves, k, linkLiftReason(link), link.liftReason ?? 'planner lift with no recorded attribution')
}

function emitFinishApproach(
  moves: ToolpathMove[],
  approach: FinishApproach | undefined,
  passStartDepth: number,
  z: number,
  ctx: EmitContext,
  helixAngleRad: number,
  minHelixR: number,
): void {
  const k = moves.length
  const levelChange = leavesLevel(moves, z)
  emitFinishApproachMoves(moves, approach, passStartDepth, z, ctx, helixAngleRad, minHelixR)
  markFilletChain(moves, k)
  if (approach && approach.tier !== 'stopshort') markEntry(moves, k, approach.clearAirLanding
    ? { used: 'side-air', rejected: [] }
    : approach.helix && approach.helix.radius >= minHelixR
      ? { used: 'helix', rejected: [{ kind: 'side-air', reason: `no proved-clear shaft beside the lap: ${approach.reason}` }] }
      : { used: 'plunge', rejected: [{ kind: 'side-air', reason: `no proved-clear shaft beside the lap: ${approach.reason}` }, { kind: 'ramp', reason: 'Adaptive 2D has no ramp entry' }] })
  if (levelChange) tagLifts(moves, k, 'level-change', 'wall finish at a new depth level')
  else if (approach?.tier === 'stopshort') tagLifts(moves, k, 'operator-setting', 'floor hop over cleared floor (operation setting)')
  else tagLifts(moves, k, 'no-proved-stay-down', `wall-finish approach: ${approach?.reason ?? 'no stay-down route proved onto the lap'}`)
}

/** WO-3023: before an entry's rapid to `target` at clearance, leave where the tool stands
 *  VERTICALLY when it is still below clearance -- the rule emitFinishApproach states (TIER 3,
 *  first half). Without it the next level's entry rapid rose diagonally from the end of the
 *  last pass, through the stock between chambers (WO-3019 item 1). */
function leaveVertically(moves: ToolpathMove[], target: { x: number; y: number }, clearanceZ: number): void {
  const last = moves[moves.length - 1]
  if (last && last.z < clearanceZ && (last.x !== target.x || last.y !== target.y)) {
    moves.push({ type: 'rapid', x: last.x, y: last.y, z: clearanceZ, role: 'rapid' })
  }
}

/** Helix ramp (or straight plunge) entry from passStartDepth down to passEndDepth. */
function emitEntryMoves(
  moves: ToolpathMove[], entry: Extract<AdaptivePass, { type: 'entry' }>,
  passStartDepth: number, passEndDepth: number,
  ctx: EmitContext, helixAngleRad: number, minHelixR: number,
): void {
  const { clearanceZ, retractZ } = ctx.heights
  const { plungeRate } = ctx.feeds
  const c = entry.point

  const rampPath=entry.rampPath??ctx.automaticEntryRamps?.get(entry)
  if(rampPath) {
    emitAutomaticRamp(moves,rampPath,passStartDepth,passEndDepth,ctx)
    return
  }

  if (entry.mode === 'side') {
    if (!entry.clearPoint) {
      throw new Error('adaptive emit: side entry is missing its fully-clear descent point')
    }
    const clear = entry.clearPoint
    leaveVertically(moves, clear, clearanceZ)
    moves.push({ type: 'rapid', x: clear.x, y: clear.y, z: clearanceZ, role: 'rapid' })
    moves.push({ type: 'rapid', x: clear.x, y: clear.y, z: passEndDepth, role: 'rapid' })
    moves.push({
      type: 'feed',
      x: c.x,
      y: c.y,
      z: passEndDepth,
      feed: ctx.feeds.leadInRate,
      role: 'lead_in',
    })
    return
  }

  const useHelix = entry.mode === 'helix' && helixFits(entry.radius, minHelixR)

  if (!useHelix) {
    // Straight plunge: safe rapid approach over the entry, then feed down to depth.
    // WO-3083: rapid down to just above the level's material, feed from there.
    leaveVertically(moves, c, clearanceZ)
    rapidEntryAt(moves, c, entryAbove(passStartDepth, undefined, ctx.heights.feedZ), retractZ, clearanceZ)
    moves.push({ type: 'feed', x: c.x, y: c.y, z: passEndDepth, feed: plungeRate, role: 'plunge' })
    return
  }

  emitHelixRamp(moves, c, entry.radius, passStartDepth, passEndDepth, ctx, helixAngleRad)
}

function emitAutomaticRamp(moves:ToolpathMove[],path:{x:number;y:number}[],top:number,z:number,ctx:EmitContext):void {
  const from=entryAbove(top,undefined,ctx.heights.feedZ)
  const ramp=zigzagEntry(path.map(p=>({...p,z})),from,Math.tan(ctx.helixAngleDeg*Math.PI/180))
  if(!ramp)throw new Error('Adaptive entry: preflighted ramp exceeded its motion budget')
  leaveVertically(moves,path[0],ctx.heights.clearanceZ)
  rapidEntryAt(moves,path[0],from,ctx.heights.retractZ,ctx.heights.clearanceZ)
  for(const p of ramp)moves.push({type:'feed',...p,feed:ctx.feeds.rampRate,role:'ramp'})
}

/** The helix ramp proper: safe approach (clearance -> retract -> feed -> plunge to the level's
 *  start depth) at the spiral start, then spiral down around centre `c` at radius `helixR` to
 *  passEndDepth and clear one complete floor turn. Shared by region entries (emitEntry) AND helix-descent lift landings
 *  (emitLink, jumpType 2 with helixDescent) so both descend with the exact same construction
 *  (FreeCAD GenerateGCode.py:47-76). The spiral itself is the shared entry library's
 *  helixDescent (WO-1679). Returns the spiral's end point (always at angle -PI/16 from `c`,
 *  depth-independent) so a caller can continue with an at-depth lead. */
function emitHelixRamp(
  moves: ToolpathMove[], c: { x: number; y: number }, helixR: number,
  passStartDepth: number, passEndDepth: number,
  ctx: EmitContext, helixAngleRad: number,
): { x: number; y: number } {
  const { clearanceZ, retractZ } = ctx.heights
  const { rampRate } = ctx.feeds
  // WO-3083: rapid stops ENTRY_CLEARANCE_MM above the level's material.
  const startZ = entryAbove(passStartDepth, undefined, ctx.heights.feedZ)
  const r = Math.max(helixR - HELIX_EDGE_BACKOFF, helixR * AP.helix.minRadiusFraction)
  // Pitch belongs to the radius actually emitted. Using the pre-backoff
  // radius steepens small 2D entry helices beyond the requested angle.
  const pitchRadius = ctx.returnSideGapMm === undefined ? helixR : r
  const tanAngle = Math.tan(helixAngleRad)
  const depthPerCircle = 2 * Math.PI * pitchRadius * tanAngle
  const passDepth = passStartDepth - passEndDepth
  const maxfi = depthPerCircle > 1e-9 ? (passDepth / depthPerCircle) * 2 * Math.PI : 2 * Math.PI
  // The helix bores into material that surrounds it: material on the right is CCW.
  const travelSign = materialSideOf(ctx) === 'right' ? 1 : -1
  const offsetFi = -travelSign * maxfi - Math.PI / AP.helix.angularStepDivisor // end near 0 deg in either direction
  const startX = c.x + r * Math.cos(offsetFi)
  const startY = c.y + r * Math.sin(offsetFi)

  // Safe approach to the helix start, down to just above the level's material.
  leaveVertically(moves, { x: startX, y: startY }, clearanceZ)
  rapidEntryAt(moves, { x: startX, y: startY }, startZ, retractZ, clearanceZ)
  // Keep the shared 1 mm rapid standoff. Its air gap needs a fed vertical
  // approach, not multiple slow helix revolutions before touching material.
  // This segment ends at the material surface, so use the following ramp's
  // rate throughout the air approach. Switching to plungeRate here added a
  // feed transition at every level without changing any material engagement.
  // The helix starts at the level's material surface and still owns all descent
  // below it. This pays for the mandatory floor turn without faster cutting.
  if (startZ > passStartDepth) moves.push({ type: 'feed', x: startX, y: startY,
    z: passStartDepth, feed: rampRate, role: 'plunge' })

  // Spiral down to the level depth (the final move lands exactly on passEndDepth).
  const first = moves.length
  const end = helixDescent(moves, {
    centre: c, radius: r, pitchRadius, fromZ: passStartDepth, toZ: passEndDepth,
    tanAngle, feed: rampRate, startAngle: offsetFi, direction: travelSign,
    sampling: { kind: 'fixed', stepRad: HELIX_FI_STEP, maxPoints: MAX_HELIX_POINTS },
  })
  // WO-3270: suppress the duplicate point at the fed approach's endpoint.
  const previous = moves[first - 1], start = moves[first]
  if (previous && start && start.x === previous.x && start.y === previous.y && start.z === previous.z) moves.splice(first, 1)
  // The XY planner credits the entire seed disc at the level floor. A descending
  // helix reaches that floor at only its endpoint: the rest still contains the
  // last pitch of ramp. Clear it before handing off to the first adaptive cut,
  // including reseeds, lift landings and finish approaches using this helper.
  // Owner 2026-11-08 C10a: actual clearance and bounded cutting replace old moves.
  const endAngle = Math.atan2(end.y - c.y, end.x - c.x)
  const steps = Math.ceil(2 * Math.PI / HELIX_FI_STEP)
  for (let k = 1; k <= steps; k++) {
    const angle = endAngle + travelSign * 2 * Math.PI * k / steps
    moves.push({ type: 'feed', x: c.x + r * Math.cos(angle), y: c.y + r * Math.sin(angle),
      z: passEndDepth, feed: rampRate, role: 'helix' })
  }
  return end
}

/** Cut pass: feed along the dense polyline at the level depth. */
function emitCut(moves: ToolpathMove[], points: { x: number; y: number }[], z: number, feedRate: number): void {
  for (const p of points) moves.push({ type: 'feed', x: p.x, y: p.y, z, feed: feedRate, role: 'cut' })
}

function emitLead(moves: ToolpathMove[], points: { x: number; y: number }[], z: number, feedRate: number): void {
  for (const p of points) moves.push({ type: 'feed', x: p.x, y: p.y, z, feed: feedRate, role: 'lead_in' })
}

/** P4-2 (G21): a circular fillet lead written as ONE native arc move (G2/G3) at its lead feed.
 *  The circle is fitted through the first, middle and last points and every point must lie on
 *  it within 0.005 mm, turning one way through less than a half turn; otherwise false and the
 *  caller writes the polyline exactly as before. */
function emitLeadArc(moves: ToolpathMove[], points: { x: number; y: number }[], z: number, feedRate: number): boolean {
  if (points.length < 3) return false
  const a = points[0], m = points[Math.floor(points.length / 2)], b = points[points.length - 1]
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y))
  if (Math.abs(d) < 1e-12) return false
  const a2 = a.x * a.x + a.y * a.y, m2 = m.x * m.x + m.y * m.y, b2 = b.x * b.x + b.y * b.y
  const c = { x: (a2 * (m.y - b.y) + m2 * (b.y - a.y) + b2 * (a.y - m.y)) / d, y: (a2 * (b.x - m.x) + m2 * (a.x - b.x) + b2 * (m.x - a.x)) / d }
  const r = Math.hypot(a.x - c.x, a.y - c.y)
  let sweep = 0, sign = 0
  for (let k = 1; k < points.length; k++) {
    const p = points[k], q = points[k - 1]
    if (Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - r) > 0.005) return false
    const step = Math.atan2((q.x - c.x) * (p.y - c.y) - (q.y - c.y) * (p.x - c.x), (q.x - c.x) * (p.x - c.x) + (q.y - c.y) * (p.y - c.y))
    if (Math.abs(step) < 1e-9) continue
    if (sign !== 0 && Math.sign(step) !== sign) return false
    sign = Math.sign(step); sweep += Math.abs(step)
  }
  if (sign === 0 || sweep >= 2 * Math.PI - 1e-6) return false
  // P4-16: a turn of a half circle or more is written as two arcs, each under a half turn (a
  // single G2/G3 of 180 degrees or more is ambiguous in the I/J form some controls read).
  let split = -1
  if (sweep >= Math.PI) {
    let acc = 0
    for (let k = 1; k < points.length - 1 && split < 0; k++) {
      const p = points[k], q = points[k - 1]
      acc += Math.abs(Math.atan2((q.x - c.x) * (p.y - c.y) - (q.y - c.y) * (p.x - c.x), (q.x - c.x) * (p.x - c.x) + (q.y - c.y) * (p.y - c.y)))
      if (acc >= sweep / 2 - 1e-9) split = k
    }
    if (split < 0 || !(sweep - 0 < 2 * Math.PI)) return false
  }
  const last = moves[moves.length - 1]
  if (!last || Math.hypot(last.x - a.x, last.y - a.y) > 1e-9 || last.z !== z) moves.push({ type: 'feed', x: a.x, y: a.y, z, feed: feedRate, role: 'lead_in' })
  const type = sign > 0 ? 'arc_ccw' : 'arc_cw'
  if (split > 0) moves.push({ type, x: points[split].x, y: points[split].y, z, cx: c.x, cy: c.y, feed: feedRate, role: 'lead_in' })
  moves.push({ type, x: b.x, y: b.y, z, cx: c.x, cy: c.y, feed: feedRate, role: 'lead_in' })
  return true
}

/** Feedrate for a `lead` pass (WO-1091). A lead that follows a CLEAR-AIR landing link is the
 *  second half of that landing manoeuvre -- the bounded engage the tool makes after rapiding
 *  down a shaft proven empty -- so it runs at leadInRate, the same rate the side entry's own
 *  engage uses (emitEntry mode 'side') and the same rate every gated wall-finish approach lead
 *  already uses (emitFinishApproach). Every other lead keeps the cutting feed it always had:
 *  the flag is set only by planGatedLanding's clear-air rung, and the link that carries it is
 *  pushed immediately before its lead by every call site in processFeature. */
function leadFeedRate(passes: AdaptivePass[], index: number, ctx: EmitContext): number {
  const prev = index > 0 ? passes[index - 1] : undefined
  // P4-41: the same engage with its zero-travel clear-air lift dropped (no link before it).
  if (CLEAR_AIR_STAYED_LEADS.has(passes[index])) return ctx.feeds.leadInRate
  return prev && prev.type === 'link' && prev.clearAirLanding
    ? ctx.feeds.leadInRate
    : ctx.feeds.feedRate
}

/** Floor cleanup follows the same adaptive cut geometry at trueBottom, but selects
 *  finishing feed by role instead of baking the roughing feed into each move. */
function emitFloorFinishCut(moves: ToolpathMove[], points: { x: number; y: number }[], z: number): void {
  for (const p of points) moves.push({ type: 'feed', x: p.x, y: p.y, z, role: 'finish' })
}

/** Integral wall-follow: ride the shared wall at depth in place of a lift. Each point is a
 *  cutting feed move at the SAME Z as the surrounding cut passes (no retract/plunge). The
 *  polyline starts at the previous cut's last point, so it connects continuously; the
 *  'wall_follow' role lets the postprocessor/estimator distinguish it from a roughing cut.
 *  (The leading point coincides with the previous move's end; emitting it is harmless and
 *  keeps the helper independent of caller state.) */
function emitWallFollow(moves: ToolpathMove[], points: { x: number; y: number }[], z: number, feedRate: number): void {
  for (const p of points) moves.push({ type: 'feed', x: p.x, y: p.y, z, feed: feedRate, role: 'wall_follow' })
}

/** Wall-clean loopback: the fillet -> fast-traverse -> fillet motion over ALREADY-CLEARED
 *  stock that connects a wall-follow exit to a wall-follow entry. Emitted as a polyline of
 *  fast_traverse moves at the SAME depth (no retract/plunge): the path is continuous with the
 *  surrounding wall-follow cuts and stays in cleared territory. Role 'fast_traverse' carries
 *  NO feedrate -- the postprocessor (and the runtime estimate's no-feed fallback) applies the
 *  machine traverse rate. (ADR-0001: geometry + move type only, no baked feedrate.) */
function emitLoopback(moves: ToolpathMove[], points: { x: number; y: number }[], z: number, hop: number, ctx: EmitContext, departurePointCount?: number): void {
  const k = moves.length
  emitLoopbackMoves(moves, points, z, hop, ctx, departurePointCount)
  tagLifts(moves, k, 'operator-setting', 'floor hop over cleared floor (operation setting)')
}

function emitLoopbackMoves(moves: ToolpathMove[], points: { x: number; y: number }[], z: number, hop: number, ctx: EmitContext, departurePointCount?: number): void {
  // Fable order 11-15 (Owner: the release is GOOD): the link is decided here, once, by the
  // shared linker's Adaptive toolbox -- hop the corridor proven empty, else keep the fed
  // loop-back at depth. Nothing re-plans it afterwards.
  emitLoopbackLink(moves, points, z, hop, linkEnv(ctx), departurePointCount)
}

interface FinishLeadPlan {
  /** Closed contour re-seamed at a straight segment midpoint. First === last geometrically. */
  contour: { x: number; y: number }[]
  seam: { x: number; y: number }
  leadIn?: { start: { x: number; y: number }; center: { x: number; y: number } }
  leadOut?: { end: { x: number; y: number }; center: { x: number; y: number } }
  arcType: 'arc_ccw' | 'arc_cw'
}

/** Dedicated wall-finishing contour (wallFinish feature): feed along the true-wall polyline
 *  at the level depth, tagged role 'finish' so the postprocessor / runtime estimate can apply
 *  the finishing feedrate distinctly from roughing 'cut'.
 *
 *  Positive configured lead radii add exact 90 deg native arcs on the explicitly supplied
 *  cleared side of travel. The seam is placed at the midpoint of a deterministic fitting segment, keeping
 *  both arc joins tangent without changing contour geometry or winding. If the requested
 *  geometry cannot fit, the legacy finish stream is retained exactly; malformed arcs are
 *  never emitted. */
function emitFinish(
  moves: ToolpathMove[],
  points: { x: number; y: number }[],
  clearedRegion: 'inside' | 'outside',
  finishFitRegion: { x: number; y: number }[][] | undefined,
  z: number,
  ctx: EmitContext,
  approach?: FinishApproach,
): void {
  const leadInRadius = finitePositive(ctx.finishLeadInRadius)
  const leadOutRadius = finitePositive(ctx.finishLeadOutRadius)

  // WO-449: a GATED connection owns this lap's entry. Its tangent lead already landed the
  // tool on the lap's own start point (proven against the pre-move belief, which the
  // configured lead-in arc never was), so the seam is FIXED there and the configured lead-in
  // is superseded rather than duplicated. The lead-OUT is kept, rebuilt at that fixed seam.
  if (approach) {
    emitGatedFinish(moves, points, clearedRegion, finishFitRegion, z, ctx, approach, leadOutRadius)
    return
  }

  // Load-bearing identity branch: disabled radii execute the exact pre-lead implementation.
  if (leadInRadius === 0 && leadOutRadius === 0) {
    emitLegacyFinish(moves, points, z)
    return
  }

  const plan = buildFinishLeadPlan(
    points,
    leadInRadius,
    leadOutRadius,
    clearedRegion,
    clearedSideOf(ctx),
    finishFitRegion,
  )
  if (!plan) {
    emitLegacyFinish(moves, points, z)
    return
  }

  let firstFinishIndex = 0
  if (plan.leadIn) {
    moves.push({
      type: 'feed',
      x: plan.leadIn.start.x,
      y: plan.leadIn.start.y,
      z,
      feed: ctx.feeds.leadInRate,
      role: 'lead_in',
    })
    moves.push({
      type: plan.arcType,
      x: plan.seam.x,
      y: plan.seam.y,
      z,
      cx: plan.leadIn.center.x,
      cy: plan.leadIn.center.y,
      feed: ctx.feeds.leadInRate,
      role: 'lead_in',
    })
    // The arc already ends at contour[0] (the seam), so start finishing at contour[1].
    firstFinishIndex = 1
  }

  for (let i = firstFinishIndex; i < plan.contour.length; i++) {
    const p = plan.contour[i]
    moves.push({ type: 'feed', x: p.x, y: p.y, z, role: 'finish' })
  }

  if (plan.leadOut) {
    moves.push({
      type: plan.arcType,
      x: plan.leadOut.end.x,
      y: plan.leadOut.end.y,
      z,
      cx: plan.leadOut.center.x,
      cy: plan.leadOut.center.y,
      feed: ctx.feeds.leadOutRate,
      role: 'lead_out',
    })
  }
}

function emitLegacyFinish(
  moves: ToolpathMove[],
  points: { x: number; y: number }[],
  z: number,
): void {
  for (const p of points) moves.push({ type: 'feed', x: p.x, y: p.y, z, role: 'finish' })
}

/** WO-449: the lap, run from the seam the gated connection landed on.
 *
 *  `cutStartIndex` is non-zero only where the gate's corner-fillet rung fired; that rung
 *  proves its own lead sweep plus already-cleared stock covers the skipped prefix, and the
 *  lap is CLOSED (last point === first), so the head is still reached at the end of the lap.
 *
 *  The lead-OUT is the same quarter-circle construction the configured finish leads use,
 *  tangent to the lap's LAST segment and validated by the same region sampler. It is dropped
 *  (no arc, exactly as a non-fitting configured lead is dropped) when the seam cannot carry
 *  it -- never emitted malformed. */
function emitGatedFinish(
  moves: ToolpathMove[],
  points: { x: number; y: number }[],
  clearedRegion: 'inside' | 'outside',
  finishFitRegion: { x: number; y: number }[][] | undefined,
  z: number,
  ctx: EmitContext,
  approach: FinishApproach,
  leadOutRadius: number,
): void {
  const start = Math.max(0, Math.min(approach.cutStartIndex ?? 0, points.length - 1))
  for (let i = start; i < points.length; i++) {
    moves.push({ type: 'feed', x: points[i].x, y: points[i].y, z, role: 'finish' })
  }
  if (leadOutRadius <= 0) return
  const clearedTravelSide = clearedSideOf(ctx)
  const lead = buildFinishLeadOutAtSeam(points, leadOutRadius, clearedRegion, clearedTravelSide, finishFitRegion)
  if (!lead) return
  moves.push({
    type: clearedTravelSide === 'left' ? 'arc_ccw' : 'arc_cw',
    x: lead.end.x,
    y: lead.end.y,
    z,
    cx: lead.center.x,
    cy: lead.center.y,
    feed: ctx.feeds.leadOutRate,
    role: 'lead_out',
  })
}

/** Tangent quarter-circle lead-out leaving the CLOSED lap at its own final point, on the
 *  cleared side of travel. Same formula and same fit sampler as buildFinishLeadPlan's
 *  lead-out; the only difference is that the seam is fixed (the gated connection chose it)
 *  and the tangent comes from the lap's last segment instead of a segment midpoint. */
function buildFinishLeadOutAtSeam(
  points: { x: number; y: number }[],
  leadOutRadius: number,
  clearedRegion: 'inside' | 'outside',
  clearedTravelSide: 'left' | 'right',
  finishFitRegion: { x: number; y: number }[][] | undefined,
): { end: { x: number; y: number }; center: { x: number; y: number } } | null {
  if (points.length < 4 || !samePoint(points[0], points[points.length - 1])) return null
  const ring = points.slice(0, -1)
  if (ring.length < 3) return null
  const seam = points[points.length - 1]
  const prev = points[points.length - 2]
  const length = Math.hypot(seam.x - prev.x, seam.y - prev.y)
  // The tangent must come from a real segment at least one radius long, exactly as the
  // midpoint construction demands a radius of straight span on each side of its seam.
  if (length + XY_EPS < leadOutRadius) return null
  const tangent = { x: (seam.x - prev.x) / length, y: (seam.y - prev.y) / length }
  const left = { x: -tangent.y, y: tangent.x }
  const clearedNormal = clearedTravelSide === 'left' ? left : { x: -left.x, y: -left.y }
  if (!finishLeadsFitRegion(
    ring,
    clearedRegion === 'inside',
    finishFitRegion,
    seam,
    tangent,
    clearedNormal,
    0,
    leadOutRadius,
  )) {
    return null
  }
  return {
    end: {
      x: seam.x + leadOutRadius * tangent.x + leadOutRadius * clearedNormal.x,
      y: seam.y + leadOutRadius * tangent.y + leadOutRadius * clearedNormal.y,
    },
    center: {
      x: seam.x + leadOutRadius * clearedNormal.x,
      y: seam.y + leadOutRadius * clearedNormal.y,
    },
  }
}

function finishClearedRegion(
  result: FeatureResult,
  passIndex: number,
): 'inside' | 'outside' {
  return result.finishClearedRegions?.[finishPassOrdinal(result, passIndex)] ?? 'inside'
}

/** Position of the `finish` pass at `passIndex` among all finish passes (0-based). */
function finishPassOrdinal(result: FeatureResult, passIndex: number): number {
  let finishIndex = -1
  for (let i = 0; i <= passIndex; i++) {
    if (result.passes[i]?.type === 'finish') finishIndex++
  }
  return finishIndex
}

/** WO-449: the gated connection planned for this lap, or undefined for a legacy/synthetic
 *  FeatureResult that carries none (those keep the pre-WO-449 stream exactly). */
function finishApproachFor(result: FeatureResult, passIndex: number): FinishApproach | undefined {
  return result.finishApproaches?.[finishPassOrdinal(result, passIndex)]
}

/** WO-449: EMIT THE GATED CONNECTION INTO A WALL-FINISH LAP.
 *
 *  Replaces the bare feed at depth that used to carry the tool from the previous position
 *  (the last roughing move, or the previous finish lap) straight into the next contour --
 *  on SquareIsland, straight THROUGH the retained island at finishing feed (Operator, simulator,
 *  move 6849). The tier is 3 (GOOD-SPEC section 3): retract STRAIGHT UP where the tool
 *  stands, cross at clearance where nothing can be met, then descend by the route the
 *  planner's lift-landing gate proved -- a helix ramp (same construction as a region entry)
 *  or a plunge at a point whose cutter disk the gate proved clear -- and lead at depth onto
 *  the lap. The attribution rides in `approach.reason`.
 *
 *  Depth-independent by construction: the plan is pure XY, so the SAME connection is emitted
 *  at every level wallFinishMode schedules a lap at, at that level's own depth. */
function emitFinishApproachMoves(
  moves: ToolpathMove[],
  approach: FinishApproach | undefined,
  passStartDepth: number,
  z: number,
  ctx: EmitContext,
  helixAngleRad: number,
  minHelixR: number,
): void {
  if (!approach) return
  ctx = internalFlightContext(ctx)
  const ramp=ctx.automaticEntryRamps?.get(approach)
  if(ramp) { emitAutomaticRamp(moves,ramp,passStartDepth,z,ctx);return }
  const { clearanceZ, retractZ } = ctx.heights
  const { plungeRate, rampRate, leadInRate } = ctx.feeds

  // WO-466 TIER 2.5: THE TOOL NEVER LEAVES THE FLOOR. The planner proved the first stretch
  // clear at the same zero-tolerance traverse bound a whole-corridor keep-down meets, and the
  // engaged tail under the same caps a tier-0 cut-through meets, so there is nothing to lift
  // over: traverse at depth, then feed into the skin. No rapid, no clearance, no descent.
  if (approach.tier === 'stopshort' && approach.travel && approach.feed) {
    emitStopShortApproach(moves, approach.departure, approach.travel, approach.feed, z, ctx)
    return
  }

  // TIER 3, first half: leave where we stand VERTICALLY. A diagonal rise would move in XY
  // while still below the stock top -- the very thing this connection exists to stop.
  const last = moves[moves.length - 1]
  if (last && (last.x !== approach.descent.x || last.y !== approach.descent.y || last.z !== clearanceZ)) {
    moves.push({ type: 'rapid', x: last.x, y: last.y, z: clearanceZ, role: 'rapid' })
  }

  if (approach.helix && approach.helix.radius >= minHelixR) {
    // The gate found no proven-clear shaft: descend by helix ramp, which opens its own full
    // disk (emitHelixRamp does its own clearance -> retract -> feed -> plunge approach at the
    // spiral start), then lead at depth to the lap start inside the disk it just opened.
    const end = emitHelixRamp(moves, approach.helix.center, approach.helix.radius, passStartDepth, z, ctx, helixAngleRad)
    if (Math.hypot(approach.descent.x - end.x, approach.descent.y - end.y) > XY_EPS) {
      moves.push({ type: 'feed', x: approach.descent.x, y: approach.descent.y, z, feed: rampRate, role: 'lead_in' })
    }
  } else {
    if (!approach.clearAirLanding) throw new Error('Adaptive finish entry requires a preflighted helix or ramp')
    const d = approach.descent
    moves.push({ type: 'rapid', x: d.x, y: d.y, z: clearanceZ, role: 'rapid' })
    if (approach.clearAirLanding) {
      // WO-1091, same rung and same proof as a roughing clear-air landing (emitLink): the
      // gate proved the WHOLE cutter disk standing in air here, so the shaft holds no stock
      // and the descent is a rapid. The lead below already runs at leadInRate.
      moves.push({ type: 'rapid', x: d.x, y: d.y, z, role: 'rapid' })
    } else {
      moves.push({ type: 'rapid', x: d.x, y: d.y, z: retractZ, role: 'rapid' })
      moves.push({ type: 'rapid', x: d.x, y: d.y, z: entryAbove(passStartDepth, undefined, ctx.heights.feedZ), role: 'rapid' })
      moves.push({ type: 'feed', x: d.x, y: d.y, z, feed: plungeRate, role: 'plunge' })
    }
  }

  // The at-depth tangent lead the gate built onto the lap. Its first point IS the descent,
  // already reached above, so it is not re-emitted.
  const lead = approach.lead
  if (lead) {
    for (let i = 1; i < lead.length; i++) {
      moves.push({ type: 'feed', x: lead[i].x, y: lead[i].y, z, feed: leadInRate, role: 'lead_in' })
    }
  }
}

/** WO-466 tier 2.5, emitted: an at-depth traverse over proven-cleared ground, then the
 *  engaged tail at feed. Vocabulary is the engine's existing one and nothing new is
 *  invented -- role 'fast_traverse' with NO baked feedrate for the travel (identical to a
 *  jumpType-1 keep-down link and to emitLoopback), role 'lead_in' at leadInRate for the
 *  fed tail (identical to the at-depth lead a gated tier-3 descent already lands with).
 *
 *  PRECONDITION, and it holds by construction: the tool is already AT THIS LEVEL'S DEPTH.
 *  Every pass emitted before a `finish` pass within a level runs at that level's own
 *  passEndDepth, and a lap with no prior motion carries no approach at all. If that ever
 *  stops being true the tool would be asked to ramp diagonally into the part, so it is
 *  checked and answered with a vertical descent AT THE POINT THE TOOL ALREADY STANDS --
 *  ground the previous pass just cut -- plus an ADR-0003 warning naming the violation. */
export function emitStopShortApproach(
  moves: ToolpathMove[],
  departure: { x: number; y: number }[] | undefined,
  travel: { x: number; y: number }[],
  feed: { x: number; y: number }[],
  z: number,
  ctx: EmitContext,
): void {
  const last = moves[moves.length - 1]
  if (last && Math.abs(last.z - z) > 1e-6) {
    console.warn(`[finish-connection] stop-short keep-down expected the tool at z=${z.toFixed(3)} but it is at z=${last.z.toFixed(3)} -- descending vertically where it stands before travelling`)
    moves.push({ type: 'feed', x: last.x, y: last.y, z, feed: ctx.feeds.plungeRate, role: 'plunge' })
  }
  if (departure) {
    for (let i = 1; i < departure.length; i++) {
      moves.push({ type: 'feed', x: departure[i].x, y: departure[i].y, z, feed: ctx.feeds.leadInRate, role: 'lead_in' })
    }
  }
  // travel[0] / feed[0] are where the tool already is; only the destinations are emitted.
  // WO-2835: the travel hops (emitLoopback's rule) and lands where the fed tail begins.
  const hop = floorHopAt(ctx, z)
  if (!(hop > 0 && travel.length > 1 && provenFloorHop(moves, travel, z, hop, linkEnv(ctx)))) {
    // P4-13: a traverse that would fold back on the ride it leaves rises in place first.
    // No corridor was proved: the held travel is fed (rapidTo 0), never a rapid.
    if (hop > 0 && travel.length > 1 && foldsBack(moves, travel, z)) raisedHopAlong(moves, travel, z, hop, 0, 0)
    else for (let i = 1; i < travel.length; i++) {
      moves.push({ type: 'feed', x: travel[i].x, y: travel[i].y, z, role: 'fast_traverse' })
    }
  }
  for (let i = 1; i < feed.length; i++) {
    moves.push({ type: 'feed', x: feed[i].x, y: feed[i].y, z, feed: ctx.feeds.leadInRate, role: 'lead_in' })
  }
}

/** Construct tangent quarter-circle leads without altering the contour itself. A candidate
 *  segment must provide one radius of straight span on each side of its midpoint, and every
 *  sampled lead point must stay strictly on the loop's cleared side. Candidates are tried
 *  longest-first (source order breaks ties), so the choice is deterministic. */
function buildFinishLeadPlan(
  points: { x: number; y: number }[],
  leadInRadius: number,
  leadOutRadius: number,
  clearedRegion: 'inside' | 'outside',
  clearedTravelSide: 'left' | 'right',
  finishFitRegion: { x: number; y: number }[][] | undefined,
): FinishLeadPlan | null {
  if (points.length < 4 || !samePoint(points[0], points[points.length - 1])) return null

  const ring = points.slice(0, -1)
  if (ring.length < 3) return null
  const area = signedRingArea(ring)
  if (!Number.isFinite(area) || Math.abs(area) <= XY_EPS) return null

  const requiredRadius = Math.max(leadInRadius, leadOutRadius)
  const candidates = ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length]
    return { index, length: Math.hypot(b.x - a.x, b.y - a.y) }
  }).filter(candidate => candidate.length + XY_EPS >= 2 * requiredRadius)
    .sort((a, b) => b.length - a.length || a.index - b.index)

  for (const candidate of candidates) {
    const a = ring[candidate.index]
    const b = ring[(candidate.index + 1) % ring.length]
    const tangent = { x: (b.x - a.x) / candidate.length, y: (b.y - a.y) / candidate.length }
    const left = { x: -tangent.y, y: tangent.x }
    const clearedNormal = clearedTravelSide === 'left'
      ? left
      : { x: -left.x, y: -left.y }
    const seam = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const leadIn = leadInRadius > 0 ? {
      start: {
        x: seam.x - leadInRadius * tangent.x + leadInRadius * clearedNormal.x,
        y: seam.y - leadInRadius * tangent.y + leadInRadius * clearedNormal.y,
      },
      center: {
        x: seam.x + leadInRadius * clearedNormal.x,
        y: seam.y + leadInRadius * clearedNormal.y,
      },
    } : undefined
    const leadOut = leadOutRadius > 0 ? {
      end: {
        x: seam.x + leadOutRadius * tangent.x + leadOutRadius * clearedNormal.x,
        y: seam.y + leadOutRadius * tangent.y + leadOutRadius * clearedNormal.y,
      },
      center: {
        x: seam.x + leadOutRadius * clearedNormal.x,
        y: seam.y + leadOutRadius * clearedNormal.y,
      },
    } : undefined

    if (!finishLeadsFitRegion(
      ring,
      clearedRegion === 'inside',
      finishFitRegion,
      seam,
      tangent,
      clearedNormal,
      leadInRadius,
      leadOutRadius,
    )) {
      continue
    }

    const contour = [seam]
    for (let step = 1; step <= ring.length; step++) {
      contour.push(ring[(candidate.index + step) % ring.length])
    }
    contour.push(seam)
    return {
      contour,
      seam,
      leadIn,
      leadOut,
      arcType: clearedTravelSide === 'left' ? 'arc_ccw' : 'arc_cw',
    }
  }

  return null
}

/** Sample the exact quarter circles and require them to remain strictly in the complete
 *  tool-centre region. The region carries the outer wall plus every island/neighbor loop,
 *  so fitting against it rejects cross-loop collisions. Legacy/synthetic FeatureResults
 *  without that internal context retain the historical own-ring check. */
function finishLeadsFitRegion(
  ring: { x: number; y: number }[],
  clearedSideIsInside: boolean,
  finishFitRegion: { x: number; y: number }[][] | undefined,
  seam: { x: number; y: number },
  tangent: { x: number; y: number },
  clearedNormal: { x: number; y: number },
  leadInRadius: number,
  leadOutRadius: number,
): boolean {
  const onClearedSide = (p: { x: number; y: number }): boolean =>
    finishFitRegion
      ? pointStrictlyInsideRegion(p, finishFitRegion)
      : pointStrictlyInsideRing(p, ring) === clearedSideIsInside

  if (leadInRadius > 0) {
    const center = {
      x: seam.x + leadInRadius * clearedNormal.x,
      y: seam.y + leadInRadius * clearedNormal.y,
    }
    // Exclude the final seam sample: it intentionally lies on the finish contour.
    for (let i = 0; i < FINISH_LEAD_FIT_SAMPLES; i++) {
      const angle = FINISH_LEAD_SWEEP * i / FINISH_LEAD_FIT_SAMPLES
      const p = {
        x: center.x - leadInRadius * (tangent.x * Math.cos(angle) + clearedNormal.x * Math.sin(angle)),
        y: center.y - leadInRadius * (tangent.y * Math.cos(angle) + clearedNormal.y * Math.sin(angle)),
      }
      if (!onClearedSide(p)) return false
    }
  }

  if (leadOutRadius > 0) {
    const center = {
      x: seam.x + leadOutRadius * clearedNormal.x,
      y: seam.y + leadOutRadius * clearedNormal.y,
    }
    for (let i = 1; i <= FINISH_LEAD_FIT_SAMPLES; i++) {
      const angle = FINISH_LEAD_SWEEP * i / FINISH_LEAD_FIT_SAMPLES
      const p = {
        x: center.x + leadOutRadius * (tangent.x * Math.sin(angle) - clearedNormal.x * Math.cos(angle)),
        y: center.y + leadOutRadius * (tangent.y * Math.sin(angle) - clearedNormal.y * Math.cos(angle)),
      }
      if (!onClearedSide(p)) return false
    }
  }

  return true
}

/** Even-odd membership across the canonical offset result preserves disjoint outer roots
 *  and excludes every nested island. Any sample on any loop is rejected as a wall contact. */
function pointStrictlyInsideRegion(
  p: { x: number; y: number },
  region: { x: number; y: number }[][],
): boolean {
  let containingRings = 0
  for (const ring of region) {
    const relation = pointRingRelation(p, ring)
    if (relation === 0) return false
    if (relation === 1) containingRings++
  }
  return containingRings % 2 === 1
}

function pointStrictlyInsideRing(
  p: { x: number; y: number },
  ring: { x: number; y: number }[],
): boolean {
  return pointRingRelation(p, ring) === 1
}

function pointRingRelation(
  p: { x: number; y: number },
  ring: { x: number; y: number }[],
): -1 | 0 | 1 {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    const abx = b.x - a.x
    const aby = b.y - a.y
    const apx = p.x - a.x
    const apy = p.y - a.y
    const cross = abx * apy - aby * apx
    const dot = apx * abx + apy * aby
    const lengthSq = abx * abx + aby * aby
    if (lengthSq > XY_EPS * XY_EPS
      && Math.abs(cross) <= XY_EPS
      && dot >= -XY_EPS
      && dot <= lengthSq + XY_EPS) {
      return 0
    }
    if ((a.y > p.y) !== (b.y > p.y) &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside
    }
  }
  return inside ? 1 : -1
}

function signedRingArea(ring: { x: number; y: number }[]): number {
  let twiceArea = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    twiceArea += a.x * b.y - b.x * a.y
  }
  return twiceArea / 2
}

function samePoint(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= XY_EPS
}

function finitePositive(value: number | undefined): number {
  return Number.isFinite(value) && (value as number) > 0 ? value as number : 0
}

/** Link between passes: jumpType 1 keeps the tool down (fast traverse through cleared);
 *  jumpType 2 lifts to clearance, rapids across, and plunges back. (Our engine's jumpType
 *  convention differs from FreeCAD's, where both are rapids -- see processFeature appendCutPass.)
 *
 *  HELIX-DESCENT LANDING (lift-landing gate, processFeature 2026-06-12): a jumpType-2 link
 *  flagged `helixDescent` lands in a mostly-UNCUT disk (early-job raw walker landing), where a
 *  straight plunge would be a full-width centre plunge into near-solid stock (R1/R2). Descend
 *  instead via the SAME helix ramp construction as a region entry (emitHelixRamp: same modal
 *  helixAngle, same edge backoff), centred where processFeature proved the helix fits inside
 *  the cut region, then a short at-depth lead from the helix bottom to the landing -- which by
 *  construction (|centre - landing| <= radius) stays inside the disk the helix just opened.
 *  The pass still starts cutting from the same point; no path reversal; deterministic. If the
 *  planned radius is below the minimum, shared preparation supplies a path ramp
 *  or skips the dependent visit. It never substitutes a material plunge.
 *
 *  CLEAR-AIR LANDING (WO-1091): a jumpType-2 link flagged `clearAirLanding` did the opposite
 *  of a helix descent -- rather than open new stock, the gate moved the landing OUT of the
 *  stock, onto a point of `cleared` where the whole cutter disk is proven standing in air at
 *  the side entry's own bound. Its shaft therefore contains nothing to cut, so it descends by
 *  RAPID (not a plungeRate feed), and the `lead` pass that follows carries the tool into the
 *  seam at leadInRate (leadFeedRate). That is exactly the motion emitEntry emits for a side
 *  entry -- rapid over the clear point, rapid down through air, feed in -- and it is Operator's
 *  "straight plunge into cleared space next to the desired entry position, and a step
 *  over/lead-in into the desired reentry point" (2026-08-28). A landing WITHOUT the flag was
 *  proven only to the looser landingUncutCap and keeps its plungeRate feed, unchanged. */
function emitLinkMoves(
  moves: ToolpathMove[], link: Extract<AdaptivePass, { type: 'link' }>,
  passStartDepth: number, z: number,
  ctx: EmitContext, helixAngleRad: number, minHelixR: number,
): void {
  ctx = internalFlightContext(ctx)
  const ramp=ctx.automaticEntryRamps?.get(link)
  if(ramp) { emitAutomaticRamp(moves,ramp,passStartDepth,z,ctx);return }
  const { clearanceZ } = ctx.heights
  const [a, b] = link.points
  const hop = floorHopAt(ctx, z)
  if (link.jumpType === 1) {
    // The planner separately certifies short engage-seam advances as cutting.
    // Retain that provenance instead of promoting their bounded bite to travel.
    if (link.cuttingAdvance) {
      moves.push({ type: 'feed', x: b.x, y: b.y, z, feed: ctx.feeds.leadInRate, role: 'lead_in' })
      return
    }
    // Keep-down reposition: the shared linker's toolbox hops the corridor it can prove empty,
    // else traverses at depth through already-cleared stock ('fast_traverse', no baked feed).
    emitKeepDownLink(moves, link.points, z, hop, linkEnv(ctx))
    return
  }
  // A clear shaft chosen by the landing gate is a different endpoint from
  // the unsafe cut seam. The shared proof can keep that actual route down.
  if (ctx.returnSideGapMm !== undefined && link.clearAirLanding && !link.helixDescent
    && emitProvedLandingLink(moves, link.points, z, hop, linkEnv(ctx))) return
  // WO-437 tier 2 (GOOD-SPEC.md section 3): a link the planner proved clear at full tool
  // width against clearedBeforePass (processFeature attachMicroLift) hops at a small
  // stay-down height above this level's floor instead of flying to full clearance -- the
  // ancestor's own keep-down (jumpType-1 rapid at passEndDepth + Lift Distance), the reference path's
  // Stay-Down, a small lift. Changes ONLY the height of these two horizontal-
  // clearance rapids; the gated descent below (helixDescent/plunge) is untouched.
  if (link.microLift?.empty && hop > 0 && !link.helixDescent
    && (!ctx.floorHopIsClear || (moves.length > 0 && samePoint(moves[moves.length - 1], a) && moves[moves.length - 1].z === z))
    && hopIsClear(ctx, moves, link.points, z)) {
    // WO-2835 blended micro-lift: the hop height is the operation setting, not
    // LIFT_DISTANCE, and the shape is rise-while-moving / hold / descend-while-moving
    // (moves/ floorHop) over a corridor attachMicroLift proved EMPTY at full tool width,
    // landing disk included (never set together with helixDescent). A micro-lift proven
    // only to the sliver cap keeps its LIFT_DISTANCE hover below. A clear-air landing
    // descends by rapid into air and its lead follows at leadInRate; any other landing
    // holds the hop height to the landing and plunges at plungeRate.
    floorHop(moves, a, b, z, hop, link.clearAirLanding === true)
    if (!link.clearAirLanding) moves.push({ type: 'feed', x: b.x, y: b.y, z, feed: ctx.feeds.plungeRate, role: 'plunge' })
    return
  }
  // WO-3323: the micro-lift's LIFT_DISTANCE hover is capped at the clearance height, as every
  // floor hop is (floorHopAt): a 0.1 mm cut under a 0.1 mm Clearance hovered at 1.9.
  const stayDownZ = link.microLift ? Math.min(clearanceZ, z + link.microLift.z) : clearanceZ
  moves.push({ type: 'rapid', x: a.x, y: a.y, z: stayDownZ, role: 'rapid' })
  const hd = link.helixDescent
  if (hd && hd.radius >= minHelixR) {
    const end = emitHelixRamp(moves, hd.center, hd.radius, passStartDepth, z, ctx, helixAngleRad)
    // Short at-depth lead from the helix bottom to the pass start, through the material the
    // helix itself just opened. Role 'lead_in' (feed-by-role); rampRate, continuing the
    // entry maneuver's conservative feed.
    if (Math.hypot(b.x - end.x, b.y - end.y) > 1e-9) {
      moves.push({ type: 'feed', x: b.x, y: b.y, z, feed: ctx.feeds.rampRate, role: 'lead_in' })
    }
    return
  }
  if (!link.clearAirLanding) throw new Error('Adaptive landing requires a preflighted helix or ramp')
  moves.push({ type: 'rapid', x: b.x, y: b.y, z: stayDownZ, role: 'rapid' })
  if (link.clearAirLanding) {
    // WO-1091 CLEAR-AIR LANDING: the planner did not merely find this shaft within the
    // landing cap -- it took the point out of `cleared` itself and proved the WHOLE cutter
    // disk standing in air at SIDE_RESEED_CLEAR_UNCUT_MAX, the side entry's own bound. There
    // is no stock in the shaft to plunge through, so the descent is a RAPID, exactly as
    // emitEntry emits a side entry (mode 'side': rapid over the proven-clear point, rapid
    // down through air, then feed in). The bounded engage that follows is the `lead` pass,
    // emitted at leadInRate by the pass loops above -- together, the standard reposition
    // Operator asked for in place of the drill. A landing WITHOUT this flag was proven only to
    // the looser landingUncutCap and keeps its feed-rate plunge below, unchanged.
    moves.push({ type: 'rapid', x: b.x, y: b.y, z, role: 'rapid' })
    return
  }
  // WO-3083: a landing from Clearance rapids down to just above the level's material first
  // (it used to plunge the whole way from Clearance at plunge rate).
  const landStartZ = entryAbove(passStartDepth, undefined, ctx.heights.feedZ)
  if (stayDownZ > landStartZ) moves.push({ type: 'rapid', x: b.x, y: b.y, z: landStartZ, role: 'rapid' })
  moves.push({ type: 'feed', x: b.x, y: b.y, z, feed: ctx.feeds.plungeRate, role: 'plunge' })
}

/** What the shared linker's Adaptive toolbox needs from this emission. */
function linkEnv(ctx: EmitContext): AdaptiveLinkEnv {
  return { corridorIsClear: ctx.floorHopIsClear, leadInRate: ctx.feeds.leadInRate }
}

function hopIsClear(ctx: EmitContext, moves: ToolpathMove[], route: readonly { x: number; y: number }[], z: number): boolean {
  return corridorIsClear(linkEnv(ctx), moves, route, z)
}

/** Spec L6: name the reason on each rising move of a flight leaving `from`. */
function liftFlight(from: ToolpathMove, flight: ToolpathMove[], reason: LiftReason, detail: string): ToolpathMove[] {
  let p = from
  for (const q of flight) {
    if (!q.liftReason && q.z > p.z + 1e-6) { q.liftReason = reason; q.liftReasonDetail = detail }
    p = q
  }
  return flight
}

/** WO-2835: the floor-hop height for a hop off floor depth z, capped at the clearance height
 *  (the shared linker's floorHopHeight). */
function floorHopAt(ctx: EmitContext, z: number): number {
  return floorHopHeight(ctx.floorHopMm, ctx.heights.clearanceZ, z)
}

// WO-3204: links stay in cleared stock. Operator's WO-096 rule (cam3d/rough/traverseSafety.ts):
// "It is ok to travel below the travel height providing the code generator knows the stock is
// cleared ... it can only do so if it knows that is cleared territory. And it needs to be stock
// aware to do so." The planner's links (fast_traverse keep-downs, loopbacks, their fed terminal
// approaches, floor hops and micro-lifts) are DESIGNED to run over cleared floor, but the design
// is a 2D belief: replaying the program into the stock showed them crossing material that was
// still standing (WO-3197, first witness Tee move 769). So the emitted program is walked once
// more in order against the same in-process stock the 3D rougher proves its links with
// (ZDexelField + removeSweep + maxTraverseIntrusion, no second model): every cutting move is
// replayed as it passes, and every run of non-cutting moves is asked, in the stock state AT
// THAT POINT, whether its corridor is clear. A proven run is kept move for move (stay-down
// stays wherever it is proven); an unproven one is replaced by the enforceTraverseSafety
// route -- straight up where the tool stands (a lift meets nothing new), across at the
// lowest height the stock proves clear (the depth itself when the straight chord is clear,
// else the highest material under it plus LOW_TRAVEL_HEADROOM_MM, else Clearance), and a
// guarded descent: return only through a proved empty shaft, or use a preflighted helix. Only a
// non-cutting return meeting material unproves a run, including its fed terminal
// approach. A feed rate cannot authorize a conventional cut on a return (WO-3471).
//
// RESOLUTION. Replay and query the FULL physical cutter. A reduced query hid
// thin standing rims (Full Suite's horizontal returns at Z 3 and 2 crossed stock
// still at Z 5). Keeping inset removal under a full query then invented an uncut
// annulus around already swept disks, overriding timed clear returns and adding
// 129 upward rapid events. Full physical removal matches the production stock
// replay; the query stays full width and every return is independently audited.
//
// THE STOCK IT KNOWS. The emitter is handed no stock box, so the field is the feature's own
// footprint filled solid to heights.topZ -- the same premise every entry here already rapids
// down on (nothing stands above the level's start). Material outside the real stock is
// therefore assumed present (a link may lift that need not); material cleared by an earlier
// operation or feature is assumed present too. Both only ever lift more, never less.
//
// WHICH TOOLS. The cutter is the flat end mill the production entry names
// (floorHopToolRadius, flat end mills only). Other cutters, and synthetic contexts that name
// none, emit exactly as before.
// Match the independent physical-cutter replay's resolution. The coarser
// columns missed standing skins between samples; this refines the proof,
// without changing its intrusion tolerance or the planner's cutting caps.
export const STOCK_GUARD_CELL_MM = 0.05
const GUARD_EPS = 1e-9

/** P1-ADP3: an earlier operation's proven-cleared area is not material. Lower every column
 *  whose centre lies inside the cleared holes (even-odd over the loops, which are already
 *  shrunk one replay cell) to the floor they were proven clear to. Only ever removes. */
export function carveClearedHoles(field: ZDexelField, holes: Loops | undefined, floorZ: number | undefined): void {
  if (!holes?.length || floorZ === undefined || !Number.isFinite(floorZ)) return
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const loop of holes) for (const p of loop) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
  }
  const cell = field.cell
  const i0 = Math.max(0, Math.floor((minX - field.originX) / cell)), i1 = Math.min(field.nx - 1, Math.ceil((maxX - field.originX) / cell))
  const j0 = Math.max(0, Math.floor((minY - field.originY) / cell)), j1 = Math.min(field.ny - 1, Math.ceil((maxY - field.originY) / cell))
  for (let j = j0; j <= j1; j++) {
    const y = field.originY + (j + 0.5) * cell
    for (let i = i0; i <= i1; i++) {
      const x = field.originX + (i + 0.5) * cell
      let inside = false
      for (const loop of holes) {
        for (let a = 0, b = loop.length - 1; a < loop.length; b = a++) {
          const p = loop[a], q = loop[b]
          if ((p.y > y) !== (q.y > y) && x < (q.x - p.x) * (y - p.y) / (q.y - p.y) + p.x) inside = !inside
        }
      }
      if (!inside) continue
      const k = j * field.nx + i
      if (field.top[k] > floorZ) field.top[k] = Math.max(field.bottom[k], floorZ)
    }
  }
}

/** `gapField` removes only cells the cutter covers completely: a cell
 * centre swept by the full tool can still hold a standing strip, which the
 * flight-gap query (P1-109, L3) must see. */
export interface AdaptiveLinkStock { field: ZDexelField; gapField: ZDexelField; cutTracks: CutTrackProof }

/** Planning and final emission share the physical cutter replay. A candidate
 * forks this stock; rejected routes cannot clear material for later choices. */
export function forkAdaptiveLinkStock(stock: AdaptiveLinkStock): AdaptiveLinkStock {
  return { field: stock.field.clone(), gapField: stock.gapField.clone(), cutTracks: stock.cutTracks.clone() }
}

export function createAdaptiveLinkStock(ctx: EmitContext, bottomZ = ctx.heights.bottomZ): AdaptiveLinkStock {
  const points = ctx.wallBoundary?.flat() ?? []
  const pad = (ctx.floorHopToolRadius ?? 0) + 4 * STOCK_GUARD_CELL_MM
  const field = ZDexelField.fromBox({
    minX: Math.min(...points.map(p => p.x)) - pad, maxX: Math.max(...points.map(p => p.x)) + pad,
    minY: Math.min(...points.map(p => p.y)) - pad, maxY: Math.max(...points.map(p => p.y)) + pad,
    minZ: bottomZ - 1, maxZ: ctx.heights.topZ,
  }, STOCK_GUARD_CELL_MM)
  carveClearedHoles(field, ctx.clearedHoles, ctx.clearedFloorZ)
  return { field, gapField: field.clone(), cutTracks: new CutTrackProof() }
}

export function emitAdaptiveConnection(
  prefix: ToolpathMove[], passes: AdaptivePass[], level: EmitLevel, ctx: EmitContext, stock: AdaptiveLinkStock,
): ToolpathMove[] {
  const prepared = prepareEntryRamps(passes, ctx, undefined, false)
  if (prepared.unenterable) throw new AdaptiveReturnRefusal('Adaptive candidate has no fitting entry')
  const guarded = { ...prepared.ctx, floorHopIsClear: corridorProof(ctx) }
  const raw = prefix.slice(), first = raw.length
  for (let i = 0; i < passes.length; i++) {
    if (passes[i].type === 'entry') emitEntry(raw, passes[i] as Extract<AdaptivePass, { type: 'entry' }>, level.startZ, level.z, guarded)
    else if (passes[i].type === 'finish') throw new AdaptiveReturnRefusal('A dedicated finish needs its complete approach')
    else emitConnectionPass(raw, passes, i, level, guarded)
  }
  return liftLinksOverUnclearedStock(first ? raw.slice(first - 1) : raw, ctx, stock).slice(first ? 1 : 0)
}

/** Largest accepted shortfall from the 1 mm flight gap to uncut stock (owner 11-25). */
export const STANDING_GAP_SHORTFALL_MM = 0.08
/** A link phase rejoins its hop height on a ramp this many times its rise long, so the
 *  rise rides the traverse instead of stopping the machine for a Z move (P1-109). */
const RAMP_RUN_PER_RISE = 10
/** Phase split search: step this many stock cells, then halve back this many times. */
const SEARCH_STEP_CELLS = 4
const SEARCH_STEP_REFINE = 2

function liftLinksOverUnclearedStock(moves: ToolpathMove[], ctx: EmitContext, stock?: AdaptiveLinkStock): ToolpathMove[] {
  const toolRadius = finitePositive(ctx.floorHopToolRadius)
  if (toolRadius === 0 || moves.length < 2) return moves
  const { clearanceZ, topZ } = ctx.heights
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const m of moves) {
    // An arc may bulge past its endpoints by up to its radius; its centre bounds that.
    const reach = (m.type === 'arc_cw' || m.type === 'arc_ccw') && Number.isFinite(m.cx) && Number.isFinite(m.cy)
      ? Math.hypot(m.x - m.cx!, m.y - m.cy!) : 0
    const cx = reach > 0 ? m.cx! : m.x, cy = reach > 0 ? m.cy! : m.y
    minX = Math.min(minX, cx - reach, m.x); maxX = Math.max(maxX, cx + reach, m.x)
    minY = Math.min(minY, cy - reach, m.y); maxY = Math.max(maxY, cy + reach, m.y)
    minZ = Math.min(minZ, m.z)
  }
  if (![minX, minY, minZ, maxX, maxY, topZ, clearanceZ].every(Number.isFinite) || !(topZ > minZ)) return moves
  const pad = toolRadius + 4 * STOCK_GUARD_CELL_MM
  const field = stock?.field ?? ZDexelField.fromBox({
    minX: minX - pad, minY: minY - pad, minZ: minZ - 1, maxX: maxX + pad, maxY: maxY + pad, maxZ: topZ,
  }, STOCK_GUARD_CELL_MM)
  const reachRadius = toolRadius - field.cell * Math.SQRT1_2
  if (!(reachRadius > 0)) return moves
  if (!stock) carveClearedHoles(field, ctx.clearedHoles, ctx.clearedFloorZ)
  // Removal is the physical sweep, as in the production stock replay. Shrinking
  // removal invents a standing annulus around every cut and rejects a return
  // through overlapping, already-cleared tracks. Query sampling is unchanged.
  const cutter = { kind: 'flat' as const, diameter: 2 * toolRadius }
  const queryCutter = cutter
  const sagitta = replaySagittaFor(field)
  const tol = TRAVERSE_INTRUSION_TOLERANCE_MM
  const hitAlong = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
    maxTraverseIntrusion(field, { x0, y0, z0, x1, y1, z1 }, queryCutter)
  // P1-130: tile maxima let the exact Boolean query skip floor already cleared.
  let fieldTiles: LazyTopTiles | undefined
  const clearOnField = (move: LinearMove, diameter: number): boolean =>
    isTraverseClear(field, move, { ...cutter, diameter }, tol, undefined, (fieldTiles ??= new LazyTopTiles(field)).for(move, diameter / 2))
  // A run is judged again after phasing, trimming or a tail search; between
  // cuts the stock is unchanged, so the same move pair has the same answer.
  let stockVersion = 0
  const clearMemo = new WeakMap<ToolpathMove, Map<ToolpathMove, { version: number; clear: boolean }>>()
  const clearAlong = (from: ToolpathMove, to: ToolpathMove): boolean => {
    let byTo = clearMemo.get(from)
    const known = byTo?.get(to)
    if (known && known.version === stockVersion) return known.clear
    const clear = clearOnField({ x0: from.x, y0: from.y, z0: from.z, x1: to.x, y1: to.y, z1: to.z }, queryCutter.diameter)
    if (!byTo) clearMemo.set(from, byTo = new Map())
    byTo.set(to, { version: stockVersion, clear })
    return clear
  }
  const cellRadius = field.cell * Math.SQRT1_2
  // Owner 11-25 (P1-109 card): 1 mm from uncut stock is the target; a flight
  // that keeps at least 0.92 mm stays low rather than take an unwanted lift.
  const standingGap = ctx.returnSideGapMm === 0 && ctx.wallBoundary?.length
    ? standoffMm('standing_stock') - STANDING_GAP_SHORTFALL_MM : 0
  const gapField = stock?.gapField ?? field.clone()
  const innerCutter = { ...cutter, diameter: 2 * (toolRadius - cellRadius - sagitta) }
  const out: ToolpathMove[] = [moves[0]]
  const cutTracks = stock?.cutTracks ?? new CutTrackProof()
  const cut = (m: ToolpathMove): void => {
    for (const sweep of toolpathMovesToLinearSweeps([out[out.length - 1], m], sagitta)) {
      removeSweep(field, sweep, cutter)
      fieldTiles?.touch(sweep, toolRadius)
      if (standingGap > 0 && innerCutter.diameter > 0) {
        removeSweep(gapField, sweep, innerCutter)
        gapTiles?.touch(sweep, innerCutter.diameter / 2)
      }
    }
    stockVersion++
    cutTracks.record(out[out.length - 1], m)
    out.push(m)
  }
  // P1-109: the zero-gap permission concerns the retained wall. It cannot
  // clear skin inside the authored removal region, so a flight beside
  // unfinished skin keeps the standing-stock standoff. Retained material
  // (the wall and its authored allowance) is excluded only from this extra
  // gap test; the physical cutter proof above stays unconditional.
  const gapCutter = { ...cutter, diameter: 2 * (toolRadius + standingGap + cellRadius) }
  const removalRegion = standingGap > 0 ? offsetClosed(ctx.wallBoundary!,
    -Math.max(0, ctx.wallStockToLeaveMm ?? 0), ctx.linkArcTolerance ?? AP.sampling.arcTolFloorMm) : []
  // Even-odd spans of the removal region per field row, at cell-centre y.
  // The gap query only asks cell centres, so one scanline per row decides.
  const rowSpans = new Map<number, number[]>()
  const retainedWall = (x: number, y: number): boolean => {
    const row = Math.floor((y - field.originY) / field.cell)
    let spans = rowSpans.get(row)
    if (!spans) {
      const cy = field.originY + (row + 0.5) * field.cell
      spans = []
      for (const loop of removalRegion) for (let k = 0; k < loop.length; k++) {
        const a = loop[k], b = loop[(k + 1) % loop.length]
        if ((a.y > cy) !== (b.y > cy)) spans.push(a.x + (cy - a.y) / (b.y - a.y) * (b.x - a.x))
      }
      spans.sort((p, q) => p - q)
      rowSpans.set(row, spans)
    }
    let inside = false
    for (const crossing of spans) { if (crossing > x) break; inside = !inside }
    return !inside
  }
  let gapTiles: LazyTopTiles | undefined
  const clearOfGap = (move: LinearMove): boolean =>
    isTraverseClear(gapField, move, gapCutter, tol, retainedWall, (gapTiles ??= new LazyTopTiles(gapField)).for(move, gapCutter.diameter / 2))
  const gapIsClear = (from: ToolpathMove, to: ToolpathMove): boolean => standingGap === 0 ||
    clearOfGap({ x0: from.x, y0: from.y, z0: from.z, x1: to.x, y1: to.y, z1: to.z })
  const levelIsClear = (from: ToolpathMove, to: ToolpathMove, z: number): boolean =>
    hitAlong(from.x, from.y, z, to.x, to.y, z).intrusionMm <= tol && gapIsClear({ ...from, z }, { ...to, z })
  // Judge a run of non-cutting moves in the stock state it starts in (the release's rule,
  // restored by the Fable order 11-15). A pure vertical lift is not asked: the body already
  // occupies everything above the tip, so raising it meets nothing. A TRAVERSE (a rapid, or a
  // feed-less fast_traverse at the machine traverse rate) that meets standing material makes
  // the run unproven: null. A move that carries a cutting feed (the fed terminal approach
  // WO-2835 lands with, at leadInRate, planned to slow down before the frontier) and meets
  // material is an engagement, not travel: its index is returned and it is replayed as the
  // 'lead_in' it is -- same G1, same feed, now removing in the stock what it cuts.
  // WO-3442 is kept: nothing that would bring the cutter into a retained wall is ever
  // promoted to a lead; that run is unproven and its flight goes over the wall.
  let wallRejected = false
  let gapRejected = false
  // Where along its run (plan length from its start) the last gap refusal fell.
  let gapRefusedAt: [number, number] | null = null
  // A planner run is sampled finely; one chord query stands for a stretch
  // of samples that stays within CHORD_SLACK of it, far below the cell
  // padding the gap cutter already carries (same rule, far fewer column
  // scans). Phase endpoints repeat along a phase: ask once.
  const CHORD_SLACK = 0.005
  const chordGapIsClear = (from: ToolpathMove, to: ToolpathMove): boolean => standingGap === 0 ||
    clearOfGap({ x0: from.x, y0: from.y, z0: from.z, x1: to.x, y1: to.y, z1: to.z })
  const offChord = (m: ToolpathMove, a: ToolpathMove, b: ToolpathMove): number => {
    const dx = b.x - a.x, dy = b.y - a.y, n = Math.hypot(dx, dy)
    return n <= GUARD_EPS ? Math.hypot(m.x - a.x, m.y - a.y) : Math.abs((m.x - a.x) * dy - (m.y - a.y) * dx) / n
  }
  const judgeRun = (from: ToolpathMove, run: readonly ToolpathMove[], boundedFeeds = true, after?: ToolpathMove): Set<number> | null => {
    wallRejected = false
    gapRejected = false
    const engaged = new Set<number>()
    const phases = [from, ...run, ...(after ? [after] : [])]
    let chordFrom: ToolpathMove | null = null, chordTo: ToolpathMove | null = null
    let chordPoints: ToolpathMove[] = []
    let along = 0, chordFromAlong = 0, chordToAlong = 0
    gapRefusedAt = null
    const flush = (): boolean => {
      const clear = !chordFrom || !chordTo || chordGapIsClear(chordFrom, chordTo)
      if (!clear) gapRefusedAt = [chordFromAlong, chordToAlong]
      chordFrom = chordTo = null
      chordPoints = []
      return clear
    }
    let endpointKey = '', endpointClear = true
    let p = from
    for (let k = 0; k < run.length; k++) {
      const q = run[k]
      if (q.type === 'arc_cw' || q.type === 'arc_ccw') return null // no non-cutting arc is emitted; never assume one
      const vertical = Math.hypot(q.x - p.x, q.y - p.y) <= GUARD_EPS
      if (!(vertical && q.z >= p.z) && !clearAlong(p, q)) {
        if (ctx.wallBoundary && Math.min(p.z, q.z) < topZ - GUARD_EPS
          && cutterRouteCutsWall([p, q], ctx.wallBoundary, toolRadius)) { wallRejected = true; return null }
        if (q.type !== 'feed' || finitePositive(q.feed ?? (boundedFeeds ? wallCleanupReturnFeed(q) ?? loopbackDepartureFeed(q) : undefined)) === 0) return null
        engaged.add(k)
      }
      // Only an independently bounded wall phase may approach the wall without
      // the flight gap, and even that phase owes a full-gap flight endpoint.
      const phase = !vertical && !engaged.has(k) && standingGap > 0 ? departureArrivalPhase(phases, k + 1, field.cell) : undefined
      const step = Math.hypot(q.x - p.x, q.y - p.y)
      if (phase) {
        if (!flush()) { gapRejected = true; return null }
        gapRefusedAt = [along, along + step]
        const end = phase.flightEndpoint, key = `${end.x},${end.y},${end.z}`
        if (key !== endpointKey) { endpointKey = key; endpointClear = gapIsClear({ ...q, ...end }, { ...q, ...end }) }
        if (!endpointClear) { gapRejected = true; return null }
      } else if (!vertical && !engaged.has(k) && standingGap > 0) {
        const extends_ = chordFrom && chordTo && p.z === chordFrom.z && q.z === chordFrom.z && chordPoints.length < 64
          && [...chordPoints, chordTo].every(m => offChord(m, chordFrom!, q) <= CHORD_SLACK)
        if (extends_) { chordPoints.push(chordTo!); chordTo = q; chordToAlong = along + step }
        else {
          if (!flush()) { gapRejected = true; return null }
          chordFrom = p
          chordTo = q
          chordFromAlong = along
          chordToAlong = along + step
        }
      } else if (!flush()) { gapRejected = true; return null }
      along += step
      p = q
    }
    if (!flush()) { gapRejected = true; return null }
    return engaged
  }
  // P1-109 / spec LK6: a planner run that starts and ends against the
  // frontier may sit inside the flight gap only in a short departure phase
  // after the cut and a short arrival phase before the next one; each phase's
  // far end and everything between them keep the full gap. Label the shortest
  // such phases on the planner's own tangent geometry (low path first, L2)
  // and let judgeRun prove the result. Null when no bounded phase reaches
  // the gap; the run is then refused as before.
  const phaseLength = wallTransitionLengthMm(field.cell)
  type PhaseSplit = { seg: number; f: number; x: number; y: number; zAt: number }
  let searchMemo: { from: ToolpathMove; first: ToolpathMove; length: number; departure: PhaseSplit | null; arrival: PhaseSplit | null } | null = null
  const gapPoint = (m: ToolpathMove): boolean => gapIsClear(m, m)
  const phaseTravel = (from: ToolpathMove, run: readonly ToolpathMove[], ramp = true): ToolpathMove[] | null => {
    if (standingGap === 0 || run.length === 0 || run.some(m => m.linkPhase || (m.type !== 'feed' && m.type !== 'rapid'))) return null
    const end = run[run.length - 1]
    const pts = [from, ...run]
    // First full-gap point at depth `z`, walking the run's plan path from
    // vertex `k` toward `k + dir` within the bounded phase length. `zAt` is the
    // run's own height there (a floor hop's), which the phase rejoins.
    const search = (k: number, dir: 1 | -1, z: number): PhaseSplit | null => {
      // The plan path walked from vertex `k`, up to one phase length.
      const segs: { k: number; p: ToolpathMove; q: ToolpathMove; d: number; start: number }[] = []
      let total = 0
      for (; (dir > 0 ? k < pts.length - 1 : k > 0) && total < phaseLength; k += dir) {
        const p = pts[k], q = pts[k + dir], d = Math.hypot(q.x - p.x, q.y - p.y)
        segs.push({ k, p, q, d, start: total })
        total += d
      }
      const limit = Math.min(total, phaseLength)
      const pos = (s: number): PhaseSplit => {
        let i = 0
        while (i < segs.length - 1 && s > segs[i].start + segs[i].d) i++
        const { k: sk, p, q, d, start } = segs[i]
        const f = d <= GUARD_EPS ? 1 : Math.min(1, Math.max(0, (s - start) / d))
        return { seg: dir > 0 ? sk : sk - 1, f: dir > 0 ? f : 1 - f,
          x: p.x + f * (q.x - p.x), y: p.y + f * (q.y - p.y), zAt: p.z + f * (q.z - p.z) }
      }
      const clearAt = (s: number): boolean => { const at = pos(s); return gapPoint({ ...pts[at.seg + 1], x: at.x, y: at.y, z }) }
      if (segs.length === 0) return null
      // Coarse steps by plan length, then halve back toward the last refused
      // point: a few point queries per phase, not one per short chord.
      let lastRefused = -1, hit = -1
      for (let s = 0; ; s = Math.min(limit, s + SEARCH_STEP_CELLS * field.cell)) {
        if (clearAt(s)) { hit = s; break }
        lastRefused = s
        if (s >= limit) return null
      }
      for (let i = 0; i < SEARCH_STEP_REFINE && lastRefused >= 0; i++) {
        const mid = (lastRefused + hit) / 2
        if (clearAt(mid)) hit = mid
        else lastRefused = mid
      }
      return pos(hit)
    }
    // Both ramp variants share one search (keyed by the run's own moves).
    const memo = searchMemo?.from === from && searchMemo.first === run[0] && searchMemo.length === run.length ? searchMemo : null
    const departure = memo ? memo.departure : search(0, 1, from.z)
    const arrival = memo ? memo.arrival : departure && search(pts.length - 1, -1, end.z)
    searchMemo = { from, first: run[0], length: run.length, departure, arrival }
    if (!departure) return null
    // The arrival's full-gap point must come after the departure's.
    if (!arrival || arrival.seg + arrival.f < departure.seg + departure.f) return null
    const phase = (m: ToolpathMove, x: number, y: number, z: number, linkPhase: 'departure' | 'arrival'): ToolpathMove => inheritFilletChainMark(m, { ...m,
      x, y, z, type: 'feed', feed: m.type === 'feed' && m.feed !== undefined ? m.feed : ctx.feeds.fastTraverseRate,
      role: 'link', preserveLinkGeometry: true, linkPhase })
    const vertical = (x: number, y: number, z: number): ToolpathMove => ({ type: 'rapid', x, y, z, role: 'rapid' })
    const out: ToolpathMove[] = []
    // pts[i + 1] = run[i]; segment s runs from pts[s] to pts[s + 1].
    for (let s = 0; s < departure.seg; s++) out.push(phase(run[s], run[s].x, run[s].y, from.z, 'departure'))
    if (departure.seg >= 0 && (departure.f > 0 || departure.seg > 0)) out.push(phase(run[departure.seg], departure.x, departure.y, from.z, 'departure'))
    // The phase rejoins the run's own height on a short ramp along its path
    // (RAMP_RUN_PER_RISE run per unit of rise), not a vertical stop, unless the
    // ramp is refused; then straight up and down.
    const pointAt = (seg: number, f: number): { x: number; y: number; z: number } => {
      const p = pts[seg], q = pts[seg + 1]
      return { x: p.x + f * (q.x - p.x), y: p.y + f * (q.y - p.y), z: p.z + f * (q.z - p.z) }
    }
    const rampF = (seg: number, rise: number): number => {
      const d = Math.hypot(pts[seg + 1].x - pts[seg].x, pts[seg + 1].y - pts[seg].y)
      return d <= GUARD_EPS ? 1 : RAMP_RUN_PER_RISE * Math.abs(rise) / d
    }
    let departureEnd = { seg: departure.seg, f: departure.f }
    if (Math.abs(departure.zAt - from.z) > GUARD_EPS) {
      if (ramp) {
        const f = Math.min(1, departure.f + rampF(departure.seg, departure.zAt - from.z))
        const at = pointAt(departure.seg, f)
        out.push({ ...vertical(at.x, at.y, at.z) })
        departureEnd = { seg: departure.seg, f }
      } else out.push(vertical(departure.x, departure.y, departure.zAt))
    }
    let arrivalStart: { x: number; y: number; z: number } | null = null
    if (ramp && Math.abs(arrival.zAt - end.z) > GUARD_EPS) {
      const f = Math.max(0, arrival.f - rampF(arrival.seg, arrival.zAt - end.z))
      if (arrival.seg + f < departureEnd.seg + departureEnd.f) return null
      arrivalStart = pointAt(arrival.seg, f)
    }
    const sameSeg = arrival.seg === departure.seg
    for (let s = departure.seg; s < arrival.seg; s++) {
      if (s === departure.seg && departure.f >= 1) continue
      out.push(run[s])
    }
    if (arrivalStart) {
      out.push({ ...run[arrival.seg], ...arrivalStart })
      out.push({ ...vertical(arrival.x, arrival.y, end.z) })
    } else {
      if (!sameSeg || arrival.f > departure.f) out.push({ ...run[arrival.seg], x: arrival.x, y: arrival.y, z: arrival.zAt })
      if (Math.abs(arrival.zAt - end.z) > GUARD_EPS) out.push(vertical(arrival.x, arrival.y, end.z))
    }
    if (arrival.f < 1) out.push(phase(run[arrival.seg], run[arrival.seg].x, run[arrival.seg].y, end.z, 'arrival'))
    for (let s = arrival.seg + 1; s < run.length; s++) out.push(phase(run[s], run[s].x, run[s].y, end.z, 'arrival'))
    // Drop zero-length chords the splits can leave.
    return out.filter((m, k) => { const p = k ? out[k - 1] : from; return !(samePoint(m, p) && m.z === p.z) })
  }
  // The planner's bounded fed departures and cleanup returns are cutting
  // permissions (kept by move identity), and its fed arrival leads are cuts:
  // never relabel either as a link phase. A run that opens with a bounded
  // departure is phased only after that departure is cut (head trim below),
  // so the departure phase starts from a cut, as LK6 requires.
  const boundedFeed = (m: ToolpathMove): boolean => m.type === 'feed'
    && (loopbackDepartureFeed(m) !== undefined || wallCleanupReturnFeed(m) !== undefined)
  // P1-133: the planner's fed loop_back is the floor hop's bounded terminal
  // approach into the frontier (WO-2835). Relabelled as an arrival link it
  // read as travel that touches the frontier; after an arrival phase it is
  // the fed lead it was planned as, at its own feed, and is cut as one.
  const asLead = (m: ToolpathMove): ToolpathMove => m.role === 'loop_back' ? { ...m, role: 'lead_in' } : m
  const fedLead = (m: ToolpathMove): boolean => boundedFeed(m)
    || (m.type === 'feed' && finitePositive(m.feed) > 0
      && (m.role === 'loop_back' || isStockCuttingRole(effectiveMoveRole(m))))
  const phaseForGap = (from: ToolpathMove, run: readonly ToolpathMove[], ramp: boolean): ToolpathMove[] | null => {
    // A bounded departure over covered stock posts as plain travel on main,
    // so it may join the departure phase; one that must cut is cut first
    // (head trim below) and the phase starts after it.
    let prev = from
    for (let k = 0; k < run.length && boundedFeed(run[k]); k++) {
      const m = run[k]
      if (m.feed || (!cutTracks.covers(prev, m) && departureNeedsFeed(prev, m))) return null
      prev = m
    }
    let trail = 0
    while (trail < run.length && fedLead(run[run.length - 1 - trail])) trail++
    if (trail >= run.length) return null
    const inner = phaseTravel(from, run.slice(0, run.length - trail), ramp)
    return inner && [...inner, ...run.slice(run.length - trail).map(asLead)]
  }
  // LATER-71 (owner 11-25: "a slight change to the prior moves would make
  // the non-lifting possible"): a straight stay-down refused only because it
  // runs along the line of a finished wall, beside the sliver that wall's
  // ride leaves, steps off that line by the flight gap. It leaves on a short
  // LK6 departure phase, runs parallel at the full gap, and returns on a
  // short arrival phase, every move proved by the same run judge. Travel
  // only: the planner's fed moves are never moved.
  const nudgedRun = (from: ToolpathMove, run: readonly ToolpathMove[], next?: ToolpathMove): { run: ToolpathMove[]; engaged: Set<number> } | null => {
    if (standingGap === 0 || run.length === 0 || !next) return null
    const to = run[run.length - 1]
    if (from.z !== to.z || run.some(m => m.z !== from.z || (m.type !== 'feed' && m.type !== 'rapid') || m.linkPhase || fedLead(m))) return null
    const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy)
    if (!(length > 0)) return null
    const ux = dx / length, uy = dy / length
    // The planner's run must itself be (nearly) the straight chord.
    if (run.some(m => Math.abs((m.x - from.x) * uy - (m.y - from.y) * ux) > CHORD_SLACK)) return null
    const step = standingGap + 2 * cellRadius + sagitta
    // A shallow step-off: three times as long as it is wide, one phase at most.
    const along = Math.min(3 * step, Math.sqrt(Math.max(0, phaseLength * phaseLength - step * step)))
    if (!(length > 2 * along + field.cell)) return null
    let best: { run: ToolpathMove[]; engaged: Set<number> } | null = null, bestMs = Infinity
    for (const side of [1, -1]) {
      const nx = -uy * side * step, ny = ux * side * step
      const leave = { x: from.x + ux * along + nx, y: from.y + uy * along + ny }
      const rejoin = { x: to.x - ux * along + nx, y: to.y - uy * along + ny }
      const z = from.z
      const route: ToolpathMove[] = [
        { type: 'feed', x: leave.x, y: leave.y, z, feed: ctx.feeds.fastTraverseRate, role: 'link', linkPhase: 'departure' },
        { type: 'feed', x: rejoin.x, y: rejoin.y, z, role: 'fast_traverse' },
        { type: 'feed', x: to.x, y: to.y, z, feed: ctx.feeds.fastTraverseRate, role: 'link', linkPhase: 'arrival' },
      ]
      if (foldsBack(out, [from, route[0]], z)) continue
      if (ctx.wallBoundary && cutterRouteCutsWall([from, ...route], ctx.wallBoundary, toolRadius)) continue
      const kept = judgeRun(from, route, true, next)
      if (!kept || kept.size > 0) continue
      const ms = ctx.linkTimeMs ? ctx.linkTimeMs([from, ...route, next]) : 0
      if (ms < bestMs) { best = { run: route, engaged: kept }; bestMs = ms }
    }
    return best
  }
  const tangentCurve = (from: ToolpathMove, to: ToolpathMove,
    start: Parameters<typeof tangentTransition>[2], end: Parameters<typeof tangentTransition>[3],
    template: ToolpathMove, ratio = 1): ToolpathMove[] => {
    const arcs = tangentTransition(from, to, start, end, ratio), curve: ToolpathMove[] = []
    let p = from
    for (const arc of arcs) {
      for (const point of transitionChords(p, arc)) curve.push({ ...template,
        x: point.x, y: point.y, z: from.z, preserveLinkGeometry: true })
      p = { ...template, x: arc.x, y: arc.y, z: arc.z }
    }
    if (ctx.wallBoundary && cutterRouteCutsWall([from, ...curve], ctx.wallBoundary,
      toolRadius + Math.max(0, ctx.wallStockToLeaveMm ?? 0)
        + Math.max(sagitta, FILLET_ARC_MAX_DEVIATION_MM))) return []
    // Every new curve, including a phased planner departure, owes the
    // conservative physical envelope before it can become travel.
    const envelope = { ...cutter, diameter: cutter.diameter + 2 * (cellRadius + FILLET_ARC_MAX_DEVIATION_MM) }
    let previous = from
    for (const point of curve) {
      const move = { x0: previous.x, y0: previous.y, z0: previous.z,
        x1: point.x, y1: point.y, z1: point.z }
      if (!isTraverseClear(field, move, envelope, tol, standingGap > 0 ? retainedWall : undefined,
        (fieldTiles ??= new LazyTopTiles(field)).for(move, envelope.diameter / 2))) return []
      previous = point
    }
    markFilletChain(curve, 0)
    return curve
  }
  // G21 is independent of the excess-turn budget: a square, one-way step
  // off a wall has no excess turn. Compare the actual emitted end tangents.
  const wallDepartureIsGentle = (from: ToolpathMove, run: readonly ToolpathMove[]): boolean => {
    if (from.role !== 'wall_follow') return true
    const tangent = (a: ToolpathMove, m: ToolpathMove, atEnd: boolean) => cutTangent(a, { ...m,
      t: m.type === 'arc_cw' || m.type === 'arc_ccw' ? 'arc' : 'feed',
      i: m.cx === undefined ? undefined : m.cx - a.x,
      j: m.cy === undefined ? undefined : m.cy - a.y, cw: m.type === 'arc_cw' }, atEnd)
    let incoming: { x: number; y: number } | undefined
    for (let k = out.length - 1; k > 0; k--) {
      const a = out[k - 1], m = out[k]
      if (m.type === 'rapid' || a.z !== from.z || m.z !== from.z) return true
      const h = tangent(a, m, true), n = Math.hypot(h.x, h.y)
      if (n > 1e-6) { incoming = { x: h.x / n, y: h.y / n }; break }
    }
    if (!incoming) return true
    let p = from
    for (const m of run) {
      if (m.type === 'rapid' || m.z !== from.z) return true
      const h = tangent(p, m, false), n = Math.hypot(h.x, h.y)
      if (n > 1e-6) return (incoming.x * h.x + incoming.y * h.y) / n > Math.SQRT1_2
      p = m
    }
    return true
  }
  // Geometry only: callers still prove the complete candidate run.
  const departureOptions = (from: ToolpathMove, run: readonly ToolpathMove[]): ToolpathMove[][] => {
    const options: ToolpathMove[][] = []
    let k = out.length - 1, last = 0
    while (k > 0 && samePoint(out[k - 1], from)) k--
    while (last + 1 < run.length && run[last + 1].linkPhase === 'departure') last++
    if (k === 0) return options
    const before = out[k - 1], at = out[k], end = run[last]
    const tangent = cutTangent(before, { ...at,
      t: at.type === 'arc_cw' || at.type === 'arc_ccw' ? 'arc' : 'feed',
      i: at.cx === undefined ? undefined : at.cx - before.x,
      j: at.cy === undefined ? undefined : at.cy - before.y, cw: at.type === 'arc_cw' }, true)
    const tail = run.slice(last + 1)
    const followingAt = tail.findIndex(m => !samePoint(end, m))
    const following = followingAt < 0 ? undefined : tail[followingAt]
    const heading = following ? { x: following.x - end.x, y: following.y - end.y }
      : { x: end.x - from.x, y: end.y - from.y }
    const headings = [heading]
    const rapidBreak = tail.slice(0, followingAt < 0 ? tail.length : followingAt + 1)
      .some(m => m.type === 'rapid' || m.z !== from.z)
    const cross = tangent.x * (end.y - from.y) - tangent.y * (end.x - from.x)
    if (from.role === 'wall_follow' && rapidBreak && Math.abs(cross) > GUARD_EPS) {
      // A rise ends fed XY continuity. Do not force the departure to turn
      // back toward the later rapid's tangent: offer the existing biarc
      // toward the cleared side, then prove its whole bounded phase.
      const sign = Math.sign(cross)
      headings.push({ x: -sign * tangent.y, y: sign * tangent.x })
    }
    for (const heading of headings) for (const ratio of [1, .5, 2]) {
      const curve = tangentCurve(from, end, tangent, heading, end, ratio)
      if (curve.length) options.push([...curve, ...run.slice(last + 1)])
    }
    return options
  }
  // A phased run is kept only when no relabelled link move touches stock
  // (that would be a cut, not a link phase); the planner's own fed leads
  // may still engage as before.
  const phasedRun = (from: ToolpathMove, run: readonly ToolpathMove[], next?: ToolpathMove,
    recovered = false): { run: ToolpathMove[]; engaged: Set<number> } | null => {
    // A refusal farther than one phase length from both ends of the travel
    // the phases may relabel cannot be cured by them: skip the search.
    if (gapRefusedAt) {
      let trail = run.length
      while (trail > 0 && fedLead(run[trail - 1])) trail--
      let length = 0
      for (let k = 0, p = from; k < trail; p = run[k], k++) length += Math.hypot(run[k].x - p.x, run[k].y - p.y)
      if (gapRefusedAt[0] > phaseLength && length - gapRefusedAt[1] > phaseLength) return nudgedRun(from, run, next)
    }
    for (const ramp of [true, false]) {
      const phased = phaseForGap(from, run, ramp)
      if (!phased) continue
      const options = [phased]
      // P1-107 / G21: wall returns and newly recovered landings must not
      // restore the folding departure that the original rise avoided.
      // Existing planner cut phases remain with their owning route.
      if ((from.role === 'wall_follow' || recovered) && isStockCuttingRole(effectiveMoveRole(from))
        && phased[0]?.linkPhase === 'departure'
        && (foldsBack(out, [from, ...phased], from.z) || !wallDepartureIsGentle(from, phased))) {
        options.length = 0
        options.push(...departureOptions(from, phased))
      }
      for (const candidate of options) {
        const kept = judgeRun(from, candidate, true, next)
        if (kept && wallDepartureIsGentle(from, candidate)
          && ![...kept].some(k => candidate[k].role === 'link')) return { run: candidate, engaged: kept }
      }
    }
    return nudgedRun(from, run, next)
  }
  // A newly recovered detached route owes smooth flight corners as well as
  // clearance. Round only its reversing link joints, with the shared tangent
  // geometry and the same whole-run physical/gap judge. No cutting point moves.
  const roundedRecovery = (from: ToolpathMove, route: readonly ToolpathMove[], next?: ToolpathMove,
    acceptsDeparture?: (candidate: readonly ToolpathMove[]) => boolean,
    priceDeparture?: (candidate: readonly ToolpathMove[]) => number): ToolpathMove[] | null => {
    let result = [...route]
    const proves = (candidate: ToolpathMove[]): boolean => {
      // LK11: a physically clear first curve must not hide another curve
      // that also passes the caller's departure-turn admission.
      if (acceptsDeparture && !acceptsDeparture(candidate)) return false
      let end = candidate.length
      while (end > 0 && isStockCuttingRole(effectiveMoveRole(candidate[end - 1]))) end--
      const travel = candidate.slice(0, end)
      if (travel.some(m => isStockCuttingRole(effectiveMoveRole(m)))) return false
      if (judgeRun(from, travel, true, candidate[end] ?? next)?.size !== 0) return false

      return true
    }
    if (isStockCuttingRole(effectiveMoveRole(from)) && result[0]?.linkPhase === 'departure'
      && (foldsBack(out, [from, ...result], from.z) || !wallDepartureIsGentle(from, result))) {
      let smooth: ToolpathMove[] | null = null, bestMs = Infinity
      for (const candidate of departureOptions(from, result)) {
        if (!wallDepartureIsGentle(from, candidate) || !proves(candidate)) continue
        const ms = priceDeparture?.(candidate) ?? 0
        if (ms < bestMs) { smooth = candidate; bestMs = ms }
      }
      if (!smooth) return null
      result = smooth
    }
    for (let repairs = 0; repairs <= route.length; repairs++) {
      const corner = result.findIndex((b, i) => {
        const a = i ? result[i - 1] : from, c = result[i + 1]
        return c && a.z === b.z && b.z === c.z && b.type === 'feed' && c.type === 'feed'
          && b.role === 'link' && c.role === 'link' && !b.motionRole && !c.motionRole
          && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0
      })
      if (corner < 0) return proves(result) ? result : null
      const a = corner ? result[corner - 1] : from, b = result[corner], c = result[corner + 1]
      const u = { x: b.x - a.x, y: b.y - a.y }, v = { x: c.x - b.x, y: c.y - b.y }
      const n = Math.hypot(u.x, u.y), m = Math.hypot(v.x, v.y)
      if (!(n > GUARD_EPS && m > GUARD_EPS)) return null
      let replacement: ToolpathMove[] | null = null, bestMs = Infinity
      for (const distance of [floorHopAt(ctx, b.z), floorHopAt(ctx, b.z) / 2, field.cell]) {
        const trim = Math.min(distance, n / 2, m / 2)
        if (!(trim > GUARD_EPS)) continue
        const p = { ...b, x: b.x - u.x * trim / n, y: b.y - u.y * trim / n }
        const q = { ...b, x: b.x + v.x * trim / m, y: b.y + v.y * trim / m }
        const template = b.linkPhase === 'departure' ? b : c.linkPhase === 'arrival' ? c : { ...b, linkPhase: undefined }
        const curve = tangentCurve(p, q, u, v, template)
        if (!curve.length) continue
        const candidate = [...result.slice(0, corner), p, ...curve, ...result.slice(corner + 1)]
        if (proves(candidate)) {
          const ms = priceDeparture?.(candidate) ?? 0
          if (ms < bestMs) { replacement = candidate; bestMs = ms }
          if (!priceDeparture) break
        }
      }
      if (!replacement) return null
      result = replacement
    }
    return null
  }
  const flightFor = (from: ToolpathMove, to: ToolpathMove, refusedWall: boolean, refusedGap = false): ToolpathMove[] => {
    const flight: ToolpathMove[] = []
    // A rejected link may cross retained material absent from the cleared-stock
    // model. Its cutter must travel above that wall, even if the stock is empty.
    const wallFloor = refusedWall && ctx.wallBoundary && cutterRouteCutsWall([from, to], ctx.wallBoundary, toolRadius) ? topZ : -Infinity
    const lowZ = Math.max(from.z, to.z)
    const atDepth = hitAlong(from.x, from.y, lowZ, to.x, to.y, lowZ)
    let travelZ = Math.max(clearanceZ, lowZ)
    let keptDown = false
    const atDepthClear = !refusedGap && levelIsClear(from, to, lowZ) && lowZ >= wallFloor
    // The gap's roof is only needed when the chord itself is not kept down.
    const gapAtDepth = standingGap > 0 && !atDepthClear ? maxTraverseIntrusion(gapField,
      { x0: from.x, y0: from.y, z0: lowZ, x1: to.x, y1: to.y, z1: lowZ }, gapCutter, retainedWall) : undefined
    const roofZ = Math.max(Number.isFinite(atDepth.contactTipZ) ? atDepth.contactTipZ : -Infinity,
      Number.isFinite(gapAtDepth?.contactTipZ) ? gapAtDepth!.contactTipZ : -Infinity)
    if (atDepthClear) {
      // The straight chord is itself proven: still stay-down, through cleared stock.
      travelZ = lowZ
      keptDown = true
    } else if (Number.isFinite(roofZ)) {
      const overZ = Math.max(lowZ, roofZ + LOW_TRAVEL_HEADROOM_MM, wallFloor)
      if (overZ < clearanceZ - GUARD_EPS
        && hitAlong(from.x, from.y, overZ, to.x, to.y, overZ).intrusionMm <= tol - LOW_TRAVEL_HEADROOM_MM
        && gapIsClear({ ...from, z: overZ }, { ...to, z: overZ })) travelZ = overZ
    }
    // WO-3274: the planner priced this connection against a lift that hovers LIFT_DISTANCE over
    // the level (processFeature attachMicroLift). Emitted, that hover is kept where the stock
    // proves it clear, and where it does not this same reroute lifts it again from the hover.
    // A reroute of the kept-down route that climbed higher than the lift's would make the
    // kept-down choice slower than the lift it beat (gt_two_island, gt_fix5: clearance against
    // the lift's hover at the stock top). So it flies at the lowest of those hover heights,
    // LIFT_DISTANCE steps over the level, that the stock proves clear at the same tolerance
    // every kept run is held to.
    if (!keptDown && Number.isFinite(roofZ)) {
      const step = AP.caps.liftDistanceMm
      for (let k = Math.max(1, Math.ceil((roofZ - tol - lowZ) / step - GUARD_EPS)); ; k++) {
        const hoverZ = lowZ + k * step
        if (!(hoverZ < travelZ - GUARD_EPS)) break
        if (hoverZ >= wallFloor && levelIsClear(from, to, hoverZ)) { travelZ = hoverZ; break }
      }
    }
    // P4-13: a kept-down chord that would fold back on the ride it leaves rises in place and
    // holds the floor-hop height (proved clear there too) instead of reversing at the floor.
    // A gap-refused tangent return must lift clear before changing its XY
    // heading. A straight at-depth replacement would enter/leave a wall square.
    if (refusedGap) travelZ = Math.max(travelZ, lowZ + Math.max(floorHopAt(ctx, lowZ), LOW_TRAVEL_HEADROOM_MM))
    const foldHop = keptDown ? floorHopAt(ctx, lowZ) : 0
    if (foldHop > 0 && from.z === lowZ && to.z === lowZ && foldsBack(out, [from, to], lowZ)
      && hitAlong(from.x, from.y, lowZ + foldHop, to.x, to.y, lowZ + foldHop).intrusionMm <= tol) {
      raisedHopAlong(flight, [from, to], lowZ, foldHop)
      return flight
    }
    if (from.z < travelZ - GUARD_EPS) flight.push({ type: 'rapid', x: from.x, y: from.y, z: travelZ, role: 'rapid' })
    flight.push(keptDown
      ? { type: 'feed', x: to.x, y: to.y, z: travelZ, role: 'fast_traverse' }
      : { type: 'rapid', x: to.x, y: to.y, z: travelZ, role: 'rapid' })
    if (!(to.z < travelZ - GUARD_EPS)) return flight
    // A return may descend only into an empty shaft. Slowing a descent to
    // plunge feed does not authorize cutting material the entry never opened.
    const probe = hitAlong(to.x, to.y, to.z, to.x, to.y, to.z)
    if (probe.intrusionMm > tol) {
      throw new AdaptiveReturnRefusal(`Adaptive return has no proven-clear landing at (${to.x.toFixed(3)}, ${to.y.toFixed(3)}, ${to.z.toFixed(3)}); a ramp or helix entry is required`)
    }
    flight.push({ type: 'rapid', x: to.x, y: to.y, z: to.z, role: 'rapid' })
    return flight
  }
  // Retire a bounded departure feed only when the physical prefix, including
  // earlier fed chords of this same fillet, clears the complete cell envelope.
  const departureNeedsFeed = (from: ToolpathMove, to: ToolpathMove): boolean =>
    !clearOnField({ x0: from.x, y0: from.y, z0: from.z, x1: to.x, y1: to.y, z1: to.z },
      cutter.diameter + 2 * field.cell * Math.SQRT1_2)
  // A first already-cleared departure fragment stays on its planned geometry.
  // Publication is provisional until its complete bounded phase proves below.
  const departurePrefixes = new WeakMap<ToolpathMove, { from: ToolpathMove; phase: ToolpathMove }>()
  const publishFlight = (flight: readonly ToolpathMove[]): void => {
    for (const move of flight) {
      if (isStockCuttingRole(effectiveMoveRole(move))) cut(move)
      else out.push(move)
    }
  }
  // P1-58: the shared linker's detached stay-down (kernel/linking/detachedLink), asked here at
  // the lift the planner could not avoid. Before #1466 the shared stock proof re-planned these
  // links after emission; the port moved linking into the planner, whose own routes start and
  // end against the wall and so meet standing stock at both ends. The detached link steps off
  // the wall within the wall transition, flies with the full side gap, and steps back on, every
  // edge proved against this guard's live stock and the retained walls. It replaces a lift only
  // when it stays at or below the floor hop and its time is within the stay-down window of
  // the lift it replaces (spec LK4: within 10 % stays down).
  const detachedStayDown = (from: ToolpathMove, to: ToolpathMove, replaced: readonly ToolpathMove[],
    following: readonly ToolpathMove[], keepGap = false,
    admit?: (candidate: ToolpathMove[]) => ToolpathMove[] | null): ToolpathMove[] | null => {
    if (from.z !== to.z || Math.hypot(to.x - from.x, to.y - from.y) <= GUARD_EPS) return null
    const walls = ctx.wallBoundary
    const keepsWalls = (a: { x: number; y: number; z: number }, route: readonly Pick<IrMove, 'x' | 'y' | 'z' | 't'>[]): boolean => {
      let p = a
      for (const m of route) {
        if (m.t === 'arc') return false
        if (walls && Math.min(p.z, m.z) < topZ - GUARD_EPS && cutterRouteCutsWall([p, m], walls, toolRadius)) return false
        p = m
      }
      return true
    }
    const machine: LinkMotionFacts = {
      rapidRate: ctx.feeds.fastTraverseRate, feedRate: ctx.feeds.feedRate, plungeRate: ctx.feeds.plungeRate,
      feeds: ctx.feeds, floorHopMm: ctx.floorHopMm,
    }
    const links = createDetachedLinks({ stock: field, cutter, machine, margin: field.cell * Math.SQRT1_2 + sagitta,
      materialTopZ: topZ, allowLocalRoof: true, acceptsCandidate: keepsWalls })
    const a = { x: from.x, y: from.y, z: from.z }, b = { x: to.x, y: to.y, z: to.z }
    // P1-131 / PF1: every alternative reads the same stock prefix. Reuse
    // the runtime's existing read-only tile scope instead of rebuilding its
    // complete index for each nested link plan. No cut occurs in this scope.
    const collectRoutes = () => {
      const routes = links.detachedLinks(a, b, clearanceZ)
      // P1-143 / E3, LK7: offer the shared tangent solve before replacing a
      // gap-refused return with straight wall steps. Its sampled geometry owes
      // the same live-stock, retained-wall, bounded-phase and timing proofs.
      if ((keepGap || admit !== undefined) && standingGap > 0) {
        let k = out.length - 1
        while (k > 0 && samePoint(out[k - 1], from)) k--
        const before = out[k - 1], at = out[k]
        let end = to, after: ToolpathMove | undefined
        for (const move of following) {
          if (!samePoint(end, move)) { after = move; break }
          end = move
        }
        if (before && after && after.z === to.z) {
          const incoming = cutTangent(before, { ...at, t: at.type === 'arc_cw' || at.type === 'arc_ccw' ? 'arc' : 'feed',
            i: at.cx === undefined ? undefined : at.cx - before.x, j: at.cy === undefined ? undefined : at.cy - before.y, cw: at.type === 'arc_cw' }, true)
          const outgoing = cutTangent(to, { ...after, t: after.type === 'arc_cw' || after.type === 'arc_ccw' ? 'arc' : 'feed',
            i: after.cx === undefined ? undefined : after.cx - to.x, j: after.cy === undefined ? undefined : after.cy - to.y, cw: after.type === 'arc_cw' }, false)
          const paths = AP.sharpening.loopbackRadiusLadder.flatMap(scale => tangentLinkPaths(a, incoming, b, outgoing, toolRadius * scale))
          for (const path of paths) {
            if (path.excessRad > 10 * Math.PI / 180 || path.turnRad > 2 * Math.PI || path.length > Math.hypot(b.x - a.x, b.y - a.y) + 4 * Math.PI) continue
            const arcs = pathMoves(path, 0, path.length, {})
            const curve: ToolpathMove[] = []
            let p = a
            for (const arc of arcs) {
              forEachLinearSweep(p, arc, ctx.linkArcTolerance ?? AP.sampling.arcTolFloorMm, sweep => {
                curve.push({ type: 'feed', x: sweep.x1, y: sweep.y1, z: from.z, role: 'link', feed: ctx.feeds.leadInRate, preserveLinkGeometry: true })
              })
              p = arc
            }
            if (!curve.length) continue
            const phased = phaseTravel(from, curve, false)
            if (!phased || !judgeRun(from, phased, false, following[0] && asLead(following[0]))) continue
            routes.push(phased.map(m => ({ ...m, t: 'feed', role: 'link', f: m.feed })))
          }
        }
      }
      const direct = links.plan(a, b, clearanceZ)
      if (direct && direct.kind !== 'retract') routes.push(direct.moves)
      return routes
    }
    // P1-130's index already follows this field's lowering-only cuts. Refresh
    // the queried window; stale maxima elsewhere remain conservative bounds.
    const tiles = (fieldTiles ??= new LazyTopTiles(field)).for({ x0: a.x, y0: a.y, x1: b.x, y1: b.y },
      toolRadius + phaseLength)
    // Only this guard's private fromBox field certifies its original top.
    // Supplied stock may have external edits and uses the tile-derived bound.
    const routes = withNativeStockProofScope(field, collectRoutes, tiles, stock ? undefined : field.originalBoxTopZ)
    const ceiling = from.z + floorHopAt(ctx, from.z) + GUARD_EPS
    // Price the same native fillets the feature writer will emit after proof.
    const liftMs = ctx.linkTimeMs?.(withFilletArcs([from, ...replaced, ...following]))
    let best: ToolpathMove[] | null = null, bestMs = Infinity, bestTiny = Infinity
    let fallback: ToolpathMove[] | null = null, fallbackMs = Infinity
    for (const route of routes) {
      if (route.length === 0 || route.some(m => m.t === 'arc' || m.z > ceiling) || !keepsWalls(a, route)) continue
      const last = route[route.length - 1]
      if (Math.hypot(last.x - b.x, last.y - b.y) > GUARD_EPS || Math.abs(last.z - b.z) > GUARD_EPS) continue
      const moves: ToolpathMove[] = route.map(m => {
        if (m.t === 'rapid') return { type: 'rapid', x: m.x, y: m.y, z: m.z, role: 'rapid' }
        const cutting = m.role !== undefined && m.role !== 'link' && m.role !== 'rapid'
        return cutting
          ? { type: 'feed', x: m.x, y: m.y, z: m.z, feed: m.f ?? ctx.feeds.leadInRate, role: 'lead_in' }
          : { type: 'feed', x: m.x, y: m.y, z: m.z, ...(m.f !== undefined ? { feed: m.f } : {}), role: 'link',
            preserveLinkGeometry: true, ...(m.linkPhase ? { linkPhase: m.linkPhase } : {}) }
      })
      const options: ToolpathMove[][] = [moves]
      // P1-104: join a detached step-off to the actual wall-ride tangent.
      // Only its short departure changes; the flight and arrival stay intact.
      // Prove the emitted chords below before pricing this low alternative.
      const first = moves.findIndex(m => m.type === 'rapid' || m.z !== from.z || !samePoint(from, m))
      const departure = moves[first], next = moves[first + 1]
      if (from.role === 'wall_follow' && departure?.type === 'feed' && departure.role === 'link' && departure.z === from.z
        && next?.z === from.z && (foldsBack(out, [from, departure], from.z) || !wallDepartureIsGentle(from, moves))) {
        let k = out.length - 1
        while (k > 0 && samePoint(out[k - 1], from)) k--
        if (k === 0) continue
        const before = out[k - 1], at = out[k]
        const tangent = cutTangent(before, { ...at,
          t: at.type === 'arc_cw' || at.type === 'arc_ccw' ? 'arc' : 'feed',
          i: at.cx === undefined ? undefined : at.cx - before.x,
          j: at.cy === undefined ? undefined : at.cy - before.y, cw: at.type === 'arc_cw',
        }, true)
        // The admission callback repairs the complete hopped phase. Keep
        // its raw input until then; only proved geometry can be selected.
        if (!admit) options.length = 0
        for (const fraction of AP.sharpening.loopbackRadiusLadder) {
          const join = { x: from.x + fraction * (departure.x - from.x),
            y: from.y + fraction * (departure.y - from.y), z: from.z }
          const heading = fraction === 1 ? { x: next.x - departure.x, y: next.y - departure.y }
            : { x: departure.x - from.x, y: departure.y - from.y }
          const arcs = tangentTransition(from, join, tangent, heading)
          if (!arcs.length) continue
          const curve: ToolpathMove[] = []
          let p: { x: number; y: number; z: number } = from
          for (const arc of arcs) {
            forEachLinearSweep(p, arc, ctx.linkArcTolerance ?? AP.sampling.arcTolFloorMm, sweep => {
              curve.push({ ...departure, x: sweep.x1, y: sweep.y1, z: from.z })
            })
            p = arc
          }
          if (!curve.length || !samePoint(curve[curve.length - 1], join)
            || foldsBack(out, [from, ...curve], from.z)) continue
          const phase = [...curve, ...(fraction < 1 ? [departure] : [])]
          const length = phase.reduce((sum, p, i) => sum + Math.hypot(
            p.x - (phase[i - 1] ?? from).x, p.y - (phase[i - 1] ?? from).y), 0)
          if (length > wallTransitionLengthMm(field.cell)) continue
          options.push([...phase, ...moves.slice(first + 1)])
        }
      }
      for (const moves of options) {
        // G21's ten-degree excess budget counts both end joints as well as
        // the interior. Prefer a proved one-way return at the same depth;
        // retain the fastest reference if no such return can be proved (L2).
        let hooked = false, tiny = 0
        const level = moves.every(m => m.type === 'feed' && m.z === from.z)
        if (keepGap && level) {
          let k = out.length - 1
          while (k > 0 && samePoint(out[k - 1], from)) k--
          if (k > 0) {
            const before = out[k - 1], at = out[k]
            let h = cutTangent(before, { ...at, t: at.type === 'arc_cw' || at.type === 'arc_ccw' ? 'arc' : 'feed',
              i: at.cx === undefined ? undefined : at.cx - before.x, j: at.cy === undefined ? undefined : at.cy - before.y, cw: at.type === 'arc_cw' }, true)
            let p = from, turn = 0, net = 0
            for (const [index, m] of [...moves, ...following.slice(0, 1)].entries()) {
              const next = { x: m.x - p.x, y: m.y - p.y }, length = Math.hypot(next.x, next.y)
              if (index < moves.length && length > 1e-9 && length < .1) tiny++
              if (length > GUARD_EPS) {
                const d = Math.atan2(h.x * next.y - h.y * next.x, h.x * next.x + h.y * next.y)
                turn += Math.abs(d); net += d; h = next
              }
              p = m
            }
            if (turn - Math.abs(net) > 10 * Math.PI / 180) hooked = true
          }
        }
        if (!keepsWalls(a, moves.map(m => ({ ...m, t: m.type === 'rapid' ? 'rapid' : 'feed' })))) continue
        // This guard's own proof: every travel move clear of the live stock. A fed step the
        // shared linker could not prove non-cutting is a lead-in and is replayed as a cut.
        let p: ToolpathMove = from, clear = true
        for (const m of moves) {
          if (!isStockCuttingRole(effectiveMoveRole(m)) && !(Math.hypot(m.x - p.x, m.y - p.y) <= GUARD_EPS && m.z >= p.z)
            && !clearAlong(p, m)) { clear = false; break }
          p = m
        }
        // P1-146 / LK6: prove the complete bounded departure, including a
        // first fragment already emitted at the planner's original position.
        // Existing fed cutting arrivals keep their cutting permission; only
        // non-cutting flight and validated phase endpoints owe the side gap.
        const prefix = departurePrefixes.get(from)
        if (clear && (keepGap || prefix)) {
          const complete = prefix ? [prefix.phase, ...moves] : moves
          const after = following[0] && asLead(following[0])
          const kept = judgeRun(prefix?.from ?? from, complete, true, after)
          clear = kept !== null && ![...kept].some(k => !isStockCuttingRole(effectiveMoveRole(complete[k])))
        }
        if (!clear) continue
        // P1-131 / LK11: admit and price the same candidate, before choosing
        // the fastest detached alternative. A rejected winner must not hide
        // another shared-linker route that proves smooth and gap-clear.
        const proved = admit ? admit(moves) : moves
        if (!proved || !wallDepartureIsGentle(from, proved)) continue
        const ms = ctx.linkTimeMs ? ctx.linkTimeMs(withFilletArcs([from, ...proved, ...following])) : 0
        if (liftMs !== undefined && !(ms <= liftMs * 1.1)) continue
        if (ms < fallbackMs) { fallback = proved; fallbackMs = ms }
        // F4: among proved level returns inside the turn budget, prefer
        // fewer tiny feed chords, then the fastest continuation.
        if (!hooked && (!keepGap || level) && (tiny < bestTiny || (tiny === bestTiny && ms < bestMs))) {
          best = proved; bestMs = ms; bestTiny = tiny
        }
      }
    }
    const chosen = best ?? fallback
    const prefix = departurePrefixes.get(from)
    if (chosen && prefix && out.at(-1) === from) out[out.length - 1] = prefix.phase
    return chosen
  }
  for (let i = 1; i < moves.length;) {
    if (isStockCuttingRole(effectiveMoveRole(moves[i]))) {
      cut(moves[i++])
      continue
    }
    let end = i
    while (end < moves.length && !isStockCuttingRole(effectiveMoveRole(moves[end]))) end++
    let run = moves.slice(i, end)
    let from = out[out.length - 1]
    const next = moves[end]
    // A level entry first feeds through air to the previous floor, then its
    // helix opens the next layer. Replace only that air approach, after the
    // same live-stock and retained-wall proofs used for every return.
    const transfer: ToolpathMove[] = []
    if (out.length >= 2 && run.some(move => move.liftReason === 'level-change') && next?.role === 'plunge'
      && moves[end + 1]?.role === 'helix'
      && next.x === run[run.length - 1].x && next.y === run[run.length - 1].y
      && emitTangentStayDownTransfer(transfer, from, next, {
        departure: out[out.length - 2], arrival: moves[end + 1], toolRadius,
        arcTol: ctx.linkArcTolerance ?? AP.sampling.arcTolFloorMm,
      }, (a, b) =>
        hitAlong(a.x, a.y, a.z, b.x, b.y, b.z).intrusionMm <= tol
        && (!ctx.wallBoundary || !cutterRouteCutsWall([a, b], ctx.wallBoundary, toolRadius)))) {
      const anchor = out.slice(-2), following = moves.slice(end + 1, end + 4)
      // The reference clearance approach stays eligible. Both prices include
      // its real air descent and the same beginning of the next helix.
      if (!ctx.linkTimeMs || ctx.linkTimeMs([...anchor, ...transfer, ...following])
        <= ctx.linkTimeMs([...anchor, ...run, next, ...following])) {
        for (const move of transfer) out.push(move)
        i = end + 1
        continue
      }
    }
    if (out.length >= 2 && run.some(move => move.liftReason === 'level-change') && next?.role === 'plunge'
      && moves[end + 1]?.role === 'helix' && next.z === from.z
      && next.x === run[run.length - 1].x && next.y === run[run.length - 1].y) {
      const low = detachedStayDown(from, next, [...run, next], moves.slice(end + 1, end + 4))
      if (low) {
        publishFlight(low)
        i = end + 1
        continue
      }
    }
    // Re-derive the reference guard's whole-run shortcut before the newer
    // tangent-prefix recovery. The planner prices this projection as its own
    // candidate; emission repeats the same physical and retained-wall proofs.
    const target = run[run.length - 1]
    // The landing gate may have moved a rejected cut seam into a clear
    // shaft. Judge that actual flight's at-depth corridor against the live
    // prefix, just as for a repaired return. A legal high flight alone says
    // nothing about whether a lift was necessary. Pricing uses this same path.
    if (ctx.returnSideGapMm !== undefined && next && from.z === target.z
      && run.some(move => move.liftReason === 'no-proved-stay-down' || move.liftReason === 'retract-faster')) {
      const withinTurnBudget = (candidate: readonly ToolpathMove[]): boolean => {
        if (candidate[0]?.linkPhase !== 'departure') return true
        let k = out.length - 1
        while (k > 0 && samePoint(out[k - 1], from)) k--
        if (k === 0) return false
        const before = out[k - 1], at = out[k]
        let heading = cutTangent(before, { ...at,
          t: at.type === 'arc_cw' || at.type === 'arc_ccw' ? 'arc' : 'feed',
          i: at.cx === undefined ? undefined : at.cx - before.x,
          j: at.cy === undefined ? undefined : at.cy - before.y, cw: at.type === 'arc_cw' }, true)
        let total = 0, net = 0, p = from
        for (const m of candidate) {
          if (m.linkPhase !== 'departure') break
          const direction = { x: m.x - p.x, y: m.y - p.y }
          if (Math.hypot(direction.x, direction.y) > GUARD_EPS) {
            const angle = Math.atan2(heading.x * direction.y - heading.y * direction.x,
              heading.x * direction.x + heading.y * direction.y)
            total += Math.abs(angle); net += angle; heading = direction
          }
          p = m
        }
        return total - Math.abs(net) <= 10 * Math.PI / 180
      }
      const transfer: ToolpathMove[] = [from]
      let recoveryNeedsProof = false
      const envelope = Math.max(toolRadius, ctx.floorHopAssemblyRadius ?? toolRadius)
      if (emitProvedLandingLink(transfer, [from, target], from.z, floorHopAt(ctx, from.z), {
        leadInRate: ctx.feeds.leadInRate,
        corridorIsClear: (_prefix, points, depth) => points.slice(1).every((point, k) =>
          clearOnField({ x0: points[k].x, y0: points[k].y, z0: depth,
            x1: point.x, y1: point.y, z1: depth }, 2 * envelope)
          && (!ctx.wallBoundary || !cutterRouteCutsWall([points[k], point], ctx.wallBoundary, envelope))),
      })) {
        // P1-107 / LK5: physical clearance alone does not authorize this
        // recovered floor hop beside unfinished stock. Keep its own route,
        // with bounded end phases only when the same gap judge proves them.
        const travel = transfer.slice(1)
        const kept = judgeRun(from, travel, true, next)
        const actualGapRefusal = kept === null && gapRejected
        // Rejecting a gap-clear route on G21 does not certify a different
        // physical-only replacement: it still owes whole-run admission.
        recoveryNeedsProof = actualGapRefusal || (kept?.size === 0 && !wallDepartureIsGentle(from, travel))
        let phased = actualGapRefusal ? phasedRun(from, travel, next, true) : null
        if (phased && from.role === 'wall_follow' && phased.run[0]?.linkPhase === 'departure') {
          // G21: a smooth biarc can still hook back before the hop. Try the
          // bounded tangent alternatives under the existing 10 degree budget.
          if (!wallDepartureIsGentle(from, phased.run) || !withinTurnBudget(phased.run)) {
            const options = departureOptions(from, phased.run)
            phased = null
            for (const candidate of options) {
              if (!wallDepartureIsGentle(from, candidate) || !withinTurnBudget(candidate)) continue
              const engaged = judgeRun(from, candidate, true, next)
              if (engaged?.size === 0) { phased = { run: candidate, engaged }; break }
            }
          }
        }
        if ((kept?.size === 0 && wallDepartureIsGentle(from, travel)) || phased?.engaged.size === 0) {
          publishFlight(phased?.run ?? travel)
          i = end
          continue
        }
      }
      const following = moves.slice(end, end + 3)
      // The rejected planner run may be below the proved stock roof. Compare
      // against the exact safe flight that rejection would actually publish.
      const recoveryFallback = recoveryNeedsProof ? flightFor(from, target, false, true) : null
      const priceLink = ctx.linkTimeMs
      const priceRecovery = priceLink ? (candidate: readonly ToolpathMove[]) =>
        priceLink(withFilletArcs([from, ...candidate, ...following])) : undefined
      const admitRecovered = (low: ToolpathMove[]): ToolpathMove[] | null => {
        let proved: ToolpathMove[] | null = null
        const hop = floorHopAt(ctx, from.z)
        if (hop > 0) {
          // L4: replacing a gap-refused floor hop must still try the operation's
          // hop on the detached route. Its cutting arrival stays at its own depth;
          // the complete hopped travel owes the same physical and gap admission.
          let travelEnd = low.length
          while (travelEnd > 0 && isStockCuttingRole(effectiveMoveRole(low[travelEnd - 1]))) travelEnd--
          const travel = low.slice(0, travelEnd), arrival = low.slice(travelEnd)
          if (travel.length && travel.every(m => !isStockCuttingRole(effectiveMoveRole(m)) && m.z === from.z)) {
            let first = 0, last = travel.length
            while (first < last && travel[first].linkPhase === 'departure') first++
            while (last > first && travel[last - 1].linkPhase === 'arrival') last--
            const hopped = travel.slice(0, first)
            if (last > first) floorHopAlong(hopped, [hopped.at(-1) ?? from, ...travel.slice(first, last)], from.z, hop, true)
            hopped.push(...travel.slice(last))
            const after = arrival[0] ?? next
            const kept = judgeRun(from, hopped, true, after)
            const phased = kept === null && gapRejected ? phasedRun(from, hopped, after, true) : null
            const admitted = kept?.size === 0 ? hopped : phased?.engaged.size === 0 ? phased.run : null
            if (admitted && last > first) proved = roundedRecovery(from, [...admitted, ...arrival], next, withinTurnBudget, priceRecovery)
            if (proved) proved = proved.map(m => inheritFilletChainMark(m, { ...m, liftReason: 'operator-setting',
              liftReasonDetail: 'floor hop over the proved detached landing route' }))
          }
        }
        proved ??= roundedRecovery(from, low, next, withinTurnBudget, priceRecovery)
        if (proved && !withinTurnBudget(proved)) proved = null
        return proved
      }
      const low = detachedStayDown(from, target, recoveryFallback ?? run, following, false,
        recoveryNeedsProof ? admitRecovered : undefined)
      if (low) {
        publishFlight(low)
        i = end
        continue
      }
      if (recoveryNeedsProof) {
        publishFlight(liftFlight(from, recoveryFallback!,
          'no-proved-stay-down', 'recovered landing has no proved smooth low route'))
        i = end
        continue
      }
    }
    if (run.some(isReferenceReturn) && from.z === target.z && judgeRun(from, run, false) === null
      && hitAlong(from.x, from.y, from.z, target.x, target.y, target.z).intrusionMm <= tol
      && (!ctx.wallBoundary || !cutterRouteCutsWall([from, target], ctx.wallBoundary, toolRadius))) {
      for (const move of flightFor(from, target, false, gapRejected)) out.push(move)
      i = end
      continue
    }
    let engaged = judgeRun(from, run, true, next)
    // The flight replaces this whole run, so only this judgment says whether
    // the gap refused it; the head and tail searches below judge other runs.
    let refusedGap: boolean = gapRejected
    if (refusedGap) {
      const phased = phasedRun(from, run, next)
      if (phased) { run = phased.run; engaged = phased.engaged; refusedGap = false }
      else gapRejected = refusedGap
    }
    if (engaged === null) {
      // Keep the planner's bounded departure before repairing the travel.
      // Dropping it replaces a tangent peel-off with a backward chord from
      // the wall, and also forgets material that departure physically clears.
      let head = 0
      for (const move of run) {
        const feed = move.feed ?? loopbackDepartureFeed(move)
        // A bounded departure is a cutting permission: the travel gap (judged
        // on the phases after it) never cuts it short.
        if (move.type !== 'feed' || finitePositive(feed) === 0 || (judgeRun(from, [move]) === null && !gapRejected)) break
        const needsCut = move.feed || (!cutTracks.covers(from, move) && departureNeedsFeed(from, move))
        // Ahead of a gap-refused run, cut only the departure that must cut;
        // the rest of it joins the link phase that starts from that cut (LK6).
        if (refusedGap && !needsCut) break
        if (needsCut) cut({ ...move, feed, role: 'lead_in' })
        else {
          if (refusedGap) departurePrefixes.set(move, { from, phase: { ...move,
            type: 'feed', feed, role: 'link', preserveLinkGeometry: true, linkPhase: 'departure' } })
          out.push(move)
        }
        from = out[out.length - 1]
        head++
      }
      if (head > 0) {
        run = run.slice(head)
        if (run.length === 0) { i = end; continue }
        engaged = judgeRun(from, run, true, next)
        refusedGap = gapRejected
        if (refusedGap) {
          const phased = phasedRun(from, run, next)
          if (phased) { run = phased.run; engaged = phased.engaged; refusedGap = false }
          else gapRejected = refusedGap
        }
      }
    }
    if (engaged === null) {
      const refusedWall = wallRejected
      const targetAtDepth = run[run.length - 1]
      const cleanup = wallCleanupReturn(run[0])
      if (cleanup && from.z === targetAtDepth.z && samePoint(from, cleanup.points[0])
        && samePoint(targetAtDepth, cleanup.points[cleanup.points.length - 1])
        && (!ctx.wallBoundary || !cutterRouteCutsWall(cleanup.points, ctx.wallBoundary, toolRadius))) {
        for (const point of cleanup.points.slice(1)) cut({ type: 'feed', ...point, z: from.z, feed: cleanup.feed, role: 'wall_follow' })
        i = end
        continue
      }
      // The planner's terminal fed lead may intentionally engage the frontier.
      // Land in its clear shaft and retain that horizontal/ramped lead; never
      // replace it with a vertical plunge at the engaged endpoint.
      let tail = run.length
      for (let k = run.length - 1; k > 0; k--) {
        const q = run[k]
        if (q.type !== 'feed' || finitePositive(q.feed) === 0) break
        const p = run[k - 1]
        if (hitAlong(p.x, p.y, p.z, p.x, p.y, p.z).intrusionMm > tol) continue
        if (judgeRun(p, run.slice(k), true, next) !== null) { tail = k; break }
      }
      const target = tail < run.length ? run[tail - 1] : run[run.length - 1]
      const entry = linkEntryRecovery(run[tail < run.length ? tail - 1 : run.length - 1])
      if (hitAlong(target.x, target.y, target.z, target.x, target.y, target.z).intrusionMm > tol
        && entry && samePoint(target, entry.landing)
        && helixFits(entry.radius, finitePositive(ctx.minHelixRadius) || defaultMinHelixRadius())) {
        const flight: ToolpathMove[] = [from]
        const helixEnd = emitHelixRamp(flight, entry.center, entry.radius, topZ, target.z, internalFlightContext(ctx),
          Math.max(ctx.helixAngleDeg, AP.helix.minAngleDeg) * Math.PI / 180)
        if (!samePoint(helixEnd, target)) {
          const afterHelix = field.clone()
          for (let k = 1; k < flight.length; k++) if (isStockCuttingRole(effectiveMoveRole(flight[k]))) {
            for (const sweep of toolpathMovesToLinearSweeps([flight[k - 1], flight[k]], sagitta)) removeSweep(afterHelix, sweep, cutter)
          }
          const clear = maxTraverseIntrusion(afterHelix, { x0: helixEnd.x, y0: helixEnd.y, z0: target.z,
            x1: target.x, y1: target.y, z1: target.z }, queryCutter).intrusionMm <= tol
          if ((!clear && !entry.leadProven)
            || (ctx.wallBoundary && cutterRouteCutsWall([helixEnd, target], ctx.wallBoundary, toolRadius))) {
            throw new AdaptiveReturnRefusal('Adaptive helix return has no proved bounded lead to the cut')
          }
          flight.push({ type: 'feed', x: target.x, y: target.y, z: target.z, feed: ctx.feeds.rampRate, role: 'lead_in' })
        }
        publishFlight(liftFlight(from, flight.slice(1), 'no-proved-stay-down', 'return landing needs the preflighted helix entry'))
        i = end
        continue
      }
      // P1-133: a run the flight gap refused and no bounded phase cured still
      // asks the shared linker's detached stay-down (full side gap, every edge
      // proved against the live stock and walls) before it lifts (L2).
      // The planner's fed loop_back into the frontier stays as planned after it.
      let approach = 0
      while (tail === run.length && approach < run.length - 1 && run[run.length - 1 - approach].role === 'loop_back'
        && run[run.length - 1 - approach].type === 'feed' && finitePositive(run[run.length - 1 - approach].feed) > 0) approach++
      const lowTo = run[run.length - 1 - approach]
      const low = refusedGap && !refusedWall && tail === run.length && from.z === lowTo.z
        ? detachedStayDown(from, lowTo, run.slice(0, run.length - approach), [...run.slice(run.length - approach), ...moves.slice(end, end + 3)], true) : null
      if (low) publishFlight([...low, ...run.slice(run.length - approach).map(asLead)])
      else {
        // An unproved prefix cannot be left at depth ahead of the fallback
        // lift. Withdraw from the cut that actually anchors the departure.
        const prefix = departurePrefixes.get(from)
        if (prefix && out.at(-1) === from) { out.pop(); from = prefix.from }
        publishFlight(liftFlight(from, flightFor(from, target, refusedWall, refusedGap), 'no-proved-stay-down', 'return not proved clear of the stock at depth'))
      }
      if (tail < run.length) for (const move of run.slice(tail)) cut({ ...move, role: 'lead_in' })
    }
    // A proved stay-down is kept as planned (Fable order 11-15): it is never swapped for a
    // flight afterwards on a time estimate. The planner priced it when it chose it.
    else run.forEach((m, k) => {
      const cleanupFeed = m.type === 'feed' ? wallCleanupReturnFeed(m) : undefined
      const departureFeed = m.type === 'feed' ? loopbackDepartureFeed(m) : undefined
      // A coarse clear column cannot retire the planner's bounded cutting
      // permission at a boundary: a finer replay can still see its thin skin.
      // Keep these specific proved fillets/cleanups fed even when this grid
      // happens to sample no stock. The unproved middle remains travel.
      const trackIsClear = m.feed === undefined && (cleanupFeed || departureFeed)
        && cutTracks.covers(out[out.length - 1], m)
      // A fed lead (P1-133 asLead) is replayed as the cut it is.
      if (m.role === 'lead_in') cut(m)
      else if (!trackIsClear && ((engaged.has(k) && !departureFeed) || cleanupFeed || (departureFeed && departureNeedsFeed(out[out.length - 1], m)))) cut({ ...m, feed: m.feed ?? cleanupFeed ?? departureFeed, role: cleanupFeed ? 'wall_follow' : 'lead_in' })
      else out.push(m)
    })
    i = end
  }
  return out
}

function internalFlightContext(ctx: EmitContext): EmitContext {
  const z = ctx.connectionClearanceZ
  if (z === undefined || !(z < ctx.heights.clearanceZ)) return ctx
  return { ...ctx, heights: { ...ctx.heights, clearanceZ: z, retractZ: Math.min(z, ctx.heights.retractZ) } }
}
