import { expect, it } from 'vitest'
import { ZDexelField } from '../../cam3d/stock'
import { scoreToolpath, type QualityInput } from '../../lib/analysis/toolpathQuality'
import type { Tool, ToolpathMove } from '../../types'

it('attributes shallow cutting and cleared returns independently of collinear program subdivision', () => {
  const feed = (x: number, z: number): ToolpathMove => ({ type: 'feed', role: 'cut', x, y: 2, z, feed: 600 })
  // A 20 micron skim is real cutting, including where it descends across the stock.
  // Returning through its own cut is air. Keep the arc, feed change and dwell as events.
  const moves: ToolpathMove[] = [feed(-2, 1.98), feed(12, 1.9), feed(-2, 1.98),
    { ...feed(-2, 3), role: 'link' },
    { ...feed(0, 3), type: 'arc_ccw', cx: -1, cy: 2 },
    { ...feed(1, 3), feed: 300, dwellMs: 700 }]
  const subdivided = moves.flatMap((b, i) => {
    if (!i || b.type.startsWith('arc') || b.dwellMs) return [b]
    const a = moves[i - 1], n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / .037)
    return Array.from({ length: n }, (_, j) => j === n - 1 ? b : ({ ...b,
      x: a.x + (b.x - a.x) * (j + 1) / n,
      y: a.y + (b.y - a.y) * (j + 1) / n,
      z: a.z + (b.z - a.z) * (j + 1) / n }))
  })
  const input = (path: ToolpathMove[]): QualityInput => {
    const stock = ZDexelField.fromBox({ minX: 0, minY: 0, minZ: -2, maxX: 10, maxY: 4, maxZ: 2 }, .1)
    return { moves: path, stock, model: ZDexelField.fromColumnTops(stock, new Float32Array(stock.top.length).fill(-2), -2),
      tool: { type: 'ball_end_mill', diameter: 2 } as Tool, radialLimitMm: null, requestedStepoverMm: null,
      requestedScallopMm: null, radialLeaveMm: 0, axialLeaveMm: 0, rapidRate: 3000, fastTraverseRate: 1800,
      finishRate: 600, motion: { axisAccelerations: { x: 1000, y: 1000, z: 1000 } }, context: {} }
  }
  const original = scoreToolpath(input(moves)), split = scoreToolpath(input(subdivided))
  // This is physical attribution, independent of the runtime model's vertex durations.
  expect(split.metrics.cutTimeMs).toBeGreaterThan(900)
  expect(split.airAttribution!.engagedLengthMm).toBeGreaterThan(9)
  expect(split.airAttribution!.engagedLengthMm).toBeLessThan(12)
  expect(split.airAttribution!.engagedLengthMm).toBeCloseTo(original.airAttribution!.engagedLengthMm, 7)
  expect(split.airAttribution!.airLengthMm).toBeCloseTo(original.airAttribution!.airLengthMm, 7)
  expect(split.metrics.cutTimeMs).toBeCloseTo(original.metrics.cutTimeMs!, -1)
  expect(split.metrics.airTimeMs! - original.metrics.airTimeMs!).toBeCloseTo(
    split.metrics.cycleTimeMs! - original.metrics.cycleTimeMs!, -1)
  expect(split.metrics.cutTimeMs! + split.metrics.airTimeMs!).toBeCloseTo(split.metrics.cycleTimeMs!, 6)
  expect(moves.filter(m => m.type.startsWith('arc'))).toEqual(subdivided.filter(m => m.type.startsWith('arc')))
})
