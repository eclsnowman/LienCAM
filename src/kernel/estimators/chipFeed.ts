// Spec FD9/FD10, rank 2 (steady load: rubbing is a defect equal to overload, Owner 11-13). DRAFT,
// awaiting the Architect's ruling: one shared chip-feed pass for ball finishing.
//
// A ball cutter skimming light stock cuts with the small diameter near its tip and, beside the last
// pass, a thin radial crescent: its chip is far below the feed per tooth the tool's feed was set for,
// and the edge rubs. Where it does, this pass raises the move's feed so the chip comes back toward
// that feed per tooth, never past it and never past CHIP_FEED_CAP x the cutting feed.
//
// Feeds only: no point moves and no move is split. The share lands on a short rung ladder, drops at
// once (the chip never exceeds the programmed one) and rises only after a held stretch of cutting,
// so the program does not flip F on every short finishing segment. Entries keep their own feeds.
//
// The kernel knows no stock model: the caller hands in a probe that gives the chip of one straight
// sweep at a feed per tooth, and removes each swept move, in program order.

import type { ToolpathMove } from '../../types'

/** Highest share of the cutting feed this pass will post: the thinning multiplier's cap (Architect
 *  11-13 gate, 3.0; the multiplier goes to infinity as the cut thins, chipload-spec-v2-VERIFIED 1). */
export const CHIP_FEED_CAP = 3
/**
 * Architect 11-14 (rc1): the raise ships OFF. FD1: a posted feed is never above the operation's
 * feed; FD11: chip-thinning feed waits for a test cut. A caller turns it on only by passing
 * `enabled: true`; off, every feed is returned as it came.
 */
export const CHIP_FEED_RAISE_DEFAULT = false
/** The feed shares a raised cut may post, high to low. Few on purpose: one F per rung. */
export const CHIP_FEED_RUNGS: readonly number[] = [CHIP_FEED_CAP, 2.5, 2, 1.75, 1.5, 1.25, 1]
/** Cutting a share must hold before the feed rises to it, mm (the load-feed pass's held run). */
export const CHIP_FEED_MIN_RUN_MM = 2

export interface ChipProbe {
  /** Chip thickness (mm) of the straight sweep a -> b at feed per tooth fz; null when it cuts nothing. */
  chip(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, fz: number): number | null
  remove(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): void
}

export interface ChipFeedInput {
  /** The operation's cutting feed, mm/min: the feed its feed per tooth was chosen at. */
  cutFeedMmMin: number
  rpm: number
  flutes: number
  /** Piece length along a move (and chord spacing on an arc), mm: the probe's own resolution. */
  arcStepMm: number
  /** Pack v4 (feed scaling by level): moves before this index only remove their stock and are returned unchanged. */
  replayOnlyBefore?: number
  /** Turn the raise on (default CHIP_FEED_RAISE_DEFAULT, off). */
  enabled?: boolean
  /** The machine's feed ceiling, mm/min (machineFeedCeiling): a raised cut never posts above it. */
  maxFeedMmMin?: number
  /** The Z axis's feed ceiling, mm/min (machineZFeedCeiling): a raised move's Z speed stays under it. */
  maxZFeedMmMin?: number
}

export interface ChipFeedStats {
  /** Cutting length posted above its original feed, mm. */
  raisedMm: number
  /** Cutting length judged (in contact), mm. */
  contactMm: number
  /** Highest share posted. */
  maxShare: number
}

const TRAVEL_ROLES = new Set(['rapid', 'link', 'fast_traverse', 'loop_back', 'retract'])
const ENTRY_ROLES = new Set(['helix', 'ramp', 'plunge', 'lead_in', 'lead_out'])
const isTravel = (m: ToolpathMove) => m.type === 'rapid' || TRAVEL_ROLES.has(String(m.role)) && !m.motionRole

/** The rung a raw share earns: the highest rung at or below it, never below 1. */
export function chipFeedRung(raw: number): number {
  for (const rung of CHIP_FEED_RUNGS) if (rung <= raw + 1e-9) return rung
  return 1
}

type P = { x: number; y: number; z: number }
function arcChords(a: P, b: ToolpathMove, step: number): P[] {
  const cx = b.cx ?? a.x, cy = b.cy ?? a.y, r = Math.hypot(a.x - cx, a.y - cy)
  let a0 = Math.atan2(a.y - cy, a.x - cx), a1 = Math.atan2(b.y - cy, b.x - cx)
  if (b.type === 'arc_ccw') { while (a1 <= a0) a1 += 2 * Math.PI } else { while (a1 >= a0) a1 -= 2 * Math.PI }
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) * r / step)), out: P[] = [a]
  for (let k = 1; k <= n; k++) {
    const t = k / n, ang = a0 + (a1 - a0) * t
    out.push(k === n ? { x: b.x, y: b.y, z: b.z } : { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang), z: a.z + (b.z - a.z) * t })
  }
  return out
}

function linePieces(a: P, b: P, step: number): P[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / step)), out: P[] = [a]
  for (let k = 1; k <= n; k++) out.push(k === n ? { x: b.x, y: b.y, z: b.z } : { x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n, z: a.z + (b.z - a.z) * k / n })
  return out
}

/** Raise each light cut's feed toward the programmed chip. Returns new moves; input untouched. */
export function raiseFeedsToChip(moves: readonly ToolpathMove[], probe: ChipProbe, input: ChipFeedInput): { moves: ToolpathMove[]; stats: ChipFeedStats } {
  const { cutFeedMmMin: cutFeed, rpm, flutes } = input
  const stats: ChipFeedStats = { raisedMm: 0, contactMm: 0, maxShare: 1 }
  if (!(input.enabled ?? CHIP_FEED_RAISE_DEFAULT)) return { moves: [...moves], stats }
  if (!(cutFeed > 0) || !(rpm > 0) || !(flutes > 0) || moves.length < 2) return { moves: [...moves], stats }
  const target = cutFeed / (rpm * flutes)
  const out: ToolpathMove[] = [moves[0]]
  // held: the share posted now; pending: the lowest share earned since the last change, and how
  // far the tool has cut at or above it.
  let held = 1, pending = CHIP_FEED_CAP, since = 0
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    const arc = b.type === 'arc_cw' || b.type === 'arc_ccw'
    const step = Math.max(0.05, input.arcStepMm)
    const points = arc ? arcChords(a, b, step) : linePieces(a, b, step)
    const removeAll = () => { for (let k = 1; k < points.length; k++) probe.remove(points[k - 1], points[k]) }
    if (input.replayOnlyBefore !== undefined && i < input.replayOnlyBefore) { removeAll(); out.push(b); continue }
    if (isTravel(b) || ENTRY_ROLES.has(String(b.role)) || !(b.feed !== undefined && b.feed > 0)) {
      removeAll()
      if (b.type === 'rapid') { held = 1; pending = CHIP_FEED_CAP; since = 0 }
      out.push(b)
      continue
    }
    const feed = b.feed
    // A move posted below the cutting feed was slowed for a reason (the load pass, a finishing
    // feed): it stays as it is.
    if (feed < cutFeed - 0.5) { removeAll(); out.push(b); continue }
    // The worst (thickest) chip along the move sets its share; nothing touching sets no limit.
    // Piece by piece, each measured on the stock the pieces before it left (the scorer's own order).
    let chip: number | null = null
    for (let k = 1; k < points.length; k++) {
      const h = probe.chip(points[k - 1], points[k], feed / (rpm * flutes))
      if (h !== null) chip = Math.max(chip ?? 0, h)
      probe.remove(points[k - 1], points[k])
    }
    // Never past the programmed chip, and never past the cap on the operation's cutting feed.
    // A move the probe finds in air keeps its feed (Architect 11-14: the raise never applies
    // without material engagement; air inside a cut region runs at the cutting feed).
    const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), dz = Math.abs(b.z - a.z)
    const xyCeiling = input.maxFeedMmMin !== undefined && input.maxFeedMmMin > 0 ? input.maxFeedMmMin / feed : Infinity
    const zCeiling = input.maxZFeedMmMin !== undefined && input.maxZFeedMmMin > 0 && dz > 1e-9 ? input.maxZFeedMmMin * len / dz / feed : Infinity
    const ceiling = Math.min(xyCeiling, zCeiling)
    const raw = Math.min(chip !== null && chip > 0 ? target / chip : 1, CHIP_FEED_CAP * cutFeed / feed, ceiling)
    const rung = chipFeedRung(raw)
    if (rung < held) { held = rung; pending = CHIP_FEED_CAP; since = 0 }
    else {
      pending = Math.min(pending, rung); since += len
      if (since >= CHIP_FEED_MIN_RUN_MM && pending > held) { held = pending; pending = CHIP_FEED_CAP; since = 0 }
    }
    if (chip !== null) stats.contactMm += len
    if (held > 1) {
      stats.raisedMm += len; stats.maxShare = Math.max(stats.maxShare, held)
      out.push({ ...b, feed: Math.round(feed * held) })
    } else out.push(b)
  }
  return { moves: out, stats }
}
