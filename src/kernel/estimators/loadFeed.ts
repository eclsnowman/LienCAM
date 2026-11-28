// P1-T2 (spec T2; Architect ruling 11-12): one shared load-feed pass for every clearing family.
//
// Cutter load is the engaged width times the emitted feed, against the operation's normal cut
// (its stepover at its cutting feed). Where a cut engages wider than the stepover, its feed is
// scaled down so width x feed stays at the normal cut's, never below FLOOR of the cutting feed:
// Owner 10-17 asked for lighter loads on hobby machines AND warned about rubbing at too low a
// feed, so the floor stays and full slots are fixed in each family's geometry instead.
//
// Feeds only: no point moves. A move whose rung changes part-way is split at that point on its
// own line, and consecutive pieces on one rung post one F. The scale lands on a short rung
// ladder, drops at once and rises only after a held stretch, so the program does not flip F on
// every tiny segment. A feed is never raised.
//
// The kernel knows no stock model: the caller hands in a probe that measures the engaged width
// at a point along a heading and removes each swept move, in program order.

import type { ToolpathMove } from '../../types'

/** Lowest share of the cutting feed this pass will post (Architect 11-12, Owner 10-17). */
export const LOAD_FEED_FLOOR = 0.5
/** The feed shares a scaled cut may post, high to low. Few on purpose: one F per rung. */
export const LOAD_FEED_RUNGS: readonly number[] = [1, 0.9, 0.8, 0.7, 0.6, LOAD_FEED_FLOOR]
/** Shortest path a feed is held for (Architect 11-12): a shorter run joins its slower neighbour. */
export const LOAD_FEED_MIN_RUN_MM = 2
/**
 * Owner 11-13 (sharp inside tips): the last stretch into a tip narrower than the cutter is slowed
 * to fit, below the floor, over at most this much path. Only there: a full-width cut anywhere
 * else is fixed in geometry (FD1, FD12).
 */
export const LOAD_FEED_TIP_RUN_MM = 2
/** Below the floor a tip feed steps by this share of the cutting feed, never under the last one. */
const TIP_RUNG_STEP = 0.05
const TIP_RUNG_MIN = 0.2
/** A tip buries the cutter: engagement at least this share of its diameter. The pass's probe
 *  reads a tip low (M02: 4.9-5.0 mm where the replay reads 5.5-5.7 on a 6 mm cutter). */
const TIP_MIN_WIDTH_SHARE = 0.75
/** The path turns back out of a tip: more than this turn (degrees) where the over-load ends, i.e.
 *  a tip sharper than a square corner. A square (90 deg) ring corner is a corner, not a tip: Owner
 *  ruled pocket corners separately (Q-POCKET-CORNERS (c): a hint suggesting Adaptive). */
const TIP_MIN_TURN_DEG = 91

/** The caller's stock: engaged radial width (mm) of the cutter at a point moving along (dx, dy),
 *  and the removal of one straight sweep once it has been measured. */
export interface LoadProbe {
  measure(x: number, y: number, z: number, dx: number, dy: number): number
  remove(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): void
}

export interface LoadFeedInput {
  /** The operation's normal cut width, mm (its stepover). */
  normalWidthMm: number
  /** The operation's cutting feed, mm/min (the normal cut's feed). */
  cutFeedMmMin: number
  /** Cutter diameter, mm: the held stretch before a feed rises again, and the sample cap. */
  toolDiameterMm: number
  /** Sample spacing along a move, mm (the probe's own resolution). */
  sampleMm: number
  /** Progress only; does not change feed decisions. */
  onProgress?: (fraction: number) => void
  /** Earlier moves rebuild the stock for a 3D level job without being scaled again. */
  replayOnlyBefore?: number
  /** Moves the pass must leave exactly as they are (e.g. an approved helix entry). Their
   *  sweeps still remove stock. */
  keep?: (move: ToolpathMove, index: number) => boolean
  /** F2-2D: the moves are fitted lines and arcs, each spanning what were many planner samples. A move then splits
   *  where its rung changes (an arc into arcs on the same centre, not its lowest rung whole) and where it leaves or
   *  enters air, so a stretch in air keeps its own feed exactly as it did as separate samples. On for the operations
   *  the planar fit turns into arcs; off (unchanged) for the rest, e.g. 2D Adaptive. */
  fitted?: boolean
  /** With `fitted`: an arc the strategy drew itself (not the fit) keeps one F, its lowest rung, as before. */
  drawnArc?: (move: ToolpathMove) => boolean
}

export interface LoadFeedStats {
  /** Cutting length posted below its original feed, mm. */
  scaledMm: number
  /** Cutting length still above the normal load at the floor, mm (a geometry fix is owed). */
  overAtFloorMm: number
  /** Highest load ratio left after scaling (width x feed / normal width x cut feed). */
  maxRatioAfter: number
  /** Widest engaged width over the normal width, before any feed scaling (a full-width corner or ring). */
  maxWidthRatio: number
  /** Moves split because their rung changed part-way. */
  splits: number
  /** Short runs merged into their slower neighbour. */
  merged: number
  /** Moves slowed below the floor into a sharp inside tip (Owner 11-13). */
  tipSlowed?: number
}

const TRAVEL_ROLES = new Set(['rapid', 'link', 'fast_traverse', 'loop_back', 'retract'])
/** Entries are judged by their own rules (helix, ramp and plunge feeds); this pass leaves them be. */
const ENTRY_ROLES = new Set(['helix', 'ramp', 'plunge'])
const isTravel = (m: ToolpathMove) => m.type === 'rapid' || TRAVEL_ROLES.has(String(m.role)) && !m.motionRole

/** The rung a raw scale earns: the highest rung at or below it, never below the floor. */
export function loadFeedRung(raw: number): number {
  for (const rung of LOAD_FEED_RUNGS) if (rung <= raw + 1e-9) return rung
  return LOAD_FEED_FLOOR
}

type Piece = { t: number; rung: number; width: number; air: boolean }
/** Engaged width at or below this is air (probe noise at a grazed column edge is not load). */
const ZERO_ENGAGEMENT_MM = 1e-9

/**
 * Scale each cutting move's feed to the normal load. With `fitted` an arc splits where its rung changes into arcs on its
 * own centre; without it an arc keeps its lowest rung whole. Returns new moves; input untouched.
 */
export function scaleFeedsToLoad(moves: readonly ToolpathMove[], probe: LoadProbe, input: LoadFeedInput): { moves: ToolpathMove[]; stats: LoadFeedStats } {
  const { normalWidthMm: normal, cutFeedMmMin: cutFeed, toolDiameterMm: dia } = input
  const stats: LoadFeedStats = { scaledMm: 0, overAtFloorMm: 0, maxRatioAfter: 0, maxWidthRatio: 0, splits: 0, merged: 0, tipSlowed: 0 }
  if (!(normal > 0) || !(cutFeed > 0) || !(dia > 0) || moves.length < 2) return { moves: [...moves], stats }
  let lastPulse = performance.now()
  const progress = (fraction: number, force = false) => {
    if (!input.onProgress) return
    const now = performance.now()
    if (force || now - lastPulse >= 1000) { lastPulse = now; input.onProgress(fraction) }
  }
  progress(0, true)
  const step = Math.max(0.05, Math.min(input.sampleMm, dia / 4))
  const out: ToolpathMove[] = [moves[0]]
  // Per output move: may the short-run merge lower it (a cut this pass judged, not an entry or
  // a kept move), and the feed it had before this pass.
  const mergeable: boolean[] = [false], before: (number | undefined)[] = [moves[0].feed], source: number[] = [0]
  // Per output move: the widest engagement measured on it (mm), so the short-run merge knows
  // which feeds would put it over the normal load.
  const widths: number[] = [0]
  // Per output move: a stretch of a cut that engages nothing (not travel, an entry or a kept move).
  const air: boolean[] = [false]
  let current = 0
  const emit = (m: ToolpathMove, canMerge: boolean, original: number | undefined, width = 0, inAir = false) => { out.push(m); mergeable.push(canMerge); before.push(original); source.push(current); widths.push(width); air.push(inAir) }
  // Hysteresis: the current rung, and how far the tool has cut since the raw scale last asked
  // for something lower. A rise waits one tool diameter of cutting.
  let held = 1, sinceDrop = Infinity
  for (let i = 1; i < moves.length; i++) {
    progress((i - 1) / (moves.length - 1))
    const a = moves[i - 1], b = moves[i]
    current = i
    const arc = b.type === 'arc_cw' || b.type === 'arc_ccw'
    if (input.replayOnlyBefore !== undefined && i < input.replayOnlyBefore) {
      if (arc) { const points = arcPoints(a, b, step); for (let k = 1; k < points.length; k++) probe.remove(points[k - 1], points[k]) }
      else probe.remove(a, b)
      emit(b, false, b.feed)
      continue
    }
    if (isTravel(b)) {
      // Travel is never measured, so a straight one removes as one sweep: the same swept volume
      // as its samples, without thousands of pieces on a long lift (a 5 m clearance plane).
      if (arc) { const points = arcPoints(a, b, step); for (let k = 1; k < points.length; k++) probe.remove(points[k - 1], points[k]) }
      else probe.remove(a, b)
      // A fresh approach measures afresh: a drop is immediate, so nothing is risked.
      if (b.type === 'rapid') { held = 1; sinceDrop = Infinity }
      emit(b, false, b.feed)
      continue
    }
    const points = arc ? arcPoints(a, b, step) : linePoints(a, b, step)
    const kept = ENTRY_ROLES.has(String(b.role)) || (input.keep?.(b, i) ?? false)
    const pieces: Piece[] = []
    // A vertical move engages nothing sideways (its width is 0 at every sample), so its own
    // samples never read its sweep: it removes as one sweep, not one per sample.
    const vertical = !arc && a.x === b.x && a.y === b.y
    for (let k = 1; k < points.length; k++) {
      if (input.onProgress) progress((i - 1 + k / (points.length - 1)) / (moves.length - 1))
      const p = points[k - 1], q = points[k], len = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z)
      let width = vertical ? 0 : probe.measure(p.x, p.y, p.z, q.x - p.x, q.y - p.y)
      // The 2D fit's pass reads each move's end on the next cut's heading (below), so the end read here is Adaptive's only.
      if (!vertical) width = Math.max(width, removeReadingPeak(probe, p, q, width, normal, k === points.length - 1 && !input.fitted))
      const feed = b.feed ?? cutFeed
      // Spec FD3 (Architect 11-13, medallion ae0a): where the cutter engages nothing it cuts nothing, so
      // it runs at its own feed: no held rung carries into that length. Air is path at lower
      // demand, so it counts toward the one-diameter release like any light cut (FD1).
      // A vertical or zero-length step reads no width because it has no sideways sweep, not
      // because it is in air: it keeps the held rung, so it never costs an F change of its own.
      const air = !kept && !vertical && len > 0 && width <= ZERO_ENGAGEMENT_MM
      // The share of the cutting feed that keeps this width at the normal load.
      const want = loadFeedRung(width > ZERO_ENGAGEMENT_MM ? Math.min(1, normal / width) : 1)
      if (want < held) { held = want; sinceDrop = 0 } else if (want > held && sinceDrop >= dia) { held = want; sinceDrop = 0 } else sinceDrop += len
      const rung = air || kept || cutFeed * held >= feed ? 1 : held
      const posted = rung === 1 ? feed : cutFeed * rung
      const after = width * posted / (normal * cutFeed)
      stats.maxRatioAfter = Math.max(stats.maxRatioAfter, after)
      if (!kept) stats.maxWidthRatio = Math.max(stats.maxWidthRatio, width / normal)
      if (rung < 1) stats.scaledMm += len
      if (after > 1 + 1e-9 && held <= LOAD_FEED_FLOOR + 1e-9) stats.overAtFloorMm += len
      const t = (k - 1) / (points.length - 1)
      if (!pieces.length || pieces[pieces.length - 1].rung !== rung || (input.fitted && pieces[pieces.length - 1].air !== air)) pieces.push({ t, rung, width, air })
      else { const last = pieces[pieces.length - 1]; last.width = Math.max(last.width, width); last.air &&= air }
    }
    if (vertical) probe.remove(a, b)
    // F2-2D: the samples read each stretch at its start, so a move's last stretch is also read at the move's end.
    // A short builder arc (a ring-to-ring stepover, 0.75 mm, three samples) otherwise ends in the next ring's
    // full width at full feed: the next move reads it, but this one has already posted (medallion: 1.26 mm read
    // 0.64). Only in the 2D fit's pass; Adaptive's output is unchanged.
    // It is read on the heading the next cut leaves on (the width the tool meets there, not the wall ahead of a
    // corner it turns away from).
    const next = moves[i + 1]
    const onward = next && !isTravel(next) && !ENTRY_ROLES.has(String(next.role)) ? (next.type === 'arc_cw' || next.type === 'arc_ccw' ? arcPoints(b, next, step)[1] : next) : undefined
    if (input.fitted && onward && !kept && !vertical && pieces.length > 0 && points.length > 1 && Math.hypot(onward.x - b.x, onward.y - b.y) > 1e-9) {
      const q = points[points.length - 1]
      const width = probe.measure(q.x, q.y, q.z, onward.x - b.x, onward.y - b.y), feed = b.feed ?? cutFeed
      const want = loadFeedRung(width > ZERO_ENGAGEMENT_MM ? Math.min(1, normal / width) : 1)
      const last = pieces[pieces.length - 1]
      if (width > ZERO_ENGAGEMENT_MM && want < last.rung && cutFeed * want < feed) {
        const t = (points.length - 2) / (points.length - 1)
        if (last.t >= t) { last.rung = want; last.width = Math.max(last.width, width); last.air = false }
        else pieces.push({ t, rung: want, width, air: false })
        if (want < held) { held = want; sinceDrop = 0 }
        stats.maxRatioAfter = Math.max(stats.maxRatioAfter, width * want / normal)
        stats.maxWidthRatio = Math.max(stats.maxWidthRatio, width / normal)
      }
    }
    const widest = pieces.reduce((w, p) => Math.max(w, p.width), 0)
    // A move that engages nothing is not a cut: no merge or hold may slow it.
    if (pieces.length === 0 || pieces.every(p => p.rung === 1)) { const inAir = pieces.length > 0 && pieces.every(p => p.air); emit(b, !kept && !inAir, b.feed, widest, inAir); continue }
    const feedOf = (rung: number) => rung === 1 ? b.feed : Math.round(cutFeed * rung)
    // F2-2D: only an arc the 2D fit drew splits; an arc the builder drew keeps one F (its lowest rung), as before.
    if (arc && (!input.fitted || input.drawnArc?.(b))) {
      // An arc keeps one F: its lowest rung.
      const rung = Math.min(...pieces.map(p => p.rung))
      emit({ ...b, feed: feedOf(rung) }, true, b.feed, widest)
      continue
    }
    if (pieces.length === 1) {
      emit({ ...b, feed: feedOf(pieces[0].rung) }, true, b.feed, widest)
      continue
    }
    // F2-2D: an arc whose rung changes part-way splits like a line, into arcs on the same centre, so the fitted
    // 2D paths keep the feed the load asks for along each stretch (not the arc's lowest rung over all of it).
    for (let s = 0; s < pieces.length; s++) {
      const end = s + 1 < pieces.length ? pieces[s + 1].t : 1
      const at = arc ? arcPointAt(a, b, end) : { x: a.x + (b.x - a.x) * end, y: a.y + (b.y - a.y) * end, z: a.z + (b.z - a.z) * end }
      emit(s + 1 < pieces.length ? { ...b, ...at, feed: feedOf(pieces[s].rung) } : { ...b, feed: feedOf(pieces[s].rung) }, !pieces[s].air, b.feed, pieces[s].width, pieces[s].air)
    }
  }
  const fits = (i: number, feed: number) => widths[i] * feed <= normal * cutFeed * (1 + 1e-9)
  stats.merged = mergeShortRuns(out, { mergeable, before, source, widths, air }, fits, LOAD_FEED_MIN_RUN_MM)
  stats.merged += bridgeShortAirGaps(out, air, mergeable, before, LOAD_FEED_MIN_RUN_MM)
  stats.tipSlowed = slowIntoTips(out, { mergeable, before, source, widths, air }, normal, cutFeed, dia)
  // A merge can leave neighbouring pieces of one split move at one feed: rejoin them, so a move
  // is split only where its posted feed really changes.
  const joined: ToolpathMove[] = [out[0]]
  stats.splits = 0
  for (let i = 1; i < out.length; i++) {
    const sameMove = source[i] === source[i - 1] && source[i] !== 0
    if (sameMove && out[i].feed === joined[joined.length - 1].feed) joined[joined.length - 1] = out[i]
    else { joined.push(out[i]); if (sameMove) stats.splits++ }
  }
  progress(1, true)
  return { moves: joined, stats }
}

/**
 * Spec FD3 + FD2 (Architect 11-13): a stretch of cut that engages nothing runs at its own feed. Only a gap
 * shorter than minRunMm between two cuts keeps a neighbour's feed (the faster one, never above
 * its own), so the 2 mm no-F-change rule holds in air as it does in stock: a full-feed F for a
 * millimetre of air costs two F changes and their acceleration and saves nothing. Returns the
 * gaps bridged.
 */
function bridgeShortAirGaps(out: ToolpathMove[], air: boolean[], cut: boolean[], before: (number | undefined)[], minRunMm: number): number {
  let bridged = 0
  for (let i = 1; i < out.length; i++) {
    if (!air[i]) continue
    let j = i, length = 0
    while (j < out.length && air[j]) { length += segmentLength(out[j - 1], out[j]); j++ }
    const prev = i - 1, next = j
    if (length < minRunMm - 1e-9 && cut[prev] && next < out.length && cut[next]) {
      const a = out[prev].feed, b = out[next].feed
      if (a !== undefined && b !== undefined) {
        const feed = Math.max(a, b)
        for (let k = i; k < j; k++) {
          const own = before[k], posted = own === undefined ? feed : Math.min(own, feed)
          if (posted !== out[k].feed) out[k] = { ...out[k], feed: posted }
        }
        bridged++
      }
    }
    i = j - 1
  }
  return bridged
}

/** Unit direction of a move where it ends (an arc's tangent there), or null for no motion in XY. */
function endDirection(a: ToolpathMove, b: ToolpathMove): { x: number; y: number } | null {
  if ((b.type === 'arc_cw' || b.type === 'arc_ccw') && b.cx !== undefined && b.cy !== undefined) {
    const rx = b.x - b.cx, ry = b.y - b.cy, l = Math.hypot(rx, ry)
    if (l < 1e-12) return null
    return b.type === 'arc_ccw' ? { x: -ry / l, y: rx / l } : { x: ry / l, y: -rx / l }
  }
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy)
  return l < 1e-12 ? null : { x: dx / l, y: dy / l }
}

/** Unit direction of a move where it starts. */
function startDirection(a: ToolpathMove, b: ToolpathMove): { x: number; y: number } | null {
  if ((b.type === 'arc_cw' || b.type === 'arc_ccw') && b.cx !== undefined && b.cy !== undefined) {
    const rx = a.x - b.cx, ry = a.y - b.cy, l = Math.hypot(rx, ry)
    if (l < 1e-12) return null
    return b.type === 'arc_ccw' ? { x: -ry / l, y: rx / l } : { x: ry / l, y: -rx / l }
  }
  return endDirection(a, b)
}

/**
 * Owner 11-13 (sharp inside tips): "slow the feed to fit, only over the last 2 mm into a tip
 * narrower than the cutter". A cutter riding into a corner sharper than it can turn in is
 * slot-engaged over the last millimetre whatever the path shape (M02: three 26 degree corner tips
 * read 5.5-5.7 mm of a 6 mm cutter at the floor, 1.19x; trochoids cannot fit there). A tip is a
 * stretch still over the normal load at the floor, burying the cutter (TIP_MIN_WIDTH_SHARE of
 * its diameter), that ends where the path turns back out (more than a square corner) or the cut
 * ends. The whole moves of the last LOAD_FEED_TIP_RUN_MM into that end take one feed sized to
 * the widest of them, below the floor in TIP_RUNG_STEP steps; a stretch that does not fit in
 * that window is not a tip and stays as it was (a full slot is fixed in geometry, FD12).
 * Returns the moves slowed.
 */
function slowIntoTips(out: ToolpathMove[], facts: MoveFacts, normal: number, cutFeed: number, dia: number): number {
  const { mergeable, widths, air } = facts
  const isCut = (i: number) => i > 0 && i < out.length && mergeable[i] && !air[i] && out[i].feed !== undefined
  const over = (i: number) => isCut(i) && widths[i] >= TIP_MIN_WIDTH_SHARE * dia
    && widths[i] * (out[i].feed as number) > normal * cutFeed * (1 + 1e-9)
  let slowed = 0
  for (let i = 1; i < out.length; i++) {
    if (!over(i)) continue
    let end = i
    while (over(end + 1)) end++
    // Where the over-load ends: the path must turn back out of the tip, or the cut end there.
    let tip = !isCut(end + 1)
    if (!tip) {
      const u = endDirection(out[end - 1], out[end]), v = startDirection(out[end], out[end + 1])
      tip = !!u && !!v && u.x * v.x + u.y * v.y <= Math.cos(TIP_MIN_TURN_DEG * Math.PI / 180) + 1e-9
    }
    // The window: whole moves of the cut ending at `end` that start within the tip run of it.
    let start = end, run = segmentLength(out[end - 1], out[end])
    while (isCut(start - 1) && run + segmentLength(out[start - 2], out[start - 1]) <= LOAD_FEED_TIP_RUN_MM + 1e-9) {
      start--
      run += segmentLength(out[start - 1], out[start])
    }
    if (tip && start <= i && run <= LOAD_FEED_TIP_RUN_MM + 1e-9) {
      let widest = 0
      for (let k = start; k <= end; k++) widest = Math.max(widest, widths[k])
      const raw = normal / widest
      // Architect 11-14 (FD1): never below the floor. A tip that needs less is a path/engagement fix.
      const share = Math.max(LOAD_FEED_FLOOR, TIP_RUNG_MIN, Math.floor(raw / TIP_RUNG_STEP + 1e-9) * TIP_RUNG_STEP)
      const feed = Math.round(cutFeed * share)
      for (let k = start; k <= end; k++) {
        if ((out[k].feed as number) > feed) { out[k] = { ...out[k], feed }; slowed++ }
      }
    }
    i = end
  }
  return slowed
}

/** A held run ends this far past minRunMm, so a chord-length reading of it is not under the bar. */
const HOLD_MARGIN_MM = 0.01

type MoveFacts = { mergeable: boolean[]; before: (number | undefined)[]; source: number[]; widths: number[]; air: boolean[] }

/**
 * Architect 11-12: no feed change on a run shorter than LOAD_FEED_MIN_RUN_MM of path. A short
 * run of one feed, between cuts at other feeds, takes its slower neighbour's feed so the
 * controller is not sent an F word for every tiny segment. A short run this pass lowered that is
 * slower than both neighbours rises to the nearer faster feed (never above its own feed before
 * the pass): under 2 mm of path the load cap gives way to the steady F. Only runs this pass
 * changed, or that border one it changed, are touched. Returns the runs merged.
 */
function mergeShortRuns(
  out: ToolpathMove[], facts: MoveFacts, fits: (i: number, feed: number) => boolean, minRunMm: number,
): number {
  const { mergeable, before } = facts
  let merged = 0
  // Each sweep merges every short run whose neighbours were not touched in the same sweep;
  // a merge only removes an F change, so the sweeps end.
  for (let sweep = 0; sweep < 64; sweep++) {
    type Run = { start: number; end: number; feed: number; length: number; changed: boolean }
    const runs: (Run | null)[] = []
    let run: Run | null = null
    for (let i = 1; i < out.length; i++) {
      const m = out[i], feed = m.feed
      if (!mergeable[i] || feed === undefined) { if (run) runs.push(run); runs.push(null); run = null; continue }
      const length = segmentLength(out[i - 1], m)
      const changed = before[i] !== feed
      if (run && run.feed === feed) { run.end = i; run.length += length; run.changed ||= changed }
      else { if (run) runs.push(run); run = { start: i, end: i, feed, length, changed } }
    }
    if (run) runs.push(run)
    let mergedThisSweep = 0
    for (let k = 0; k < runs.length; k++) {
      const r = runs[k]
      if (!r || r.length >= minRunMm - 1e-9) continue
      const prev = runs[k - 1] ?? null, next = runs[k + 1] ?? null
      const slower = [prev, next].filter((n): n is Run => !!n && n.feed < r.feed && (n.changed || r.changed))
        .sort((a, b) => a.feed - b.feed)[0]
      if (!slower) continue
      for (let i = r.start; i <= r.end; i++) out[i] = { ...out[i], feed: slower.feed }
      merged++; mergedThisSweep++
      k++ // the next run's boundary changed: judge it on the next sweep
    }
    if (mergedThisSweep > 0) continue
    // No slower neighbour takes it: a short run this pass lowered is slower than both sides (or
    // stands alone between travel and entries). It rises to its faster neighbour's feed, never
    // above what it posted before this pass, so no F change is left on a run under minRunMm.
    // Architect 11-12 (M02): where that rise would put the run over the normal load (a short
    // full-width transient, such as a finishing ride ending in an acute corner), it does not
    // rise; the slow feed is held on into the faster neighbour until the run is minRunMm long.
    for (let k = 0; k < runs.length; k++) {
      const r = runs[k]
      if (!r || !r.changed || r.length >= minRunMm - 1e-9) continue
      const faster = [runs[k - 1], runs[k + 1]].filter((n): n is Run => !!n && n.feed > r.feed)
        .sort((a, b) => a.feed - b.feed)[0]
      let overloaded = false
      for (let i = r.start; i <= r.end && !overloaded; i++) {
        const original = before[i]
        if (original !== undefined && !fits(i, faster === undefined ? original : Math.min(original, faster.feed))) overloaded = true
      }
      if (overloaded) {
        const next = runs[k + 1], prev = runs[k - 1]
        const side = next && next.feed > r.feed ? 'next' : prev && prev.feed > r.feed ? 'prev' : undefined
        if (side === undefined) continue // nothing to hold it into: it stays slow, never overloaded
        holdSlowInto(out, facts, side === 'next' ? r.end + 1 : r.start - 1, side, r.feed, minRunMm - r.length + HOLD_MARGIN_MM)
        merged++; mergedThisSweep++
        break // indices moved: judge again on the next sweep
      }
      for (let i = r.start; i <= r.end; i++) {
        const original = before[i]
        const feed = faster === undefined || original === undefined ? original : Math.min(original, faster.feed)
        if (feed !== out[i].feed) out[i] = { ...out[i], feed }
      }
      merged++; mergedThisSweep++
      k++
    }
    if (mergedThisSweep === 0) break
  }
  return merged
}

/**
 * Hold `feed` on for `need` mm of path into the run beside a short slow run, starting at move
 * `first` (the neighbour's move next to the slow run) and walking away from it. A straight move
 * longer than what is left is split there, the slow part next to the slow run; an arc keeps one
 * F, so it is taken whole.
 */
function holdSlowInto(out: ToolpathMove[], facts: MoveFacts, first: number, side: 'next' | 'prev', feed: number, need: number): void {
  const { mergeable, before, source, widths, air } = facts
  const insert = (at: number, move: ToolpathMove, from: number) => {
    out.splice(at, 0, move); mergeable.splice(at, 0, mergeable[from]); before.splice(at, 0, before[from])
    source.splice(at, 0, source[from]); widths.splice(at, 0, widths[from]); air.splice(at, 0, air[from])
  }
  let i = first
  while (need > 1e-9 && i >= 1 && i < out.length && mergeable[i] && (out[i].feed ?? Infinity) > feed) {
    const a = out[i - 1], b = out[i]
    const len = segmentLength(a, b)
    const arc = b.type === 'arc_cw' || b.type === 'arc_ccw'
    if (arc || len <= need + 1e-9) {
      out[i] = { ...b, feed }
      need -= len
      i += side === 'next' ? 1 : -1
      continue
    }
    if (side === 'next') {
      // Slow from a for `need`, then the rest at the move's own feed.
      const f = need / len
      insert(i, { ...b, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, feed }, i)
    } else {
      // The move's own feed up to `need` before b, then slow into the run.
      const f = 1 - need / len
      insert(i, { ...b, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f }, i)
      out[i + 1] = { ...out[i + 1], feed }
    }
    need = 0
  }
}

function segmentLength(a: ToolpathMove, b: ToolpathMove): number {
  if ((b.type === 'arc_cw' || b.type === 'arc_ccw') && b.cx !== undefined && b.cy !== undefined) {
    const r = Math.hypot(a.x - b.cx, a.y - b.cy)
    let sweep = Math.atan2(b.y - b.cy, b.x - b.cx) - Math.atan2(a.y - b.cy, a.x - b.cx)
    if (b.type === 'arc_ccw') { if (sweep <= 1e-12) sweep += 2 * Math.PI } else if (sweep >= -1e-12) sweep -= 2 * Math.PI
    return Math.hypot(Math.abs(sweep) * r, b.z - a.z)
  }
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
}

/** Above this share of the normal width a step is re-read at its midpoint (T7 M02: a 2.69 mm peak between two samples read
 *  2.33 and 2.38 against a 2.40 mm set was missed). 0.9, not 0.8, keeps the extra reads to steps that run near the limit. */
const PEAK_RESAMPLE_SHARE = 0.9
type Point3 = { x: number; y: number; z: number }
/** Below this share at the near end no far-end look-ahead is taken (it costs one extra read per step). */
const PEAK_LOOKAHEAD_SHARE = 0.75

/**
 * Remove the step p -> q from the probe and return the widest engagement read inside it beyond the read at p. A
 * step whose either end is near the normal width (p's read, or a look-ahead read at q before the step is removed,
 * used only as the trigger since it can over-read) is re-read at its midpoint, after the stock up to it is removed.
 * One mid read, not quarters (#1475, new 3D Adaptive): it catches the same peaks above 1.10 x on the six parts
 * (knob 1, medallion 12, X part 0, dome 0, from 40 / 43 / 107 / 0) at +0..4% Generate, where quarters cost +8..11%.
 * A move's last step that already runs near the limit is also read at its end point, so no near-limit stretch goes
 * unread where the next move restarts its samples.
 */
function removeReadingPeak(probe: LoadProbe, p: Point3, q: Point3, nearRead: number, normal: number, last: boolean): number {
  const dx = q.x - p.x, dy = q.y - p.y
  const near = nearRead > PEAK_RESAMPLE_SHARE * normal
  const far = !near && nearRead > PEAK_LOOKAHEAD_SHARE * normal && probe.measure(q.x, q.y, q.z, dx, dy) > PEAK_RESAMPLE_SHARE * normal
  if (!near && !far) {
    probe.remove(p, q)
    // The end read only where the move already runs near the limit: on every move it doubled the tray pass (60 -> 130 s).
    return last && nearRead > PEAK_LOOKAHEAD_SHARE * normal ? probe.measure(q.x, q.y, q.z, dx, dy) : 0
  }
  const mid = { x: p.x + dx / 2, y: p.y + dy / 2, z: (p.z + q.z) / 2 }
  probe.remove(p, mid)
  const atMid = probe.measure(mid.x, mid.y, mid.z, dx, dy)
  probe.remove(mid, q)
  return last ? Math.max(atMid, probe.measure(q.x, q.y, q.z, dx, dy)) : atMid
}

function linePoints(a: ToolpathMove, b: ToolpathMove, step: number) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / step))
  return Array.from({ length: n + 1 }, (_, k) => ({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n, z: a.z + (b.z - a.z) * k / n }))
}

/** The point a fraction t of the way along arc a->b (by angle, as arcPoints samples it). */
function arcPointAt(a: ToolpathMove, b: ToolpathMove, t: number) {
  const cx = b.cx ?? a.x, cy = b.cy ?? a.y
  const r = Math.hypot(a.x - cx, a.y - cy)
  const a0 = Math.atan2(a.y - cy, a.x - cx)
  let sweep = Math.atan2(b.y - cy, b.x - cx) - a0
  if (b.type === 'arc_ccw') { if (sweep <= 1e-12) sweep += 2 * Math.PI } else if (sweep >= -1e-12) sweep -= 2 * Math.PI
  const ang = a0 + sweep * t
  return { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang), z: a.z + (b.z - a.z) * t }
}

function arcPoints(a: ToolpathMove, b: ToolpathMove, step: number) {
  const cx = b.cx ?? a.x, cy = b.cy ?? a.y
  const r = Math.hypot(a.x - cx, a.y - cy)
  const a0 = Math.atan2(a.y - cy, a.x - cx)
  let sweep = Math.atan2(b.y - cy, b.x - cx) - a0
  if (b.type === 'arc_ccw') { if (sweep <= 1e-12) sweep += 2 * Math.PI } else if (sweep >= -1e-12) sweep -= 2 * Math.PI
  const n = Math.max(2, Math.ceil(Math.abs(sweep) * r / step))
  return Array.from({ length: n + 1 }, (_, k) => {
    const t = k / n, ang = a0 + sweep * t
    return k === n ? { x: b.x, y: b.y, z: b.z } : { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang), z: a.z + (b.z - a.z) * t }
  })
}
