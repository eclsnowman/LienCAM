// P1-49: a stay-down turnaround posts each half as one G2/G3, not ~15 co-centric pieces.
import { describe, expect, it } from 'vitest'

import type { IrMove } from '../../kernel/linking/ir'
import { joinCoCentricArcs } from '../../kernel/linking/arcJoin'

/** A CCW arc about (cx, cy) from angle a0 to a1 cut into n pieces, Z from zOf(fraction). */
function pieces(cx: number, cy: number, r: number, a0: number, a1: number, n: number, zOf: (t: number) => number, role: IrMove['role'] = 'lead_out', f = 600): { start: IrMove; moves: IrMove[] } {
  const at = (k: number) => ({ x: cx + r * Math.cos(a0 + (a1 - a0) * k / n), y: cy + r * Math.sin(a0 + (a1 - a0) * k / n), z: zOf(k / n) })
  const moves: IrMove[] = []
  for (let k = 1; k <= n; k++) {
    const from = at(k - 1)
    moves.push({ t: 'arc', ...at(k), i: cx - from.x, j: cy - from.y, cw: false, f, role })
  }
  return { start: { t: 'feed', ...at(0), role: 'cut' }, moves }
}

describe('joinCoCentricArcs (P1-49)', () => {
  it('a flat quarter turn of 15 pieces is one arc ending where the last piece ended', () => {
    const { start, moves } = pieces(0, 1, 1, -Math.PI / 2, 0, 15, () => 5)
    const out = joinCoCentricArcs([start, ...moves])
    expect(out).toHaveLength(2)
    expect(out[1]).toMatchObject({ t: 'arc', x: moves[14].x, y: moves[14].y, z: 5, i: moves[0].i, j: moves[0].j, cw: false, role: 'lead_out', f: 600 })
  })

  it('lead-out and lead-in halves stay two arcs (the lead roles are kept)', () => {
    const out = pieces(0, 1, 1, -Math.PI / 2, 0, 15, () => 5)
    const second = pieces(0, 1, 1, 0, Math.PI / 2, 15, () => 5, 'lead_in')
    const joined = joinCoCentricArcs([out.start, ...out.moves, ...second.moves])
    expect(joined.map(m => m.role)).toEqual(['cut', 'lead_out', 'lead_in'])
  })

  it('a steady helix (Z linear in sweep) joins; a curving Z stays in pieces', () => {
    const steady = pieces(0, 0, 2, 0, Math.PI / 2, 10, t => 3 - t)
    expect(joinCoCentricArcs([steady.start, ...steady.moves])).toHaveLength(2)
    const bent = pieces(0, 0, 2, 0, Math.PI / 2, 10, t => 3 - t * t)
    expect(joinCoCentricArcs([bent.start, ...bent.moves])).toHaveLength(11)
  })

  it('never joins past a half turn, across a feed change or onto another centre', () => {
    const big = pieces(0, 0, 1, 0, 1.5 * Math.PI, 30, () => 1)
    const joined = joinCoCentricArcs([big.start, ...big.moves])
    expect(joined).toHaveLength(3)
    const a = pieces(0, 0, 1, 0, 0.5, 5, () => 1), b = pieces(0, 0, 1, 0.5, 1, 5, () => 1, 'lead_out', 400)
    expect(joinCoCentricArcs([a.start, ...a.moves, ...b.moves])).toHaveLength(3)
    const line: IrMove = { t: 'feed', x: 9, y: 9, z: 1, role: 'cut' }
    const c = pieces(9, 8, 1, Math.PI / 2, Math.PI, 5, () => 1)
    expect(joinCoCentricArcs([a.start, ...a.moves, line, ...c.moves])).toHaveLength(4)
  })
})
