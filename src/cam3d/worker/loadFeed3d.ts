// P1-T2 (spec T2; Architect ruling 11-12): Adaptive 3D through the one shared load-feed pass.
//
// The rough is planned here in the cam3d worker, where its starting stock lives, but its feeds
// are resolved later on the main thread (irToToolpathMoves). So the pass runs here on a mirror of
// the IR at a unit cutting feed, and each scaled move carries its share of the cutting feed as
// IrMove.loadScale; the conversion posts min(role feed, cutting feed x share). Feeds only: a split
// move keeps its role and every other field, and no point moves.

import { scaleFeedsToLoad } from '../../kernel/estimators/loadFeed'
// The rough's planner and engagement gate read the pass's floor and its sharp-tip run (Owner 11-13)
// through this adapter, the one cam3d edge to the shared load-feed pass (WO-2904 boundary).
export { LOAD_FEED_FLOOR, LOAD_FEED_TIP_RUN_MM } from '../../kernel/estimators/loadFeed'
import { loadFeedProbeOnField, chipProbeOnLoadProbe } from '../../lib/cam/loadFeedProbe'
import { raiseFeedsToChip } from '../../kernel/estimators/chipFeed'
import type { ZDexelField } from '../stock'
import type { IrMove, ToolpathIR } from '../ir/types'
import type { ToolpathMove } from '../../types'
import { levelJobsAtOnce, levelBounds, limitedRunner, packGeometry, restoreField, snapshotField, unpackGeometry, type FieldSnapshot, type PackedPath } from '../rough/levelLinkProof'

// Pack v4: the same pass one depth level at a time. A level's job replays the stock removal of the path before
// it (nothing measured, nothing changed) and scales only its own moves, so levels run on the planner workers at
// the same time. The split is by the path (levelBounds), so the result is the same with or without workers.
export interface FeedScaleJob { moves: IrMove[]; prefix?: PackedPath; stock: FieldSnapshot; toolDiameterMm: number; stepoverMm: number }
export interface FeedScalePool { scaleFeeds?(job: FeedScaleJob, signal?: AbortSignal): Promise<IrMove[]> }

export function runFeedScaleJob(job: FeedScaleJob, onProgress?: (fraction: number) => void): IrMove[] {
  const prefix = job.prefix ? unpackGeometry(job.prefix) : []
  const all = prefix.length > 0 ? prefix.concat(job.moves) : job.moves
  const scaled = scaleIrFeedsToLoad({ moves: all } as ToolpathIR, restoreField(job.stock), job.toolDiameterMm, job.stepoverMm, onProgress, prefix.length)
  return prefix.length > 0 ? scaled.moves.slice(prefix.length) : scaled.moves
}

/** Undefined when the stock has no snapshot form (the caller runs the single pass). */
export async function scaleIrFeedsToLoadByLevel(ir: ToolpathIR, stock: ZDexelField, toolDiameterMm: number, stepoverMm: number,
  pool: FeedScalePool | undefined, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<ToolpathIR | undefined> {
  const snapshot = snapshotField(stock)
  if (snapshot === undefined) return undefined
  if (!(stepoverMm > 0) || !(toolDiameterMm > 0) || ir.moves.length < 2) return ir
  const bounds = levelBounds(ir.moves)
  let done = 0
  const atMost = limitedRunner(levelJobsAtOnce(ir.moves.length))
  const pieces = await Promise.all(bounds.slice(0, -1).map((start, k) => {
    const job: FeedScaleJob = { moves: ir.moves.slice(start, bounds[k + 1]), ...(start > 0 ? { prefix: packGeometry(ir.moves, start) } : {}),
      stock: snapshot, toolDiameterMm, stepoverMm }
    const settle = (moves: IrMove[]) => { onProgress?.(++done / (bounds.length - 1)); return moves }
    const inline = () => runFeedScaleJob(job, fraction => onProgress?.((done + fraction) / (bounds.length - 1)))
    const scale = pool?.scaleFeeds?.bind(pool)
    return scale !== undefined
      ? atMost(() => scale(job, signal)).catch(error => { if (signal?.aborted) throw error; console.warn(`[adaptive-planner-pool] scaling a level's feeds in-line instead: ${String(error)}`); return inline() }).then(settle)
      : Promise.resolve(settle(inline()))
  }))
  return { ...ir, moves: pieces.flat() }
}

/** The unit cutting feed of the mirror; any value works, this one keeps rung rounding exact. */
const UNIT_FEED = 1000

type Mirrored = ToolpathMove & { irIndex: number }

export function scaleIrFeedsToLoad(ir: ToolpathIR, stock: ZDexelField, toolDiameterMm: number, stepoverMm: number, onProgress?: (fraction: number) => void, replayOnlyBefore?: number): ToolpathIR {
  if (!(stepoverMm > 0) || !(toolDiameterMm > 0) || ir.moves.length < 2) return ir
  let px = 0, py = 0
  const mirror: Mirrored[] = ir.moves.map((m, irIndex) => {
    const move: Mirrored = m.t === 'arc'
      ? { type: m.cw === true ? 'arc_cw' : 'arc_ccw', x: m.x, y: m.y, z: m.z, cx: px + (m.i ?? 0), cy: py + (m.j ?? 0), irIndex }
      : { type: m.t, x: m.x, y: m.y, z: m.z, irIndex }
    if (m.t !== 'rapid') move.feed = UNIT_FEED
    if (m.role !== undefined) move.role = m.role
    if (m.motionRole) move.motionRole = m.motionRole
    px = m.x; py = m.y
    return move
  })
  const probe = loadFeedProbeOnField(stock, toolDiameterMm, true)
  const loaded = scaleFeedsToLoad(mirror, probe, {
    normalWidthMm: stepoverMm, cutFeedMmMin: UNIT_FEED, toolDiameterMm, sampleMm: probe.sampleMm, onProgress,
    ...(replayOnlyBefore ? { replayOnlyBefore } : {}),
  })
  // Spec FD9/FD10 (DRAFT, owner Q3): thin cuts rise toward the feed per tooth, on a fresh replay.
  const fresh = loadFeedProbeOnField(stock, toolDiameterMm, true)
  const raised = raiseFeedsToChip(loaded.moves, chipProbeOnLoadProbe(fresh, toolDiameterMm), { cutFeedMmMin: UNIT_FEED, rpm: 1, flutes: 1, arcStepMm: fresh.sampleMm, ...(replayOnlyBefore ? { replayOnlyBefore } : {}) })
  const moves = raised.moves
  if (loaded.stats.scaledMm === 0 && raised.stats.raisedMm === 0) return ir
  const out: IrMove[] = (moves as Mirrored[]).map(m => {
    const base = ir.moves[m.irIndex]
    const move: IrMove = m.x === base.x && m.y === base.y && m.z === base.z ? { ...base } : { ...base, x: m.x, y: m.y, z: m.z }
    if (base.t !== 'rapid' && m.feed !== undefined && m.feed !== UNIT_FEED) move.loadScale = m.feed / UNIT_FEED
    return move
  })
  return { ...ir, moves: out }
}
