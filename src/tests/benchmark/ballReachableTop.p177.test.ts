import { expect, it } from 'vitest'
import { ZDexelField } from '../../cam3d/stock'
import { ballReachableTop } from '../../lib/analysis/toolpathQuality'

it('P1-77: closes the F18 flat control without rescanning every ball footprint', () => {
  const model = ZDexelField.fromBox({ minX: 0, minY: 0, minZ: -2, maxX: 12, maxY: 10, maxZ: 0 }, .05)
  // P1-77 requires avoiding a footprint rescan per flat cell, not a 1 s
  // host deadline. Bound actual cell reads linearly in the padded grid.
  const radius = 3, pad = Math.ceil(radius / model.cell)
  const readLimit = 8 * (model.top.length + (model.nx + 2 * pad) * (model.ny + 2 * pad))
  let reads = 0
  const top = new Proxy(model.top, { get(target, key) {
    if (typeof key === 'string' && /^\d+$/.test(key) && ++reads > readLimit) {
      throw new Error('flat ball closure rescanned cell footprints instead of bounded grid work')
    }
    return Reflect.get(target, key, target)
  } })
  const reachable = ballReachableTop({ ...model, top } as ZDexelField, radius)
  expect(reachable).toEqual(new Float64Array(model.top.length))
  expect(reads).toBeGreaterThan(0)
  expect(reads).toBeLessThanOrEqual(readLimit)
})
