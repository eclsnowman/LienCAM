// Spec FD9/FD10 (DRAFT, awaiting the Architect's ruling): ball finishing through the shared
// chip-feed pass (kernel/estimators/chipFeed), on the stock the earlier operations left (or the
// raw block when nothing ran before), replayed at a cell fine enough to see the stepover.
import type { Operation, Tool, ToolpathMove } from '../../types'
import { ZDexelField, removeSweep } from '../../cam3d/stock'
import type { CutterSpec } from '../../cam3d/kernel/types'
import { CHIP_FEED_RAISE_DEFAULT, raiseFeedsToChip, type ChipFeedStats } from '../../kernel/estimators/chipFeed'
import { resolveFeedrates } from './feedrates'
import { shapedChipMm } from './shapedChip'
import type { StockState } from './stockState'
import { cutterForReplay, isReplayTravel, replayRemove } from '../analysis/toolpathReplay'
import { sampleArcMovesForLinearConsumers } from './toolpathArcSampling'

type Preceding = readonly { enabled: boolean; status: string; tool: Tool | undefined; toolpathMoves: readonly ToolpathMove[] | undefined }[]

/** The quality capture's own replay (toolpathQualityCapture): every earlier cutting move swept into
 *  the raw block at the fine cell. The coarse remaining columns under-read a thin wall or cusp. */
function replayedField(preceding: Preceding, box: Box, cell: number): ZDexelField | null {
  const used = preceding.filter(p => p.enabled && p.status === 'ready' && p.tool && p.toolpathMoves?.length)
  if (!used.length) return null
  const field = ZDexelField.fromBox(box, cell, CELL_BUDGET)
  for (const earlier of used) {
    let cutter
    try { cutter = cutterForReplay(earlier.tool!) } catch { return null }
    const moves = sampleArcMovesForLinearConsumers([...earlier.toolpathMoves!], { maxChordMm: .25, maxAngleDeg: 2, maxSegmentsPerArc: 65536 })
    for (let i = 1; i < moves.length; i++) {
      const a = moves[i - 1], b = moves[i]
      if (!isReplayTravel(b)) replayRemove(field, { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }, cutter)
    }
  }
  return field
}

type Box = { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
/** Columns the replay may allocate; a larger stock coarsens the cell instead. */
const CELL_BUDGET = 2_000_000

/** Fine stock for the replay: the earlier operations' columns sampled at `cell`, or the raw box. */
function incomingField(remaining: StockState | undefined, box: Box | undefined, cell: number): ZDexelField | null {
  if (remaining) {
    const b = remaining.bounds
    const field = ZDexelField.fromBox({ minX: b.minX, minY: b.minY, minZ: remaining.bottomZ, maxX: b.maxX, maxY: b.maxY, maxZ: b.maxZ }, cell, CELL_BUDGET)
    const tops = new Float64Array(field.nx * field.ny)
    for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
      const si = Math.min(remaining.nx - 1, Math.max(0, Math.floor((field.centerX(i) - b.minX) / remaining.resolutionMm)))
      const sj = Math.min(remaining.ny - 1, Math.max(0, Math.floor((field.centerY(j) - b.minY) / remaining.resolutionMm)))
      tops[j * field.nx + i] = Math.max(remaining.bottomZ, remaining.topZ[sj * remaining.nx + si])
    }
    return ZDexelField.fromColumnTops(field, tops, remaining.bottomZ)
  }
  return box ? ZDexelField.fromBox(box, cell, CELL_BUDGET) : null
}

export function raiseBallFinishFeedsToChip(input: {
  moves: ToolpathMove[]; tool: Tool; op: Operation; remaining: StockState | undefined; stockBounds: Box | undefined
  /** The earlier operations' own moves, in the moves' frame: replayed at the fine cell when given. */
  preceding?: Preceding
  /** Turn the chip-feed raise on (off by default for rc1, CHIP_FEED_RAISE_DEFAULT). */
  enabled?: boolean
  /** The machine's feed ceiling, mm/min (machineFeedCeiling). */
  maxFeedMmMin?: number
  /** The Z axis's feed ceiling, mm/min (machineZFeedCeiling). */
  maxZFeedMmMin?: number
}): { moves: ToolpathMove[]; stats: ChipFeedStats | null } {
  const { tool, op } = input
  const unchanged = { moves: input.moves, stats: null }
  // Speed plan S1: the raise is off (rc1), so skip the fine stock replay it would read. The kernel
  // pass returns every feed as it came when off; this returns the same moves without the replay.
  if (!(input.enabled ?? CHIP_FEED_RAISE_DEFAULT)) return { moves: [...input.moves], stats: { raisedMm: 0, contactMm: 0, maxShare: 1 } }
  if (tool.type !== 'ball_end_mill' || !(tool.diameter > 0)) return unchanged
  const rpm = op.feedrateOverride?.enabled ? op.feedrateOverride.rpm : tool.feedsAndSpeeds?.default?.rpm
  if (!(typeof rpm === 'number' && rpm > 0) || !(tool.numberOfFlutes > 0)) return unchanged
  // At least four cells per stepover, the quality capture's own rule (a scallop target's stepover
  // is 2 sqrt(R^2 - (R - h)^2)): a coarser grid misses the ridge a descending move meets.
  const params = op.params as { stepover?: unknown; scallopHeight?: unknown }, R = tool.diameter / 2
  const stepover = typeof params.scallopHeight === 'number' ? 2 * Math.sqrt(Math.max(0, R * R - (R - params.scallopHeight) ** 2))
    : typeof params.stepover === 'number' ? params.stepover : Infinity
  const cell = Math.min(0.25, tool.diameter / 16, stepover > 0 ? stepover / 4 : Infinity)
  const field = (input.preceding && input.stockBounds ? replayedField(input.preceding, input.stockBounds, cell) : null)
    ?? incomingField(input.remaining, input.stockBounds, cell)
  if (!field) return unchanged
  const cutter: CutterSpec = { kind: 'ball', diameter: tool.diameter }
  const seg = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => ({ x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z })
  const { moves, stats } = raiseFeedsToChip(input.moves, {
    chip: (a, b, fz) => shapedChipMm(field, seg(a, b), cutter, fz),
    remove: (a, b) => { removeSweep(field, seg(a, b), cutter) },
  }, { cutFeedMmMin: resolveFeedrates(tool, op.feedrateOverride).feedRate, rpm, flutes: tool.numberOfFlutes, arcStepMm: field.cell, enabled: input.enabled, maxFeedMmMin: input.maxFeedMmMin, maxZFeedMmMin: input.maxZFeedMmMin })
  return { moves, stats }
}
