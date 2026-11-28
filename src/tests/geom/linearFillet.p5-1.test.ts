import { expect, it } from 'vitest'
import { OcctKernel } from 'occt-wasm'

it('the vendored kernel builds a true 2-to-5 mm linear fillet with history', async () => {
  const kernel = await OcctKernel.init()
  try {
    expect(typeof kernel.filletLinearWithHistory).toBe('function')
    const box = kernel.makeBox(30, 20, 40)
    const edges = kernel.getSubShapes(box, 'edge')
    const edge = edges.find(candidate => {
      const bounds = kernel.getBoundingBox(candidate, false)
      return Math.abs(bounds.xmin) < 1e-6 && Math.abs(bounds.xmax) < 1e-6 &&
        Math.abs(bounds.ymin) < 1e-6 && Math.abs(bounds.ymax) < 1e-6
    })
    expect(edge).toBeDefined()
    const hashes = kernel.getSubShapes(box, 'face').map(face => kernel.hashCode(face, 0x7fffffff))
    const result = kernel.filletLinearWithHistory(box, edge!, 2, 5, { x: 0, y: 0, z: 0 }, hashes, 0x7fffffff)
    expect(kernel.isValid(result.result)).toBe(true)
    expect(result.modified.length).toBeGreaterThan(0)
    // Integral of the quarter-circle-complement area for r(z) = 2 + 3*z/40.
    // Native endpoint interpolation has a different volume and fails this oracle.
    const expectedRemoved = (1 - Math.PI / 4) * 40 * (2 * 2 + 2 * 5 + 5 * 5) / 3
    const removed = 30 * 20 * 40 - kernel.getVolume(result.result)
    expect(Math.abs(removed - expectedRemoved) / expectedRemoved).toBeLessThan(1e-4)
    console.log(JSON.stringify({ linearFilletRemovedVolume: removed, expectedRemoved }))
  } finally {
    kernel[Symbol.dispose]()
  }
}, 60_000)
