// Sim Truth #2/#3 (PR #1287): Simulate never checked a non-cutting move against
// the stock, so the oracle's I4 contacts (Feature Tour Face: 42 link moves 2 mm
// into standing stock; Corner Helix adaptive: 1) never reached the operator.
// The check replays the same 2.5D carve Simulate shows and measures each travel
// move against the stock standing at that moment, with the oracle's threshold.
import { describe, expect, it } from 'vitest'
import { HeightmapSimulator } from '../../lib/simulation/HeightmapSimulator'
import { TRAVEL_CONTACT_MM, TravelStockCheck, travelContactConsoleLines, type TravelCheckFrame } from '../../lib/simulation/travelStockContact'

const flat = () => 0
const stock = () => new HeightmapSimulator(0, 0, 100, 40, 0, -10, 0.25)
const f = (role: string, from: [number, number, number], to: [number, number, number], move: number, op = 'op-face'): TravelCheckFrame => ({
  fromX: from[0], fromY: from[1], fromZ: from[2], toX: to[0], toY: to[1], toZ: to[2],
  role, toolRadius: 3, profile: flat, sourceOperationId: op, sourceMoveIndex: move,
})

describe('Simulate names travel moves that run through standing stock', () => {
  it('a link across uncut stock is a hit at its real depth; the same link after the cut is not', () => {
    const check = new TravelStockCheck(stock())
    check.step(f('rapid', [10, 20, 5], [10, 20, 1], 0))
    check.step(f('link', [10, 20, 1], [60, 20, -2], 1))      // through uncut metal, ends 2 mm deep
    check.step(f('cut', [60, 20, -2], [10, 20, -2], 2))  // cuts the slot
    check.step(f('link', [10, 20, -2], [60, 20, -2], 3))     // back along the cut slot: clear
    check.step(f('rapid', [60, 20, -2], [60, 20, 5], 4))     // retract out of the slot: clear
    const hits = check.result()
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ opId: 'op-face', moves: 1, firstMove: 1, worstMove: 1 })
    expect(hits[0].worstMm).toBeCloseTo(2, 6)
  })

  it('moves above the stock and a skim inside the threshold are not hits', () => {
    const check = new TravelStockCheck(stock())
    check.step(f('rapid', [10, 20, 5], [90, 20, 5], 0))
    check.step(f('link', [10, 20, TRAVEL_CONTACT_MM / 2], [90, 20, -TRAVEL_CONTACT_MM / 2], 1))
    expect(check.result()).toEqual([])
  })

  it('a link riding tangent to the stock side face (Feature Tour Face) or to a cut wall is not a hit', () => {
    // Stock X 0..100; a D6 link at X 103 has its edge exactly on the side face, the
    // way Feature Tour's Face links run (X 63 on a stock that ends at X 60).
    const check = new TravelStockCheck(new HeightmapSimulator(0, 0, 100.1, 40, 0, -10, 0.2856))
    check.step(f('link', [106, 20, -2], [103, 20, -2], 0))
    check.step(f('link', [103, 2, -2], [103, 38, -2], 1))
    // Slot cut along Y=20; a link along its wall line 1 mm over is a real rub.
    check.step(f('cut', [10, 20, -2], [60, 20, -2], 2))
    check.step(f('link', [60, 20, -2], [10, 20, -2], 3))       // in the slot: clear
    check.step(f('link', [10, 21, -2], [60, 21, -2], 4))       // 1 mm into the slot wall
    const hits = check.result()
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ moves: 1, firstMove: 4 })
    expect(hits[0].worstMm).toBeCloseTo(2, 6)
  })

  it('frames with no source move (synthetic between-operation travel) are not checked', () => {
    const check = new TravelStockCheck(stock())
    const synthetic = f('rapid', [10, 20, -3], [90, 20, -3], 0)
    delete synthetic.sourceMoveIndex
    check.step(synthetic)
    expect(check.result()).toEqual([])
  })

  it('one plain console line per operation, moves numbered from 1', () => {
    const lines = travelContactConsoleLines(
      [{ opId: 'a', moves: 42, firstMove: 6, worstMove: 6, worstMm: 2.0004 }, { opId: 'b', moves: 1, firstMove: 1401, worstMove: 1401, worstMm: 2 }],
      id => (id === 'a' ? 'Face' : 'Adaptive Clearing 1'),
    )
    expect(lines).toEqual([
      'Face: 42 travel moves go through stock, deepest 2.0 mm (first at move 7).',
      'Adaptive Clearing 1: 1 travel move goes through stock, 2.0 mm deep (move 1402).',
    ])
  })
})
