// P4-2 (G21, the owner 11-14 on Full Suite Adaptive Clearing 1: "it just slams into the wall and then
// turns direction at a potentially acute angle"). Every move into a wall ride, and every move out
// of one, read by true tangents (arcs by their end tangents) at the joint. A turn of more than
// 90 degrees is an acute turn: the path folds back on itself at the wall.
import type { ToolpathMove } from '../../types'

type Dir = [number, number]
const isArc = (m: ToolpathMove) => (m.type === 'arc_cw' || m.type === 'arc_ccw') && m.cx !== undefined && m.cy !== undefined

/** XY travel direction of move m (from a) at its start, or at its end when atEnd. */
function heading(a: ToolpathMove, m: ToolpathMove, atEnd: boolean): Dir | null {
  if (m.type === 'rapid' || m.z !== a.z) return null
  if (isArc(m)) {
    const p = atEnd ? m : a, rx = p.x - m.cx!, ry = p.y - m.cy!, s = m.type === 'arc_cw' ? -1 : 1, n = Math.hypot(rx, ry)
    return n > 1e-9 ? [-ry * s / n, rx * s / n] : null
  }
  const dx = m.x - a.x, dy = m.y - a.y, n = Math.hypot(dx, dy)
  return n > 1e-6 ? [dx / n, dy / n] : null
}
const deg = (u: Dir, v: Dir) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) * 180 / Math.PI

export interface WallJoint { index: number; other: string; turnDeg: number }

/** Turn at every wall-ride entry and exit that stays at depth (a lift or rapid has no XY joint). */
export function wallRideJoints(moves: readonly ToolpathMove[]): { entries: WallJoint[]; exits: WallJoint[] } {
  const entries: WallJoint[] = [], exits: WallJoint[] = []
  for (let i = 1; i < moves.length; i++) {
    const m = moves[i], p = moves[i - 1]
    const entry = m.role === 'wall_follow' && p.role !== 'wall_follow'
    const exit = p.role === 'wall_follow' && m.role !== 'wall_follow'
    if (!entry && !exit) continue
    // Incoming: the last XY move ending at the joint; outgoing: the first XY move leaving it.
    let k = i - 1, inc: Dir | null = null
    while (k > 0 && moves[k].type !== 'rapid' && !(inc = heading(moves[k - 1], moves[k], true))) k--
    let e = i, out: Dir | null = null
    while (e < moves.length && moves[e].type !== 'rapid' && !(out = heading(moves[e - 1], moves[e], false))) e++
    if (!inc || !out) continue
    const joint = { index: i, other: (entry ? moves[k].role : moves[e].role) ?? '', turnDeg: deg(inc, out) }
    ;(entry ? entries : exits).push(joint)
  }
  return { entries, exits }
}
