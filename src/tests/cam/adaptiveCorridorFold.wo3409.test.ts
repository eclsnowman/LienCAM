// SPDX-License-Identifier: LGPL-2.1-or-later
// WO-3409: conservative incremental removal, including holes and interrupted feeds.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { ToolpathMove } from '../../types'
import * as clipper from '../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { makeFloorHopCorridorProof } from '../../lib/cam/adaptiveClearing2d/engine/rapidCorridor'

const move = (x: number, y: number, z = -1, type: ToolpathMove['type'] = 'feed'): ToolpathMove => ({ type, x, y, z })
const route = [{ x: 5, y: 0 }, { x: 15, y: 0 }]
// A broad horizontal removal with two mm of sideways overlap past the query.
function clearedStrip(y = 0, z = -1): ToolpathMove[] {
  return [move(0, y - 2, z, 'rapid'), move(20, y - 2, z), move(20, y + 2, z), move(0, y + 2, z)]
}

beforeAll(clipper.ensureEngineClipperReady)

describe('WO-3409 incremental floor-hop corridor', () => {
  it('folds disjoint fed runs with logarithmic work per run', () => {
    const spy = vi.spyOn(clipper, 'union')
    try {
      const proof = makeFloorHopCorridorProof(3)
      const moves: ToolpathMove[] = []
      for (let i = 0; i < 128; i++) {
        moves.push(move(0, i * 10, -1, 'rapid'), move(20, i * 10))
        expect(proof(moves, route, -1)).toBe(false)
      }
      const vertices = spy.mock.calls.reduce((n, [a, b]) => n + [...a, ...b].reduce((s, l) => s + l.length, 0), 0)
      // Each run has ~380 vertices. A binary fold touches <= N*log2(N)
      // such vertices; the former whole-ledger fold touches N*(N+1)/2.
      expect(vertices, 'fold must not re-union the whole growing ledger').toBeLessThan(128 * 8 * 600)
    } finally { spy.mockRestore() }
  })

  it('proves the full assembly sweep inside overlapping horizontal cuts', () => {
    const proof = makeFloorHopCorridorProof(3)
    expect(proof(clearedStrip(), route, -1)).toBe(true)
    expect(makeFloorHopCorridorProof(3, 6)(clearedStrip(), route, -1)).toBe(false)
  })

  it('never credits a rapid, vertical descent, ramp, arc or future cut', () => {
    for (const type of ['rapid', 'arc_cw', 'arc_ccw'] as const) {
      const moves = clearedStrip().map(m => ({ ...m, type }))
      expect(makeFloorHopCorridorProof(3)(moves, route, -1), type).toBe(false)
    }
    const ramp = [move(0, 0, 0), move(20, 0, -1), move(0, 0, -2), move(0, 0, -1, 'rapid')]
    expect(makeFloorHopCorridorProof(3)(ramp, route, -1)).toBe(false)
    const proof = makeFloorHopCorridorProof(3)
    const moves = [move(0, 0, -1, 'rapid')]
    expect(proof(moves, route, -1)).toBe(false)
    moves.push(...clearedStrip())
    expect(proof(moves, route, -1)).toBe(true)
  })

  it('keeps ledgers local to the emission and resets at every queried floor', () => {
    const proof = makeFloorHopCorridorProof(3)
    const moves = clearedStrip()
    expect(proof(moves, route, -1)).toBe(true)
    expect(proof([move(0, 0)], route, -1)).toBe(false)
    moves.push(move(0, 0, -2, 'rapid'))
    expect(proof(moves, route, -2)).toBe(false)
    moves.push(move(0, 0, -1, 'rapid'))
    expect(proof(moves, route, -1)).toBe(true)
    const deeper = clearedStrip(0, -2)
    deeper.push(move(0, 0, -1, 'rapid'))
    expect(proof(deeper, route, -1)).toBe(true)
  })

  it('does not toggle overlap away or erode old clearance on repeated queries', () => {
    const proof = makeFloorHopCorridorProof(3)
    const moves = clearedStrip()
    expect(proof(moves, route, -1)).toBe(true)
    for (let i = 0; i < 17; i++) {
      moves.push(...clearedStrip())
      expect(proof(moves, route, -1)).toBe(true)
      expect(proof(moves, route, -1)).toBe(true)
    }
  })

  it('retains islands, gaps and the entire polyline rather than just its endpoints', () => {
    const moves: ToolpathMove[] = []
    // Two isolated broad strips, each wide enough for the cutter. Nothing fed
    // crosses the gap. The endpoints alone are safe; the connecting chord is not.
    moves.push(...clearedStrip(-10), ...clearedStrip(10))
    const proof = makeFloorHopCorridorProof(3)
    expect(proof(moves, [{ x: 5, y: -10 }, { x: 15, y: -10 }], -1)).toBe(true)
    expect(proof(moves, [{ x: 5, y: -10 }, { x: 5, y: 10 }], -1)).toBe(false)
    expect(proof(moves, [{ x: 5, y: -10 }, { x: 5, y: 0 }, { x: 15, y: -10 }], -1)).toBe(false)
    // A thin uncut gap must survive many rounded Boolean subtractions.
    for (let i = 0; i < 63; i++) moves.push(...clearedStrip(i % 2 ? -5.001 : 5.001))
    expect(proof(moves, route, -1)).toBe(false)
  })

  it('reserves the controller junction band and accepts no degenerate proof', () => {
    const narrow = [move(0, 0, -1, 'rapid'), move(20, 0)]
    expect(makeFloorHopCorridorProof(3)(narrow, route, -1)).toBe(false)
    expect(makeFloorHopCorridorProof(0.1)(clearedStrip(), route, -1)).toBe(false)
    expect(makeFloorHopCorridorProof(3, 2)(clearedStrip(), route, -1)).toBe(false)
    expect(makeFloorHopCorridorProof(3)(clearedStrip(), route.slice(0, 1), -1)).toBe(false)
    expect(makeFloorHopCorridorProof(3)(clearedStrip(), route, -2)).toBe(false)
  })
})
