// Spec ST6 / L3 / S1 / S2 / L7: the ONE shared proof for crossing an open-air stretch at depth.
//
// A family hands over a stretch of its own fed path that it has already judged to cut
// nothing (that judgement is the family's material question, spec ST5). Whether the tool
// may cross that stretch at rapid is a link question, answered here and nowhere else:
//
//  - Stock (L3): the flat full-width cutter grown by the standing-stock gap plus the
//    stock grid's half-cell diagonal meets no standing material at the crossing height.
//  - Rapid motion (S2): a G0 is not interpolated, so each line is proved at the lower of
//    its two ends, and a rising leg is never a rapid here (no lift is ever added).
//  - Workholding (S1): the whole tool assembly keeps clear of every modelled clamp, vise
//    and fixture along the line that will actually run.
//  - Known space only: at or below the stock model's bottom the model knows nothing (the
//    table, a spoilboard, a vise). A breakthrough pass there reads as air but is never a
//    rapid. Unknown is never permission (the linking README's rule).
//
// The straight line from the start to the resume point is tried first. When it is not
// proved, the stretch is walked from its start: from each point the tool takes the longest
// proved straight rapid among a few later points of the same stretch (the end, a later
// visit to the same XY - a whole emptied lap becomes one drop - then halving spans), so an
// emptied ring is not traced point by point at G0. A leg with no proved rapid stays exactly
// the feed move the family authored. Nothing here cuts, lifts or refuses.

import type { IrMove } from './ir'
import { linkRuntime, type CutterSpec, type LinearSweep, type StockField } from './runtime'
import { standoffMm } from './standoffs'
import { workholdingClear, type LinkWorkholdingProof } from './workholdingProof'

type Point = { x: number; y: number; z: number }

export interface OpenAirCrossingInput {
  /** Where the tool stands when the stretch begins. */
  from: Point
  /** The authored fed path across the stretch; its last point is where cutting resumes. */
  path: readonly Point[]
  cutter: CutterSpec
  /** Live stock as of this stretch (no future cut credited). */
  stock: StockField
  /** The bottom of the stock model. A rapid whose lower end is not above it is never proved. */
  stockBottomZ: number
  /** Modelled workholding; absent only when the setup models none. */
  workholding?: LinkWorkholdingProof
  /** Uncertainty of the stock columns; defaults to the half-cell diagonal. */
  proofMarginMm?: number
}

export interface OpenAirCrossingStep {
  /** Index into `path` of the point this step ends on. */
  index: number
  /** True: one proved straight rapid from where the tool stands to that point (any path
   *  points in between are left out). False: the authored feed leg to that point, unchanged. */
  rapid: boolean
}

export interface OpenAirCrossing {
  /** True when the whole stretch is one straight rapid to the resume point. */
  straight: boolean
  /** What to publish, in order; always ends on the last path point. */
  steps: OpenAirCrossingStep[]
  /** How many proved rapids the crossing holds. */
  proved: number
}

/** The published rapid for a proved step. */
export const openAirRapid = (p: Point): IrMove => ({ x: p.x, y: p.y, z: p.z, t: 'rapid', role: 'rapid' })

/** One straight rapid a -> b at depth: stock gap at the lower end, then the workholding. */
export function openAirRapidProved(a: Point, b: Point, input: Pick<OpenAirCrossingInput, 'cutter' | 'stock' | 'stockBottomZ' | 'workholding' | 'proofMarginMm'>): boolean {
  if (!(b.z <= a.z + 1e-9)) return false
  if (![a.x, a.y, a.z, b.x, b.y, b.z].every(Number.isFinite)) return false
  const { cutter, stock } = input
  if (cutter.kind !== 'flat' && cutter.kind !== 'ball' && cutter.kind !== 'bull') return false
  const runtime = linkRuntime()
  const margin = input.proofMarginMm ?? stock.cell * Math.SQRT1_2
  const envelope: CutterSpec = { kind: 'flat', diameter: cutter.diameter + 2 * (standoffMm('standing_stock') + margin) }
  const z = Math.min(a.z, b.z)
  if (!Number.isFinite(input.stockBottomZ) || !(z > input.stockBottomZ + runtime.intrusionToleranceMm)) return false
  const sweep = { x0: a.x, y0: a.y, z0: z, x1: b.x, y1: b.y, z1: z }
  if (runtime.intrusion(stock, sweep, envelope).intrusionMm > runtime.intrusionToleranceMm) return false
  return workholdingClear(input.workholding, a, [b])
}

/** Architect ruling 2026-11-18 on PR #1309 (spec ST5 / L1, quality first): a family's own
 *  move followed through open air as a fed link, never a G0 at depth. The same proof as the
 *  rapid, on the path that actually runs: every sweep of the move keeps the standing-stock
 *  gap at its own height, in known space, and the whole assembly clears the workholding. */
export function openAirFeedProved(sweeps: readonly LinearSweep[], input: Pick<OpenAirCrossingInput, 'cutter' | 'stock' | 'stockBottomZ' | 'workholding' | 'proofMarginMm'>): boolean {
  if (sweeps.length === 0) return false
  const { cutter, stock } = input
  if (cutter.kind !== 'flat' && cutter.kind !== 'ball' && cutter.kind !== 'bull') return false
  const runtime = linkRuntime()
  const margin = input.proofMarginMm ?? stock.cell * Math.SQRT1_2
  const envelope: CutterSpec = { kind: 'flat', diameter: cutter.diameter + 2 * (standoffMm('standing_stock') + margin) }
  if (!Number.isFinite(input.stockBottomZ)) return false
  for (const sweep of sweeps) {
    if (![sweep.x0, sweep.y0, sweep.z0, sweep.x1, sweep.y1, sweep.z1].every(Number.isFinite)) return false
    if (!(Math.min(sweep.z0, sweep.z1) > input.stockBottomZ + runtime.intrusionToleranceMm)) return false
    if (runtime.intrusion(stock, sweep, envelope).intrusionMm > runtime.intrusionToleranceMm) return false
  }
  const first = sweeps[0]
  return workholdingClear(input.workholding, { x: first.x0, y: first.y0, z: first.z0 }, sweeps.map(s => ({ x: s.x1, y: s.y1, z: s.z1 })))
}

/** The crossing for one open-air stretch, or null when no part of it is proved. */
export function planOpenAirCrossing(input: OpenAirCrossingInput): OpenAirCrossing | null {
  const { from, path } = input
  if (path.length === 0) return null
  const last = path.length - 1
  if (openAirRapidProved(from, path[last], input)) return { straight: true, steps: [{ index: last, rapid: true }], proved: 1 }
  // Later visits to the same XY, so a lap that returns over its own start is one drop.
  const key = (p: Point) => `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)}`
  const lastVisit = new Map<string, number>()
  path.forEach((p, i) => lastVisit.set(key(p), i))
  const steps: OpenAirCrossingStep[] = []
  let at = -1, proved = 0
  while (at < last) {
    const here = at < 0 ? from : path[at]
    const targets = [last, lastVisit.get(key(here)) ?? -1]
    for (let span = (last - at) >> 1; span > 1; span >>= 1) targets.push(at + span)
    targets.push(at + 1)
    const tried = new Set<number>()
    let reached = -1
    for (const target of targets) {
      if (target <= at || tried.has(target)) continue
      tried.add(target)
      if (openAirRapidProved(here, path[target], input)) { reached = target; break }
    }
    if (reached < 0) { at++; steps.push({ index: at, rapid: false }); continue }
    steps.push({ index: reached, rapid: true }); proved++; at = reached
  }
  return proved > 0 ? { straight: false, steps, proved } : null
}
