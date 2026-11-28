// 2D Adaptive corner load guard (beta safety fix, 11-27).
//
// The shared load-feed pass (kernel/estimators/loadFeed.ts) reads the stock on a 0.25 mm column
// grid. Where 2D Adaptive runs into a sharp inside corner (the last wall lap, the corner clean-up
// stub, a ring wrapping an island) the cutter takes about twice its normal chip for the last
// 0.2-0.5 mm, and that grid reads it low, so those spans post the full feed: the exact load
// measure (SPEC 4.7) reads 3.0-3.3 mm on a 1.5 mm stepover there.
//
// This pass measures the material each step really removes and lowers the feed over a span that
// would cut harder than the normal load allows. Feeds only: no point moves, so it cannot gouge
// or change the gap kept to standing stock. It never raises a feed, posts below the shared
// floor (half the cutting feed) only as the tip rule below allows, and leaves entries (helix,
// ramp, plunge) alone.
//
// Material removed: per level, what the cutter has swept, kept exactly along rows 0.05 mm apart.
// Each 0.05 mm of path sweeps the cutter's disc; the stock it had not swept, over that path
// length, is the width that step cut (a straight pass of width ae reads ae). Without a stock
// model every point starts as stock: a point the cutter never reaches never counts, and air (a
// cleared earlier operation) only reads as extra load, so a wrong guess slows a span, never
// speeds one.
//
// Where half feed would still leave a corner over the load (a lead or lap curling into a square
// corner can take 2.7 x the stepover), the Owner 11-13 tip rule applies: below the floor over at
// most 2 mm, never under 0.2 of the cutting feed.

import type { ToolpathMove } from '../../types'
import { effectiveMoveRole, isStockCuttingRole } from '../../kernel/linking/moveRoles'
import { LOAD_FEED_FLOOR, LOAD_FEED_TIP_RUN_MM, loadFeedRung } from '../../kernel/estimators/loadFeed'

/** A span is slowed where width x feed would pass this share of the normal cut (stepover at the
 *  cutting feed): under the spec's 1.2 x ceiling with room for a finer reading. */
export const LOAD_GUARD_TRIGGER = 1.1
const TIP_RUNG_STEP = 0.05
const TIP_RUNG_MIN = 0.2
/** The slowed span starts this far (mm of cutting path) before the first over-loaded step and
 *  ends this far after the last, so one slow F covers the whole corner (2 mm, the shared
 *  pass's shortest held feed). */
export const LOAD_GUARD_BEFORE_MM = 1.5
export const LOAD_GUARD_AFTER_MM = 0.5

const ROW = 0.025
const STEP = 0.1
const FINE_STEP = 0.05
const MIN_STEP = 0.01
const ENTRY_ROLES = new Set(['helix', 'ramp', 'plunge'])
const EPS_Z = 1e-6

/** Is there stock at (x, y) at height z before this operation? Defaults to everywhere. */
export type StockAt = (x: number, y: number, z: number) => boolean

export interface LoadGuardInput {
  normalWidthMm: number
  cutFeedMmMin: number
  toolDiameterMm: number
  stockAt?: StockAt
}

export interface LoadGuardStats {
  /** Widest load before the guard: removed width x posted feed / (stepover x cutting feed). */
  maxRatioBefore: number
  /** The same after the guard. */
  maxRatioAfter: number
  /** Cutting length posted slower by the guard, mm. */
  slowedMm: number
  /** Separate slowed spans. */
  spans: number
}

/** What the cutter has swept at one level: per row of the level (ROW mm apart), the union of
 *  the cutter's chords there as sorted, separate [start, end] pairs. Exact along each row. */
class SweptRows {
  private rows: (number[] | undefined)[] = []
  private base = 0
  /** Adds [a, b] to row j; calls gap(x0, x1) for each stretch of it not swept before. */
  add(j: number, a: number, b: number, gap: (x0: number, x1: number) => void): void {
    if (this.rows.length === 0) this.base = j
    if (j < this.base) { this.rows = [...new Array<undefined>(this.base - j), ...this.rows]; this.base = j }
    const row = this.rows[j - this.base]
    if (!row) { this.rows[j - this.base] = [a, b]; gap(a, b); return }
    // first pair ending at or after a
    let lo = 0, hi = row.length / 2
    while (lo < hi) { const mid = (lo + hi) >> 1; if (row[2 * mid + 1] < a) lo = mid + 1; else hi = mid }
    const n = row.length / 2
    if (lo < n && row[2 * lo] <= a && row[2 * lo + 1] >= b) return   // already swept
    let k = lo, x = a, start = a, end = b
    while (k < n && row[2 * k] <= b) {
      const s0 = row[2 * k], e0 = row[2 * k + 1]
      if (s0 > x) gap(x, s0)
      x = Math.max(x, e0)
      start = Math.min(start, s0); end = Math.max(end, e0)
      k++
    }
    if (x < b) gap(x, b)
    if (k - lo === 1) { row[2 * lo] = start; row[2 * lo + 1] = end }
    else row.splice(2 * lo, 2 * (k - lo), start, end)
  }
}

interface Pt { x: number; y: number; z: number }

/** Sweep the cutter's disc at p into the level; return the stock area it had not swept (mm^2).
 *  q, the previous position on this level, is already swept: on each row only the part of
 *  p's chord outside q's chord can be new. */
function sweepStep(map: SweptRows, p: Pt, q: Pt | undefined, r: number, level: number, stockAt: StockAt | undefined): number {
  let area = 0, cy = 0
  const gap = stockAt
    ? (x0: number, x1: number) => {
      const n = Math.max(1, Math.ceil((x1 - x0) / ROW)), d = (x1 - x0) / n
      for (let k = 0; k < n; k++) if (stockAt(x0 + (k + 0.5) * d, cy, level)) area += d * ROW
    }
    : (x0: number, x1: number) => { area += (x1 - x0) * ROW }
  const r2 = r * r
  const j0 = Math.ceil((p.y - r) / ROW - 0.5), j1 = Math.floor((p.y + r) / ROW - 0.5)
  for (let j = j0; j <= j1; j++) {
    cy = (j + 0.5) * ROW
    const h = r2 - (cy - p.y) * (cy - p.y)
    if (h <= 0) continue
    const w = Math.sqrt(h), a = p.x - w, b = p.x + w
    const hq = q ? r2 - (cy - q.y) * (cy - q.y) : 0
    if (hq <= 0) { map.add(j, a, b, gap); continue }
    const wq = Math.sqrt(hq), qa = q!.x - wq, qb = q!.x + wq
    if (a < qa) map.add(j, a, Math.min(b, qa), gap)
    if (b > qb) map.add(j, Math.max(a, qb), b, gap)
  }
  return area
}

function arcPoints(a: ToolpathMove, b: ToolpathMove): { pts: Pt[]; ts: number[] } {
  const cx = b.cx as number, cy = b.cy as number
  const rr = Math.hypot(a.x - cx, a.y - cy)
  const a0 = Math.atan2(a.y - cy, a.x - cx)
  let a1 = Math.atan2(b.y - cy, b.x - cx)
  if (b.type === 'arc_ccw') { while (a1 <= a0 + 1e-12) a1 += 2 * Math.PI } else { while (a1 >= a0 - 1e-12) a1 -= 2 * Math.PI }
  const n = Math.max(1, Math.ceil((Math.abs(a1 - a0) * rr) / FINE_STEP))
  const pts: Pt[] = [], ts: number[] = []
  for (let k = 1; k <= n; k++) {
    const t = k / n, ang = a0 + (a1 - a0) * t
    pts.push({ x: cx + rr * Math.cos(ang), y: cy + rr * Math.sin(ang), z: a.z + (b.z - a.z) * t }); ts.push(t)
  }
  return { pts, ts }
}

function linePoints(a: ToolpathMove, b: ToolpathMove): { pts: Pt[]; ts: number[] } {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / FINE_STEP))
  const pts: Pt[] = [], ts: number[] = []
  for (let k = 1; k <= n; k++) {
    const t = k / n
    pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }); ts.push(t)
  }
  return { pts, ts }
}

const isArc = (m: ToolpathMove) => (m.type === 'arc_cw' || m.type === 'arc_ccw') && typeof m.cx === 'number' && typeof m.cy === 'number' && (m.arcPlane ?? 'xy') === 'xy'
const cuts = (m: ToolpathMove) => m.type !== 'rapid' && isStockCuttingRole(effectiveMoveRole(m))

/** One measured step of judged cutting (about STEP of path, across move ends): its length, the
 *  width it cut, where it ends along the stretch (s), the fastest feed it posts. */
export interface Step { len: number; width: number; s: number; feed: number; rung: number }
/** The part of a judged move up to `t` (from the previous piece's t, or 0) belongs to `step`. */
interface Piece { move: number; t: number; step: number }

/** What each step of the program removes, judged on horizontal cuts that are not entries. Steps
 *  run on across short moves (a fillet of 0.01 mm moves is measured over 0.1 mm of path). */
export function measureRemovedWidths(moves: readonly ToolpathMove[], radius: number, stockAt?: StockAt, cutFeed = 0): { steps: Step[]; pieces: Piece[] } {
  // The level each move sweeps: a horizontal move its own Z, an entry (or any descending cut)
  // the Z of the next horizontal cut, which is the slab it opens.
  const level: (number | undefined)[] = new Array(moves.length).fill(undefined)
  let next: number | undefined
  for (let i = moves.length - 1; i >= 1; i--) {
    const a = moves[i - 1], b = moves[i]
    const flat = Math.abs(a.z - b.z) < EPS_Z
    if (flat && cuts(b)) next = b.z
    if (b.type === 'rapid') continue
    if (flat) level[i] = b.z
    else if (cuts(b) && b.z < a.z) level[i] = next
  }
  const judgedAt = (i: number) => { const a = moves[i - 1], b = moves[i]; return level[i] !== undefined && Math.abs(a.z - b.z) < EPS_Z && cuts(b) && !ENTRY_ROLES.has(effectiveMoveRole(b)) }
  const maps = new Map<number, SweptRows>()
  const keyOf = (z: number) => Math.round(z * 1e4)
  const steps: Step[] = [], pieces: Piece[] = []
  // q: where the last sample swept; acc: path since then; area accrues only at samples.
  let q: Pt | undefined, here: Pt | undefined, acc = 0, s = 0, feed = 0, map: SweptRows | undefined, lz = 0
  let judging = false, stretchKey: string | undefined, lastWidth = 0
  const sample = (p: Pt, judged: boolean) => {
    const area = sweepStep(map!, p, q, radius, lz, stockAt)
    if (judged && q && acc > 1e-9) {
      const width = acc >= MIN_STEP ? area / acc : lastWidth
      s += acc; steps.push({ len: acc, width, s, feed, rung: 1 }); lastWidth = width
    }
    q = p; acc = 0; feed = 0
  }
  const flush = () => { if (here && map && acc > 1e-9) sample(here, judging) }
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i], z = level[i]
    const judged = judgedAt(i)
    const key = z === undefined ? undefined : `${keyOf(z)}:${judged}`
    if (key !== stretchKey) {
      flush()
      if (z === undefined || !stretchKey || stretchKey.split(':')[0] !== key!.split(':')[0]) q = undefined
      stretchKey = key; judging = judged; lastWidth = 0; s += 1e6
      if (z !== undefined) { lz = z; map = maps.get(keyOf(z)); if (!map) { map = new SweptRows(); maps.set(keyOf(z), map) } }
    }
    if (z === undefined) { here = undefined; continue }
    if (!q) { q = { x: a.x, y: a.y, z: a.z }; sweepStep(map!, q, undefined, radius, lz, stockAt) }
    here = { x: a.x, y: a.y, z: a.z }
    const { pts, ts } = isArc(b) ? arcPoints(a, b) : linePoints(a, b)
    const moveLength = pts.reduce((acc2, p, k) => acc2 + Math.hypot(p.x - (k ? pts[k - 1].x : a.x), p.y - (k ? pts[k - 1].y : a.y)), 0)
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]
      acc += Math.hypot(p.x - here.x, p.y - here.y)
      here = p
      if (judged) feed = Math.max(feed, b.feed ?? cutFeed)
      // the last STEP into a move's end (a corner) is read twice as finely
      const pitch = judged && (1 - ts[k]) * moveLength < STEP ? FINE_STEP : STEP
      if (acc >= 0.98 * pitch) {
        sample(p, judged)
        if (judged) pieces.push({ move: i, t: ts[k], step: steps.length - 1 })
      }
    }
    // A move ends where the path may turn into a corner: its last stretch is read on its own (a
    // corner's peak sits in the last few hundredths of a millimetre and would otherwise be read
    // together with the path leaving it). Under MIN_STEP it runs on into the next move.
    if (judged && acc >= MIN_STEP) { sample(here, true); pieces.push({ move: i, t: 1, step: steps.length - 1 }) }
    else if (judged && acc > 1e-9) pieces.push({ move: i, t: 1, step: steps.length })
  }
  flush()
  return { steps, pieces }
}

/** Lower the feed over every span of 2D Adaptive that would cut harder than the normal load. */
export function guardAdaptiveCornerLoad(moves: readonly ToolpathMove[], input: LoadGuardInput): { moves: ToolpathMove[]; stats: LoadGuardStats } {
  const { normalWidthMm: normal, cutFeedMmMin: cutFeed, toolDiameterMm: dia } = input
  const stats: LoadGuardStats = { maxRatioBefore: 0, maxRatioAfter: 0, slowedMm: 0, spans: 0 }
  if (!(normal > 0) || !(cutFeed > 0) || !(dia > 0) || moves.length < 2) return { moves: [...moves], stats }
  const { steps, pieces } = measureRemovedWidths(moves, dia / 2, input.stockAt, cutFeed)
  const ratio = (st: Step, feed: number) => (st.width * feed) / (normal * cutFeed)
  // Each over-loaded step asks for the rung that brings its own width back to the normal load.
  const want = steps.map(st => {
    const r0 = ratio(st, st.feed)
    stats.maxRatioBefore = Math.max(stats.maxRatioBefore, r0)
    return r0 > LOAD_GUARD_TRIGGER ? loadFeedRung(normal / st.width) : 1
  })
  // Where even the floor leaves the step over the trigger (a lead or lap curling into a square
  // corner reads up to 2.7 x the stepover), the Owner 11-13 tip rule applies: below the floor,
  // in 0.05 steps down to 0.2, only when that stretch is at most LOAD_FEED_TIP_RUN_MM long.
  const deep = (k: number) => steps[k].width * LOAD_FEED_FLOOR / normal > LOAD_GUARD_TRIGGER && want[k] <= LOAD_FEED_FLOOR
  for (let k = 0; k < steps.length; k++) {
    if (!deep(k)) continue
    let end = k
    while (end + 1 < steps.length && deep(end + 1) && steps[end + 1].s - steps[end].s <= steps[end + 1].len + 1e-6) end++
    if (steps[end].s - steps[k].s + steps[k].len <= LOAD_FEED_TIP_RUN_MM + 1e-9)
      for (let j = k; j <= end; j++) want[j] = Math.max(TIP_RUNG_MIN, Math.floor((normal / steps[j].width) / TIP_RUNG_STEP + 1e-9) * TIP_RUNG_STEP)
    k = end
  }
  // Each ask holds over a window of cutting path around its step; the slowest covering ask wins.
  for (let k = 0; k < steps.length; k++) {
    const rung = want[k]
    if (rung >= 1) continue
    const st = steps[k]
    for (let j = k; j >= 0 && st.s - steps[j].s <= LOAD_GUARD_BEFORE_MM; j--) steps[j].rung = Math.min(steps[j].rung, rung)
    for (let j = k + 1; j < steps.length && steps[j].s - st.s <= LOAD_GUARD_AFTER_MM; j++) steps[j].rung = Math.min(steps[j].rung, rung)
  }
  const after = (st: Step) => st.rung < 1 ? Math.min(st.feed, Math.round(cutFeed * st.rung)) : st.feed
  // The load left (each step's width at the feed it now posts), the length slowed and its spans.
  let inSpan = false
  for (const st of steps) {
    const f = after(st)
    stats.maxRatioAfter = Math.max(stats.maxRatioAfter, ratio(st, f))
    const slowed = f < st.feed
    if (slowed) { stats.slowedMm += st.len; if (!inSpan) stats.spans++ }
    inSpan = slowed
  }
  // Per move, its pieces in order. A line splits where its posted feed changes; an arc keeps
  // one F, its slowest piece's (as in the shared pass).
  const piecesOf = new Map<number, Piece[]>()
  for (const pc of pieces) { const list = piecesOf.get(pc.move); if (list) list.push(pc); else piecesOf.set(pc.move, [pc]) }
  const out: ToolpathMove[] = [moves[0]]
  for (let i = 1; i < moves.length; i++) {
    const b = moves[i], own = piecesOf.get(i)
    const own0 = b.feed ?? cutFeed
    const postedOf = (pc: Piece) => { const rung = steps[pc.step]?.rung ?? 1; return rung < 1 ? Math.min(own0, Math.round(cutFeed * rung)) : b.feed }
    if (!own || own.every(pc => postedOf(pc) === b.feed)) { out.push(b); continue }
    if (isArc(b)) { out.push({ ...b, feed: Math.min(...own.map(pc => postedOf(pc) ?? own0)) }); continue }
    const a = moves[i - 1]
    for (let k = 0; k < own.length; k++) {
      const f = postedOf(own[k])
      if (k + 1 < own.length && postedOf(own[k + 1]) === f) continue
      const t = own[k].t
      const at = k + 1 < own.length ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t } : { x: b.x, y: b.y, z: b.z }
      out.push({ ...b, ...at, feed: f })
    }
  }
  return { moves: out, stats }
}

/** The stock before this operation, from what the worker was handed: the remaining-stock map
 *  when an earlier operation ran, else the stock block, else none (every cell is stock). */
export function stockAtFrom(remaining: { bounds: { minX: number; minY: number }; nx: number; ny: number; resolutionMm: number; topZ: Float32Array } | undefined,
  block: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | undefined): StockAt | undefined {
  if (remaining && remaining.topZ.length === remaining.nx * remaining.ny && remaining.resolutionMm > 0) {
    const { bounds, nx, ny, resolutionMm: res, topZ } = remaining
    return (x, y, z) => {
      const i = Math.floor((x - bounds.minX) / res), j = Math.floor((y - bounds.minY) / res)
      if (i < 0 || j < 0 || i >= nx || j >= ny) return false
      return topZ[j * nx + i] > z + 0.01
    }
  }
  if (block) return (x, y, z) => x >= block.min.x && x <= block.max.x && y >= block.min.y && y <= block.max.y && z < block.max.z - 0.01
  return undefined
}
