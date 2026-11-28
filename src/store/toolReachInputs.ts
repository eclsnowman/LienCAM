import { operatorText } from '../i18n/locales/en/console-and-operator-messages'
// WO-1571: what a toolpath request carries so the worker trims the cut to the
// tool's reach (WO-1565) instead of refusing it.
//
// The worker's moves are in the project world frame: loops are world XY and
// every height is resolved to world Z (heights + wcsOrigin.z). The stock block
// is world too. So the part is the operation's model body display tessellation
// baked into world through the ONE placement seam every model-body derive uses
// (resolveModelReferenceFrame) - the same frame the derived profile the moves
// follow was built in, tilted or not, whatever work origin the setup uses.

import type { ImportedGeometry, ModelItemPlacementRecord, OperationType, Tool, ToolpathMove, Vec3 } from '../types'
import type { ClearanceMesh } from '../lib/cam/holderClearance'
import {
  clearanceAllowanceMmOf,
  type ToolReachInputs,
} from '../lib/cam/holderClearanceGate'
import {
  applyStockOperation, createStockState, type StockState, type StockStateCutter,
} from '../lib/cam/stockState'
import { toolpathMovesToLinearSweeps } from '../cam3d/rough/replayStock'
import type { LinearMove } from '../cam3d/stock'
import { drillPointCompensationMm } from '../lib/cam/smartHeights/drillBore'
import { worldBakedMesh } from '../lib/cam/booleanMeshModel'
import { resolveModelReferenceFrame } from '../lib/cam/modelReferenceFrame'
import { isModelOriginGeometry } from '../lib/cam/modelOrigin'

/** Must equal src/doc/documentHolder.ts's LEGACY_MODEL_ITEM_ID (modelOrigin.ts keeps the same copy). */
const LEGACY_MODEL_ITEM_ID = 'legacy'

/** An unreadable part: the gate says "the part shape could not be read" and keeps the tool clear of the stock. */
const UNREADABLE_PART: ClearanceMesh = { positions: [], indices: [] }

export interface ToolReachInputsSource {
  /** The operation's params; `clearanceAllowanceMm` is the Shank clearance field (WO-1566). */
  readonly params: unknown
  /** The geometry the operation computes from, as the store resolved it. */
  readonly geoSources: readonly ImportedGeometry[]
  readonly modelItemPlacements: readonly ModelItemPlacementRecord[] | undefined
  /** WO-1582: what the earlier operations of the setup left (remainingStockBefore). */
  readonly remainingStock?: StockState
  /** WO-1625: true when nothing precedes this operation in its setup - the
   *  stock as loaded IS the remaining stock, not a stand-in for it. */
  readonly noEarlierOperations?: boolean
  /** WO-1683: the setup's WCS label (e.g. 'G54'), so a stop the worker reports
   *  can name its frame. Absent: the stop is said without one. */
  readonly wcsLabel?: string
  /** WO-3252: solids the operation must keep clear of that are not among its
   *  geoSources (a surface-following Engrave's other solids, world frame).
   *  Absent: unchanged - only the geoSources' model bodies are the part. */
  readonly checkMeshes?: readonly ClearanceMesh[]
}

/**
 * Every request the store sends the toolpath worker carries the clearance, so
 * the worker always trims rather than refuses. The part rides along when the
 * operation computes from a model body; a 2D job from DXF or sketch geometry
 * has none and is trimmed against the stock. WO-1582: the remaining stock rides
 * along when an earlier operation of the setup left a result to replay; without
 * one the gate says the stock as loaded was used whenever that shapes a stop.
 */
export function resolveToolReachInputs(source: ToolReachInputsSource): ToolReachInputs {
  const clearanceAllowanceMm = clearanceAllowanceMmOf(source.params)
  const remaining = source.remainingStock ? { remainingStock: source.remainingStock } : {}
  const noEarlier = source.noEarlierOperations ? { noEarlierOperations: true } : {}
  const wcsLabel = source.wcsLabel !== undefined ? { wcsLabel: source.wcsLabel } : {}
  const bodies = source.geoSources.filter(isModelOriginGeometry)
  const checks = (source.checkMeshes ?? []).filter(mesh => mesh.positions.length >= 9 && mesh.indices.length >= 3)
  if (bodies.length === 0 && checks.length === 0) return { clearanceAllowanceMm, ...remaining, ...noEarlier, ...wcsLabel }
  const bodyPart = bodies.length > 0 ? partMeshInWorld(bodies, source.modelItemPlacements ?? []) : undefined
  const clearancePart = checks.length === 0 ? bodyPart! : mergedClearanceMesh(bodyPart ? [bodyPart, ...checks] : checks)
  return { clearanceAllowanceMm, clearancePart, ...remaining, ...noEarlier, ...wcsLabel }
}

// ── WO-1678: the one seam every 3D strategy's moves leave through ───────────
//
// The 2D worker trims every request to the tool's reach (toolpathWorker.ts). The
// 3D strategies compute in their part's display-local frame instead, so their
// moves come back here - every one of them, rough and finish alike, straight
// after the strategy - and are trimmed with the same function, against the same
// three obstacles (the part, what the earlier operations left, the workholding),
// with the same console words. No strategy carries a reach check of its own and
// nothing is refused: what the assembly cannot reach is left uncut and said.
//
// The part is always an obstacle, stock or no stock, exactly as 2D's
// resolveToolReachInputs hands it: a declared stock smaller than the part (or
// off it) must never hide the part from the check.

export { trimToToolReachInPartFrame, type ToolReachInPartFrameInput } from './toolReachCalculation'

// ── WO-1582: the material the earlier operations left ───────────────────────
//
// Every operation's stored moves are world-placed, and so is the stock block,
// so the height field is built straight in the moves' world frame.

/** One earlier operation of the setup, as the store holds it. */
export interface PrecedingOperationResult {
  readonly enabled: boolean
  readonly status: string
  readonly toolpathMoves: readonly ToolpathMove[] | undefined
  readonly tool: Tool | undefined
  /** WO-3136: what kind of operation it is; only a bigger 3D finish lets a later finish skip runs. */
  readonly operationType?: OperationType
}

export interface RemainingStock {
  readonly stock: StockState
  /** How many earlier operations' moves were replayed into it (at least one). */
  readonly operationsReplayed: number
}

/** 0.2 mm columns; a stock too big for the budget coarsens and the state records it.
 *  WO-2530: the reach trim keeps the clearance plus 0.7 of a column from what is
 *  left, so a neck inside a pilot hole needs fine columns - at 0.2 mm a 1.2 mm
 *  neck threading M6 in a 5 mm hole (0.4 mm real gap) clears its 0.25 mm allowance. */
const REMAINING_STOCK_CELL_MM = 0.2
const REMAINING_STOCK_MAX_COLUMNS = 1_000_000
const BASE_STOCK_CACHE_SIZE = 4

const baseStocks = new Map<string, StockState>()
/** Per earlier result: the state it was replayed onto, with which cutter, and what came out. */
const replayed = new WeakMap<readonly ToolpathMove[], { before: StockState; cutterKey: string; after: StockState }>()

/**
 * The height-field cutter an earlier operation's tool removes material as.
 * Wherever the field cannot follow the tool the choice leaves material in
 * rather than taking it out: the reach trim may then stop short, never rub.
 * A bull nose replays as a ball of its diameter (it removes at least that).
 * WO-2530: a drill, spot drill or center drill replays as a flat of its
 * diameter lifted by its point length - the hole it leaves is counted down to
 * where it reaches full diameter, and the tip cone below stays solid.
 * Chamfer and V tools, thread mills and the undercut tools (lollipop, dovetail,
 * slitting saw) are not replayed: a pointed side is not a flat or a ball, and
 * a height field cannot hold what an undercut leaves.
 */
export function stockCutterOf(tool: Tool | undefined): ReplayCutter | undefined {
  if (!tool || !(tool.diameter > 0) || !Number.isFinite(tool.diameter)) return undefined
  switch (tool.type) {
    case 'flat_end_mill':
    case 'face_mill':
      return { cutter: { kind: 'flat', diameter: tool.diameter }, liftMm: 0 }
    case 'ball_end_mill':
    case 'bull_nose':
      return { cutter: { kind: 'ball', diameter: tool.diameter }, liftMm: 0 }
    case 'drill':
    case 'spot_drill':
    case 'center_drill': {
      const liftMm = drillPointLengthMm(tool)
      return liftMm === undefined ? undefined : { cutter: { kind: 'flat', diameter: tool.diameter }, liftMm }
    }
    default:
      return undefined
  }
}

/** How far a replayed cutter's flat sits above the moves' tip Z. */
export interface ReplayCutter {
  readonly cutter: StockStateCutter
  readonly liftMm: number
}

/** A drill's tip-to-full-diameter length; a 180 deg (flat) point has none.
 *  Undefined when the tool's point cannot be read: the hole is then not counted. */
function drillPointLengthMm(tool: Tool): number | undefined {
  if (tool.angleFromAxisDeg === 90) return 0
  try {
    return drillPointCompensationMm(tool)
  } catch {
    return undefined
  }
}

/** The sweep with both ends raised: a drill's flat replays where its full diameter is. */
function liftedSweep(move: LinearMove, liftMm: number): LinearMove {
  return { ...move, z0: move.z0 + liftMm, z1: move.z1 + liftMm }
}

function baseStockFor(block: { min: Vec3; max: Vec3 }): StockState {
  const key = [block.min.x, block.min.y, block.min.z, block.max.x, block.max.y, block.max.z].join(',')
  const cached = baseStocks.get(key)
  if (cached) return cached
  const stock = createStockState(
    { minX: block.min.x, minY: block.min.y, minZ: block.min.z, maxX: block.max.x, maxY: block.max.y, maxZ: block.max.z },
    REMAINING_STOCK_CELL_MM,
    REMAINING_STOCK_MAX_COLUMNS,
  )
  if (baseStocks.size >= BASE_STOCK_CACHE_SIZE) {
    const oldest = baseStocks.keys().next()
    if (!oldest.done) baseStocks.delete(oldest.value)
  }
  baseStocks.set(key, stock)
  return stock
}

/**
 * The stock block with the cutting moves of every enabled, generated earlier
 * operation taken out of it, in setup order. Operations with no result,
 * suppressed ones, and tools the field cannot follow contribute nothing;
 * undefined when nothing contributed (the gate then uses the stock as loaded
 * and says so). Each earlier result is replayed once and reused while the state
 * it was replayed onto is unchanged, so a compute costs one replay per NEW
 * earlier result, not one per earlier operation.
 */
export function remainingStockBefore(
  preceding: readonly PrecedingOperationResult[],
  stockBlock: { min: Vec3; max: Vec3 } | undefined,
): RemainingStock | undefined {
  if (!stockBlock) return undefined
  let stock: StockState | undefined
  let operationsReplayed = 0
  for (const operation of preceding) {
    const step = replayStepOf(operation, stock ?? baseStockFor(stockBlock))
    if (!step) continue
    try {
      const cached = replayed.get(step.moves)
      let after: StockState
      if (cached && cached.before === step.request.before && cached.cutterKey === step.cutterKey) {
        after = cached.after
      } else {
        after = replayEarlierResult(step.request)
        replayed.set(step.moves, { before: step.request.before, cutterKey: step.cutterKey, after })
      }
      stock = after
      operationsReplayed++
    } catch (err) {
      // A result the replay cannot read contributes nothing; it is never why a compute fails.
      console.warn(operatorText('toolReachInputs1'), err)
    }
  }
  return stock && operationsReplayed > 0 ? { stock, operationsReplayed } : undefined
}

/** One earlier result replayed onto a stock state: what a worker can run as well as the page. */
export interface EarlierReplayRequest {
  readonly before: StockState
  readonly moves: readonly ToolpathMove[]
  readonly maxSagitta: number
  readonly liftMm: number
  readonly cutter: StockStateCutter
}

export function replayEarlierResult(request: EarlierReplayRequest): StockState {
  const sweeps = toolpathMovesToLinearSweeps(request.moves, request.maxSagitta)
  const lifted = request.liftMm > 0 ? sweeps.map((move) => liftedSweep(move, request.liftMm)) : sweeps
  return applyStockOperation(request.before, lifted.map((move) => ({ move, cutter: request.cutter })))
}

function replayStepOf(
  operation: PrecedingOperationResult,
  before: StockState,
): { moves: readonly ToolpathMove[]; cutterKey: string; request: EarlierReplayRequest } | undefined {
  const moves = operation.toolpathMoves
  if (!operation.enabled || operation.status !== 'ready' || !moves || moves.length === 0) return undefined
  const replay = stockCutterOf(operation.tool)
  if (!replay) return undefined
  const { cutter, liftMm } = replay
  // Spec L3: the replayed stock never shows less material than the arcs leave.
  // A chord of an arc cuts deeper on the concave side than the arc by its
  // sagitta, so a quarter-cell chord (0.05 mm on the 0.2 mm field) erased a
  // 0.02 mm sliver at a boss foot and the next finish linked within 1 mm of it.
  // Every family uses the hole-link proof's 0.0005 mm arc bound, below the
  // 0.001 mm intrusion tolerance (bore needed it first, for its circular wall).
  const maxSagitta = Math.min(before.resolutionMm / 4, 0.0005)
  return {
    moves,
    cutterKey: `${cutter.kind}:${cutter.diameter}:${liftMm}:${maxSagitta}`,
    request: { before, moves, maxSagitta, liftMm, cutter },
  }
}

/**
 * Fill the replay cache remainingStockBefore reads, running each missing
 * replay through `replayOffPage` (a worker), so the synchronous plan that
 * follows finds every earlier result already replayed and the page does not
 * stall on it. Same function, same inputs, so the same stock. Best effort: any
 * failure stops here and the plan replays on the page as before.
 */
export function primeRemainingStockBefore(
  preceding: readonly PrecedingOperationResult[],
  stockBlock: { min: Vec3; max: Vec3 } | undefined,
  replayOffPage: (request: EarlierReplayRequest) => Promise<StockState>,
): Promise<void> | undefined {
  if (!stockBlock) return undefined
  // Walk the cached replays on the page; return undefined (nothing to wait for)
  // when every earlier result is already replayed, so a caller with nothing to
  // prime keeps its synchronous dispatch.
  let stock: StockState | undefined
  for (let index = 0; index < preceding.length; index++) {
    const step = replayStepOf(preceding[index], stock ?? baseStockFor(stockBlock))
    if (!step) continue
    const cached = replayed.get(step.moves)
    if (cached && cached.before === step.request.before && cached.cutterKey === step.cutterKey) {
      stock = cached.after
      continue
    }
    return primeFrom(preceding, index, stock, stockBlock, replayOffPage)
  }
  return undefined
}

async function primeFrom(
  preceding: readonly PrecedingOperationResult[],
  start: number,
  initial: StockState | undefined,
  stockBlock: { min: Vec3; max: Vec3 },
  replayOffPage: (request: EarlierReplayRequest) => Promise<StockState>,
): Promise<void> {
  let stock = initial
  for (let index = start; index < preceding.length; index++) {
    const step = replayStepOf(preceding[index], stock ?? baseStockFor(stockBlock))
    if (!step) continue
    const cached = replayed.get(step.moves)
    if (cached && cached.before === step.request.before && cached.cutterKey === step.cutterKey) {
      stock = cached.after
      continue
    }
    let after: StockState
    try {
      after = await replayOffPage(step.request)
    } catch {
      return
    }
    replayed.set(step.moves, { before: step.request.before, cutterKey: step.cutterKey, after })
    stock = after
  }
}

function partMeshInWorld(
  bodies: readonly ImportedGeometry[],
  placements: readonly ModelItemPlacementRecord[],
): ClearanceMesh {
  const positions: number[] = []
  const indices: number[] = []
  for (const body of bodies) {
    const display = body.modelBody?.display
    if (!display || display.positions.length < 9 || display.indices.length < 3) return UNREADABLE_PART
    let mesh
    try {
      const frame = resolveModelReferenceFrame(
        placements, body.modelItemId ?? LEGACY_MODEL_ITEM_ID, body.modelBody?.ref.bodyId,
      )
      mesh = worldBakedMesh(display.positions, display.indices, frame)
    } catch {
      return UNREADABLE_PART
    }
    const base = positions.length / 3
    for (let i = 0; i < mesh.positions.length; i++) positions.push(mesh.positions[i])
    for (let i = 0; i < mesh.indices.length; i++) indices.push(mesh.indices[i] + base)
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}

/** WO-3252: several world-frame meshes as one clearance part. An unreadable
 *  member keeps the whole part unreadable, as partMeshInWorld does. */
function mergedClearanceMesh(meshes: readonly ClearanceMesh[]): ClearanceMesh {
  if (meshes.some(mesh => mesh.positions.length === 0)) return UNREADABLE_PART
  const positions: number[] = []
  const indices: number[] = []
  for (const mesh of meshes) {
    const base = positions.length / 3
    for (let i = 0; i < mesh.positions.length; i++) positions.push(mesh.positions[i])
    for (let i = 0; i < mesh.indices.length; i++) indices.push(mesh.indices[i] + base)
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}
