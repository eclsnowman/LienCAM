// Spec L3 (tall-boss steep/shallow): the stock an earlier result leaves is
// replayed from its arcs. A chord cuts deeper than its arc on the concave
// side by its sagitta; at a quarter cell (0.05 mm) that erased the sliver a
// rough leaves at a boss foot, and the finish then linked within 1 mm of it.
import { expect, it } from 'vitest'
import { remainingStockBefore } from '../../store/toolReachInputs'
import type { Tool, ToolpathMove } from '../../types'

it('an arc replay never cuts past the arc itself', () => {
  const tool = { id: 'f6', name: 'f6', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60 } as unknown as Tool
  // Clockwise around the origin at radius 8: the cutter edge stays 5 mm from it.
  const moves: ToolpathMove[] = [{ type: 'rapid', x: 0, y: 8, z: 25 }, { type: 'feed', x: 0, y: 8, z: 3 },
    { type: 'arc_cw', x: 8, y: 0, z: 3, cx: 0, cy: 0, feed: 800 } as ToolpathMove,
    { type: 'arc_cw', x: 0, y: -8, z: 3, cx: 0, cy: 0, feed: 800 } as ToolpathMove]
  const block = { min: { x: -15, y: -15, z: 0 }, max: { x: 15, y: 15, z: 20 } }
  const { stock } = remainingStockBefore([{ enabled: true, status: 'ready', operationType: 'pocket_2d', toolpathMoves: moves, tool }], block)!
  const cell = stock.resolutionMm
  let checked = 0
  for (let j = 0; j < stock.ny; j++) for (let i = 0; i < stock.nx; i++) {
    const x = stock.bounds.minX + (i + .5) * cell, y = stock.bounds.minY + (j + .5) * cell, r = Math.hypot(x, y)
    // Inside the cutter's reach by more than the 0.001 mm intrusion tolerance, on the arc's side.
    if (x > .5 && r < 5 - .001 && r > 4) { checked++; expect(stock.topZ[j * stock.nx + i], `column at r=${r.toFixed(4)}`).toBe(20) }
  }
  expect(checked).toBeGreaterThan(50)
})
