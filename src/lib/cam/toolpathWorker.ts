// P1-42: FIRST import, so every engine module below evaluates with the same Math on every engine.
import '../math/installDeterministicMath'
import { enforceOperationTravel } from './minimumTravelZ'
import { proveProfileLinks } from './profileLinking'
import { resolveHeights } from './heights'
// Web Worker — toolpath computation.
// Runs on a separate thread so the UI never freezes during computation.
// Vite builds this as a module worker via:
//   new Worker(new URL('./toolpathWorker.ts', import.meta.url), { type: 'module' })

import { frameRef, sameFrame } from '../geometry/coordinateFrames'
import { createFacePlanner, type FacePilotEnvelope } from '../../kernel/planners/face'
import { createEngineRouter } from '../../kernel/planning'
import { ADAPTIVE_OPERATION_RECORDS, adaptiveShadowRecord, createAdaptivePlanner,
  type AdaptiveKernelPlan, type AdaptivePilotEnvelope, type AdaptiveShadowRecord } from '../../kernel/ops/adaptive'
import { createGeometryService, faceAdapter } from '../../kernel/geometry'
import * as faceClipper from './face2d/clipperOffset'
import { pointInPolygon } from './geometry'
import { createToolModel } from '../../kernel/tools/model'
import { TOOL_TYPE_META } from '../tool/toolMeta'
import { buildToolProfile } from '../tool/toolProfile'
import { buildContourToolpath, contourRestAirSpans } from './contour2d'
import { buildPocketToolpath, pocketCutRegions, pocketFitPreservesAllowance } from './pocket2d'
import { proveFinalProfileDeparture, terminalProfileCuts } from './profileEntry'
import { buildDrillToolpath }    from './drill2d'
import { buildBoreToolpath }     from './bore2d'
import { buildChamferToolpath }  from './chamfer2d'
import { buildFaceToolpath }     from './face2d'
import { buildEngraveToolpath }  from './engrave2d'
import { buildVCarveToolpath, ensureVCarveClipperReady } from './vcarve2d'
import { buildThreadMillToolpath } from './threadmill2d'
import { buildPatternToolpath }  from './pattern2d'
import { ensureClipperReady }    from './face2d/clipperOffset'
import {
  checkHolderClearanceForToolpath,
  operationLabelForRequestType,
  trimToolpathToToolReach,
  wantsToolReachTrim,
  type OperationReachShortfall,
  type ToolReachInputs,
} from './holderClearanceGate'
import { DEFAULT_CLEARANCE_ALLOWANCE_MM } from './holderClearanceGate'
import type { ReachStop } from './holderClearance'
import { chamferTipOffsetTarget, resolveChamferTipOffset, type ChamferTipOffsetReport, type TipOffsetBlock } from './chamferTipOffset'
import { reachShortfallInWcs } from './reachShortfallFrame'
import type { ToolpathWorkerRequestType } from './operationManifest'
import type { ACWorkerPayload, ChamferWorkerPayload, ContourWorkerPayload, FaceWorkerPayload, PocketWorkerPayload, WorkerRequestMsg, WorkerResponseMsg } from './types'
import type { ToolpathMove } from '../../types'
import { resolveFeedrates } from './feedrates'
import { scaleFeedsToLoad } from '../../kernel/estimators/loadFeed'
import type { OperationCornerLoad } from '../../types'
import { chamferTipConsoleLine, chamferTipIntoStock, type ChamferTipIntoStock } from './chamferTipStock'
import { chamferTargetLoops } from './chamferSide'
import { LOAD_FEED_REQUESTS, loadFeedProbe, chipProbeOnLoadProbe } from './loadFeedProbe'
import { guardAdaptiveCornerLoad, stockAtFrom } from './adaptiveLoadGuard'
import { raiseFeedsToChip } from '../../kernel/estimators/chipFeed'
import { fitPlanarFeedRuns } from '../../cam3d/rough/smoothPath'

/** Progress reporter threaded into every builder (fraction 0..1 + phase). */
type ProgressReporter = (fraction: number, phase?: string) => void
/** Operator notice sink — what the generator substituted, fell back to or left out. */
type NoticeSink = (message: string) => void

/**
 * WO-1819. The worker's dispatch, as ONE table instead of the eleven-arm
 * if/else chain it replaces. Keyed by ToolpathWorkerRequestType, which is
 * derived from the WorkerRequestMsg union in types.ts, so adding a COMPUTE_*
 * request without an arm here is a COMPILE ERROR (`npm run build`) - the same
 * narrow exhaustiveness pattern the operation manifest uses against
 * OperationType. Each arm is its old branch verbatim, prerequisite warm-up
 * (clipper) included and in the same order, so no computation changes.
 *
 * The builders stay HERE rather than in operationManifest.ts on purpose: the
 * store imports the manifest, and naming these engines there would statically
 * pull every CAM builder into the main bundle.
 */
const TOOLPATH_BUILDERS = {
  COMPUTE_CONTOUR: async (payload, onProgress, notify) => {
    // Contour roughing/finish offsets use clipper2 (robust self-overlap trim on
    // square/collinear corners that the miter offset leaves untrimmed); load it
    // once before computing. Cheap after the first call. buildContourToolpath
    // stays synchronous (offsetLoop is sync once clipper is ready).
    await ensureClipperReady()
    return buildContourToolpath(payload, onProgress, notify, true)
  },
  COMPUTE_POCKET: async (payload, onProgress, notify, deferDeparture?: (finish: (kept: ToolpathMove[]) => ToolpathMove[]) => void) => {
    await ensureClipperReady()
    return buildPocketToolpath(payload, onProgress, notify, deferDeparture)
  },
  COMPUTE_DRILL: (payload, onProgress) => buildDrillToolpath(payload, onProgress),
  COMPUTE_BORE: (payload, onProgress, notify) => buildBoreToolpath(payload, onProgress, notify),
  COMPUTE_CHAMFER: (payload, onProgress, notify) => buildChamferToolpath(payload, onProgress, notify, undefined, true),
  COMPUTE_FACE: async (payload, onProgress, notify) => {
    // Face ring patterns (offset/spiral) use clipper2 for robust inward
    // offsetting; load it once before computing. Cheap after the first call.
    await ensureClipperReady()
    return buildFaceToolpath(payload, onProgress, notify)
  },
  // Engrave/Trace offsets use the pure geometry helpers — no clipper needed.
  COMPUTE_ENGRAVE: (payload, onProgress, notify) => buildEngraveToolpath(payload, onProgress, undefined, notify),
  COMPUTE_VCARVE: async (payload, onProgress) => {
    // V-carve welds and offsets regions with its own clipper wrapper; the
    // flat-clearing role hands the floor to the pocket engine (face2d clipper).
    await ensureVCarveClipperReady()
    await ensureClipperReady()
    return buildVCarveToolpath(payload, onProgress)
  },
  // Thread milling: pure helix + lead arcs, no clipper. Builder fails loud
  // (ADR-0003) on orphaned holes / out-of-scope params / tool-too-big.
  COMPUTE_THREAD_MILL: (payload, onProgress, notify) => buildThreadMillToolpath(payload, onProgress, notify),
  COMPUTE_ADAPTIVE_CLEARING: async (payload, onProgress, notify) => {
    // FreeCAD-port engine (Phase 6). Async: the engine inits clipper2-wasm on first
    // use. Replaces the old planner under ./adaptiveClearing2d (retired, left unwired).
    const { buildAdaptiveClearingToolpath } = await import('./adaptiveClearing2d/engine')
    return buildAdaptiveClearingToolpath(payload, onProgress, notify)
  },
  // WO-3001: scripted pattern (pattern2d, WO-2982). The region is the selected
  // closed loops (all closed loops when none is named); open loops never bound
  // it. Each builder note is an operator notice: what was made, and anything it
  // did as written (Rule 11).
  COMPUTE_PATTERN: (payload, _onProgress, notify) => {
    const selected = payload.params.loopIds.length > 0
      ? payload.loops.filter(loop => payload.params.loopIds.includes(loop.id))
      : payload.loops
    // One depth authority: the resolved Bottom Height is the depth that is cut.
    // A constant script depth is replaced by Top - Bottom (in the script's own
    // units); a depth expression keeps its shape and never goes below Bottom.
    const { topHeight, bottomHeight } = payload.heights
    const raw = payload.params.spec
    const constantDepth = typeof raw === 'object' && raw !== null && typeof (raw as { depth?: unknown }).depth === 'number'
    const unitMm = (raw as { units?: unknown } | null)?.units === 'in' ? 25.4 : 1
    const spec = constantDepth ? { ...(raw as object), depth: (topHeight - bottomHeight) / unitMm } : raw
    const result = buildPatternToolpath({
      ...payload,
      spec,
      tool: payload.tool,
      heights: payload.heights,
      wcsOrigin: payload.wcsOrigin,
      ...(payload.feedrateOverride ? { feedrateOverride: payload.feedrateOverride } : {}),
      region: selected.filter(loop => loop.closed).map(loop => loop.points.map(p => ({ x: p.x, y: p.y }))),
      ...(payload.spindleRpm !== undefined ? { spindleRpm: payload.spindleRpm } : {}),
      ...(payload.machine ? { machine: payload.machine } : {}),
    })
    for (const note of result.notes) notify(note)
    if (constantDepth) return result.moves
    const floorZ = payload.wcsOrigin.z + bottomHeight
    return result.moves.map(m => m.type === 'feed' && m.z < floorZ ? { ...m, z: floorZ } : m)
  },
} satisfies {
  [T in ToolpathWorkerRequestType]: (
    payload: Extract<WorkerRequestMsg, { type: T }>['payload'],
    onProgress: ProgressReporter,
    notify: NoticeSink,
  ) => ToolpathMove[] | Promise<ToolpathMove[]>
}

/**
 * WO-1540. TOOLPATH_COMPLETE as this worker posts it: beside the moves, the
 * operator notices - short plain sentences saying what the generator did instead
 * of what was asked (substituted, fell back, left out, stopped early). Absent
 * when there is nothing to say. The store writes them to the app console.
 * WO-1683: `reachShortfall` rides the same way - the fact the reach trim stopped
 * this operation short, for the store to carry onto the operation itself.
 */
export type ToolpathCompleteWithNotices =
  Extract<WorkerResponseMsg, { type: 'TOOLPATH_COMPLETE' }> &
  { notices?: string[]; reachShortfall?: OperationReachShortfall; cornerLoad?: OperationCornerLoad;
    tipIntoStock?: ChamferTipIntoStock
    faceShadow?: { moves: ToolpathMove[]; computeTimeMs: number }
    adaptiveShadow?: AdaptiveShadowRecord
    /** P7: the tip offset a pointed-bit Chamfer was built with, and why it is lower than asked. */
    chamferTipOffset?: ChamferTipOffsetReport }

console.log('[toolpathWorker] module loaded')

/** F2-2D: the 2D operations whose cutting runs the shared planar fit turns into lines and XY arcs. 2D Adaptive is not
 *  here yet: its generate time and posted lines are measured first (BETA-PLAN board #9/#14). */
const PLANAR_FIT_REQUESTS: ReadonlySet<string> = new Set(['COMPUTE_POCKET', 'COMPUTE_CONTOUR', 'COMPUTE_FACE'])
/** P1-126: how far below its top face a Chamfer cuts (the width plus the tip offset,
 *  as chamfer2d drops it): the cutter's width at the face from there is its own band. */
/** P7: the deepest tip offset that keeps the tip the Shank clearance above the stock's bottom
 *  (the table or spoilboard under it); Infinity when no stock is known. */
function chamferTipCeilingMm(payload: ChamferWorkerPayload): number {
  const remaining = (payload as { remainingStock?: import('./stockState').StockState }).remainingStock
  const bottom = remaining && Number.isFinite(remaining.bottomZ) ? remaining.bottomZ : payload.stockBlock?.min.z
  if (bottom === undefined || !Number.isFinite(bottom)) return Number.POSITIVE_INFINITY
  const asked = (payload as ToolReachInputs).clearanceAllowanceMm
  const allowance = asked !== undefined && Number.isFinite(asked) && asked >= 0 ? asked : DEFAULT_CLEARANCE_ALLOWANCE_MM
  const { topZ } = resolveHeights(payload.heights, payload.wcsOrigin)
  return topZ - Math.max(0, payload.params.chamferWidth) - bottom - allowance
}
function chamferBandDepthMm(params: { chamferWidth?: number; tipOffset?: number }): number {
  const part = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)
  return part(params.chamferWidth) + part(params.tipOffset)
}


self.onmessage = async (event: MessageEvent<WorkerRequestMsg & { facePilot?: FacePilotEnvelope; adaptivePilot?: AdaptivePilotEnvelope }>) => {
  const msg = event.data
  const t0  = performance.now()

  // NEST runs on the SAME transport but produces placements, not moves, and keys
  // its response by nestId. Handle it FIRST so the rest of the body narrows to the
  // toolpath request types (whose payloads carry opId for onProgress below).
  if (msg.type === 'COMPUTE_NEST') {
    try {
      const { runNest } = await import('./nesting')
      const res = await runNest({
        parts: msg.payload.parts,
        sheet: msg.payload.sheet,
        style: msg.payload.style,
        spacing: msg.payload.spacing,
        solver: msg.payload.solver,
        seed: msg.payload.seed,
        rotationCount: msg.payload.rotationCount,
        timeBudgetMs: msg.payload.timeBudgetMs,
        curveTolerance: msg.payload.curveTolerance,
      })
      const done: WorkerResponseMsg = {
        type: 'NEST_COMPLETE',
        nestId: msg.payload.nestId,
        placements: res.placements,
        unplaced: res.unplaced,
        utilization: res.utilization,
        sheetUsed: res.sheetUsed,
        computeTimeMs: Math.round(performance.now() - t0),
      }
      self.postMessage(done)
    } catch (err) {
      console.error('[toolpathWorker] nest error:', err)
      const fail: WorkerResponseMsg = {
        type: 'NEST_ERROR',
        nestId: msg.payload.nestId,
        message: err instanceof Error ? err.message : String(err),
      }
      self.postMessage(fail)
    }
    return
  }

  // Progress callback threaded into each builder. Builders are synchronous, but
  // self.postMessage mid-run still reaches the main thread. Throttle to >=1%
  // advance or a phase change so a fine-grained builder cannot flood the main
  // thread with re-renders.
  let lastPosted = -1
  let lastPhase: string | undefined
  const onProgress = (fraction: number, phase?: string) => {
    const clamped = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction
    if (clamped - lastPosted < 0.01 && phase === lastPhase && clamped < 1) return
    lastPosted = clamped
    lastPhase  = phase
    const progressMsg: WorkerResponseMsg = {
      type: 'TOOLPATH_PROGRESS',
      opId: msg.payload.opId,
      progress: clamped,
      phase,
    }
    self.postMessage(progressMsg)
  }

  try {
    // WO-1819: ONE lookup over TOOLPATH_BUILDERS, replacing the eleven-arm
    // if/else chain. A request type with no arm still fails loud with the same
    // message it always did — a table miss is the only way to reach it now.
    if (!Object.prototype.hasOwnProperty.call(TOOLPATH_BUILDERS, msg.type)) {
      throw new Error(`Unknown worker message type: ${(msg as { type: string }).type}`)
    }
    // The table's key already picked the arm that matches this payload; the
    // checker cannot follow that across a union index, so the payload is handed
    // over untyped here and typed exactly inside each arm above.
    const build = TOOLPATH_BUILDERS[msg.type] as
      (p: unknown, onProgress: ProgressReporter, notify: NoticeSink, deferDeparture?: (finish: (kept: ToolpathMove[]) => ToolpathMove[]) => void) => ToolpathMove[] | Promise<ToolpathMove[]>
    /** Build one request and trim it to what the tool assembly reaches (WO-276/WO-1565). */
    const buildAndTrim = async (payload: typeof msg.payload, notify: (message: string) => void) => {
      const travelFamily = msg.type === 'COMPUTE_DRILL' ? 'drill' : msg.type === 'COMPUTE_BORE' ? 'bore' : msg.type === 'COMPUTE_POCKET' ? 'pocket_2d' : msg.type === 'COMPUTE_FACE' ? 'face' : msg.type === 'COMPUTE_ENGRAVE' ? 'engrave' : msg.type === 'COMPUTE_VCARVE' ? 'vcarve' : msg.type === 'COMPUTE_PATTERN' ? 'pattern' : undefined
      // F2-2D (TOOLPATH-CORE seam 4 Fit): the 2D operations' one fit, first, on the strategy's own moves, so every
      // guard below (travel floor, tool reach, workholding, link proof, load feed) judges the lines and arcs that post.
      let finishPocket: ((kept: ToolpathMove[]) => ToolpathMove[]) | undefined
      const built = await build(payload, onProgress, notify, finish => { finishPocket = finish })
      const pocketFit = msg.type === 'COMPUTE_POCKET' ? pocketFitPreservesAllowance(payload as PocketWorkerPayload) : undefined
      const fitted = PLANAR_FIT_REQUESTS.has(msg.type)
        ? fitPlanarFeedRuns(built, (payload as { tolerance?: number }).tolerance, pocketFit)
        : built
      const finalWallWitness = finishPocket ? terminalProfileCuts(fitted) : ''
      let moves = enforceOperationTravel(fitted, payload.heights, payload.wcsOrigin.z, 0, undefined, travelFamily, { stockBlock: payload.stockBlock, remainingStock: (payload as { remainingStock?: import('./stockState').StockState }).remainingStock, toolRadius: payload.tool.diameter / 2 })

      // WO-276 holder/shank crash guard. ONE call, on the single path every
      // strategy's response leaves through, so a strategy added tomorrow is
      // guarded the day it is added — the opposite of assertToolFluteReach's six
      // per-strategy call sites. A collision is a refusal (ADR-0003): the moves
      // are physically unrunnable, so they never reach the operation.
      //
      // WO-1565: a request that carries the PART is instead trimmed to what the
      // tool assembly reaches - the neck, shank and holder kept clear of the part
      // and the remaining stock, the cut stopped short where they would rub, and
      // the console told what was left uncut. Nothing is refused on that path.
      //
      // WO-1571: the store puts the clearance on every request (and the part when
      // the operation computes from a model body), so every operation in the app
      // is trimmed; a job with no part is trimmed against the stock. Only a
      // request carrying neither - a hand-built payload - still takes the refusal.
      //
      // WO-1575: a request carrying workholding is trimmed too - the jaws and clamps
      // are a third obstacle nothing of the tool, cutter included, comes near.
      const reachInputs = payload as ToolReachInputs
      let reachShortfall: OperationReachShortfall | undefined
      let stops: readonly ReachStop[] = []
      if (wantsToolReachTrim(reachInputs)) {
        const reach = trimToolpathToToolReach({
          operation: operationLabelForRequestType(msg.type),
          linking:payload.linking,
          moves,
          tool: payload.tool,
          plungeRate: resolveFeedrates(payload.tool, payload.feedrateOverride).plungeRate,
          holder: payload.holder,
          stockBlock: payload.stockBlock,
          clearancePart: reachInputs.clearancePart,
          remainingStock: reachInputs.remainingStock,
          noEarlierOperations: reachInputs.noEarlierOperations,
          clearanceAllowanceMm: reachInputs.clearanceAllowanceMm,
          workholding: reachInputs.workholding,
          wcsLabel: reachInputs.wcsLabel,
          // P1-126: a Chamfer's cutter keeps off what stands above its top face.
          ...(msg.type === 'COMPUTE_CHAMFER' ? {
            cutterStockAboveZ: resolveHeights(payload.heights, payload.wcsOrigin).topZ,
            cutterStockBandDepthMm: chamferBandDepthMm((payload as ChamferWorkerPayload).params),
            // LATER-78: what the earlier Pockets cleared is waste over their floors, not a wall.
            cutterStockCutRegions: pocketCutRegions(reachInputs.earlierPockets),
          } : {}),
        })
        moves = [...reach.moves]
        stops = reach.stops
        // C-08: said in the operation's WCS, the frame its Heights are typed in
        reachShortfall = reach.shortfall && reachShortfallInWcs(reach.shortfall, payload.wcsOrigin.z)
        for (const notice of reach.notices) notify(notice)
        for (const limit of reach.uncheckedLimits) console.warn(`[toolpathWorker] ${limit}`)
      } else {
        const clearance = checkHolderClearanceForToolpath({
          operation: operationLabelForRequestType(msg.type),
          moves,
          tool: payload.tool,
          holder: payload.holder,
          stockBlock: payload.stockBlock,
        })
        if (clearance.status === 'collision') throw new Error(clearance.message)
        if (clearance.status === 'not-checked') console.warn(`[toolpathWorker] ${clearance.message}`)
      }

      return { payload, built, moves, reachInputs, reachShortfall, stops, finishPocket, finalWallWitness }
    }
    const compute = async (requested: typeof msg.payload): Promise<ToolpathCompleteWithNotices> => {
      const notices: string[] = []
      const notify = (message: string) => { notices.push(message) }
      const started = performance.now()
      // P7: a Chamfer with a pointed bit picks (or checks) its tip offset over whole builds and
      // trims; the one it keeps is published, its notices replayed, nothing built twice.
      let chamferTip: ChamferTipOffsetReport | undefined
      let stage: Awaited<ReturnType<typeof buildAndTrim>>
      const tipTarget = msg.type === 'COMPUTE_CHAMFER'
        ? chamferTipOffsetTarget((requested as ChamferWorkerPayload).tool, (requested as ChamferWorkerPayload).params.chamferWidth) : null
      if (msg.type === 'COMPUTE_CHAMFER' && tipTarget !== null) {
        const chamfer = requested as ChamferWorkerPayload
        const picked = await resolveChamferTipOffset({
          mode: chamfer.params.tipOffsetAuto === true ? 'auto' : 'typed',
          typedMm: chamfer.params.tipOffset,
          targetMm: tipTarget,
          ceilingMm: chamferTipCeilingMm(chamfer),
          trial: async tipOffset => {
            const own: string[] = []
            const result = await buildAndTrim({ ...chamfer, params: { ...chamfer.params, tipOffset } } as typeof msg.payload, m => { own.push(m) })
            return {
              uncutMm: result.stops.reduce((sum, stop) => sum + (Number.isFinite(stop.uncutMm) ? stop.uncutMm : 0), 0),
              // Stock met by the shank or holder stands above the tip: a wall beside the edge.
              met: new Set(result.stops.map(stop => stop.blocker.side ?? (stop.blocker.obstacle === 'stock' ? 'wall' : stop.blocker.obstacle)) as TipOffsetBlock[]),
              result: { result, own },
            }
          },
        })
        stage = picked.trial.result.result
        for (const notice of picked.trial.result.own) notify(notice)
        chamferTip = picked.report
      } else {
        stage = await buildAndTrim(requested, notify)
      }
      const { payload, built, reachInputs, reachShortfall, finishPocket, finalWallWitness } = stage
      let { moves } = stage
      const travelFamily = msg.type === 'COMPUTE_DRILL' ? 'drill' : msg.type === 'COMPUTE_BORE' ? 'bore' : msg.type === 'COMPUTE_POCKET' ? 'pocket_2d' : msg.type === 'COMPUTE_FACE' ? 'face' : msg.type === 'COMPUTE_ENGRAVE' ? 'engrave' : msg.type === 'COMPUTE_VCARVE' ? 'vcarve' : msg.type === 'COMPUTE_PATTERN' ? 'pattern' : undefined
      // The arcs the strategy drew itself keep one feed in the load-feed pass; only the fit's arcs split by rung.
      const arcKey = (m: ToolpathMove) => `${m.type},${m.x},${m.y},${m.z},${m.cx},${m.cy}`
      const drawnArcs = new Set(built.filter(m => m.type === 'arc_cw' || m.type === 'arc_ccw').map(arcKey))
      // Reach trimming may introduce replacement traverses; retain the authored floor.
      moves = enforceOperationTravel(moves, payload.heights, payload.wcsOrigin.z, 0, undefined, travelFamily)
      // Replay only the cuts the existing reach guard actually kept. Link proof
      // is last: no later trim may turn a new travel proposal into a plunge.
      if (msg.type === 'COMPUTE_CONTOUR' || msg.type === 'COMPUTE_CHAMFER') {
        const profile = payload as ContourWorkerPayload | ChamferWorkerPayload
        moves = proveProfileLinks(moves, profile, resolveHeights(profile.heights, profile.wcsOrigin), {afterReach:true})
        if (msg.type === 'COMPUTE_CONTOUR') moves = contourRestAirSpans(moves, profile as ContourWorkerPayload, notify)
      }
      const retainedWall = !!finalWallWitness && terminalProfileCuts(moves) === finalWallWitness
      if (msg.type === 'COMPUTE_CONTOUR') {
        const profile = payload as PocketWorkerPayload | ContourWorkerPayload
        const contour = profile as ContourWorkerPayload
        const approvedRoute = contour.params.entryPolicy === 'clear_space' &&
          contour.params.pathType !== 'open' && contour.linking.entryType !== 'ramp_linear'
        const expected = approvedRoute && !!profile.entryEvidence && built.some(m => m.role === 'lead_out' && (m.type === 'arc_cw' || m.type === 'arc_ccw'))
        proveFinalProfileDeparture(moves, profile, expected)
      }
      // P1-129 (owner 11-25): a Chamfer whose tip runs into material no earlier operation removed is
      // said, never changed - a reading of the final moves, beside them on the response.
      let tipIntoStock: ChamferTipIntoStock | undefined
      if (msg.type === 'COMPUTE_CHAMFER') {
        const chamfer = payload as ChamferWorkerPayload
        const loops = chamferTargetLoops(chamfer.loops, chamfer.params.loopIds)
        try {
          tipIntoStock = chamferTipIntoStock({ moves, loops, remainingStock: reachInputs.remainingStock,
            stockBlock: payload.stockBlock, noEarlierOperations: reachInputs.noEarlierOperations })
        } catch (err) {
          // a reading that fails is never why a Chamfer fails
          console.warn('[toolpathWorker] chamfer tip reading skipped', err)
        }
        if (tipIntoStock) notify(chamferTipConsoleLine(tipIntoStock, loops))
      }
      // P1-T2 (spec T2, Architect 11-12): one shared load-feed pass on the final moves. Feeds
      // only: a cut wider than the stepover posts a lower feed, never below half the cutting feed.
      let cornerLoad: OperationCornerLoad | undefined
      if (LOAD_FEED_REQUESTS.has(msg.type) && payload.tool.type === 'flat_end_mill' && payload.passes.stepover > 0) {
        const probe = loadFeedProbe(payload.tool.diameter, reachInputs.remainingStock, payload.stockBlock)
        if (probe) {
          const scaled = scaleFeedsToLoad(moves, probe, {
            normalWidthMm: payload.passes.stepover,
            cutFeedMmMin: resolveFeedrates(payload.tool, payload.feedrateOverride).feedRate,
            toolDiameterMm: payload.tool.diameter, sampleMm: probe.sampleMm,
            fitted: PLANAR_FIT_REQUESTS.has(msg.type), drawnArc: m => drawnArcs.has(arcKey(m)),
          })
          moves = scaled.moves
          // Owner 11-13 (c): a Pocket reports its widest cut over the stepover (before the feed
          // slows for it) and the load left after; the card offers Adaptive, never switches.
          if (msg.type === 'COMPUTE_POCKET') cornerLoad = { maxRatio: scaled.stats.maxRatioAfter, maxWidthRatio: scaled.stats.maxWidthRatio }
        }
        // Spec FD9/FD10 (DRAFT, owner Q3): a cut thinner than half the tool takes a thinner chip than
        // the feed per tooth; its feed rises toward it (never a move the load pass lowered).
        const fresh = loadFeedProbe(payload.tool.diameter, reachInputs.remainingStock, payload.stockBlock)
        if (fresh) moves = raiseFeedsToChip(moves, chipProbeOnLoadProbe(fresh, payload.tool.diameter), {
          cutFeedMmMin: resolveFeedrates(payload.tool, payload.feedrateOverride).feedRate, rpm: 1, flutes: 1, arcStepMm: fresh.sampleMm,
          maxFeedMmMin: (payload as { machineFeedCeilingMmMin?: number }).machineFeedCeilingMmMin,
          maxZFeedMmMin: (payload as { machineZFeedCeilingMmMin?: number }).machineZFeedCeilingMmMin,
        }).moves
      }
      // Beta safety (11-27): 2D Adaptive's sharp inside corners take about twice the normal chip over
      // their last half millimetre, which the pass above reads low; this pass measures what each step
      // really removes and slows those spans. Feeds only, never faster; under half feed only over
      // a corner span of at most 2 mm (the Owner 11-13 tip rule).
      if (msg.type === 'COMPUTE_ADAPTIVE_CLEARING' && payload.tool.type === 'flat_end_mill' && payload.passes.stepover > 0) {
        moves = guardAdaptiveCornerLoad(moves, {
          normalWidthMm: payload.passes.stepover,
          cutFeedMmMin: resolveFeedrates(payload.tool, payload.feedrateOverride).feedRate,
          toolDiameterMm: payload.tool.diameter,
          stockAt: stockAtFrom(reachInputs.remainingStock, payload.stockBlock),
        }).moves
      }
      if (finishPocket && retainedWall) {
        // No later fit, trim or feed pass may change the preserved prefix or
        // resolved departure feed. The certificate credits retained cuts only.
        const finalized = finishPocket(moves)
        const inserted = finalized !== moves
        moves = finalized
        proveFinalProfileDeparture(moves, payload as PocketWorkerPayload, inserted)
      } else if (finishPocket && !reachShortfall) {
        throw new Error('Pocket departure: terminal wall run was not retained; no motion was published.')
      }
      const response: ToolpathCompleteWithNotices = {
        type: 'TOOLPATH_COMPLETE',
        opId: payload.opId,
        moves,
        computeTimeMs: Math.round(performance.now() - started),
        ...(notices.length > 0 ? { notices } : {}),
        ...(reachShortfall ? { reachShortfall } : {}),
        ...(cornerLoad ? { cornerLoad } : {}),
        ...(chamferTip ? { chamferTipOffset: chamferTip } : {}),
        ...(tipIntoStock ? { tipIntoStock } : {}),
      }
      return response
    }

    let response: ToolpathCompleteWithNotices
    if (msg.type === 'COMPUTE_FACE' && msg.facePilot) {
      const pilot = msg.facePilot
      if (pilot.engine !== 'kernel' && pilot.engine !== 'both') throw new Error('Face kernel: unsupported engine request.')
      const frame = frameRef(pilot.frame)
      let kernelResponse: ToolpathCompleteWithNotices | undefined
      const planner = createFacePlanner({
        geometry: createGeometryService(faceAdapter(faceClipper, pointInPolygon)),
        tools: createToolModel({ types: TOOL_TYPE_META, buildToolProfile }),
        resolve: async () => ({ frame, payload: msg.payload,
          resolvedHeights: pilot.resolvedHeights, resolvedHeightPlan: pilot.resolvedHeightPlan }),
        assertCurrent: resolved => {
          if (frame.kind !== 'world' || frame.projectEpoch !== pilot.input.project.id ||
              !sameFrame(frame, resolved.frame) || pilot.input.operation.id !== msg.payload.opId ||
              pilot.input.setup.id !== msg.payload.setupId) {
            throw new Error('Face kernel: prepared world frame or operation identity mismatch.')
          }
        },
        ready: ensureClipperReady,
        // One shared complete response path: native builder, holder/reach trim,
        // remaining stock, workholding, notices and shortfall are all retained.
        build: async (payload: FaceWorkerPayload) => {
          kernelResponse = await compute(payload)
          return kernelResponse.moves
        },
      })
      const router = createEngineRouter({ face: planner }, () => pilot.engine)
      await router.plan(pilot.input,
        async () => { response = await compute(msg.payload) },
        plan => { response = { ...kernelResponse!, computeTimeMs: plan.computeTimeMs } },
        plan => { response.faceShadow = { moves: plan.moves, computeTimeMs: plan.computeTimeMs } },
      )
      response = response!
    } else if (msg.type === 'COMPUTE_ADAPTIVE_CLEARING' && msg.adaptivePilot) {
      // WO-3018: the adaptive kernel route, mirroring the Face pilot above. The facade is
      // this worker's own complete response path, so both engines publish through it.
      const pilot = msg.adaptivePilot
      if (pilot.engine !== 'kernel' && pilot.engine !== 'both') throw new Error('Adaptive kernel: unsupported engine request.')
      let kernelResponse: ToolpathCompleteWithNotices | undefined
      const record = ADAPTIVE_OPERATION_RECORDS.adaptive_clearing_2d
      const planner = createAdaptivePlanner(record, {
        resolve: async () => ({ request: msg.payload,
          resolvedHeights: pilot.resolvedHeights, resolvedHeightPlan: pilot.resolvedHeightPlan }),
        assertCurrent: () => {
          if (pilot.input.operation.id !== msg.payload.opId || pilot.input.setup.id !== msg.payload.setupId) {
            throw new Error('Adaptive kernel: prepared operation identity mismatch.')
          }
        },
        engine: { run: async (payload: ACWorkerPayload) => {
          kernelResponse = await compute(payload)
          return kernelResponse
        } },
      })
      let plan: AdaptiveKernelPlan | undefined
      const router = createEngineRouter({ adaptive_clearing_2d: async input => (plan = await planner(input)) }, () => pilot.engine)
      await router.plan(pilot.input,
        async () => { response = await compute(msg.payload) },
        () => { response = { ...kernelResponse!, computeTimeMs: plan!.computeTimeMs } },
        () => { response.adaptiveShadow = adaptiveShadowRecord(record.type, response.moves, plan!) },
      )
      response = response!
    } else {
      response = await compute(msg.payload)
    }
    response.computeTimeMs = Math.round(performance.now() - t0)
    self.postMessage(response)
  } catch (err) {
    console.error('[toolpathWorker] error:', err)
    const response: WorkerResponseMsg = {
      type: 'TOOLPATH_ERROR',
      opId: msg.payload.opId,
      message: err instanceof Error ? err.message : String(err),
    }
    self.postMessage(response)
  }
}
