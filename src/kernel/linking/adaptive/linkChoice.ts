// SPDX-License-Identifier: LGPL-2.1-or-later
// Moved here from the 2D Adaptive engine (processFeature.ts appendCutPass and emit.ts; Fable
// order 11-15). Those files are a port of FreeCAD's Adaptive2d, Copyright (c) 2018 Kresimir
// Tusek, and stay LGPL-2.1-or-later; so does this one.
//
// THE CHOICE between the stay-down links of 2D Adaptive, made ONCE, WHILE PLANNING.
//
// When a cut pass ends, the planner knows why it ended there and where the next pass starts.
// At that moment it calls this toolbox:
//   - planLoopbackJoin: can the two wall rides be joined by a tangent loop-back (fillet off the
//     wall, straight traverse over the floor just cleared, fillet back on)? The planner supplies
//     its own facts (the cut region, the milling direction) as two predicates.
//   - emitLoopbackLink / emitKeepDownLink: when the link is written at a depth level, hop the
//     part of it that is proven empty at full width, and keep the rest at depth.
// Nothing here runs after planning, and nothing re-plans a link the planner already decided.
import type { ToolpathMove } from '../../../types'
import { buildAcceptedLoopback } from './loopbackAcceptance'
import { loopbackPolyline } from './loopbackAcceptance'
import type { Loopback } from './loopback'
import { foldsBack, provenFloorHop, raisedHopAlong, type AdaptiveLinkEnv } from './provenFloorHop'
import type { Pt } from './types'
import { ADAPTIVE_LINK_SETTINGS as LS } from './settings'
import { floorHopAlong } from '../primitives'
import { effectiveMoveRole } from '../moveRoles'

/** A landing gate can move the shaft away from the originally rejected chord.
 * Prove that actual connection before inheriting the chord's lift decision. */
export function emitProvedLandingLink(moves: ToolpathMove[], points: Pt[], z: number, hop: number, env: AdaptiveLinkEnv): boolean {
  const at = moves.at(-1)
  if (!env.corridorIsClear || !at || at.z !== z || points.length < 2
    || Math.hypot(at.x - points[0].x, at.y - points[0].y) > 1e-9
    || !env.corridorIsClear(moves, points, z)) return false
  const first = moves.length
  if (hop > 0) floorHopAlong(moves, points, z, hop, true)
  else moves.push({ type: 'feed', ...points.at(-1)!, z, role: 'fast_traverse' })
  for (let i = first; i < moves.length; i++) if (moves[i].type === 'rapid') {
    moves[i].liftReason = 'operator-setting'
    moves[i].liftReasonDetail = 'floor hop over the proved corridor to the actual clear landing'
  }
  return true
}

/** A duplicate feed after a rapid has no physical span and cannot start an
 * entry. Keep the rapid and let the first real cutting segment own arrival. */
export function withoutZeroLengthArrivalFeeds(moves: ToolpathMove[]): ToolpathMove[] {
  const out: ToolpathMove[] = []
  for (const move of moves) {
    const before = out.at(-1)
    if (move.type === 'feed' && before?.type === 'rapid'
      && Math.hypot(move.x - before.x, move.y - before.y, move.z - before.z) <= 1e-9) continue
    out.push(move)
  }
  return out
}

/** Split a candidate landing route at its first physical material contact.
 * Every accepted prefix endpoint is re-proved; only the suffix may cut. */
export function splitProvedLandingRoute(route: Pt[], isClear: (from: Pt, to: Pt) => boolean): { travel: Pt[]; lead: Pt[] } | null {
  if (route.length < 2 || !isClear(route[0], route[0])) return null
  const travel = [route[0]]
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i]
    if (isClear(a, b)) { travel.push(b); continue }
    let low = 0, high = 1, split = a
    for (let k = 0; k < 12; k++) {
      const t = (low + high) / 2
      const candidate = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
      if (isClear(a, candidate)) { low = t; split = candidate } else high = t
    }
    if (Math.hypot(split.x - a.x, split.y - a.y) > 1e-9) travel.push(split)
    if (travel.length < 2) return null
    return { travel, lead: [split, ...route.slice(i)] }
  }
  return null
}

// A zero-engagement wall ride can travel, but its already-approved forward
// cutting continuation remains available if the physical replay sees a skin.
interface WallCleanupReturn { points: Pt[]; feed: number; sameRoute: boolean }
const wallCleanupReturns = new WeakMap<ToolpathMove, WallCleanupReturn>()
export function markWallCleanupReturn(moves: ToolpathMove[], start: number, feed: number, points: Pt[], sameRoute: boolean): void {
  const proof = { points, feed, sameRoute }
  for (let i = start; i < moves.length; i++) wallCleanupReturns.set(moves[i], proof)
}
export function wallCleanupReturn(move: ToolpathMove): WallCleanupReturn | undefined { return wallCleanupReturns.get(move) }
export function wallCleanupReturnFeed(move: ToolpathMove): number | undefined {
  const proof = wallCleanupReturn(move)
  return proof?.sameRoute ? proof.feed : undefined
}

interface EntryRecovery { center: Pt; radius: number; landing: Pt; leadProven?: true }
const entryRecoveries = new WeakMap<ToolpathMove, EntryRecovery>()
export function markLinkEntryRecovery(moves: ToolpathMove[], start: number, recovery: EntryRecovery): void {
  for (let i = start; i < moves.length; i++) entryRecoveries.set(moves[i], recovery)
}
export function linkEntryRecovery(move: ToolpathMove): EntryRecovery | undefined { return entryRecoveries.get(move) }
const departureFeeds = new WeakMap<ToolpathMove, number>()
export function loopbackDepartureFeed(move: ToolpathMove): number | undefined { return departureFeeds.get(move) }

// The reference stock guard dropped a failed arc as a whole before trying its
// straight cleared chord. Keep that projection separate from the fed fillet.
const referenceReturns = new WeakSet<ToolpathMove>()
export function markReferenceReturn(moves: ToolpathMove[], start: number): void {
  for (let i = start; i < moves.length; i++) referenceReturns.add(moves[i])
}
export function isReferenceReturn(move: ToolpathMove): boolean { return referenceReturns.has(move) }

/** Call only after the candidate's geometry and stock/load proofs pass. Rank the
 * safe alternatives by machine time; an exact tie avoids the lift. */
export function stayDownLinkWins(ms: number, bestRideMs: number, liftBoundMs: number): boolean {
  return Number.isFinite(ms) && ms < bestRideMs && ms <= liftBoundMs
}

export interface AdaptiveConnectionMetrics { tallLifts: number; loopBacks: number }

/** The acceptance table counts a non-cutting run once. Its configured floor
 * hop is separate; a rise above 1 mm is a tall flight in the existing ledger. */
export function adaptiveConnectionMetrics(moves: readonly ToolpathMove[]): AdaptiveConnectionMetrics {
  const travel = (move: ToolpathMove): boolean => move.type === 'rapid'
    || ['rapid', 'fast_traverse', 'loop_back', 'link'].includes(move.role ?? '')
  let tallLifts = 0, loopBacks = 0
  for (let i = 1; i < moves.length;) {
    if (!travel(moves[i])) { i++; continue }
    const from = moves[i - 1]
    let top = from.z, loop = false, end = i
    while (end < moves.length && travel(moves[end])) {
      top = Math.max(top, moves[end].z)
      loop ||= moves[end].role === 'loop_back'
      end++
    }
    if (top - Math.min(from.z, moves[end - 1].z) > 1 + 1e-9) tallLifts++
    if (loop) loopBacks++
    i = end
  }
  return { tallLifts, loopBacks }
}

/** Reference admission bounds quality as well as time. A faster flight cannot
 * buy away a reference loop-back. An infeasible reference has no usable bound;
 * its refusal remains attached to the decision for the gate report. */
export function connectionDominates(candidate: AdaptiveConnectionMetrics, reference: AdaptiveConnectionMetrics): boolean {
  return candidate.tallLifts <= reference.tallLifts && candidate.loopBacks >= reference.loopBacks
}

/** First candidate wins an exact tie, keeping the reference stable. */
export function fastestAdaptiveConnection<T extends { ms: number; quality?: AdaptiveConnectionMetrics }>(candidates: readonly T[]): T | undefined {
  const reference = candidates[0]
  return candidates.reduce<T | undefined>((best, candidate) => Number.isFinite(candidate.ms)
    && (!reference || !Number.isFinite(reference.ms) || !reference.quality || !candidate.quality
      || connectionDominates(candidate.quality, reference.quality))
    && (!best || candidate.ms < best.ms) ? candidate : best, undefined)
}

/** Exact previously swept centrelines, indexed by line. A key miss is a
 * conservative refusal; exact collinearity, depth and interval coverage still
 * have to pass. No lateral allowance or stock sampling is introduced. */
export class CutTrackProof {
  private readonly lines = new Map<string, { from: Pt & { z: number }; to: Pt & { z: number } }[]>()
  clone(): CutTrackProof {
    const copy = new CutTrackProof()
    for (const [key, spans] of this.lines) copy.lines.set(key, spans.slice())
    return copy
  }
  private key(from: Pt, to: Pt): string | undefined {
    const dx = to.x - from.x, dy = to.y - from.y
    if (dx === 0) return dy === 0 ? undefined : `x:${from.x}`
    const slope = dy / dx
    return Number.isFinite(slope) ? `y:${slope}:${from.y - slope * from.x}` : undefined
  }
  /** Only an accepted cutting sweep by this same flat cutter earns credit. */
  record(from: ToolpathMove, to: ToolpathMove): void {
    if (to.type !== 'feed') return
    const key = this.key(from, to)
    if (key === undefined) return
    const line = this.lines.get(key) ?? []
    line.push({ from: { x: from.x, y: from.y, z: from.z }, to: { x: to.x, y: to.y, z: to.z } })
    this.lines.set(key, line)
  }
  covers(from: ToolpathMove, to: ToolpathMove): boolean {
    if (from.z !== to.z) return false
    const key = this.key(from, to)
    if (key === undefined) return false
    const dx = to.x - from.x, dy = to.y - from.y, length2 = dx * dx + dy * dy
    const spans: [number, number][] = []
    for (const { from: a, to: b } of this.lines.get(key) ?? []) {
      if (a.z > from.z || b.z > from.z) continue
      if (dx * (a.y - from.y) - dy * (a.x - from.x) !== 0
        || dx * (b.y - from.y) - dy * (b.x - from.x) !== 0) continue
      const t0 = ((a.x - from.x) * dx + (a.y - from.y) * dy) / length2
      const t1 = ((b.x - from.x) * dx + (b.y - from.y) * dy) / length2
      const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(1, Math.max(t0, t1))
      if (lo >= hi) continue
      if (lo === 0 && hi === 1) return true
      spans.push([lo, hi])
    }
    spans.sort((a, b) => a[0] - b[0])
    let covered = 0
    for (const [lo, hi] of spans) {
      if (lo > covered) return false
      covered = Math.max(covered, hi)
      if (covered === 1) return true
    }
    return false
  }
}

/** The two wall arcs share endpoints. Once both are cut, going around the
 * far side again is a repeated lap, not cleanup. Offer a shorter proved return
 * or price the safe flight; cutting direction cannot justify recutting it. */
export function repeatsClearedWallLap(route: Pt[], alternatives: Pt[][], isClear: (path: Pt[]) => boolean): boolean {
  const length = (points: Pt[]): number => points.slice(1).reduce((sum, p, i) =>
    sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0)
  const routeLength = length(route)
  return isClear(route) && alternatives.some(path => length(path) < routeLength && isClear(path))
}

/** A cleared chord is not a forward continuation if it doubles back over a
 * neighbouring wall ride. The planner must offer a tangent join or another
 * proved route instead of choosing that chord on its shorter travel time. */
export function returnBacktracksAtRide(departure: readonly Pt[], route: readonly Pt[], arrival: readonly Pt[]): boolean {
  const heading = (points: readonly Pt[], end: boolean): Pt | null => {
    for (let k = 1; k < points.length; k++) {
      const i = end ? points.length - k : k
      const x = points[i].x - points[i - 1].x, y = points[i].y - points[i - 1].y
      if (x !== 0 || y !== 0) return { x, y }
    }
    return null
  }
  const backwards = (a: Pt | null, b: Pt | null): boolean => !!a && !!b && a.x * b.x + a.y * b.y < 0
  return backwards(heading(departure, true), heading(route, false))
    || backwards(heading(route, true), heading(arrival, false))
}

/** Transfer to the next entry across its already-machined starting floor.
 * The entry still owns all descent below this plane. No vertical cutting is
 * substituted: the caller must prove the entire physical corridor clear. */
export function emitTangentStayDownTransfer(
  moves: ToolpathMove[], from: ToolpathMove, to: ToolpathMove,
  tangents: { departure: Pt; arrival: Pt; toolRadius: number; arcTol: number },
  proves: (from: ToolpathMove, to: ToolpathMove) => boolean,
): boolean {
  if (from.z !== to.z) return false
  const unit = (x: number, y: number): Pt => { const length = Math.hypot(x, y) || 1; return { x: x / length, y: y / length } }
  const departure = unit(from.x - tangents.departure.x, from.y - tangents.departure.y)
  const arrival = unit(tangents.arrival.x - to.x, tangents.arrival.y - to.y)
  const length = Math.max(tangents.toolRadius, LS.rideMinMm)
  const exit = [{ x: from.x, y: from.y }, { x: from.x + departure.x * length, y: from.y + departure.y * length }]
  const entry = [{ x: to.x - arrival.x * length, y: to.y - arrival.y * length }, { x: to.x, y: to.y }]
  const clear = (points: Pt[]): boolean => points.every((p, i) => i === 0 || proves(
    { type: 'feed', ...points[i - 1], z: from.z }, { type: 'feed', ...p, z: from.z }))
  const built = buildAcceptedLoopback(exit, entry, tangents.toolRadius, tangents.arcTol, LS.loopbackFilletPct, points => !clear(points))
  if (!built) return false
  const points = [...built.exit, ...loopbackPolyline(built.loopback).slice(1), ...built.entry.slice(1)]
  if (!clear(points)) return false
  for (const point of points.slice(1)) moves.push({ type: 'feed', x: point.x, y: point.y, z: from.z, role: 'fast_traverse' })
  return true
}

export interface LoopbackJoinFacts {
  toolRadius: number
  arcTol: number
  /** Fillet radius, percent of the tool radius (the operation's Loop-back fillet setting). */
  loopbackFilletPct: number
  /** True when any of the points lies outside the region the tool centre may occupy. */
  pathEscapes: (points: Pt[]) => boolean
  /** True when a trimmed wall ride still presents the material on the milling-direction side. */
  rideKeepsDirection: (ride: Pt[]) => boolean
}

export type LoopbackJoin =
  /** exit ride -> loop-back -> entry ride, each trimmed to its fillet's contact point. */
  | { kind: 'loopback'; exit: Pt[]; loopback: Pt[]; entry: Pt[]; departurePointCount: number }
  /** No tangent join: the planner goes down its own ladder (plain keep-down link, ride and
   *  link, gated retract). `built` says whether a fillet chain existed before it was refused. */
  | { kind: 'none'; reason: 'build-failed' | 'direction-would-invert'; built: boolean }
  /** The fillet chain was built and keeps direction, but leaves the region. The chain is
   *  returned so the planner can name it; it must not be emitted. */
  | { kind: 'none'; reason: 'escapes-region'; built: true; chain: { exit: Pt[]; loopback: Pt[]; entry: Pt[] } }

/** Decide the loop-back between a wall-follow exit ride and a wall-follow entry ride. */
export function planLoopbackJoin(exitRide: Pt[] | null, entryRide: Pt[] | null, facts: LoopbackJoinFacts): LoopbackJoin {
  // WO-1069: buildAcceptedLoopback is buildLoopback plus the contact-stays-on-the-ride
  // acceptance check -- a fit whose contact has slid off a ride's far end comes back with
  // that ride trimmed into a BACKWARD stub, which the direction gate below then rejects,
  // dropping the whole transition onto the kinked straight-link fallback.
  const built: { exit: Pt[]; entry: Pt[]; loopback: Loopback } | null = (exitRide && entryRide)
    ? buildAcceptedLoopback(exitRide, entryRide, facts.toolRadius, facts.arcTol, facts.loopbackFilletPct,
        facts.pathEscapes)
    : null
  if (!built) return { kind: 'none', reason: 'build-failed', built: false }
  // MILLING-DIRECTION GATE ON THE TRIMMED RIDES (WO-1090). These two rides are what the
  // loop-back actually emits as wall-follow passes, so they are held to a material-side test
  // like every other wall ride.
  if (!(facts.rideKeepsDirection(built.exit) && facts.rideKeepsDirection(built.entry))) {
    return { kind: 'none', reason: 'direction-would-invert', built: true }
  }
  const loopback = loopbackPolyline(built.loopback)
  // Fail-loud (ADR-0003): a fillet chain that leaves the region is refused, never emitted.
  if (facts.pathEscapes([...built.exit, ...loopback, ...built.entry])) {
    return { kind: 'none', reason: 'escapes-region', built: true, chain: { exit: built.exit, loopback, entry: built.entry } }
  }
  return { kind: 'loopback', exit: built.exit, loopback, entry: built.entry, departurePointCount: built.loopback.fillet1.length }
}

/** Spec LK9: measure the complete emitted level return, including its departure.
 * Keep the feed of the cut it leaves on runs under 2 mm. Longer returns retain implicit traverse feed. */
function shortReturnFeed(moves: readonly ToolpathMove[], points: readonly Pt[], z: number): number | undefined {
  const from = moves.at(-1)
  if (!from || from.z !== z || from.type === 'rapid') return undefined
  let length = 0, previous: Pt = from
  for (const point of points) {
    length += Math.hypot(point.x - previous.x, point.y - previous.y)
    previous = point
  }
  if (length >= 2) return undefined
  // Entry/exit feeds may follow the pass. LK9 inherits the pass feed, not
  // a lead, ramp or plunge rate (even though those moves can remove stock).
  for (let i = moves.length - 1; i >= 0; i--) {
    const move = moves[i], role = effectiveMoveRole(move)
    if (move.type !== 'rapid' && (role === 'cut' || role === 'wall_follow' || role === 'finish')) return move.feed
  }
  return undefined
}

/** Wall-clean loopback: the fillet -> fast-traverse -> fillet motion over ALREADY-CLEARED
 *  stock that connects a wall-follow exit to a wall-follow entry. Emitted as a polyline of
 *  non-cutting moves at the SAME depth (no retract/plunge): the path is continuous with the
 *  surrounding wall-follow cuts and stays in cleared territory. Short level runs use an
 *  explicit-feed Link (LK9); longer runs use the machine-resolved fast_traverse role. */
export function emitLoopbackLink(moves: ToolpathMove[], points: Pt[], z: number, hop: number, env: AdaptiveLinkEnv, departurePointCount = 0): void {
  // A feed-accepted loopback may still remove slivers (round5 continuous witnesses).
  // Promote only an EMPTY physical full-width corridor; otherwise keep the fed route.
  const first = moves.length
  if (hop > 0 && points.length > 1 && provenFloorHop(moves, points, z, hop, env)) {
    // A partial hop resamples its at-depth departure. Preserve only the
    // originally load-proved fillet span, measured by arclength rather than
    // output index (the trim may interpolate a point or omit the duplicate).
    let span = 0
    for (let i = 1; i < departurePointCount; i++) span += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    let walked = 0, previous = points[0]
    for (let i = first; i < moves.length; i++) {
      const move = moves[i]
      if (move.type !== 'feed' || move.z !== z) break
      walked += Math.hypot(move.x - previous.x, move.y - previous.y)
      if (walked > span + 1e-9) break
      if (span > 0) departureFeeds.set(move, env.leadInRate)
      previous = move
    }
    return
  }
  const feed = shortReturnFeed(moves, points, z)
  // P4-16: the keep-down link's P4-13 rule, on a routed return. When no hop proved, a traverse that
  // would fold back on the ride it leaves rises in place and feeds its held travel (no corridor was
  // proved, so no rapid). Not when a departure fillet is load-proved to cut: that span stays down.
  if (feed === undefined && hop > 0 && departurePointCount === 0 && foldsBack(moves, points, z)) { raisedHopAlong(moves, points, z, hop, 0, 0); return }
  for (let i = 0; i < points.length; i++) {
    const p = points[i], previous = moves.at(-1)
    const spansXY = previous && Math.hypot(p.x - previous.x, p.y - previous.y) > 1e-9
    const move: ToolpathMove = { type: 'feed', x: p.x, y: p.y, z,
      // Explicit-feed Links share post/runtime speed; preserve their travel contract at Retract.
      // A duplicate endpoint has no geometry to preserve.
      ...(feed !== undefined ? { role: 'link', feed, ...(spansXY ? { preserveLinkGeometry: true } : {}) } : { role: 'fast_traverse' }) }
    if (i < departurePointCount) departureFeeds.set(move, env.leadInRate)
    moves.push(move)
  }
}

/** Keep-down reposition between two passes (the planner's jumpType-1 link): the proven floor
 *  hop when the operation has a hop height and the corridor proves empty, else a non-cutting
 *  traverse at depth through already-cleared stock. Short level runs use an explicit-feed
 *  Link (LK9); longer runs use the machine-resolved fast_traverse role. */
export function emitKeepDownLink(moves: ToolpathMove[], points: Pt[], z: number, hop: number, env: AdaptiveLinkEnv): void {
  if (hop > 0 && provenFloorHop(moves, points, z, hop, env)) return
  const b = points[1]
  const feed = shortReturnFeed(moves, [b], z)
  // P4-13: a traverse that would fold back on the ride it leaves rises in place first. A return
  // under 2 mm keeps LK9's steady feed instead: a Z bounce on a sub-2 mm move costs more Z travel
  // and axis time than the reversal it avoids. No corridor was proved here, so the held travel is
  // fed (rapidTo 0), never a rapid.
  if (feed === undefined && hop > 0 && foldsBack(moves, points, z)) { raisedHopAlong(moves, points, z, hop, 0, 0); return }
  const previous = moves.at(-1)
  const spansXY = previous && Math.hypot(b.x - previous.x, b.y - previous.y) > 1e-9
  moves.push({ type: 'feed', x: b.x, y: b.y, z,
    ...(feed !== undefined ? { role: 'link', feed, ...(spansXY ? { preserveLinkGeometry: true } : {}) } : { role: 'fast_traverse' }) })
}

/** A flat 2D flight can pass above the complete stock/part/fixture envelope.
 * Missing physical facts retain the operation clearance. Entries still prove
 * their shaft or open it by the already approved ramp/helix. */
export function adaptiveFlightHeight(clearanceZ: number, obstacleTopZ: number | undefined, allowanceMm: number, fromZ: number, toZ: number): number {
  if (obstacleTopZ === undefined || !Number.isFinite(obstacleTopZ)) return clearanceZ
  const above = obstacleTopZ + Math.max(LS.stockHopMm, allowanceMm)
  return above < clearanceZ ? Math.max(fromZ, toZ, above) : clearanceZ
}

/** Copy only the cell-aligned shaft window, so trying an exit ride cannot
 * mutate the accepted stock or clone the whole workpiece for every landing. */
export function landingStockWindow(stock: { originX: number; originY: number; nx: number; ny: number; cell: number; top: ArrayLike<number> }, point: Pt, radius: number, halfHeight = radius): { originX: number; originY: number; nx: number; ny: number; cell: number; tops: Float32Array } {
  const { cell } = stock
  const x0=Math.max(0,Math.floor((point.x-radius-stock.originX)/cell)-2)
  const y0=Math.max(0,Math.floor((point.y-halfHeight-stock.originY)/cell)-2)
  const x1=Math.min(stock.nx,Math.ceil((point.x+radius-stock.originX)/cell)+2)
  const y1=Math.min(stock.ny,Math.ceil((point.y+halfHeight-stock.originY)/cell)+2)
  const nx=x1-x0,ny=y1-y0,tops=new Float32Array(nx*ny)
  // Production fields already store float32 columns. Copy contiguous rows in
  // native code; the trial still owns its buffer and preserves every sample.
  const source = stock.top
  for (let j = 0; j < ny; j++) {
    const start = (y0 + j) * stock.nx + x0
    if (source instanceof Float32Array) tops.set(source.subarray(start, start + nx), j * nx)
    else for (let i = 0; i < nx; i++) tops[j * nx + i] = source[start + i]
  }
  return { originX:stock.originX+x0*cell,originY:stock.originY+y0*cell,nx,ny,cell,tops }
}
