import { expect, it, vi } from 'vitest'
import { LoadFeedSweepLookup, loadFeedProbeOnField } from '../../lib/cam/loadFeedProbe'
import { ZDexelField, type LinearMove } from '../../cam3d/stock'

// Independent segment/disc intersection, including minimum tip Z along the intersection.
function covers(s: LinearMove, x: number, y: number, z: number) {
  const dx = s.x1 - s.x0, dy = s.y1 - s.y0, dz = s.z1 - s.z0
  const a = dx * dx + dy * dy, ux = s.x0 - x, uy = s.y0 - y
  if (Math.min(s.z0, s.z1) > z + 0.05) return false
  if (a === 0) return ux * ux + uy * uy <= 4
  const t = -(ux * dx + uy * dy) / a
  const distance2 = ux * ux + uy * uy - t * t * a
  if (distance2 > 4) return false
  const half = Math.sqrt((4 - distance2) / a)
  const lo = Math.max(0, t - half), hi = Math.min(1, t + half)
  return lo <= hi && s.z0 + dz * (dz < 0 ? hi : lo) <= z + 0.05
}

it('matches brute-force covering sweeps across levels and reindexes a descending extension in earlier XY bins', () => {
  const index = new LoadFeedSweepLookup(2, 1)
  const sweeps: LinearMove[] = [
    { x0: -4, y0: 0, z0: 6, x1: 6, y1: 0, z1: 6 },
    { x0: -4, y0: 1, z0: -3, x1: 6, y1: 1, z1: -3 },
    { x0: 0, y0: -2, z0: 1, x1: 0, y1: -2, z1: 4 },
    { x0: 0, y0: 0, z0: 4, x1: 1, y1: 0, z1: 3 },
  ]
  for (const s of sweeps) index.remove({ x: s.x0, y: s.y0, z: s.z0 }, { x: s.x1, y: s.y1, z: s.z1 })
  const check = () => {
    for (const x of [-1.5, 0.5, 2.5, 5.5, 8.5]) for (const y of [-2.5, 0.5, 1.5]) for (const z of [-4, -1, 1, 2, 2.95, 5.95, 7]) {
      const visited: LinearMove[] = []
      index.some(x, y, z, s => { visited.push(s); return false })
      const expected = sweeps.filter(s => covers(s, x, y, z))
      expect(visited.filter(s => covers(s, x, y, z))).toEqual(expect.arrayContaining(expected))
      expect(visited.filter(s => covers(s, x, y, z))).toHaveLength(expected.length)
      // The speed defect: higher levels must not reach the exact sweep test.
      expect(visited.every(s => Math.min(s.z0, s.z1) <= z + 0.05)).toBe(true)
    }
  }
  check()
  index.remove({ x: 1, y: 0, z: 3 }, { x: 6, y: 0, z: -2 })
  sweeps[3].x1 = 6; sweeps[3].z1 = -2
  check()
})

it('skips the higher sweep levels in the default 2D rim probe before rereading their geometry', () => {
  const field = ZDexelField.fromBox({ minX: -5, minY: -5, minZ: -2, maxX: 5, maxY: 5, maxZ: 20 }, 0.25)
  const probe = loadFeedProbeOnField(field, 4)
  for (let level = 1; level <= 64; level++) {
    probe.remove({ x: -4, y: 0, z: level }, { x: 4, y: 0, z: level })
  }
  // All earlier cuts are above the queried rim: it still sees a full slot.
  // The legacy lookup rereads each sweep's minimum on every one of 180 rays.
  const minimum = vi.spyOn(Math, 'min')
  let width: number, reads: number
  try {
    width = probe.measure(0, 0, 0, 1, 0)
    reads = minimum.mock.calls.length
  } finally { minimum.mockRestore() }
  expect(width).toBe(4)
  expect(reads).toBeLessThan(180)
})
