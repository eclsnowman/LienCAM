import { expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { runNest, transformRing, type NestRequest } from '../../../lib/cam/nesting'
import { getPolygonBounds } from '../../../lib/cam/nesting/geometry'
import { outlineFromAbove } from '../../../lib/geometry/outlineFromAbove'

const corners = [[0, 0, 0], [80, 0, 0], [80, 80, 0], [0, 80, 0],
  [0, 0, 14], [80, 0, 14], [80, 80, 14], [0, 80, 14]]
const triangles = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
  [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
const outline = outlineFromAbove(triangles.flatMap(face => face.flatMap(i => corners[i]))).loops[0].points

// Owner 2026-11-08, MC note-1794167477404: six 80 x 80 x 14 mm copies,
// square auto-sized sheet, 90-degree rotations, gap/margin/window = 10/10/6.
// The top-down envelope is the nesting input; internal pockets and Z do not
// change it, and no window can hold another 80 mm copy.
export const compactRequest: NestRequest = {
  parts: [{ part: {
    id: 'part-1',
    outer: outline,
    holes: [],
  }, quantity: 6 }],
  sheet: { width: 300, height: 300 },
  solver: { kind: 'fixQtyRatio', ratio: 1 },
  style: 'ninety',
  spacing: { partGap: 10, sheetMargin: 10, windowGap: 6 },
  seed: 1,
}

it('packs six square-envelope copies into a connected compact block on a square sheet', async () => {
  // Production entry point shared by the Nest worker and the solver tests.
  const result = await runNest(compactRequest)
  const rings = result.placements.map(p => transformRing(compactRequest.parts[0].part.outer, p.rotationDeg, p.x, p.y))
  const bounds = getPolygonBounds(rings.flat())
  const boxes = rings.map(getPolygonBounds)
  const nearestGaps = boxes.map((a, i) => Math.min(...boxes.filter((_, j) => i !== j).map(b => Math.hypot(
    Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width),
    Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height),
  ))))
  // Optional evidence sink; the capture uses these actual production poses.
  if (process.env.NEST_COMPACT_RESULT) writeFileSync(process.env.NEST_COMPACT_RESULT,
    JSON.stringify({ request: compactRequest, result, bounds, nearestGaps, rings }, null, 2))

  expect(result.placements).toHaveLength(6)
  expect(result.unplaced).toEqual([])
  expect(result.sheetUsed.width).toBe(result.sheetUsed.height)
  // Three rows and two columns (or the transpose), allowing proxy round-off.
  expect(Math.max(bounds.width, bounds.height)).toBeLessThanOrEqual(261)
  expect(Math.min(bounds.width, bounds.height)).toBeLessThanOrEqual(171)
  expect(result.utilization).toBeGreaterThan(0.48)
  for (const ring of rings) for (const p of ring) {
    expect(p.x).toBeGreaterThanOrEqual(10 - 1e-6)
    expect(p.y).toBeGreaterThanOrEqual(10 - 1e-6)
    expect(p.x).toBeLessThanOrEqual(result.sheetUsed.width - 10 + 1e-6)
    expect(p.y).toBeLessThanOrEqual(result.sheetUsed.height - 10 + 1e-6)
  }
  for (const gap of nearestGaps) {
    expect(gap).toBeGreaterThanOrEqual(9.99)
    expect(gap).toBeLessThanOrEqual(10.01)
  }
})

it('also compacts the same six copies on fixed stock', async () => {
  const result = await runNest({ ...compactRequest, solver: { kind: 'fixSheetExact' } })
  const bounds = getPolygonBounds(result.placements.flatMap(p =>
    transformRing(outline, p.rotationDeg, p.x, p.y)))
  expect(result.unplaced).toEqual([])
  expect(result.placements).toHaveLength(6)
  expect(Math.max(bounds.width, bounds.height)).toBeLessThanOrEqual(261)
  expect(Math.min(bounds.width, bounds.height)).toBeLessThanOrEqual(171)
})
