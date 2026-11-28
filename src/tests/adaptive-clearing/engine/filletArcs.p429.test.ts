// P4-29: 2D Adaptive's plain (non-cutting) loop-back fillet chains are written as native arcs
// once every proof has walked the sampled points. The arcs pass through every sampled point,
// leave the old polyline by at most 0.01 mm, stay under a half turn, and only marked runs of
// one kind (same Z, role, feed, flags) are joined.
import { describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../../types'
import { markFilletChain, withFilletArcs } from '../../../lib/cam/adaptiveClearing2d/engine/filletArcs'

const Z = -3
const traverse = (x: number, y: number): ToolpathMove => ({ type: 'feed', x, y, z: Z, role: 'fast_traverse' })

/** Points on a circle from angle a0 to a1 (radians), n steps, first point left out. */
function arcPoints(cx: number, cy: number, r: number, a0: number, a1: number, n: number): ToolpathMove[] {
  const out: ToolpathMove[] = []
  for (let k = 1; k <= n; k++) {
    const t = a0 + (a1 - a0) * k / n
    out.push(traverse(cx + r * Math.cos(t), cy + r * Math.sin(t)))
  }
  return out
}

/** A ride end, then fillet (r 0.5, quarter turn ccw), straight traverse, fillet (quarter turn cw). */
function chain(): { moves: ToolpathMove[]; first: number } {
  const moves: ToolpathMove[] = [{ type: 'feed', x: 0, y: -0.5, z: Z, feed: 1200, role: 'wall_follow' }]
  const first = moves.length
  // centre (0, 0), from -90 deg to 0 deg: ends at (0.5, 0) heading +y
  moves.push(...arcPoints(0, 0, 0.5, -Math.PI / 2, 0, 15))
  moves.push(traverse(0.5, 10))
  // centre (1, 10), from 180 deg to 90 deg (cw): ends at (1, 10.5) heading +x
  moves.push(...arcPoints(1, 10, 0.5, Math.PI, Math.PI / 2, 15))
  return { moves, first }
}

describe('P4-29 fillet chains as native arcs', () => {
  it('writes each fillet as one arc and keeps the straight traverse', () => {
    const { moves, first } = chain()
    markFilletChain(moves, first)
    const out = withFilletArcs(moves)
    expect(out.map(m => m.type)).toEqual(['feed', 'arc_ccw', 'feed', 'arc_cw'])
    expect(out[1]).toMatchObject({ x: moves[15].x, y: moves[15].y, z: Z, role: 'fast_traverse' })
    expect(out[1].cx).toBeCloseTo(0, 9); expect(out[1].cy).toBeCloseTo(0, 9)
    expect(out[3].cx).toBeCloseTo(1, 9); expect(out[3].cy).toBeCloseTo(10, 9)
    expect(out[3]).toMatchObject({ x: moves.at(-1)!.x, y: moves.at(-1)!.y })
    // Line count 32 -> 4.
    expect(moves.length).toBe(32)
  })

  it('leaves unmarked moves exactly as written', () => {
    const { moves } = chain()
    expect(withFilletArcs(moves)).toBe(moves)
  })

  it('never joins moves of another feed or role', () => {
    const { moves, first } = chain()
    moves[8] = { ...moves[8], role: 'link', feed: 900 }
    markFilletChain(moves, first)
    const out = withFilletArcs(moves)
    // The odd move splits the first fillet into two arcs around it.
    expect(out.slice(0, 4).map(m => m.type)).toEqual(['feed', 'arc_ccw', 'feed', 'arc_ccw'])
    expect(out[2]).toBe(moves[8])
  })

  it('writes a half turn or more as more than one arc, each under a half turn', () => {
    const moves: ToolpathMove[] = [traverse(0.5, 0)]
    moves.push(...arcPoints(0, 0, 0.5, 0, 1.5 * Math.PI, 60))
    markFilletChain(moves, 1)
    const out = withFilletArcs(moves)
    expect(out.length).toBeGreaterThan(2)
    let prev = out[0]
    for (const m of out.slice(1)) {
      expect(m.type).toBe('arc_ccw')
      const a0 = Math.atan2(prev.y - m.cy!, prev.x - m.cx!), a1 = Math.atan2(m.y - m.cy!, m.x - m.cx!)
      let sweep = a1 - a0; while (sweep <= 0) sweep += 2 * Math.PI
      expect(sweep).toBeLessThan(Math.PI)
      prev = m
    }
  })

  it('keeps a coarse chain as lines when the arc would leave it by more than 0.01 mm', () => {
    const moves: ToolpathMove[] = [traverse(5, 0)]
    moves.push(...arcPoints(0, 0, 5, 0, Math.PI / 2, 3)) // 30 deg chords on r 5: sag 0.17 mm
    markFilletChain(moves, 1)
    expect(withFilletArcs(moves)).toBe(moves)
  })

  it('never writes an arc across a change of Z', () => {
    const { moves, first } = chain()
    for (let k = first; k < first + 8; k++) moves[k] = { ...moves[k], z: Z + 1 }
    markFilletChain(moves, first)
    const out = withFilletArcs(moves)
    for (let k = 1; k < out.length; k++) if (out[k].type !== 'feed') expect(out[k].z).toBe(out[k - 1].z)
    expect(out.at(-1)!.type).toBe('arc_cw')
  })

})
