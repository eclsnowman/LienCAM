import { expect, it } from 'vitest'
import { ZDexelField } from '../../cam3d/stock'
import { measureRadialEngagement } from './metrics'
import type { ToolpathMove } from '../../types'

it('measures a later operation against its incoming stock', () => {
  const stockBounds = { minX: 0, maxX: 10, minY: 0, maxY: 10, minZ: -2, maxZ: 0 }
  const moves: ToolpathMove[] = [
    { x: 2, y: 5, z: 1, type: 'rapid' },
    { x: 2, y: 5, z: -1, type: 'feed', role: 'cut', feed: 100 },
    { x: 8, y: 5, z: -1, type: 'feed', role: 'cut', feed: 100 },
  ]
  const input = { moves, stockBounds, cellMm: 0.25, cutter: { kind: 'flat' as const, diameter: 2 }, capFraction: 0.2 }
  expect(measureRadialEngagement(input).peakEngagementFraction).toBeGreaterThan(0.2)
  const startingStock = ZDexelField.fromBox(stockBounds, input.cellMm)
  startingStock.top.fill(stockBounds.minZ)
  const laterInput: Parameters<typeof measureRadialEngagement>[0] & { startingStock: ZDexelField } = { ...input, startingStock }
  const later = measureRadialEngagement(laterInput)
  expect(later.peakEngagementFraction).toBe(0)
  expect(later.engagementOverCapLengthMm).toBe(0)
})
