// UI stall (card edit): a re-plan after an earlier operation changed replays that
// result into the remaining-stock field. primeRemainingStockBefore runs the
// replay through an off-page function first; the plan's own synchronous call
// then reuses it and must give exactly the stock a page replay gives.
import { describe, expect, it } from 'vitest'
import {
  primeRemainingStockBefore, remainingStockBefore, replayEarlierResult, type EarlierReplayRequest,
} from '../../store/toolReachInputs'
import type { StockState } from '../../lib/cam/stockState'
import type { Tool, ToolpathMove } from '../../types'

const mill = (id: string, type: Tool['type'], diameter: number) =>
  ({ id, name: id, type, diameter, fluteLength: 20, shankDiameter: diameter, overallLength: 60 }) as unknown as Tool

function zigzag(z: number, dx: number): ToolpathMove[] {
  const moves: ToolpathMove[] = [{ type: 'rapid', x: -20 + dx, y: -15, z: 25 }, { type: 'feed', x: -20 + dx, y: -15, z }]
  for (let row = 0; row <= 10; row++) {
    const y = -15 + row * 3
    moves.push({ type: 'feed', x: row % 2 ? -20 + dx : 20 + dx, y, z, feed: 1000 })
    moves.push({ type: 'feed', x: row % 2 ? -20 + dx : 20 + dx, y: y + 3, z, feed: 1000 })
  }
  moves.push({ type: 'arc_ccw', x: 5 + dx, y: 18, z, cx: dx, cy: 18, feed: 800 } as ToolpathMove)
  return moves
}

const preceding = () => [
  { enabled: true, status: 'ready', operationType: 'pocket_2d' as const, toolpathMoves: zigzag(12, 0), tool: mill('a', 'flat_end_mill', 6) },
  { enabled: true, status: 'ready', operationType: 'contour_2d' as const, toolpathMoves: zigzag(8, 4), tool: mill('b', 'ball_end_mill', 4) },
]

describe('earlier results replayed off the page', () => {
  it('primes the replay the plan reads, with the identical stock', async () => {
    const block = { min: { x: -30, y: -30, z: 0 }, max: { x: 30, y: 30, z: 20 } }
    const onPage = remainingStockBefore(preceding(), block)!

    const ops = preceding()
    const offPage: StockState[] = []
    // a worker receives and returns structured clones
    const replayOffPage = async (request: EarlierReplayRequest) => {
      const after = structuredClone(replayEarlierResult(structuredClone(request)))
      offPage.push(after)
      return after
    }
    await primeRemainingStockBefore(ops, block, replayOffPage)
    expect(offPage).toHaveLength(2)

    const planned = remainingStockBefore(ops, block)!
    expect(planned.stock).toBe(offPage[1]) // the plan replayed nothing on the page
    expect(planned.operationsReplayed).toBe(2)
    expect(Array.from(planned.stock.topZ)).toEqual(Array.from(onPage.stock.topZ))
    expect({ ...planned.stock, topZ: null }).toEqual({ ...onPage.stock, topZ: null })

    await primeRemainingStockBefore(ops, block, replayOffPage)
    expect(offPage).toHaveLength(2) // already primed: no second replay
  })
})
