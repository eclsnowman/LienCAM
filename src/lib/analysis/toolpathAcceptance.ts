import { measureFinishPasses, FINISH_OP_TYPES, RAGGED_DROP_MM, RAGGED_STEEP, NEAR_LIFT_GAP_MM, NEEDLESS_LIFT_MM, type FinishMeasure } from './finishMeasures'
export type { FinishMeasure } from './finishMeasures'
/** The acceptance oracle (Speed and Visual Pack v4, ACCEPTANCE-CONTRACT.md).
 *
 * good = every hard invariant passes AND the estimated cycle time is below the
 * baseline MEASUREMENT. Matching the old moves is never evidence here: nothing in
 * this file compares coordinates or hashes with an earlier path. The only hash use
 * is I5, which compares two Generates of the SAME code and inputs.
 *
 * Why a second measure beside toolpathQualityCapture: that capture fuses every
 * metric into one per-sample loop (assembly sweep, grid gouge, link gaps) and took
 * 49 minutes on the tray scallop path, so it cannot run on every iteration. This
 * one replays the stock in path order and reads I1, I3, I4 and the air lever.
 * The short I3 peak uses locally refined stock beside the residual/travel field.
 *
 * Scope today, stated so nobody reads more into a PASS than was measured:
 * - I2 is exact for ball and flat cutters (toolpathExactGouge). Other cutters report
 *   UNMEASURED, which is not a pass.
 * - I1 and the steady I3 figures are judged against the baseline measurement ("not worse than").
 *   Adaptive roughing also has an absolute short-window ceiling from its planner.
 *   A 3D finish has no absolute residual or load cap that is right for every part:
 *   a ball leaves metal in every corner tighter than its radius. I1 is the
 *   anti-gaming guard: a path that gets faster by cutting less fails it.
 * - I4 is stock contact on non-cutting moves. Part contact on any move is I2 (the
 *   exact check samples travels too). Holder and fixture reach are not measured here.
 */
import { liftLevers } from '../../kernel/linking/liftTags'
import type { MachineConfig, Operation, Tool, ToolpathMove } from '../../types'
import { ZDexelField, removeSweep, type Box3, type LinearMove } from '../../cam3d/stock'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { sampleArcMovesForLinearConsumers } from '../cam/toolpathArcSampling'
import { resolveFeedrates } from '../cam/feedrates'
import { estimateCycleTime } from '../../kernel/estimators/cycleTime'
import { measureExactBallGouge, measureExactFlatGouge } from './toolpathExactGouge'
import { cutterForReplay, isReplayTravel, replayBallContactDepth, replayIntrusion, replayRemove } from './toolpathReplay'
import { qualityFinalAllowances, qualityStepoverMm } from './toolpathQualityLimits'
import { standoffMm } from '../../kernel/linking/standoffs'
import { SIDE_ENTRY_ENGAGEMENT_CAP, SIDE_ENTRY_MAX_TRANSIENT_OVER_CAP_MM } from '../../kernel/ops/adaptive/policy'
import { LoadSteps, LOAD_STEP_MM, LOAD_ARC_SAMPLING, type LoadStep } from '../../kernel/proof/loadSteps'
import { LocalLoadReplay } from './toolpathLoadReplay'
import { slotCrossSectionMm2 } from '../../cam3d/rough/pathEngagement'

/** Contact deeper than this on a non-cutting move is a hit (the scorecard's own threshold). */
export const TRAVEL_CONTACT_MM = 0.05
/** Past-tolerance overshoot that is not a defect (Owner 11-12 and 11-14: <= 0.01 mm is identical). */
export const GOUGE_PRACTICAL_FLOOR_MM = 0.01
/** Metal standing this far above the finished surface counts as missed. */
export const MISSED_REST_MM = 0.1
/** Shorter feed moves than this are counted as tiny (pack gate: zero of them). */
export const TINY_FEED_MM = 0.002
/** Load is read per this much cutting length so one grid cell cannot make a spike. */
const LOAD_WINDOW_MM = 1
/** Architect 11-18: the short-window peak. A 1 mm window averages a 0.2 mm heavy bite with 0.8 mm of light row; the
 *  load is also read per fixed 0.25 mm path step and its maximum reported as the spike, beside the steady 1 mm figure. */
const LOAD_PEAK_MM = LOAD_STEP_MM
/** Legacy nominal-load tolerance for families without a planner engagement ceiling. */
const SET_LOAD_TOLERANCE = 1.1

/** The operator's set load as a removed cross-section, mm2: stepover times stepdown; null where no stepdown is set. */
export function setLoadMm2(op: Operation, tool: Tool, family: string): number | null {
  const params = op.params as Record<string, unknown>
  const stepover = qualityStepoverMm(op, tool, family)
  const stepdown = Number(params.maxStepdown ?? params.stepdown ?? (family === 'adaptive_clearing_2d' ? op.passes?.stepdown : NaN))
  return stepover > 0 && stepdown > 0 && Number.isFinite(stepover * stepdown) ? stepover * stepdown : null
}
/** Adaptive roughing's engagement ceiling in removed-volume / path-length units (mm2).
 * adaptiveRough uses max(SIDE_ENTRY_ENGAGEMENT_CAP, authored stepover) of a full slot;
 * pathEngagement owns the profile-aware slot area. The steering target is lower than
 * this ceiling. A 0.25 mm step may remove limit * 0.25 mm3, not limit / 4 mm2.
 * Null for families without this engagement contract or cutters the replay cannot measure. */
export function plannerLoadLimitMm2(op: Operation, tool: Tool, family: string): number | null {
  if (family !== 'adaptive_3d') return null
  const nominal = setLoadMm2(op, tool, family), width = qualityStepoverMm(op, tool, family)
  const cutter = cutterForReplay(tool)
  if (nominal === null || !(tool.diameter > 0) || !Number.isFinite(tool.diameter)
    || (cutter.kind !== 'flat' && cutter.kind !== 'ball') || cutter.undercut) return null
  return Math.max(SIDE_ENTRY_ENGAGEMENT_CAP, width / tool.diameter) * slotCrossSectionMm2(cutter, nominal / width)
}
const ARC_SAMPLING = LOAD_ARC_SAMPLING
// Families whose leftover metal over the part is measured for I1. A rough leaves its stock-to-leave and its
// steps, so its figure only means something against a baseline of the same operation, which is how I1 is judged.
const FINISH_FAMILY = /parallel|scallop|waterline|steep_shallow|pencil|flow|spiral|radial|adaptive_3d/

export interface AcceptanceInput {
  operation: Operation
  tool: Tool
  machine: MachineConfig
  stockBounds: Box3
  /** The part as the setup holds it, in the frame of the moves (the CAD safety mesh). */
  part: { positions: Float32Array; indices: Uint32Array }
  family: string
  /** Earlier operations of the setup, replayed into the stock first. */
  prior?: { moves: ToolpathMove[]; tool: Tool }[]
  cellMm?: number
  /** Move hashes of two Generates of the same code and inputs (I5). */
  repeatMovesSha256?: readonly string[]
  /** Also return the standing-metal grid, for a picture. */
  residualMap?: boolean
  /** Observe the actual short-window proof without supplying a second walker. */
  onLoadStep?: (step: LoadStep) => void
}

export interface AcceptanceMeasurement {
  family: string
  cellMm: number
  /** Local I3 short-window stock resolution, independent of the residual/travel grid. */
  loadCellMm: number
  toleranceMm: number | null
  material: { restVolumeMm3: number; missedAreaMm2: number; maxRestMm: number; owedAreaMm2: number } | null
  gouge: { maxGougeMm: number; worstMove: number; method: string } | null
  load: { p95Mm2: number; p99Mm2: number; maxMm2: number; cuttingLengthMm: number
    /** Where the heaviest window ends, and the move it belongs to, so a spike can be looked at. */
    maxAt: { x: number; y: number; z: number; move: number } | null
    /** The spike: the heaviest fixed LOAD_PEAK_MM path step (removed cross-section per length), and where it ends. */
    peakMm2: number; peakAt: { x: number; y: number; z: number; move: number } | null
    /** LATER-31: the same steps with each removed mm3 weighted by its move's feed over the cutting feed (chip load).
     *  The load-feed pass slows a heavy bite; this is the load the cutter actually sees there. */
    peakFeedMm2: number; peakFeedAt: { x: number; y: number; z: number; move: number } | null
    /** Longest unbroken stretch (mm of path) whose raw short-window area exceeds limitMm2; 0 without a limit. */
    overLimitRunMm: number
    /** The operator's own set load: the scorer's stepover (qualityStepoverMm, what the load-feed pass and T7 scale
     *  against) times the op's stepdown, mm2; null where the op states no stepdown (finishes for now). */
    setMm2: number | null
    /** Adaptive roughing's planner ceiling in mm2; null for other families. */
    limitMm2: number | null
    /** The short-window peak exceeds the planner ceiling (legacy nominal tolerance for other families). */
    spikeOverSet: boolean } | null
  travel: { contactMoves: number; worstContactMm: number; worstMove: number }
  repeat: { hashes: readonly string[]; equal: boolean } | null
  cost: { cycleTimeMs: number | null; model: string }
  levers: { moves: number; feedMoves: number; tinyFeedMoves: number; cutLengthMm: number; airFeedLengthMm: number; rapidLengthMm: number
    /** Every rise on a non-cutting connector, rapid or fed, except entry standoffs (liftCensus), and how many of
     *  them reach the highest Z of the path. */
    lifts: number; liftsToTop: number
    /** Entry standoffs: the 0.05 mm handoff into a ramp, helix or plunge (liftCensus); not lifts. */
    entryStandoffs: number
    /** Lifts rising no more than the low-hop setting over cleared floor (a subset of lifts): reported (they must still prove clear, I4). */
    lowHops: number
    /** Every millimetre the tool travels up or down outside cutting (rapids and links), so nothing hides in hops. */
    verticalMotionMm: number
    /** Length of the fed non-cutting links (role link), mm. */
    linkLengthMm: number }
  measureMs: number
  phaseMs: { partTop: number; replay: number; gouge: number }
  residual?: { nx: number; ny: number; tenthsMm: number[] }
  /** F0 (Owner 11-18: "We can't have uncleaned up areas. We can't have weird retracts that make no sense
   *  transitioning between paths."): what the column measure above cannot see, for finishing operations only. */
  finish?: FinishMeasure
}



export type Verdict = 'PASS' | 'FAIL' | 'UNMEASURED'
export interface InvariantVerdict { verdict: Verdict; value: string; limit: string }
export interface AcceptanceVerdict {
  invariants: Record<'I1' | 'I2' | 'I3' | 'I4' | 'I5', InvariantVerdict> & Partial<Record<'I6' | 'I7' | 'I8', InvariantVerdict>>
  cost: { cycleTimeMs: number | null; baselineMs: number | null; improved: boolean | null }
  /** True only when every invariant is PASS and cost improved. Null without a baseline. */
  good: boolean | null
}

const partTopCache = new WeakMap<Float32Array, { frame: string; tops: ArrayLike<number> }>()

function weightedPercentile(sorted: readonly { value: number; length: number }[], total: number, fraction: number): number {
  let seen = 0
  for (const w of sorted) { seen += w.length; if (seen >= total * fraction) return w.value }
  return sorted.at(-1)?.value ?? 0
}

export async function measureAcceptance(input: AcceptanceInput): Promise<AcceptanceMeasurement> {
  const started = performance.now()
  const { operation: op, tool, machine, stockBounds, part } = input
  const moves = op.toolpathMoves ?? []
  if (op.status !== 'ready' || moves.length < 2) throw new Error(`Generate ${op.status}: ${op.errorMessage ?? 'empty path'}`)
  if (!part.positions.length || part.positions.length % 3) throw new Error('The acceptance oracle needs the part mesh')
  const params = op.params as Record<string, unknown>
  const tolerance = typeof params.tolerance === 'number' && params.tolerance > 0 ? params.tolerance : null
  const cutter = cutterForReplay(tool)
  const { radialLeaveMm, axialLeaveMm } = qualityFinalAllowances(op, input.family)

  const loadReplay = new LocalLoadReplay(stockBounds, LOAD_PEAK_MM)
  // One residual/travel stock field. A coarsened grid is recorded, never silent: cellMm in the result is the cell used.
  const field = ZDexelField.fromBox(stockBounds, input.cellMm ?? 0.25, 2_000_000)
  for (const earlier of input.prior ?? []) {
    const c = cutterForReplay(earlier.tool), sampled = sampleArcMovesForLinearConsumers(earlier.moves, ARC_SAMPLING)
    for (let i = 1; i < sampled.length; i++) {
      const a = sampled[i - 1], b = sampled[i]
      if (!isReplayTravel(b)) {
        const sweep = { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }
        replayRemove(field, sweep, c)
        loadReplay.remove(sweep, c)
      }
    }
  }

  // The part's own top under every column (a point probe), the target the finish owes.
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < part.positions.length; i++) { min[i % 3] = Math.min(min[i % 3], part.positions[i]); max[i % 3] = Math.max(max[i % 3], part.positions[i]) }
  // The probe depends on the part and the grid only, never on the path: one per part and grid.
  const frame = `${field.originX},${field.originY},${field.nx},${field.ny},${field.cell},${stockBounds.minZ}`
  let cached = partTopCache.get(part.positions)
  if (cached?.frame !== frame) {
    const kernel = new BvhKernel()
    const mesh = kernel.uploadMesh({ positions: part.positions, indices: part.indices, bounds: { min, max }, source: 'fixture' })
    const point = kernel.makeCutter({ kind: 'flat', diameter: 0.00001 })
    try {
      cached = { frame, tops: await kernel.dropGrid(mesh, point, { x0: field.centerX(0), y0: field.centerY(0), nx: field.nx, ny: field.ny,
        dx: field.cell, dy: field.cell, zSeed: stockBounds.minZ }) }
    } finally { kernel.releaseCutter(point); kernel.releaseMesh(mesh) }
    partTopCache.set(part.positions, cached)
  }
  const partTop = cached.tops
  const partTopMs = performance.now() - started

  // One ordered replay into the residual/travel field and the local short-load tiles.
  // Travel observes standing stock; a cut reads removed volume before committing it.
  const origin: number[] = []
  const sampled = sampleArcMovesForLinearConsumers(moves, ARC_SAMPLING, origin)
  const plainCutter = (cutter.kind === 'flat' || cutter.kind === 'ball') && !cutter.undercut
  const windows: { value: number; length: number; at: { x: number; y: number; z: number; move: number } }[] = []
  let windowAt = { x: 0, y: 0, z: 0, move: -1 }
  let windowLength = 0, windowVolume = 0
  let peak = 0
  let peakAt: { x: number; y: number; z: number; move: number } | null = null
  // LATER-31: the same steps, each mm3 weighted by feed / cutting feed. A raw peak over the planner ceiling
  // passes only as a short bite (<= the planner's transient allowance) that the feed has brought under it.
  const loadLimit = plannerLoadLimitMm2(op, tool, input.family)
  const cutFeed = resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate).feedRate
  let weightedVolume = 0, peakFeed = 0, overRun = 0, overRunMax = 0
  let peakFeedAt: { x: number; y: number; z: number; move: number } | null = null
  const steps = new LoadSteps(step => {
    if (step.areaMm2 > peak) { peak = step.areaMm2; peakAt = step.end }
    const fed = weightedVolume / step.lengthMm
    weightedVolume = 0
    if (fed > peakFeed) { peakFeed = fed; peakFeedAt = step.end }
    if (loadLimit !== null && step.areaMm2 > loadLimit) { overRun += step.lengthMm; overRunMax = Math.max(overRunMax, overRun) } else overRun = 0
    input.onLoadStep?.(step)
  })
  const closeWindow = () => {
    steps.finish()
    weightedVolume = 0; overRun = 0
    // A stub shorter than a quarter window joins the window before it: a 0.005 mm move ending a pass would otherwise
    // divide the cells its end pose clears by 0.005 mm and read as a full-depth slot (seen: 121 mm2 per mm on the tray).
    const previous = windows[windows.length - 1]
    if (windowLength > 0 && windowLength < LOAD_WINDOW_MM / 4 && previous) {
      previous.value = (previous.value * previous.length + windowVolume) / (previous.length + windowLength)
      previous.length += windowLength
    } else if (windowLength > 0) windows.push({ value: windowVolume / windowLength, length: windowLength, at: windowAt })
    windowLength = 0; windowVolume = 0
  }
  let cutLength = 0, airFeed = 0, rapidLength = 0, worstContact = 0, worstMove = -1
  const contactMoves = new Set<number>()
  for (let i = 1; i < sampled.length; i++) {
    const a = sampled[i - 1], b = sampled[i]
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    if (!(length > 0)) continue
    const seg: LinearMove = { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }
    if (b.type === 'rapid') rapidLength += length
    if (isReplayTravel(b)) {
      closeWindow()
      const depth = cutter.kind === 'ball' && plainCutter ? replayBallContactDepth(field, seg, cutter.diameter / 2) : replayIntrusion(field, seg, cutter)
      if (depth > TRAVEL_CONTACT_MM) contactMoves.add(origin[i])
      if (depth > worstContact) { worstContact = depth; worstMove = origin[i] }
      if (b.type !== 'rapid') airFeed += length
      continue
    }
    cutLength += length
    if (plainCutter) {
      // Architect 11-18: load is read per FIXED path step (LOAD_WINDOW_MM along the cut since the last travel), never
      // per move: a segment is cut at the window marks, so where a feed pass splits a move cannot move the grade.
      steps.walk({ x:a.x, y:a.y, z:a.z, move:origin[i] }, { x:b.x, y:b.y, z:b.z, move:origin[i] }, (from, to, take) => {
        const sweep = { x0: from.x, y0: from.y, z0: from.z, x1: to.x, y1: to.y, z1: to.z }
        const volume = removeSweep(field, sweep, cutter).removedVolumeMm3
        const shortVolume = loadReplay.remove(sweep, cutter)
        weightedVolume += shortVolume * (cutFeed > 0 && (b.feed ?? 0) > 0 ? b.feed! / cutFeed : 1)
        if (volume === 0) airFeed += take
        windowLength += take; windowVolume += volume; windowAt = to
        // The 1 mm statistic retains its field and terminal policy. Four full
        // shared steps end a steady window; travel closes both accumulators.
        if (windowLength >= LOAD_WINDOW_MM - 1e-9) {
          windows.push({ value: windowVolume / windowLength, length: windowLength, at: windowAt })
          windowLength = 0; windowVolume = 0
        }
        return shortVolume
      })
    } else {
      // No volume read for cone and necked cutters: air is "touches nothing", load stays unmeasured.
      if (!(replayIntrusion(field, seg, cutter) > 1e-3)) airFeed += length
      replayRemove(field, seg, cutter)
    }
  }
  closeWindow()
  const replayMs = performance.now() - started - partTopMs

  // I1: what still stands above the finished surface, over the columns that have part under them.
  let material: AcceptanceMeasurement['material'] = null
  if (FINISH_FAMILY.test(input.family)) {
    const area = field.cell * field.cell
    let rest = 0, missed = 0, owed = 0, maxRest = 0
    for (let c = 0; c < field.top.length; c++) {
      if (!(partTop[c] > stockBounds.minZ + 1e-6)) continue
      owed += area
      if (field.top[c] <= field.bottom[c]) continue
      const standing = field.top[c] - (partTop[c] + axialLeaveMm)
      if (standing <= 0) continue
      rest += standing * area
      if (standing > MISSED_REST_MM) missed += area
      if (standing > maxRest) maxRest = standing
    }
    material = { restVolumeMm3: rest, missedAreaMm2: missed, maxRestMm: maxRest, owedAreaMm2: owed }
  }
  // Optional picture input: metal standing over the part per column, 0.1 mm per count, 255 = 25.5 mm or more.
  let residual: AcceptanceMeasurement['residual']
  if (input.residualMap) {
    const grid = new Uint8Array(field.top.length)
    for (let c = 0; c < grid.length; c++) {
      if (!(partTop[c] > stockBounds.minZ + 1e-6) || field.top[c] <= field.bottom[c]) continue
      grid[c] = Math.max(0, Math.min(255, Math.round((field.top[c] - partTop[c] - axialLeaveMm) * 10)))
    }
    residual = { nx: field.nx, ny: field.ny, tenthsMm: Array.from(grid) }
  }
  const finish = FINISH_OP_TYPES.test(op.type) ? measureFinishPasses(field, partTop, part, moves, {
    floorZ: op.resolvedHeights?.machine?.bottom ?? stockBounds.minZ,
    stockTopZ: stockBounds.maxZ,
    radius: (tool.diameter ?? 0) / 2,
    cornerRadius: tool.type === 'ball_end_mill' ? (tool.diameter ?? 0) / 2 : Math.max(0, Number((tool as { cornerRadius?: number }).cornerRadius ?? 0)),
  }) : undefined
  const gougeStarted = performance.now()

  // I2: the exact dip into the part, with the stock-to-leave as an inflated ball.
  let gouge: AcceptanceMeasurement['gouge'] = null
  if (cutter.kind === 'ball' && plainCutter) {
    const exact = radialLeaveMm || axialLeaveMm
      ? measureExactBallGouge(part, cutter.diameter + 2 * radialLeaveMm, moves.map(m => ({ ...m, z: m.z - axialLeaveMm })), { stepMm: 0.05 })
      : measureExactBallGouge(part, cutter.diameter, moves, { stepMm: 0.05 })
    gouge = { maxGougeMm: exact.maxGougeMm, worstMove: exact.worstMove, method: exact.method }
  }
  // A flat end mill: the exact cylinder dip into the part itself (a rough leaves stock, so any dip is a gouge).
  if (cutter.kind === 'flat' && plainCutter) {
    const exact = measureExactFlatGouge(part, cutter.diameter, moves, { stepMm: 0.05 })
    gouge = { maxGougeMm: exact.maxGougeMm, worstMove: exact.worstMove, method: exact.method }
  }
  const gougeMs = performance.now() - gougeStarted

  windows.sort((x, y) => x.value - y.value)
  const loadLength = windows.reduce((sum, w) => sum + w.length, 0)
  const setLoad = setLoadMm2(op, tool, input.family)
  const load = windows.length ? { p95Mm2: weightedPercentile(windows, loadLength, 0.95), p99Mm2: weightedPercentile(windows, loadLength, 0.99),
    maxMm2: windows.at(-1)!.value, cuttingLengthMm: loadLength, maxAt: windows.at(-1)!.at, peakMm2: peak, peakAt,
    peakFeedMm2: peakFeed, peakFeedAt, overLimitRunMm: overRunMax,
    setMm2: setLoad, limitMm2: loadLimit, spikeOverSet: loadLimit !== null ? peak > loadLimit : setLoad !== null && peak > setLoad * SET_LOAD_TOLERANCE } : null

  const feeds = resolveFeedrates(tool, op.feedrateOverride, machine.rapidRate)
  const time = estimateCycleTime({ moves, machine, fastTraverseRate: feeds.fastTraverseRate, finishRate: feeds.finishRate })
  const timed = 'value' in time && time.value ? time.value : null
  // Owner 11-07 (verbatim): "Links through cleared space can be RAPID, raised slightly off the floor by the existing
  // low-hop setting." So a rapid run that rises no more than the low hop is a LOW HOP, counted apart; a LIFT rises
  // above it (Architect 11-18: lifts must not go up against the old method; low hops are reported and need I4 0).
  const lowHopMm = (op.linking?.floorHopMm ?? standoffMm('cleared_floor')) + 0.05
  let feedMoves = 0, tiny = 0, verticalMotionMm = 0, linkLengthMm = 0
  // Lift accounting (owner 11-20): every rise on a non-cutting connector, rapid or fed, from the one census
  // (kernel/linking/liftTags.ts). An entry standoff (0.05 mm into a ramp) is its own class, not a lift.
  const { lifts, liftsToTop, lowHops, entryStandoffs } = liftLevers(moves, lowHopMm)
  for (let i = 1; i < moves.length; i++) {
    const m = moves[i], p = moves[i - 1]
    if (m.type === 'rapid' || m.role === 'link') verticalMotionMm += Math.abs(m.z - p.z)
    if (m.role === 'link' && m.type !== 'rapid') linkLengthMm += Math.hypot(m.x - p.x, m.y - p.y, m.z - p.z)
    if (m.type === 'rapid') continue
    feedMoves++
    if (m.type === 'feed' && Math.hypot(m.x - p.x, m.y - p.y, m.z - p.z) < TINY_FEED_MM) tiny++
  }
  const hashes = input.repeatMovesSha256
  return {
    family: input.family, cellMm: field.cell, loadCellMm: loadReplay.cell, toleranceMm: tolerance, material, gouge, load,
    travel: { contactMoves: contactMoves.size, worstContactMm: worstContact, worstMove },
    repeat: hashes && hashes.length >= 2 ? { hashes, equal: hashes.every(h => h === hashes[0]) } : null,
    cost: { cycleTimeMs: timed?.ms ?? null, model: timed?.model ?? 'unavailable' },
    levers: { moves: moves.length, feedMoves, tinyFeedMoves: tiny, cutLengthMm: cutLength, airFeedLengthMm: airFeed, rapidLengthMm: rapidLength, lifts, liftsToTop, lowHops, entryStandoffs, verticalMotionMm, linkLengthMm },
    measureMs: performance.now() - started, phaseMs: { partTop: partTopMs, replay: replayMs, gouge: gougeMs },
    ...(residual ? { residual } : {}),
    ...(finish ? { finish } : {}),
  }
}

// F0 (Owner 11-18). Finishing operations only (op.type, never the caller's family label).

const mm = (v: number, digits = 3) => v.toFixed(digits)

/** The grade. `baseline` is a measurement of the starting point, never a specification. */
export function judgeAcceptance(now: AcceptanceMeasurement, baseline?: AcceptanceMeasurement | null): AcceptanceVerdict {
  const unmeasured = (why: string): InvariantVerdict => ({ verdict: 'UNMEASURED', value: why, limit: '-' })
  const verdict = (pass: boolean, value: string, limit: string): InvariantVerdict => ({ verdict: pass ? 'PASS' : 'FAIL', value, limit })

  // I1: not more metal left than the baseline left (1% plus one square millimetre of grid noise).
  let I1: InvariantVerdict
  if (!now.material) I1 = unmeasured('no residual measure for this family yet')
  else if (!baseline?.material) I1 = unmeasured(`missed ${mm(now.material.missedAreaMm2, 1)} mm2, rest ${mm(now.material.restVolumeMm3, 1)} mm3: no baseline to judge against`)
  else {
    const areaLimit = baseline.material.missedAreaMm2 * 1.01 + 1, volumeLimit = baseline.material.restVolumeMm3 * 1.01 + 1
    I1 = verdict(now.material.missedAreaMm2 <= areaLimit && now.material.restVolumeMm3 <= volumeLimit,
      `missed ${mm(now.material.missedAreaMm2, 1)} mm2, rest ${mm(now.material.restVolumeMm3, 1)} mm3`,
      `missed <= ${mm(areaLimit, 1)} mm2, rest <= ${mm(volumeLimit, 1)} mm3`)
  }

  // I2: absolute. The exact dip against the operation tolerance.
  let I2: InvariantVerdict
  if (!now.gouge) I2 = unmeasured('exact gouge exists for ball and flat cutters only')
  else if (now.toleranceMm === null) I2 = unmeasured(`max dip ${mm(now.gouge.maxGougeMm, 4)} mm: the operation states no tolerance`)
  else I2 = verdict(now.gouge.maxGougeMm <= now.toleranceMm + GOUGE_PRACTICAL_FLOOR_MM,
    `max dip ${mm(now.gouge.maxGougeMm, 4)} mm at move ${now.gouge.worstMove}`, `<= ${mm(now.toleranceMm + GOUGE_PRACTICAL_FLOOR_MM, 4)} mm`)

  // I3: keep the steady 1 mm checks baseline-relative. Adaptive roughing's 0.25 mm
  // peak is absolute against its planner ceiling: an old overload cannot raise it.
  // Other families retain their existing baseline/nominal rule.
  let I3: InvariantVerdict
  if (!now.load) I3 = unmeasured('no load measure for this cutter yet')
  else if (!baseline?.load) I3 = unmeasured(`p99 ${mm(now.load.p99Mm2)} mm2, max ${mm(now.load.maxMm2)} mm2: no baseline to judge against`)
  else {
    // The 1 mm figures retain their existing limits; only the adaptive short-window cap changes.
    const p99Limit = baseline.load.p99Mm2 * 1.1 + 1e-3, maxLimit = baseline.load.maxMm2 * 1.1 + 1e-3
    const oldPeak = (baseline.load.peakMm2 ?? baseline.load.maxMm2) * 1.1 + 1e-3
    const peakLimit = now.load.limitMm2 ?? (now.load.setMm2 !== null ? Math.max(now.load.setMm2 * SET_LOAD_TOLERANCE, oldPeak) : oldPeak)
    // LATER-31: against the planner ceiling, a raw short-window peak over it is a transient bite when it lasts no
    // longer than the planner's own allowance and the fed load (feed-weighted) stays under the same ceiling.
    // Older measurements without the fed figures keep the raw rule.
    const ceiling = now.load.limitMm2 !== null && now.load.peakFeedMm2 !== undefined
    const peakOk = ceiling
      ? now.load.peakMm2 <= peakLimit || (now.load.peakFeedMm2 <= peakLimit && now.load.overLimitRunMm <= SIDE_ENTRY_MAX_TRANSIENT_OVER_CAP_MM)
      : now.load.peakMm2 <= peakLimit
    I3 = verdict(now.load.p99Mm2 <= p99Limit && now.load.maxMm2 <= maxLimit && peakOk,
      `p99 ${mm(now.load.p99Mm2)} mm2, max ${mm(now.load.maxMm2)} mm2, peak ${mm(now.load.peakMm2)} mm2`
        + (ceiling ? ` (fed ${mm(now.load.peakFeedMm2)} mm2, over-ceiling run ${mm(now.load.overLimitRunMm)} mm)` : ''),
      `p99 <= ${mm(p99Limit)} mm2, max <= ${mm(maxLimit)} mm2, peak <= ${mm(peakLimit)} mm2`
        + (ceiling ? ` or fed <= ${mm(peakLimit)} mm2 over <= ${mm(SIDE_ENTRY_MAX_TRANSIENT_OVER_CAP_MM)} mm` : ''))
  }

  // I4: absolute. No non-cutting move touches standing stock.
  const I4 = verdict(now.travel.contactMoves === 0,
    `${now.travel.contactMoves} travel move(s) in stock, worst ${mm(now.travel.worstContactMm)} mm`, '0 moves')

  // I5: the same code and inputs give the same moves. Never a comparison with older code.
  const I5 = now.repeat ? verdict(now.repeat.equal, now.repeat.equal ? `${now.repeat.hashes.length} Generates equal` : 'Generates differ', 'equal')
    : unmeasured('needs two Generates of the same inputs')

  // F0 (Owner 11-18, TOOLPATH-SPEC F6): absolute, finishing operations only. I6 no rest on walls within
  // the op's region (1 mm2 of grid noise); I7 no pass end hanging down a wall; I8 no lift between runs that start
  // within NEAR_LIFT_GAP_MM of each other. I8 cannot yet tell a lift that real stock forces: it counts every one.
  const f = now.finish
  const finishVerdicts = f ? {
    I6: verdict(f.wallRest.missedAreaMm2 <= 1,
      `wall rest over one cell on ${mm(f.wallRest.missedAreaMm2, 1)} of ${mm(f.wallRest.sampledAreaMm2, 0)} mm2, max ${mm(f.wallRest.maxMm, 2)} mm; smaller tool ${mm(f.wallRest.smallerTool.areaMm2, 1)} mm2`, '<= 1 mm2'),
    I7: verdict(f.raggedEnds === 0, `${f.raggedEnds} run end(s) hanging more than ${RAGGED_DROP_MM} mm at slope >= ${RAGGED_STEEP}`, '0'),
    I8: verdict(f.nearLifts === 0,
      `${f.nearLifts} lift(s) over ${NEEDLESS_LIFT_MM} mm between runs under ${NEAR_LIFT_GAP_MM} mm apart (${f.cuttingRuns} runs)`, '0'),
  } : {}
  const invariants = { I1, I2, I3, I4, I5, ...finishVerdicts }
  const baselineMs = baseline?.cost.cycleTimeMs ?? null, cycleTimeMs = now.cost.cycleTimeMs
  const improved = baselineMs === null || cycleTimeMs === null ? null : cycleTimeMs < baselineMs
  const allPass = Object.values(invariants).every(v => v.verdict === 'PASS')
  return { invariants, cost: { cycleTimeMs, baselineMs, improved }, good: improved === null ? null : allPass && improved }
}
