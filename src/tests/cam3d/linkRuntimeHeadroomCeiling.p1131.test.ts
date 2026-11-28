import { expect, it } from 'vitest'
import '../../lib/cam/rasterLinkRuntime'
import { linkRuntime } from '../../kernel/linking/runtime'

it('P1-131: negative headroom uses the stored Float32 stock ceiling', () => {
  const runtime = linkRuntime(), top = 1.00000007, tip = top + 0.5, tolerance = -0.5
  const cutter = { kind: 'flat' as const, diameter: 0.5 }
  const stock = runtime.stock({ stockBounds: { minX: 0, minY: 0, minZ: -1,
    maxX: 1, maxY: 1, maxZ: top }, proofResolutionMm: 1 }, cutter)!
  const move = { x0: 0.5, y0: 0.5, z0: tip, x1: 0.5, y1: 0.5, z1: tip }
  // The constructor rounds up: the double bound alone would wrongly pass.
  expect(runtime.intrusion(stock, move, cutter).intrusionMm).toBeGreaterThan(tolerance)
  expect(runtime.clearWithin!(stock, move, cutter, tolerance)).toBe(false)
})
