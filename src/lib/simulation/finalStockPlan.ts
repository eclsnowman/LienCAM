// WO-3096: which stored toolpaths make the final stock, read the way the Setup
// tree reads them. An operation the tree shows READY is compared on the
// toolpath it holds - the same moves Simulate plays - and is never worded as
// out of date. Only an operation with no usable toolpath is waited for.
// Only the compared stock's operations count, as getOperationStockDomain reads
// them: another stock's operations are neither waited for nor cut.
import { stockCutterOf } from '../../store/toolReachInputs'
import { operationGenerationIsCurrent } from '../cam/generationFingerprint'
import type { Operation, Project, Setup, Tool } from '../../types'
import { sweepShape } from '../../kernel/material/shape'
import { buildToolProfile } from '../tool/toolProfile'
import { toolTypeMeta } from '../tool/toolMeta'
import type { SampledCutter, SampledOperation } from './finalStockSampler'

/** generate: no toolpath; computing: being generated; regenerate: the tree marks it out of date. */
export type FinalStockWaitKind = 'waitGenerate' | 'waitComputing' | 'waitRegenerate'
export interface FinalStockPlan {
  readonly operations: readonly SampledOperation[]
  readonly waiting: readonly { id: string; name: string; kind: FinalStockWaitKind }[]
  /** READY operations whose saved inputs no longer verify; compared as stored. */
  readonly stored: readonly { id: string; name: string }[]
  /** READY operations whose cutter has no removal shape here; they remove nothing. */
  readonly unmodelled: readonly { id: string; name: string }[]
}

export function waitKindOf(op: Operation): FinalStockWaitKind | null {
  if (op.status === 'ready' && op.toolpathMoves) return null
  if (op.status === 'computing') return 'waitComputing'
  return op.status === 'outdated' ? 'waitRegenerate' : 'waitGenerate'
}

/** Which stock the final stock is compared on; `stockIdOf` reads an operation's
 * material stock, null when unresolved. */
export interface FinalStockScope {
  readonly stockId: string
  stockIdOf(op: Operation): string | null
}

/** Enabled operations of the setup that cut the scoped stock, in execution
 * order. An operation whose stock is unresolved is kept: it may cut this one. */
export function finalStockPlan(project: Project, setup: Setup, toolLibrary: readonly Tool[], scope: FinalStockScope): FinalStockPlan {
  const operations: SampledOperation[] = []
  const waiting: FinalStockPlan['waiting'][number][] = []
  const stored: FinalStockPlan['stored'][number][] = []
  const unmodelled: FinalStockPlan['unmodelled'][number][] = []
  const freshness = { ...project, toolLibrary: [...toolLibrary] }
  for (const op of setup.operations) {
    if (op.enabled === false) continue
    const owner = scope.stockIdOf(op)
    if (owner !== null && owner !== scope.stockId) continue
    const name = op.name || op.id
    const kind = waitKindOf(op)
    if (kind) { waiting.push({ id: op.id, name, kind }); continue }
    const tool = toolLibrary.find(candidate => candidate.id === op.toolId)
    const replay = deviationCutterOf(tool)
    if (!replay) { unmodelled.push({ id: op.id, name }); continue }
    if (!operationGenerationIsCurrent(freshness, setup, op)) stored.push({ id: op.id, name })
    // LATER-14: stockCutterOf replays a bull nose as a ball (the rest-stock
    // replay keeps that); the deviation check samples its real corner radius.
    const cutter: SampledOperation['cutter'] = tool?.type === 'bull_nose' && Number.isFinite(tool.cornerRadius)
      ? { kind: 'bull', diameter: replay.cutter.diameter, cornerRadiusMm: tool.cornerRadius! }
      : replay.cutter
    operations.push({ moves: op.toolpathMoves!, cutter, liftMm: replay.liftMm })
  }
  return { operations, waiting, stored, unmodelled }
}

/** Tool types the check carves as a cone: their head is a cone or a tapered
 * frustum from the tip up to the full diameter. */
const CONE_TYPES = new Set(['v_bit', 'chamfer_mill', 'countersink', 'tapered_endmill'])

/**
 * The cutter the deviation check carves an operation with. Flat, ball, bull-nose,
 * face mills and drills are the stock replay's own cutter (stockCutterOf,
 * unchanged). V-bits, chamfer mills, countersinks and tapered end mills carve
 * as their cone, read from the one tool-shape source (buildToolProfile +
 * sweepShape). Undefined when the tool has no removal shape here.
 */
export function deviationCutterOf(tool: Tool | undefined): { cutter: SampledCutter; liftMm: number } | undefined {
  const replay = stockCutterOf(tool)
  if (replay) return replay
  if (!tool || !CONE_TYPES.has(tool.type) || !(tool.diameter > 0) || !Number.isFinite(tool.diameter)) return undefined
  const angle = tool.angleFromAxisDeg
  if (angle !== undefined && !(angle > 0 && angle < 90)) return undefined
  const shape = sweepShape({ tool, profileKind: toolTypeMeta(tool.type).profileKind, profile: buildToolProfile(tool) })
  if (!shape.ok) return undefined
  const sweep = shape.value
  let radius: number, tipRadius: number, coneHeight: number
  if (sweep.kind === 'cone') {
    ({ radius, tipRadius, coneHeight } = sweep)
  } else if (sweep.kind === 'inscribed' && sweep.zs.length >= 2 && sweep.zs[0] === 0
    && sweep.rs.slice(1).every(r => Math.abs(r - sweep.rs[1]) <= 1e-9 * Math.max(1, r))) {
    // Tapered end mill: one straight side from the tip flat to its full radius,
    // then the shank's cylinder (inscribed: never wider than the tool anywhere above).
    radius = sweep.rs[1]; tipRadius = sweep.rs[0]; coneHeight = sweep.zs[1]
  } else return undefined
  if (![radius, tipRadius, coneHeight].every(Number.isFinite) || !(radius > 0) || tipRadius < 0 || tipRadius >= radius || !(coneHeight > 0)) return undefined
  return { cutter: { kind: 'cone', diameter: 2 * radius, tipDiameter: 2 * tipRadius, coneHeight }, liftMm: 0 }
}
