// Item (c), the owner 11-17 (spec ST5): the Smooth turn's geometry. Arcs tangent to both passes,
// never beyond the pass ends, a single half circle on a plain row step, a teardrop where
// the half circle would be tighter than the machine holds.
import { describe, expect, it } from 'vitest'
import { smoothTurn, teardropTurn, type SmoothTurn, type TurnPoint } from '../../lib/cam/face2d/smoothTurn'

/** Walk the turn: the heading at each joint, and the farthest reach along +X. */
function walk(turn: SmoothTurn) {
  const joints: { before: TurnPoint; after: TurnPoint }[] = []
  let at = turn.start, maxX = at.x, minY = at.y, maxY = at.y
  const ends: { out: TurnPoint; in: TurnPoint }[] = []
  for (const piece of turn.pieces) {
    let headIn: TurnPoint, headOut: TurnPoint
    if (piece.arc) {
      const tangent = (p: TurnPoint) => { const rx = p.x - piece.arc!.cx, ry = p.y - piece.arc!.cy, r = Math.hypot(rx, ry)
        return piece.arc!.ccw ? { x: -ry / r, y: rx / r } : { x: ry / r, y: -rx / r } }
      headIn = tangent(at); headOut = tangent(piece)
      const r0 = Math.hypot(at.x - piece.arc.cx, at.y - piece.arc.cy), r1 = Math.hypot(piece.x - piece.arc.cx, piece.y - piece.arc.cy)
      expect(r1).toBeCloseTo(r0, 9)
      const a0 = Math.atan2(at.y - piece.arc.cy, at.x - piece.arc.cx)
      let sweep = Math.atan2(piece.y - piece.arc.cy, piece.x - piece.arc.cx) - a0
      if (piece.arc.ccw && sweep <= 0) sweep += 2 * Math.PI
      if (!piece.arc.ccw && sweep >= 0) sweep -= 2 * Math.PI
      for (let k = 0; k <= 64; k++) { const a = a0 + sweep * k / 64
        maxX = Math.max(maxX, piece.arc.cx + r0 * Math.cos(a)); minY = Math.min(minY, piece.arc.cy + r0 * Math.sin(a)); maxY = Math.max(maxY, piece.arc.cy + r0 * Math.sin(a)) }
    } else {
      const d = Math.hypot(piece.x - at.x, piece.y - at.y)
      headIn = headOut = { x: (piece.x - at.x) / d, y: (piece.y - at.y) / d }
      maxX = Math.max(maxX, piece.x)
    }
    ends.push({ in: headIn, out: headOut })
    at = piece
  }
  for (let k = 1; k < ends.length; k++) joints.push({ before: ends[k - 1].out, after: ends[k].in })
  return { first: ends[0].in, last: ends[ends.length - 1].out, joints, end: at, maxX, minY, maxY }
}
const along = (a: TurnPoint, b: TurnPoint) => a.x * b.x + a.y * b.y

describe('Face Smooth turn geometry (ST5)', () => {
  it('a plain row step is one half circle of half the stepover, tangent to both passes, inside the pass ends', () => {
    const turn = smoothTurn([{ x: 86, y: 1 }, { x: 86, y: 5.2 }], { x: 1, y: 0 }, { x: -1, y: 0 }, 40, 40)!
    expect(turn.pieces).toHaveLength(1)
    expect(turn.start).toEqual({ x: 86 - 2.1, y: 1 })
    expect(turn.pieces[0].x).toBeCloseTo(86 - 2.1, 9)
    expect(turn.pieces[0].y).toBeCloseTo(5.2, 9)
    expect(turn.pieces[0].arc!.ccw).toBe(true)
    const w = walk(turn)
    expect(along(w.first, { x: 1, y: 0 })).toBeCloseTo(1, 9)
    expect(along(w.last, { x: -1, y: 0 })).toBeCloseTo(1, 9)
    expect(w.maxX).toBeLessThanOrEqual(86 + 1e-9)
  })

  it('turns the other way at the other end of the rows', () => {
    const turn = smoothTurn([{ x: -6, y: 5.2 }, { x: -6, y: 9.4 }], { x: -1, y: 0 }, { x: 1, y: 0 }, 40, 40)!
    expect(turn.pieces).toHaveLength(1)
    expect(turn.pieces[0].arc!.ccw).toBe(false)
    expect(turn.start.x).toBeCloseTo(-6 + 2.1, 9)
  })

  it('pass ends that are not level get two arcs and a straight, tangent at every joint, inside the Straight link', () => {
    const a = { x: 80, y: 0 }, b = { x: 70, y: 4 }
    const turn = smoothTurn([a, b], { x: 1, y: 0 }, { x: -1, y: 0 }, 2, 2)!
    const w = walk(turn)
    expect(turn.pieces.filter(p => p.arc).length).toBe(2)
    expect(80 - turn.start.x).toBeCloseTo(2, 9)
    expect(along(w.first, { x: 1, y: 0 })).toBeCloseTo(1, 9)
    expect(along(w.last, { x: -1, y: 0 })).toBeCloseTo(1, 9)
    for (const joint of w.joints) expect(along(joint.before, joint.after)).toBeCloseTo(1, 9)
    expect(w.maxX).toBeLessThanOrEqual(80 + 1e-9)
    expect(w.minY).toBeGreaterThanOrEqual(-1e-9)
    expect(w.maxY).toBeLessThanOrEqual(4 + 1e-9)
  })

  it('never shortens a pass by more than it is allowed, and never exceeds the radius cap', () => {
    const turn = smoothTurn([{ x: 10, y: 0 }, { x: 10, y: 12 }], { x: 1, y: 0 }, { x: -1, y: 0 }, 1.5, 2.1)!
    expect(10 - turn.start.x).toBeCloseTo(1.5, 9)
    expect(10 - turn.pieces.at(-1)!.x).toBeCloseTo(2.1, 9)
    expect(turn.pieces.filter(p => !p.arc)).toHaveLength(1)
  })

  it('a link that follows a boundary corner rounds that corner too, tangent at every joint', () => {
    // Up a wall at x = 21, round its corner at (21, 23), then along a slanted edge to the next row.
    const path = [{ x: 21, y: 21.8 }, { x: 21, y: 23 }, { x: 27.5, y: 25.4 }]
    const turn = smoothTurn(path, { x: -1, y: 0 }, { x: 1, y: 0 }, 1.8, 1.8)!
    const w = walk(turn)
    expect(turn.pieces.filter(p => p.arc).length).toBe(3)
    expect(along(w.first, { x: -1, y: 0 })).toBeCloseTo(1, 9)
    expect(along(w.last, { x: 1, y: 0 })).toBeCloseTo(1, 9)
    for (const joint of w.joints) expect(along(joint.before, joint.after)).toBeCloseTo(1, 9)
    expect(Math.min(turn.start.x, ...turn.pieces.map(p => p.x))).toBeGreaterThanOrEqual(21 - 1e-9)
  })

  it('two collinear pass ends have no corner to round', () => {
    expect(smoothTurn([{ x: 0, y: 0 }, { x: 5, y: 0 }], { x: 1, y: 0 }, { x: 1, y: 0 }, 9, 9)).toBeNull()
  })

  it('a stepover tighter than the machine holds becomes a teardrop of that radius, tangent throughout', () => {
    const a = { x: 50, y: 0 }, b = { x: 50, y: 1 }
    const turn = teardropTurn(a, { x: 1, y: 0 }, b, { x: -1, y: 0 }, 1.5, 4.2)!
    expect(turn.pieces).toHaveLength(3)
    const w = walk(turn)
    expect(along(w.first, { x: 1, y: 0 })).toBeCloseTo(1, 9)
    expect(along(w.last, { x: -1, y: 0 })).toBeCloseTo(1, 9)
    for (const joint of w.joints) expect(along(joint.before, joint.after)).toBeCloseTo(1, 9)
    expect(w.end.x).toBeCloseTo(turn.start.x, 9)
    expect(w.end.y).toBeCloseTo(1, 9)
    expect(w.maxX).toBeCloseTo(50, 6)                 // its farthest point is the pass ends' own line
    for (const piece of turn.pieces) expect(Math.hypot(piece.x - piece.arc!.cx, piece.y - piece.arc!.cy)).toBeCloseTo(1.5, 9)
    // Mirrored rows turn the mirrored way.
    const mirrored = teardropTurn({ x: -50, y: 0 }, { x: -1, y: 0 }, { x: -50, y: 1 }, { x: 1, y: 0 }, 1.5, 4.2)!
    expect(mirrored.pieces.map(p => p.arc!.ccw)).toEqual(turn.pieces.map(p => !p.arc!.ccw))
  })

  it('no teardrop where the half circle is already wide enough, or where it does not fit', () => {
    expect(teardropTurn({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 4 }, { x: -1, y: 0 }, 1.5, 4.2)).toBeNull()
    expect(teardropTurn({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, 1.5, 1)).toBeNull()
  })
})
