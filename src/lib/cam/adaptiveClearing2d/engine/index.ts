// SPDX-License-Identifier: LGPL-2.1-or-later
// Ported from FreeCAD's Adaptive2d (src/Mod/CAM/libarea/Adaptive.cpp and Path Adaptive Python), Copyright (c) 2018 Kresimir Tusek.
// This file remains under LGPL-2.1-or-later; the rest of LienCAM is Apache-2.0 (see /NOTICE).
// Adaptive-clearing engine entry (FreeCAD port). Maps an ACWorkerPayload to the
// engine's ProcessParams + Feature(s), runs processFeature per feature, and emits the
// multi-depth ToolpathMove[] via emitFeature. Mirrors FreeCAD OpExecute -> per-feature
// ProcessFeature -> GenerateGCode.
//
// This is the Phase-5 entry. It lands UNWIRED: the worker still imports the old
// planner from ../index.ts; Phase 6 repoints COMPUTE_ADAPTIVE_CLEARING here (and adds
// `await`, since this is async -- the clipper2-wasm engine needs a one-time init).
//
// Boundary contract (operation contract): payload in, ToolpathMove[] out. No payload
// mutation, no global state.

// WO-3018: every sampling, steering, sharpening and cap number comes from the policy record.
import { ADAPTIVE_POLICY as AP } from '../../../../kernel/ops/adaptive/policy'
import { reportEntry } from '../../../../kernel/notices/entryReport'
import type { ToolpathMove } from '../../../../types'
import {
  resolveAdaptiveMillingDirection,
  type ACWorkerPayload,
} from '../../types'
import { resolveHeights } from '../../heights'
import { resolveFeedrates } from '../../feedrates'
import { resolveFloorHopMm } from '../../moves'
import { signedArea } from '../../geometry'
import { assertToolFluteReach } from '../../toolFluteReach'
import { directionForTool } from '../../../tool/cutHand'
import { ensureEngineClipperReady, offsetClosed, pointInPolygon, union, type Loop } from './clipperEngine'
import { centroid } from './geom'
import { processFeature, reportRepositionChoices, type Feature, type FeatureResult, type ProcessParams, type RepositionChoiceTrace } from './processFeature'
import { emitFeature, type EmitContext } from './emit'
import { withFilletArcs } from './filletArcs'
import { ADAPTIVE_LINK_SETTINGS, adaptiveFlightHeight } from '../../../../kernel/linking/adaptive'
import { estimateReturnMovesMs, type RepositionTimeModel } from './repositionTime'
import { withOperatorNotices } from './operatorNotices'
import type { StockState } from '../../stockState'
import { ensureClipperReady } from '../../face2d/clipperOffset'
import { clearanceAllowanceMmOf, type ToolReachInputs } from '../../holderClearanceGate'
import {
  reduceRegionAroundKeepOuts, workholdingDepthBands, workholdingIslandNotice,
} from './workholdingIsland'

// Sensible defaults for the user-settable engine params (ACParams.helixDiameter /
// .tolerance). Defaults live here so a payload that omits them still runs.
const DEFAULT_HELIX_DIAMETER_PCT = AP.defaults.helixDiameterPctOfTool   // % of tool diameter
const DEFAULT_MIN_HELIX_RADIUS_MM = AP.defaults.minHelixRadiusMm
const DEFAULT_TOLERANCE_MM = AP.defaults.toleranceMm
const DEFAULT_STEPOVER_FRACTION = AP.defaults.stepoverFraction   // fallback only if passes.stepover is unusable

/** Plain words for FeatureResult.stats.aborted, for the operator notice (WO-1540). */
const ABORT_REASON_WORDS: Record<string, string> = {
  'no-cut-region': 'there was nothing left to cut',
  'region-narrower-than-tool': 'the region is narrower than the tool plus the stock to leave, so the tool does not fit in it. Use a smaller tool or leave less stock',
  'no-start-point': 'no safe place to enter the material was found',
  'unsafe-re-entry': 'no safe way back into the material was found',
  'over-cut': 'the path kept re-cutting cleared ground',
  'wall-rim-overload': 'part of the wall finish would overload the tool',
  'wall-coverage-direction': 'part of the wall could not be cut in the chosen milling direction',
  'max-passes': 'the pass limit was reached with material still standing',
}

/** Rule 11: a region the tool does not fit names the widths that decide it. The path
 *  tolerance is named only when it is what tips the balance, so the sum stays the operator's. */
function narrowWords(n: { regionWidthMm: number; toolDiameterMm: number; stockMm: number; needMm: number } | undefined): string | undefined {
  if (!n) return undefined
  const plain = n.toolDiameterMm + 2 * n.stockMm
  const tolerance = n.regionWidthMm >= plain
  const need = tolerance ? n.needMm : plain
  const digits = n.regionWidthMm.toFixed(1) === need.toFixed(1) ? 2 : 1
  const mm = (v: number) => `${v.toFixed(digits)} mm`
  return `the region is ${mm(n.regionWidthMm)} wide; the tool (${+n.toolDiameterMm.toFixed(3)} mm) plus stock to leave ` +
    `(2 x ${+n.stockMm.toFixed(3)} mm)${tolerance ? ` and the path tolerance (2 x ${+((n.needMm - plain) / 2).toFixed(3)} mm)` : ''} ` +
    `needs ${mm(need)}. Use a smaller tool or leave less stock`
}

export async function buildAdaptiveClearingToolpath(
  payload: ACWorkerPayload & ToolReachInputs,
  onProgress?: (fraction: number, phase?: string) => void,
  notify?: (message: string) => void,
): Promise<ToolpathMove[]> {
  const { params, tool, heights, passes, loops, loopOrigins, wcsOrigin } = payload

  const toolDia = tool.diameter
  const toolRadius = toolDia / 2
  if (!(toolRadius > 0)) {
    console.warn('[ac-engine] tool diameter <= 0; no toolpath emitted')
    notify?.('the tool diameter is not above zero, so no toolpath was generated.')
    return []
  }

  await ensureEngineClipperReady()
  onProgress?.(0.1, 'Preparing region')

  // Honor the user's loop selection: only the picked loops define the feature. An empty
  // selection means "all closed loops". The store passes EVERY loop in the geometry
  // (resolvedLoops is unfiltered); each builder filters by params.loopIds itself.
  // P1-T4a: a picked rim of a hole in the part is not an island (holes are the absence of
  // part). Floor in world Z, as resolveHeights gives it below.
  const openHoleIds = partHoleRims(loops, params.loopIds ?? [], heights.bottomHeight + wcsOrigin.z)
  const pickedFeatures = extractFeatures(loops.filter(l => !openHoleIds.has(l.id)), params.loopIds ?? [], loopOrigins)
  if (pickedFeatures.length === 0) {
    // ADR 0003 (SKC-47-R2 truth-fix): this WAS console.warn + return [] — a genuinely
    // silent end-to-end failure for a geometry-boundary op (unlike Face/Pocket, there is
    // no store-level pre-dispatch guard for AC's 'geometry' branch). Fail loud instead so
    // the op surfaces status 'error' through the existing TOOLPATH_ERROR path.
    throw new Error('Adaptive Clearing: no closed loop found to clear. Select a closed contour in the Geometry tab.')
  }

  // Param mapping (ACWorkerPayload -> engine ProcessParams). stepover is mm radial in
  // PassParams; the engine wants a fraction of tool DIAMETER.
  const tolerance = positiveOr(params.tolerance, DEFAULT_TOLERANCE_MM)
  let stepOver = passes.stepover / toolDia
  if (!Number.isFinite(stepOver) || stepOver <= 0) {
    console.warn(`[ac-engine] unusable stepover ${passes.stepover}mm; using ${DEFAULT_STEPOVER_FRACTION} of diameter`)
    notify?.(
      `stepover ${passes.stepover} mm is unusable, so ${(DEFAULT_STEPOVER_FRACTION * toolDia).toFixed(2)} mm ` +
      `(${DEFAULT_STEPOVER_FRACTION * 100}% of the tool diameter) was used instead.`,
    )
    stepOver = DEFAULT_STEPOVER_FRACTION
  }
  stepOver = Math.min(Math.max(stepOver, AP.defaults.stepoverMin), AP.defaults.stepoverMax)
  // Plunge keeps the established cleared-hole policy. Automatic tight entries
  // try a smaller helix, a proved path ramp, or leave the region uncut.
  const forcePlunge = payload.linking?.entryType === 'plunge'
  const helixDiameter = forcePlunge ? 0 : toolDia * (positiveOr(params.helixDiameter, DEFAULT_HELIX_DIAMETER_PCT) / 100)
  const helixAngleDeg = positiveOr(params.rampAngle, payload.linking?.rampAngle ?? AP.defaults.rampAngleDeg)
  const millingDirection = directionForTool(
    resolveAdaptiveMillingDirection(params.climb),
    tool,
  )

  const procParams: ProcessParams = {
    liftFallbackHelix: true,
    operatorPlunge: forcePlunge,
    toolRadius,
    stepOver,
    tolerance,
    helixDiameter,
    minHelixRadius: positiveOr(params.minHelixRadius, DEFAULT_MIN_HELIX_RADIUS_MM),
    millingDirection,
    stockToLeave: passes.stockToLeave ?? 0,
    integralWallFollow: params.integralWallFollow ?? true,
    integralWallFollowLengthFactor: params.integralWallFollowLengthFactor,
    wallCleanupAsWeGo: params.wallCleanupAsWeGo ?? false,
    loopbackFilletPct: params.loopbackFilletPct ?? AP.defaults.loopbackFilletPct,
    wallFinish: params.wallFinish ?? false,
    // WO-450 escape hatch, off unless the operation asks for it. FALSE = the wall-finish lap
    // leaves passes.stockToLeave standing; TRUE = it rides the true wall and cuts to net.
    //
    // WO-1043: 'final_to_size' is the user-facing way to ask for exactly that lap geometry,
    // so it RESOLVES INTO this same flag rather than adding a second geometry path. That is
    // sound because processFeature plans ONE depth-agnostic 2D path and 'final_to_size'
    // shares 'final''s depth schedule -- the lap is emitted at the bottom level and nowhere
    // else, so a feature-level to-net contour IS a bottom-level-only to-net contour. The
    // ROUGHING stream is untouched either way: the lap's credited annulus
    // [wallFinishNearDepth, finishStock] lies entirely above the finishStock line at both
    // settings, so finishBand and walkerRegion are byte-identical (processFeature ~785).
    // An EXPLICIT wallFinishToNet still wins, so any project file that set it is unchanged.
    wallFinishToNet: params.wallFinishToNet ?? (params.wallFinishMode === 'final_to_size'),
  }

  const resolvedHeights = resolveHeights(heights, wcsOrigin)
  // Axial (floor) stock to leave: the floor analog of the radial passes.stockToLeave
  // (which flows into processFeature's finishStock as an XY inset). AC clears in depth
  // levels from topZ down to bottomZ; leaving floor stock means raising the clearing
  // floor by `axialStock` so the deepest level stops that far above the true bottom.
  // The 2D path (processFeature) is depth-agnostic, so this is purely an emit-floor
  // shift. axialStock = 0 -> heights unchanged -> byte-identical to prior behavior
  // (the 9-fixture fingerprint). wallFollowStockToLeave is a SEPARATE radial finish
  // offset and is left untouched.
  const axialStock = Math.max(0, passes.floorStockToLeave ?? 0)
  const emitHeights = axialStock > 0
    ? { ...resolvedHeights, bottomZ: resolvedHeights.bottomZ + axialStock }
    : resolvedHeights
  const deepestCutZ = params.floorFinish === true
    ? resolvedHeights.bottomZ
    : emitHeights.bottomZ
  assertToolFluteReach({
    operation: 'Adaptive Clearing',
    topZ: resolvedHeights.topZ,
    bottomZ: deepestCutZ,
    fluteLength: tool.fluteLength,
  })
  const feeds = resolveFeedrates(tool, payload.feedrateOverride, payload.machineRapidRate)
  // Absolute Z facts remain valid when XY is translated to the feature frame.
  const reach = payload as ACWorkerPayload & ToolReachInputs
  let obstacleTopZ = payload.stockBlock?.max.z
  if (obstacleTopZ !== undefined) {
    obstacleTopZ = Math.max(obstacleTopZ, emitHeights.topZ)
    for (const mesh of [reach.clearancePart, ...(reach.workholding ?? [])]) {
      if (!mesh) continue
      for (let i = 2; i < mesh.positions.length; i += 3) {
        if (!Number.isFinite(mesh.positions[i])) { obstacleTopZ = undefined; break }
        obstacleTopZ = Math.max(obstacleTopZ!, mesh.positions[i])
      }
      if (obstacleTopZ === undefined) break
    }
  }
  const emitCtx: EmitContext = {
    heights: emitHeights,
    connectionClearanceZ: adaptiveFlightHeight(emitHeights.clearanceZ, obstacleTopZ,
      clearanceAllowanceMmOf(reach), emitHeights.topZ, emitHeights.topZ),
    feeds,
    stepdown: passes.stepdown,
    helixAngleDeg,
    millingDirection,
    minHelixRadius: positiveOr(params.minHelixRadius, DEFAULT_MIN_HELIX_RADIUS_MM),
    wallFinishMode: params.wallFinishMode ?? 'final',
    wallStockToLeaveMm: procParams.wallFinishToNet ? 0 : procParams.stockToLeave,
    finishLeadInRadius: payload.linking.leadInRadius,
    finishLeadOutRadius: payload.linking.leadOutRadius,
    ...(params.floorFinish === true ? { floorFinishDepth: resolvedHeights.bottomZ } : {}),
    // WO-2835: the operation's floor-hop setting (0 turns the hop off).
    floorHopMm: resolveFloorHopMm(payload.linking),
    // The constructive ledger credits flat-bottom sweeps only. Other cutter
    // shapes keep their existing fed route; never pretend a ball cleared a disk.
    entryToolRadius: toolRadius,
    floorHopToolRadius: tool.type === 'flat_end_mill' && !(tool.cornerRadius && tool.cornerRadius > 0) ? toolRadius : 0,
    floorHopAssemblyRadius: Math.max(toolDia, tool.shankDiameter ?? toolDia) / 2,
    // Fable order 11-15: 2D Adaptive links read their numbers from the shared linker's
    // Adaptive settings (kernel/linking/adaptive/settings.ts).
    returnSideGapMm: ADAPTIVE_LINK_SETTINGS.returnSideGapMm,
    linkArcTolerance: Math.max(tolerance * AP.sampling.arcTolFraction, AP.sampling.arcTolFloorMm),
  }

  const floorFinishDepth = params.floorFinish === true ? resolvedHeights.bottomZ : undefined
  // WO-2787 round 5: timing and emission share execution's one feed resolver. G0
  // uses the dispatch-time machine rapid; a stay-down fast_traverse uses the
  // separately resolved (possibly slower) feed. Older direct-engine requests
  // without machine data retain their historical fast-traverse fallback.
  // WO-2787 round 6: the model is the feature's own emit context, so each candidate is
  // priced at the roles emit writes it with on every level, floor replay included.
  const repositionTimeFor = (ctx: EmitContext): RepositionTimeModel => {
    // Fable order 11-15: a proved stay-down is no longer swapped for a flight after emission
    // on a time estimate (the emitter's returnTimeMs hook is gone). The planner prices each
    // link once, when it decides it.
    const model: RepositionTimeModel = {
      ctx,
      planarStockProof: true,
      rapidRate: payload.machineRapidRate ?? ctx.feeds.fastTraverseRate,
      motion: payload.machineMotion,
      maxVelocityMmMin: payload.machineMaxVelocityMmMin,
    }
    ctx.linkTimeMs = moves => estimateReturnMovesMs(moves, model)
    return model
  }
  const { runs, allRegionsIncluded } = await featureRunsAroundWorkholding(pickedFeatures, payload, {
    topZ: emitHeights.topZ,
    roughBottomZ: emitHeights.bottomZ,
    stepdown: passes.stepdown,
    floorFinishDepth,
    reachTopZ: resolvedHeights.topZ + Math.max(0, tool.fluteLength || 0),
  }, notify)
  const features = runs.map(run => run.feature)

  const allMoves: ToolpathMove[] = []
  // WO-3024: the first region that ended with no pass at all, in operator words. When the
  // whole operation then cuts nothing it ends with this line instead of reading Ready.
  let uncutRegion: string | undefined
  // P1-94: where the operation would wait, should earlier operations have emptied every region.
  let restEmptiedAt: { x: number; y: number } | undefined
  let restEmptiedRuns = 0
  for (let f = 0; f < features.length; f++) {
    onProgress?.(0.1 + 0.8 * (f / features.length), 'Clearing region')
    // Remap this feature's local completion fraction (0..1) into the overall 0.1..0.9 band.
    // With exactly one feature this threads real per-pass progress between the 0.1 and 1.0
    // emits; the base offset keeps multi-feature behavior sane (each feature spans its slice).
    const featureBase = 0.1 + 0.8 * (f / features.length)
    const featureSpan = 0.8 / features.length
    const onPassProgress = onProgress
      ? (frac: number) => onProgress(featureBase + featureSpan * frac, 'Clearing region')
      : undefined
    const { origin, ...feature } = features[f]
    const run = runs[f]
    const runCtx: EmitContext = run.topZ === undefined ? { ...emitCtx } : {
      ...emitCtx,
      heights: { ...emitHeights, topZ: run.topZ, bottomZ: run.bottomZ as number },
      floorFinishDepth: run.floorFinish ? floorFinishDepth : undefined,
    }
    runCtx.wallBoundary = [feature.boundary, ...(feature.holes ?? [])]
    // WO-3054 / P1-ADP3 (spec E2): the holes earlier operations already cleared to this run's
    // deepest level are where an interior entry goes straight down, under any entry setting
    // (a cleared hole ranks above a helix).
    const clearedHoles = clearedHolesAt((payload as { remainingStock?: StockState }).remainingStock, feature, origin,
      Math.min(runCtx.heights.bottomZ, runCtx.floorFinishDepth ?? Infinity))
    // P1-44 (WO-3251): the same air seeds the walker's cleared area, so no pass is planned through
    // what earlier operations already emptied to this run's deepest level.
    const runParams = clearedHoles.length > 0 ? { ...procParams, clearedHoles, restCleared: clearedHoles } : procParams
    // The stay-down proof must know that air too, or every return across it lifts.
    if (clearedHoles.length > 0) {
      runCtx.clearedHoles = clearedHoles
      runCtx.clearedFloorZ = Math.min(runCtx.heights.bottomZ, runCtx.floorFinishDepth ?? Infinity)
    }
    const result = processLinkedFeature(feature, runParams, repositionTimeFor(runCtx), notify, onPassProgress)
    // P1-94: earlier operations already emptied this whole region to its deepest level (P1-44
    // seeds the walker with that air), so no pass was planned and nothing aborted.
    if (clearedHoles.length > 0 && result.passes.length === 0 && !result.stats.aborted && feature.boundary.length > 0) {
      restEmptiedAt ??= { x: feature.boundary[0].x + origin.x, y: feature.boundary[0].y + origin.y }
      restEmptiedRuns++
    }
    // ADR-0003: surface a partial/aborted feature; do not silently swallow it.
    if (result.stats.aborted) {
      console.warn(`[ac-engine] feature ${f} aborted: ${result.stats.aborted} (emitting ${result.passes.length} partial passes)`)
      const why = narrowWords(result.stats.narrow) ?? ABORT_REASON_WORDS[result.stats.aborted] ?? result.stats.aborted
      if (result.passes.length === 0) {
        // WO-3024: no pass was planned before the abort, so the abort is not why the region is
        // uncut. A plunge opens a hole exactly one tool wide, and every first step out of it
        // is a full-width slot the load limit refuses (measured on the declared H-pocket row:
        // 6 mm tool, 1 mm stepover; a helix entry clears the same pocket).
        const opened = result.stats.aborted !== 'no-cut-region' && result.stats.aborted !== 'region-narrower-than-tool' && result.stats.aborted !== 'no-start-point'
        const because = forcePlunge && opened
          ? `every first pass out of the plunge entry's tool-wide hole would overload the ${toolDia} mm tool at a ${+(stepOver * toolDia).toFixed(3)} mm stepover`
          : why
        if(result.stats.aborted==='no-start-point') {
          reportEntry(notify ?? (() => {}),{chosen:'Helix',used:'skip',at:`region ${f+1} of ${features.length}`,reason:'no start point with room to enter'})
        } else {
          uncutRegion ??= because
          notify?.(`region ${f + 1} of ${features.length} was not cut because ${because}.`)
        }
      } else {
        notify?.(
          `region ${f + 1} of ${features.length} stopped early because ${why}; ` +
          `the ${result.passes.length} pass(es) planned before that are kept.`,
        )
      }
    }
    // P4-29: every proof walked the sampled fillets; the program gets them as the arcs they are.
    // Here, not in emitFeature: the reposition time model prices candidates through emitFeature
    // and must keep pricing exactly what it always did, so no choice moves.
    const featureMoves = withFilletArcs(withOperatorNotices(notify, () => emitFeature(result, runCtx)))
    // emitFeature can return tens of thousands of moves for a full-stock region.
    // `push(...bigArray)` spreads every element as a separate call argument, which
    // overflows the (smaller) Web Worker stack -- "Maximum call stack size
    // exceeded" -- even though node's larger stack survives the same call. Append
    // iteratively instead: O(n), no spread, no per-element stack frame.
    if (origin.x === 0 && origin.y === 0) {
      for (let i = 0; i < featureMoves.length; i++) allMoves.push(featureMoves[i])
    } else {
      for (let i = 0; i < featureMoves.length; i++) {
        const move = featureMoves[i]
        allMoves.push({
          ...move,
          x: move.x + origin.x,
          y: move.y + origin.y,
          ...(typeof move.cx === 'number' ? { cx: move.cx + origin.x } : {}),
          ...(typeof move.cy === 'number' ? { cy: move.cy + origin.y } : {}),
        })
      }
    }
  }

  // Spec L6: only the program's last lift ends the operation. Each earlier region's closing
  // lift leaves for the next region, which no route at depth reaches.
  let lastEnd = -1
  for (let i = 0; i < allMoves.length; i++) if (allMoves[i].liftReason === 'end-of-op') lastEnd = i
  for (let i = 0; i < lastEnd; i++) if (allMoves[i].liftReason === 'end-of-op') {
    allMoves[i] = { ...allMoves[i], liftReason: 'no-proved-stay-down', liftReasonDetail: 'leaves this region for the next one' }
  }

  // WO-3024 (rule 11): an operation that cuts nothing says so in one line and moves nothing;
  // it never reads Ready with an empty program.
  if (allMoves.length === 0 && uncutRegion) throw new Error(`Adaptive Clearing cut nothing because ${uncutRegion}.`)
  // P1-94 (rule 11, WO-2870): when earlier operations of this setup already emptied every region,
  // the operation is current with nothing left to cut. It says so and keeps one rapid at
  // Clearance, so posting writes its "nothing left to cut" line instead of refusing the setup
  // with an empty program ("no computed toolpath, recompute it" - recomputing changes nothing).
  // ST1/ST4, PO6: one empty run proves nothing about another run that could not enter,
  // or material excluded around workholding. Every selected run must prove empty.
  if (allMoves.length === 0 && restEmptiedAt && allRegionsIncluded && restEmptiedRuns === runs.length) {
    notify?.('Adaptive Clearing: earlier operations in this setup already cleared the whole region to its depth, so there was nothing left to cut.')
    allMoves.push({ type: 'rapid', x: restEmptiedAt.x, y: restEmptiedAt.y, z: resolvedHeights.clearanceZ, role: 'rapid' })
  }
  onProgress?.(1.0, 'Done')
  // Fable order 11-15 (Owner: GOOD is the release; one shared linker, called while planning):
  // every link of 2D Adaptive was decided while its pass was planned and written, by the
  // shared linker's Adaptive toolbox (kernel/linking/adaptive). Nothing re-plans the links
  // here. The emitter's own stock proof (emit.ts, WO-3204) has already lifted any link it
  // could not prove clear, and Minimize Z unchecked is applied to every operation's travel by
  // the worker (enforceOperationTravel).
  return allMoves
}

/** WO-3054: what earlier operations of this setup cleared at least down to `deepestZ`, read from
 *  the remaining-stock replay the store hands every request (WO-1582), as material-space loops in
 *  the feature's own frame. A column counts when its material top is at or below that level. The
 *  union of those cells is shrunk by one cell, so the replay's sampling never claims air it did
 *  not prove. No replay (nothing ran before this operation) is no hole. */
function clearedHolesAt(stock: StockState | undefined, feature: Feature, origin: FeatureOrigin, deepestZ: number): Loop[] {
  if (!stock || stock.topZ.length !== stock.nx * stock.ny || !Number.isFinite(deepestZ)) return []
  const cell = stock.resolutionMm
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of feature.boundary) {
    minX = Math.min(minX, p.x + origin.x); maxX = Math.max(maxX, p.x + origin.x)
    minY = Math.min(minY, p.y + origin.y); maxY = Math.max(maxY, p.y + origin.y)
  }
  const i0 = Math.max(0, Math.floor((minX - stock.bounds.minX) / cell))
  const i1 = Math.min(stock.nx - 1, Math.ceil((maxX - stock.bounds.minX) / cell))
  const j0 = Math.max(0, Math.floor((minY - stock.bounds.minY) / cell))
  const j1 = Math.min(stock.ny - 1, Math.ceil((maxY - stock.bounds.minY) / cell))
  const cells: Loop[] = []
  for (let j = j0; j <= j1; j++) {
    const y0 = stock.bounds.minY + j * cell - origin.y
    for (let i = i0; i <= i1; i++) {
      if (!(stock.topZ[j * stock.nx + i] <= deepestZ + 1e-6)) continue
      let end = i
      while (end + 1 <= i1 && stock.topZ[j * stock.nx + end + 1] <= deepestZ + 1e-6) end++
      const x0 = stock.bounds.minX + i * cell - origin.x
      const x1 = stock.bounds.minX + (end + 1) * cell - origin.x
      cells.push([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y0 + cell }, { x: x0, y: y0 + cell }])
      i = end
    }
  }
  if (cells.length === 0) return []
  return offsetClosed(union(cells, []), -cell, cell / 4)
}

/** P1-T4a (spec T4, Architect ruling 11-11): which picked loops are the rim of a HOLE in
 *  the part rather than an island. An island is part material to keep; a hole is where the
 *  part is not. Only a level STL edge chain carries a Z (LoopData.z), and its wall tells the
 *  two apart: a hole's rim has an unpicked chain of the same outline BELOW it (the hole's
 *  floor, or the part bottom for a through hole); a boss has its partner ABOVE. A rim counts
 *  only when the operation's floor stays at or above that hole floor, so clearing through
 *  it removes air and never reaches the part. Loops without a Z (sketches, DXF, B-rep
 *  derives) keep today's island rule. Returns the ids to drop from the island set. */
export function partHoleRims(
  loops: ReadonlyArray<{ id: string; points: ReadonlyArray<{ x: number; y: number }>; closed: boolean; type: string; z?: number }>,
  loopIds: ReadonlyArray<string>,
  floorZ: number,
): Set<string> {
  const open = new Set<string>()
  const zLoops = loops.filter(l => l.closed && l.points.length >= 3 && typeof l.z === 'number' && Number.isFinite(l.z))
  if (zLoops.length < 2 || loopIds.length === 0) return open
  const shape = (pts: ReadonlyArray<{ x: number; y: number }>) => {
    let a = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length]
      a += p.x * q.y - q.x * p.y
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y)
    }
    return { area: Math.abs(a / 2), minX, minY, maxX, maxY }
  }
  const SAME_MM = 0.01
  const shapes = new Map(zLoops.map(l => [l.id, shape(l.points)]))
  const sameOutline = (a: { area: number; minX: number; minY: number; maxX: number; maxY: number }, b: typeof a) =>
    Math.abs(a.minX - b.minX) <= SAME_MM && Math.abs(a.minY - b.minY) <= SAME_MM
    && Math.abs(a.maxX - b.maxX) <= SAME_MM && Math.abs(a.maxY - b.maxY) <= SAME_MM
    && Math.abs(a.area - b.area) <= SAME_MM * Math.max(1, (a.maxX - a.minX) + (a.maxY - a.minY))
  // A rim is an island only inside another picked boundary. A rim picked on its own
  // is the feature's boundary (a blind recess cleared to its floor), never dropped.
  const pickedBoxes = loops.filter(l => l.closed && l.points.length >= 3 && loopIds.includes(l.id))
    .map(l => ({ id: l.id, s: shapes.get(l.id) ?? shape(l.points) }))
  const enclosed = (id: string, s: { area: number; minX: number; minY: number; maxX: number; maxY: number }) =>
    pickedBoxes.some(o => o.id !== id && !sameOutline(s, o.s) && o.s.area > s.area
      && o.s.minX <= s.minX + SAME_MM && o.s.minY <= s.minY + SAME_MM && o.s.maxX >= s.maxX - SAME_MM && o.s.maxY >= s.maxY - SAME_MM)
  for (const rim of zLoops) {
    if (rim.type !== 'hole' || !loopIds.includes(rim.id)) continue
    const s = shapes.get(rim.id)!
    if (!enclosed(rim.id, s)) continue
    let below = -Infinity, above = false
    for (const other of zLoops) {
      if (other.id === rim.id || !sameOutline(s, shapes.get(other.id)!)) continue
      if (other.z! < rim.z! - 1e-6) below = Math.max(below, other.z!)
      else if (other.z! > rim.z! + 1e-6) above = true
    }
    if (!above && below > -Infinity && floorZ >= below - 1e-6) open.add(rim.id)
  }
  return open
}

/** Split the loop set into features. Only the loops the user picked (`loopIds`) are
 *  considered; an empty selection means all closed loops. Each contour/boundary is an
 *  independent feature, in source order, so an All Parts operation machines every
 *  disjoint part deterministically. Holes are assigned to the smallest containing
 *  boundary. The largest-loop fallback preserves legacy behavior for untyped or
 *  hole-only payloads. */
type FeatureOrigin = { x: number; y: number }
type LocalFeature = Feature & { origin: FeatureOrigin }
type ClassifiedLoop = {
  sourceIndex: number
  type: ACWorkerPayload['loops'][number]['type']
  loop: Loop
  localLoop: Loop
  localAbsArea: number
  origin: FeatureOrigin
}

function extractFeatures(
  loops: ACWorkerPayload['loops'],
  loopIds: string[],
  loopOrigins: ACWorkerPayload['loopOrigins'] = {},
): LocalFeature[] {
  const picked = loopIds.length > 0 ? loops.filter(l => loopIds.includes(l.id)) : loops
  const closed = picked
    .filter(l => l.closed && l.points.length >= 3)
    .map((l, sourceIndex): ClassifiedLoop => {
      const loop = l.points.map(p => ({ x: p.x, y: p.y })) as Loop
      const origin = loopOrigins[l.id] ?? { x: 0, y: 0 }
      // Classification is part of planning: even area ordering must not see the
      // world placement. Hole containment below uses each candidate boundary's
      // frame because the owning feature is not known until that predicate runs.
      const localLoop = toLocalLoop(loop, origin)
      return {
        sourceIndex,
        type: l.type,
        loop,
        localLoop,
        localAbsArea: Math.abs(signedArea(localLoop)),
        origin,
      }
    })
  if (closed.length === 0) return []

  const boundaries = closed.filter(l => l.type !== 'hole')
  if (boundaries.length === 0) {
    // Largest first: it is the outer, and a loop inside it is its hole.
    // WO-2859: a loop inside NO larger picked loop is a region of its own - an
    // STL's bores carry 'hole' winding, and two picked bores (on one plate, or
    // one on each copy) are two regions. This used to keep only the largest
    // and silently drop the rest.
    const byArea = closed
      .map((_, i) => i)
      .sort((a, b) => closed[b].localAbsArea - closed[a].localAbsArea || a - b)
    const outers: number[] = []
    const holesOf = new Map<number, ClassifiedLoop[]>()
    for (const i of byArea) {
      const candidate = closed[i]
      const owner = outers
        .filter(o => pointInPolygon(
          centroid(toLocalLoop(candidate.loop, closed[o].origin)),
          closed[o].localLoop,
        ) >= 0)
        .sort((a, b) => closed[a].localAbsArea - closed[b].localAbsArea)[0]
      if (owner === undefined) {
        outers.push(i)
        holesOf.set(i, [])
      } else {
        holesOf.get(owner)!.push(candidate)
      }
    }
    return outers.sort((a, b) => a - b).map(o => toLocalFeature(
      closed[o],
      holesOf.get(o)!.sort((a, b) => a.sourceIndex - b.sourceIndex).map(l => l.loop),
    ))
  }

  const holesByBoundary = new Map<number, Loop[]>()
  for (const hole of closed.filter(l => l.type === 'hole')) {
    const owner = boundaries
      .map(boundary => ({
        boundary,
        holeInFeatureFrame: toLocalLoop(hole.loop, boundary.origin),
      }))
      .filter(({ boundary, holeInFeatureFrame }) =>
        pointInPolygon(centroid(holeInFeatureFrame), boundary.localLoop) >= 0)
      .sort((a, b) =>
        a.boundary.localAbsArea - b.boundary.localAbsArea ||
        a.boundary.sourceIndex - b.boundary.sourceIndex)[0]?.boundary
    if (owner) {
      const ownedHoles = holesByBoundary.get(owner.sourceIndex) ?? []
      ownedHoles.push(hole.loop)
      holesByBoundary.set(owner.sourceIndex, ownedHoles)
    }
  }

  return boundaries.map(boundary => toLocalFeature(
    boundary,
    holesByBoundary.get(boundary.sourceIndex) ?? [],
  ))
}

/** One region to plan and the depth range it is cut over. `topZ` absent: the
 *  operation's own heights, exactly as without workholding. */
interface FeatureRun {
  feature: LocalFeature
  topZ?: number
  bottomZ?: number
  /** This run ends with the floor-finish replay. */
  floorFinish?: boolean
}

interface DepthSchedule {
  topZ: number
  roughBottomZ: number
  stepdown: number
  floorFinishDepth: number | undefined
  /** The highest Z the cutter reaches while cutting: the shallowest cut plus the flute length. */
  reachTopZ: number
}

/** WO-2787 fix round 7: THE WHOLE PROGRAM DECIDES THE CLOSE CALLS. processFeature prices
 *  each would-lift reposition as the motion emit writes for it, and charges a lift the WO-447
 *  gap-fill ride over wall a kept-down ride would have covered. That charge is the one part it
 *  cannot know when it decides: a later pass may cover the same wall anyway. Measured on
 *  gt_fix8 (floor replay, finishing feed 200): the wall arc was credited 29 mm of wall, a later
 *  pass covered 9.3 mm of it in the lifted program, and the lifted program ran 1038.8 ms
 *  faster. So where a decision rests on that charge -- an alternative would win without it --
 *  the feature is planned again with that alternative forced, both programs are emitted and
 *  timed with the op card's estimate, and the faster one is kept. Every other decision is
 *  final as made, and a feature with none plans once. The fail-loud lines, operator notices
 *  and run counters reported are those of the program kept. */
/** Each connection is priced and proved once at its pass boundary. Keep those
 * choices instead of re-planning the whole operation through a second model. */
function processLinkedFeature(
  feature: Feature, procParams: ProcessParams, model: RepositionTimeModel,
  notify: ((message: string) => void) | undefined, onPassProgress: ((frac: number) => void) | undefined,
): FeatureResult {
  const decisions: RepositionChoiceTrace[] = [], warnings: unknown[][] = [], notices: string[] = []
  const warn = console.warn
  console.warn = (...args: unknown[]) => warnings.push(args)
  try {
    return withOperatorNotices(message => notices.push(message), () => processFeature(feature,
      { ...procParams, repositionTime: { ...model, onChoice: choice => decisions.push(choice) } }, onPassProgress))
  } finally {
    console.warn = warn
    for (const args of warnings) console.warn(...args)
    for (const message of notices) notify?.(message)
    reportRepositionChoices(decisions)
  }
}

/** The depth levels emitFeature cuts: topZ down to the rough bottom in stepdown bites,
 *  then the floor-finish depth when it lies below that. */
function scheduledDepths(schedule: DepthSchedule): { depths: number[]; floorAppended: boolean } {
  const stepdown = Math.max(schedule.stepdown, AP.sampling.minStepdownMm)
  const depths: number[] = []
  let z = schedule.topZ
  let guard = 0
  while (z > schedule.roughBottomZ + 1e-6 && guard++ < AP.sampling.maxDepthLevels) {
    z = Math.max(z - stepdown, schedule.roughBottomZ)
    depths.push(z)
  }
  const floor = schedule.floorFinishDepth
  const floorAppended = floor !== undefined && depths.length > 0 && floor < schedule.roughBottomZ - 1e-6
  if (floorAppended) depths.push(floor)
  return { depths, floorAppended }
}

/**
 * WO-1579. Where workholding reaches into the Z range the cutter sweeps, its footprint -
 * grown by the Shank clearance - is taken out of each feature like an island, so the
 * clearing routes around a clamp and clears everything else; a strap across a region
 * splits it into features of its own. No workholding in reach returns the features
 * untouched, one run each over the operation's own heights. The worker's reach trim
 * still runs on the moves.
 *
 * WO-1623. The footprint is taken out only at the depths that reach it (WO-1618's
 * workholdingDepthBands): each feature is cut in bands, each planned on its own region
 * over its own depth range, so a vise under a through region leaves the region cleared
 * in full down to just above the vise top.
 */
async function featureRunsAroundWorkholding(
  features: LocalFeature[],
  payload: ACWorkerPayload,
  schedule: DepthSchedule,
  notify: ((message: string) => void) | undefined,
): Promise<{ runs: FeatureRun[]; allRegionsIncluded: boolean }> {
  const untouched = () => ({ runs: features.map(feature => ({ feature })), allRegionsIncluded: true })
  const reach = payload as ACWorkerPayload & ToolReachInputs
  if (!reach.workholding || reach.workholding.length === 0) return untouched()
  const { depths, floorAppended } = scheduledDepths(schedule)
  if (depths.length === 0) return untouched()
  await ensureClipperReady()
  const allowanceMm = clearanceAllowanceMmOf(reach)
  const depthBands = workholdingDepthBands({
    meshes: reach.workholding, depths, topZ: schedule.reachTopZ, allowanceMm,
  })
  if (depthBands.every(band => band.keepOuts.length === 0)) return untouched()

  const runs: FeatureRun[] = []
  let allRegionsIncluded = true
  for (const feature of features) {
    const bands: { depths: number[]; pieces: LocalFeature[]; removedAreaMm2: number; addedFloorZ?: number }[] = []
    for (const depthBand of depthBands) {
      const reduced = featureAroundKeepOuts(feature, depthBand.keepOuts)
      const removedAreaMm2 = reduced?.removedAreaMm2 ?? 0
      if (removedAreaMm2 > 0) allRegionsIncluded = false
      const above = bands[bands.length - 1]
      // A floor added for a footprint that takes nothing more out of THIS feature is dropped.
      if (above && Math.abs(above.removedAreaMm2 - removedAreaMm2) <= 1e-3) {
        if (above.addedFloorZ !== undefined) above.depths.pop()
        above.depths.push(...depthBand.depths)
        above.addedFloorZ = depthBand.addedFloorZ
        continue
      }
      bands.push({
        depths: [...depthBand.depths],
        pieces: reduced ? reduced.pieces : [feature],
        removedAreaMm2,
        addedFloorZ: depthBand.addedFloorZ,
      })
    }
    const last = bands[bands.length - 1]
    if (last.addedFloorZ !== undefined) {
      last.depths.pop()
      delete last.addedFloorZ
    }

    let bandTopZ = schedule.topZ
    for (let bi = 0; bi < bands.length; bi++) {
      const band = bands[bi]
      const bandBottomZ = band.depths[band.depths.length - 1]
      const above = bi > 0 ? bands[bi - 1] : undefined
      if (above?.addedFloorZ !== undefined) {
        notify?.(
          `Adaptive Clearing: over the workholding the cut stops ${allowanceMm} mm above its top, so the last ` +
          `${formatMm(above.addedFloorZ - bandBottomZ)} mm of the depth was not cut there; ` +
          'everything above it is cleared.',
        )
      }
      // The footprint only grows with depth, so every band below this one is under it too.
      if (band.pieces.length === 0) {
        if (above) break
        notify?.(workholdingIslandNotice('Adaptive Clearing', band.removedAreaMm2, allowanceMm))
        notify?.('Adaptive Clearing: the whole region sits under the workholding, so there was nothing to cut.')
        break
      }
      if (band.removedAreaMm2 > 0) {
        notify?.(workholdingIslandNotice('Adaptive Clearing', band.removedAreaMm2, allowanceMm))
      }
      let bottomZ = bandBottomZ
      let floorFinish = false
      if (bi === bands.length - 1 && schedule.floorFinishDepth !== undefined) {
        // The floor-finish replay belongs to the last band; with no rough depth of its own
        // left, the band cuts to the floor as a plain level.
        const rough = floorAppended ? band.depths.slice(0, -1) : band.depths
        if (rough.length > 0) {
          bottomZ = rough[rough.length - 1]
          floorFinish = true
        }
      }
      for (const piece of band.pieces) runs.push({ feature: piece, topZ: bandTopZ, bottomZ, floorFinish })
      bandTopZ = bandBottomZ
    }
  }
  return { runs, allRegionsIncluded }
}

/** The feature less the keep-outs, split into pieces; null when no keep-out touches it. */
function featureAroundKeepOuts(
  feature: LocalFeature,
  keepOuts: readonly Loop[],
): { pieces: LocalFeature[]; removedAreaMm2: number } | null {
  if (keepOuts.length === 0) return null
  const { origin } = feature
  const boundary = signedArea(feature.boundary) > 0 ? feature.boundary : [...feature.boundary].reverse()
  const holes = (feature.holes ?? []).map(hole => (signedArea(hole) > 0 ? [...hole].reverse() : hole))
  const reduced = reduceRegionAroundKeepOuts(
    [boundary, ...holes],
    keepOuts.map(loop => toLocalLoop(loop, origin)),
  )
  if (!reduced) return null
  const outers = reduced.loops.filter(loop => signedArea(loop) > 0)
    .sort((a, b) => signedArea(a) - signedArea(b))
  const pieces = outers.map(loop => ({ boundary: loop, holes: [] as Loop[], origin }))
  for (const hole of reduced.loops.filter(loop => signedArea(loop) <= 0)) {
    // Smallest containing outer first (outers are sorted by area).
    const owner = pieces.find(piece => pointInPolygon(hole[0], piece.boundary) >= 0)
    owner?.holes.push(hole)
  }
  return { pieces, removedAreaMm2: reduced.removedAreaMm2 }
}

function formatMm(mm: number): string {
  return String(Number(mm.toFixed(2)))
}

function toLocalLoop(loop: Loop, origin: FeatureOrigin): Loop {
  if (origin.x === 0 && origin.y === 0) return loop
  return loop.map(point => ({
    x: point.x - origin.x,
    y: point.y - origin.y,
  }))
}

function toLocalFeature(boundary: ClassifiedLoop, holes: Loop[]): LocalFeature {
  const { localLoop, origin } = boundary
  return {
    boundary: localLoop,
    holes: holes.map(loop => toLocalLoop(loop, origin)),
    origin,
  }
}

function positiveOr(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && (value as number) > 0 ? (value as number) : fallback
}
