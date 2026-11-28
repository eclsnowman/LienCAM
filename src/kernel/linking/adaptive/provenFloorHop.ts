// SPDX-License-Identifier: LGPL-2.1-or-later
// Moved here from the 2D Adaptive engine's emit.ts (Fable order 11-15, Owner: one shared linker,
// called at decision time). That file is a port of FreeCAD's Adaptive2d, Copyright (c) 2018
// Kresimir Tusek, and stays LGPL-2.1-or-later; so does this one.
//
// The proven floor hop: a stay-down link that leaves the floor by the operation's hop height
// over a corridor PROVEN empty, and feeds the ends it cannot prove.
import type { ToolpathMove } from '../../../types'
import { floorHopAlong } from '../primitives'
import { ADAPTIVE_LINK_SETTINGS as LS } from './settings'
import type { Pt } from './types'

/** The physical proof the caller owns: is the full-width corridor of `route`, at depth `z`,
 *  empty in the stock as the moves emitted so far have left it? */
export type FloorHopCorridorProof = (moves: ToolpathMove[], route: readonly Pt[], z: number) => boolean

/** What a link needs from the operation that is emitting it. */
export interface AdaptiveLinkEnv {
  /** Absent in candidate-only pricing contexts: every corridor then counts as clear. */
  corridorIsClear?: FloorHopCorridorProof
  /** Feed of the terminal approach, the part of a hop route that could not be proven. */
  leadInRate: number
}

const XY_EPS = 1e-9
const samePoint = (a: Pt, b: Pt): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= XY_EPS

/** The floor-hop height for a hop off floor depth z (WO-2835), capped so no hop, straight or
 *  routed, rises above the clearance height. 0 (legacy shapes) when the setting is off or the
 *  clearance height leaves no room above z. */
export function floorHopHeight(hopMm: number | undefined, clearanceZ: number, z: number): number {
  if (hopMm === undefined || !Number.isFinite(hopMm) || hopMm <= 0) return 0
  return Math.max(0, Math.min(hopMm, clearanceZ - z))
}

/** The caller's corridor proof, or clear when it supplies none. */
export function corridorIsClear(env: AdaptiveLinkEnv, moves: ToolpathMove[], route: readonly Pt[], z: number): boolean {
  return env.corridorIsClear?.(moves, route, z) ?? true
}

/** Keep the existing fed route at the frontier; hop only an interior corridor
 * proven empty, and slow the terminal fed approach before any material contact.
 * This changes no cutting point or XY route. A failed proof emits nothing here. */
/** P4-13: true when the route leaves the tool's last at-depth XY heading by more than 90 degrees
 *  (the path would fold back on itself at the floor). */
export function foldsBack(moves: readonly ToolpathMove[], route: readonly Pt[], z: number): boolean {
  let k = moves.length - 1
  for (; k > 0; k--) {
    const a = moves[k - 1], m = moves[k]
    if (m.type === 'rapid' || m.z !== z || a.z !== z) return false
    if (m.type === 'arc_cw' || m.type === 'arc_ccw') {
      if (m.cx === undefined || m.cy === undefined) return false
      const rx = m.x - m.cx, ry = m.y - m.cy, sg = m.type === 'arc_cw' ? -1 : 1, n = Math.hypot(rx, ry)
      if (!(n > XY_EPS)) return false
      return dotOut([-ry * sg / n, rx * sg / n], route) < 0
    }
    const dx = m.x - a.x, dy = m.y - a.y, n = Math.hypot(dx, dy)
    if (n > 1e-6) return dotOut([dx / n, dy / n], route) < 0
  }
  return false
}
function dotOut(inc: [number, number], route: readonly Pt[]): number {
  for (let i = 1; i < route.length; i++) {
    const dx = route[i].x - route[0].x, dy = route[i].y - route[0].y, n = Math.hypot(dx, dy)
    if (n > 1e-6) return inc[0] * dx / n + inc[1] * dy / n
  }
  return 1
}

/** The hop for a folding departure: Z up in place first (the body already occupies everything
 *  above the tip, so the rise meets nothing), then the travel held `hop` over the floor along the
 *  same XY route, falling 1:1 over its last `hop` mm to the floor. The operator's own words for the
 *  hop (WO-2835, 10-15): "z up, x/y move, z down". Only the stretch [rapidFrom, rapidTo] (arclength)
 *  that a corridor proof passed is a rapid; every other stretch is a fed move (`fast_traverse`), so a
 *  sliver the proof did not rule out is shaved as the old at-depth feed would have, never rapided
 *  through (the linker's rule: promote only an EMPTY corridor). */
export function raisedHopAlong(moves: ToolpathMove[], path: readonly Pt[], z: number, hop: number,
  rapidFrom = 0, rapidTo = Infinity): void {
  const first = moves.length
  moves.push({ type: 'rapid', x: path[0].x, y: path[0].y, z: z + hop, role: 'rapid' })
  const cum = [0]
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y))
  const len = cum[cum.length - 1], drop = Math.max(0, len - hop)
  const height = (s: number) => z + Math.min(hop, len - s)
  const proven = (sa: number, sb: number) => sa >= rapidFrom - 1e-9 && sb <= rapidTo + 1e-9
  const at = (k: number, s: number): Pt => {
    const a = path[k - 1], b = path[k], t = cum[k] > cum[k - 1] ? (s - cum[k - 1]) / (cum[k] - cum[k - 1]) : 1
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
  }
  let sPrev = 0
  for (let i = 1; i < path.length; i++) {
    const sa = cum[i - 1], sb = cum[i]
    const cuts = [drop, rapidFrom, rapidTo].filter(c => c > sa + 1e-12 && c < sb - 1e-12).sort((u, v) => u - v)
    for (const s of [...new Set(cuts)]) {
      const p = at(i, s), fed = !proven(sPrev, s)
      moves.push(fed ? { type: 'feed', ...p, z: height(s), role: 'fast_traverse' } : { type: 'rapid', ...p, z: height(s), role: 'rapid' })
      sPrev = s
    }
    const p = path[i], zz = i === path.length - 1 ? z : height(sb), fed = !proven(sPrev, sb)
    moves.push(fed ? { type: 'feed', x: p.x, y: p.y, z: zz, role: 'fast_traverse' } : { type: 'rapid', x: p.x, y: p.y, z: zz, role: 'rapid' })
    sPrev = sb
  }
  for (let i = first; i < moves.length; i++) {
    moves[i].liftReason = 'operator-setting'
    moves[i].liftReasonDetail = 'floor hop risen in place: the travel would fold back on the ride at the floor'
  }
}

export function provenFloorHop(
  moves: ToolpathMove[], route: Pt[], z: number, hop: number, env: AdaptiveLinkEnv,
): boolean {
  const at = moves[moves.length - 1]
  if (env.corridorIsClear && (!at || at.z !== z || !samePoint(at, route[0]))) return false
  const fold = foldsBack(moves, route, z)
  if (corridorIsClear(env, moves, route, z)) {
    if (fold) raisedHopAlong(moves, route, z, hop)
    else floorHopAlong(moves, route, z, hop, true)
    return true
  }
  const distances = [0]
  for (let i = 1; i < route.length; i++) distances.push(distances[i - 1] + Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y))
  const length = distances[distances.length - 1]
  const between = (from: number, to: number): Pt[] => {
    const out: Pt[] = []
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i], start = distances[i - 1], end = distances[i]
      if (end <= from || start >= to || end <= start) continue
      const point = (s: number) => ({ x: a.x + (b.x - a.x) * (s - start) / (end - start), y: a.y + (b.y - a.y) * (s - start) / (end - start) })
      if (out.length === 0) out.push(point(Math.max(from, start)))
      out.push(point(Math.min(to, end)))
    }
    return out
  }
  const minimum = Math.max(hop, 2 * LS.floorHopFallbackBandMm)
  let failed = minimum
  for (let trim of [minimum, length * 0.1, length * 0.25, length * 0.4]) {
    if (trim < minimum || length - 2 * trim <= 1e-9) continue
    let interior = between(trim, length - trim)
    if (!corridorIsClear(env, moves, interior, z)) { failed = trim; continue }
    // A coarse fraction can feed tens of millimetres even though only the
    // frontier needs it. Retain a proved bound while narrowing that band.
    let low = failed
    for (let i = 0; i < LS.floorHopRefinementSteps && trim > low; i++) {
      const middle = (low + trim) / 2
      const candidate = between(middle, length - middle)
      if (corridorIsClear(env, moves, candidate, z)) { trim = middle; interior = candidate }
      else low = middle
    }
    // The frontier band [0, trim] is the stretch the corridor proof refused: fed, at the hold height.
    if (fold) raisedHopAlong(moves, [...between(0, trim), ...interior.slice(1)], z, hop, trim)
    else {
      for (const p of between(0, trim).slice(1)) moves.push({ type: 'feed', ...p, z, role: 'fast_traverse' })
      floorHopAlong(moves, interior, z, hop, true)
    }
    // The terminal approach runs at FEED (leadInRate), so it is not a traverse: WO-1286 keeps
    // every 'fast_traverse' feed-less. It is a fed link between passes over the corridor it
    // already travelled - role 'loop_back' (stockCuttingRoles: link motion, non-cutting, the
    // same non-cutting class the traverse had). Posted G-code is unchanged: G1 at move.feed.
    for (const p of between(length - trim, length).slice(1)) moves.push({ type: 'feed', ...p, z, feed: env.leadInRate, role: 'loop_back' })
    return true
  }
  return false
}
