// Item (c), the owner 11-17 (spec ST5): Face Transition = Smooth. The end of one pass joins the
// start of the next with arcs, tangent at both ends, at every turn. The turn is the Straight
// link with both of its corners rounded by the largest radius that fits (half the stepover on
// a plain row step, where the two quarter arcs meet as one half circle), so it never leaves
// the ground the Straight link covers: inside a boundary it stays inside, and beside a clamp
// it reaches no further than the passes themselves. Where that radius is tighter than the
// machine holds at the cutting feed and the turn is in open air, it widens into a teardrop.

export interface TurnPoint { x: number; y: number }
export interface TurnPiece extends TurnPoint { arc?: { cx: number; cy: number; ccw: boolean } }
export interface SmoothTurn {
  /** Where the pass before the turn now ends (pulled back along its own line). */
  start: TurnPoint
  /** The turn; its last point is where the next pass now starts. */
  pieces: TurnPiece[]
}

const left = (h: TurnPoint): TurnPoint => ({ x: -h.y, y: h.x })
const cross = (a: TurnPoint, b: TurnPoint) => a.x * b.y - a.y * b.x
const angle = (a: TurnPoint, b: TurnPoint) => Math.atan2(Math.abs(cross(a, b)), a.x * b.x + a.y * b.y)

/**
 * `path` runs from the end of the pass that arrives heading `h0` to the start of the pass
 * that leaves heading `h1` (unit vectors): the two pass ends alone, or with the corners of
 * the boundary the link follows between them. `maxPullA` / `maxPullB` bound how far each
 * pass may be shortened (half the row step at most, so every pass still covers its own row
 * end). Every corner takes the largest radius its two legs allow, at most half a leg each
 * and never pulled back by more than `maxCornerPull`.
 * Null when there is no corner to round, or a corner folds straight back.
 */
export function smoothTurn(path: readonly TurnPoint[], h0: TurnPoint, h1: TurnPoint, maxPullA: number, maxPullB: number, maxCornerPull = Infinity): SmoothTurn | null {
  const points = path.filter((p, i) => i === 0 || Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) > 1e-9)
  if (points.length < 2) return null
  // Legs: the arriving pass, the link's own segments, the leaving pass.
  const legs = points.slice(1).map((p, i) => { const q = points[i], length = Math.hypot(p.x - q.x, p.y - q.y)
    return { x: (p.x - q.x) / length, y: (p.y - q.y) / length, length } })
  const heads = [h0, ...legs, h1]
  const room = [2 * maxPullA, ...legs.map(leg => leg.length), 2 * maxPullB]
  const pieces: TurnPiece[] = []
  let start: TurnPoint | undefined, at: TurnPoint | undefined
  for (let k = 0; k < points.length; k++) {
    const corner = points[k], before = heads[k], after = heads[k + 1], phi = angle(before, after)
    if (phi > Math.PI - 1e-3) return null
    const pull = phi > 1e-9 ? Math.min(room[k] / 2, room[k + 1] / 2, maxCornerPull) : 0, radius = pull > 0 ? pull / Math.tan(phi / 2) : 0
    const from = { x: corner.x - before.x * pull, y: corner.y - before.y * pull }
    if (k === 0) start = at = from
    else if (Math.hypot(from.x - at!.x, from.y - at!.y) > 1e-9) { pieces.push(from); at = from }
    if (!(radius > 1e-6)) continue
    const side = cross(before, after) > 0 ? 1 : -1, n = left(before)
    const arc = { cx: from.x + side * n.x * radius, cy: from.y + side * n.y * radius, ccw: side > 0 }
    const end = { x: corner.x + after.x * pull, y: corner.y + after.y * pull }
    const last = pieces.at(-1)
    // Two arcs about one centre are one arc (the half circle of a plain row step).
    if (last?.arc && last.x === at!.x && last.y === at!.y && last.arc.ccw === arc.ccw && Math.hypot(last.arc.cx - arc.cx, last.arc.cy - arc.cy) < 1e-9)
      pieces[pieces.length - 1] = { ...end, arc: last.arc }
    else pieces.push({ ...end, arc })
    at = end
  }
  return start && pieces.some(piece => piece.arc) ? { start, pieces } : null
}

/**
 * The teardrop: a plain row step (pass ends level, passes opposite) whose half-stepover is
 * tighter than `radius`. Three tangent arcs of `radius`: out, around, and back in. Its
 * farthest point is the pass ends' own line, so both passes are shortened by its depth.
 * Null when it does not apply or does not fit in `maxPull`.
 */
export function teardropTurn(a: TurnPoint, h0: TurnPoint, b: TurnPoint, h1: TurnPoint, radius: number, maxPull: number): SmoothTurn | null {
  const step = { x: b.x - a.x, y: b.y - a.y }, s = Math.hypot(step.x, step.y)
  if (!(s > 1e-9) || h0.x * h1.x + h0.y * h1.y > -1 + 1e-9) return null
  if (Math.abs(step.x * h0.x + step.y * h0.y) > 1e-6 || !(radius > s / 2 * 1.05)) return null
  const d = Math.sqrt(4 * radius * radius - (radius + s / 2) ** 2), pull = d + radius
  if (!(pull <= maxPull)) return null
  const v = { x: step.x / s, y: step.y / s }
  // Local frame: u along the arriving heading from the shortened pass end, v toward the next pass.
  const world = (u: number, w: number): TurnPoint => ({ x: a.x + h0.x * (u - pull) + v.x * w, y: a.y + h0.y * (u - pull) + v.y * w })
  const flip = cross(h0, v) < 0
  const arc = (centre: TurnPoint, ccw: boolean) => ({ cx: centre.x, cy: centre.y, ccw: ccw !== flip })
  return { start: world(0, 0), pieces: [
    { ...world(d / 2, (s / 2 - radius) / 2), arc: arc(world(0, -radius), false) },
    { ...world(d / 2, s - (s / 2 - radius) / 2), arc: arc(world(d, s / 2), true) },
    { ...world(0, s), arc: arc(world(0, s + radius), false) },
  ] }
}
