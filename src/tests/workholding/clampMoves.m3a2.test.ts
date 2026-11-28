// UI M3 lane A2: where Slide along edge, Move to another edge and Pattern around stock put a clamp,
// as fractions of its loop. A 100 x 60 box outline: front 0..100, right 100..160, back 160..260,
// left 260..320 (320 mm).
import { describe, expect, it } from 'vitest'
import { fractionOnSide, loopSides, patternFractions, sideAt, slidFraction } from '../../lib/workholding/clampMoves'
import type { ClampBoundary } from '../../lib/workholding/clamps'

const BOX = {
  target: { kind: 'stock', id: 's', loopId: 'outline' }, name: 'Box', z: 20, length: 320,
  points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }],
} as unknown as ClampBoundary
const mm = (f: number) => Math.round(f * 320 * 1000) / 1000

describe('UI M3 A2: clamp moves along a loop', () => {
  it('the loop has four sides, in order', () => {
    expect(loopSides(BOX).map(s => [mm(s.start), mm(s.end)])).toEqual([[0, 100], [100, 160], [160, 260], [260, 320]])
    expect(sideAt(BOX, 40 / 320)).toEqual({ index: 0, share: 0.4 })
  })

  it('slide moves a step along and comes round past the start', () => {
    expect(mm(slidFraction(BOX, 40 / 320, 40))).toBe(80)
    expect(mm(slidFraction(BOX, 300 / 320, 40))).toBe(20)
  })

  it('another edge is the same share of the next side; pattern is that place on every other side', () => {
    expect(mm(fractionOnSide(BOX, 40 / 320, 1))).toBe(124)
    expect(mm(fractionOnSide(BOX, 284 / 320, 1))).toBe(40)
    expect(patternFractions(BOX, 40 / 320).map(mm)).toEqual([124, 200, 284])
  })
})
