import '../../lib/cam/operationManifest'
import { it, expect } from 'vitest'
import { createDetachedLinks } from '../../kernel/linking/detachedLink'
import { linkRuntime } from '../../kernel/linking/runtime'

// P1-S1h (Kidney): a vertical rapid descends unproved into a pose this proof
// clears. On a coarse remaining-stock field the bare cutter misses a column
// whose material reaches the cutter but whose centre lies just beyond it.
it('never clears a rapid-descent pose that coarse stock between columns still touches', () => {
  const cell = .5, nx = 20, ny = 20, bounds = { minX: -5, minY: -5, minZ: -3, maxX: 5, maxY: 5, maxZ: 0 }
  const topZ = new Float32Array(nx * ny).fill(-2)
  // Column x 2.0..2.5, y 0..0.5 still stands at the stock top. A 4 mm cutter at
  // the origin touches it at x = 2.0; its centre (2.25, 0.25) is 2.26 mm away.
  topZ[10 * nx + 14] = 0
  const stock = linkRuntime().stock({ stockBounds: bounds, remaining: { bounds, nx, ny, resolutionMm: cell, topZ, bottomZ: bounds.minZ } })!
  const cutter = { kind: 'flat' as const, diameter: 4 }, pose = { x: 0, y: 0, z: -2 }
  const at = { x0: 0, y0: 0, z0: -2, x1: 0, y1: 0, z1: -2 }
  expect(linkRuntime().intrusion(stock, at, cutter).intrusionMm, 'the bare cutter misses the column').toBeLessThanOrEqual(linkRuntime().intrusionToleranceMm)
  const { cutterPose } = createDetachedLinks({ stock, cutter, margin: stock.cell * Math.SQRT1_2, allowLocalRoof: true,
    machine: { rapidRate: 8000, feedRate: 800, plungeRate: 200, floorHopMm: .3 } })
  expect(cutterPose(pose)).toBe(false)
  expect(cutterPose({ x: -1, y: 0, z: -2 })).toBe(true)
})

it('D8: a fine-cell ball landing proves off-centre stock plus cell uncertainty and margin', () => {
  const cell = .05, nx = 120, ny = 120
  const bounds = { minX: -3, minY: -3, minZ: -2, maxX: 3, maxY: 3, maxZ: 2 }
  const topZ = new Float32Array(nx * ny).fill(-2)
  // The cell centre clears the ball, but its near corner touches the flank.
  // The tip is in air: a tip-only or unpadded centre query cannot prove this landing.
  topZ[60 * nx + 99] = 1.65
  const stock = linkRuntime().stock({ stockBounds: bounds, remaining: { bounds, nx, ny, resolutionMm: cell, topZ, bottomZ: -2 } })!
  const cutter = { kind: 'ball' as const, diameter: 4 }, pose = { x: 0, y: 0, z: 0 }
  const ballSurfaceAtCorner = 2 - Math.sqrt(4 - 1.95 ** 2)
  expect(1.65 - ballSurfaceAtCorner, 'actual off-centre contact hidden inside this cell').toBeGreaterThan(.09)
  const links = createDetachedLinks({ stock, cutter, margin: 0, allowLocalRoof: false,
    machine: { rapidRate: 8000, feedRate: 800, plungeRate: 200, floorHopMm: .3 } })
  expect(links.cutterPose(pose), 'a fine cell still has spatial uncertainty').toBe(false)
  expect(links.cutterPose({ ...pose, z: .3 }), 'a higher landing clears the complete envelope').toBe(true)
  const from = { x: 0, y: -1, z: 3 }
  const route = links.plan(from, pose, 3)
  expect(route).not.toBeNull()
  let a = from
  for (const b of route!.moves) {
    if (b.t === 'rapid' && b.z < a.z) {
      const distance = Math.hypot(1.95 - b.x, -b.y)
      const surface = distance <= 2 ? b.z + 2 - Math.sqrt(4 - distance ** 2) : Infinity
      expect(surface - 1.65, 'every rapid landing clears the actual cell corner with margin').toBeGreaterThanOrEqual(.01)
    }
    a = b
  }
})
