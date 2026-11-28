// Speed S2 (Architect 11-14): the reach trim's re-entry ramp keeps its 0.25 mm verdicts but
// emits only the points that shape it. Every walked sample stays ON the emitted polyline.
import { describe, expect, it } from 'vitest'
import { dropCollinearPoints } from '../../lib/cam/holderClearance'
import { zigzagEntry } from '../../kernel/notices/entryReport'

type P = { x: number; y: number; z: number }
function distanceToPolyline(p: P, line: readonly P[]): number {
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i]
    const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, uu = u.x * u.x + u.y * u.y + u.z * u.z
    const t = uu > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * u.x + (p.y - a.y) * u.y + (p.z - a.z) * u.z) / uu)) : 0
    best = Math.min(best, Math.hypot(p.x - a.x - u.x * t, p.y - a.y - u.y * t, p.z - a.z - u.z * t))
  }
  return best
}

describe('speed S2: a reach re-entry ramp drops its collinear samples', () => {
  it('keeps the same polyline with far fewer points', () => {
    // A run sampled every 0.25 mm: 12 mm flat, then 8 mm climbing a 10 degree flank.
    const path: P[] = []
    for (let k = 0; k <= 48; k++) path.push({ x: k * 0.25, y: 3, z: -4 })
    for (let k = 1; k <= 32; k++) path.push({ x: 12 + k * 0.25, y: 3, z: -4 + k * 0.25 * Math.tan(10 * Math.PI / 180) })
    const ramp = zigzagEntry(path, 5, Math.tan(3 * Math.PI / 180))!
    expect(ramp.length).toBeGreaterThan(500)
    const thin = dropCollinearPoints(ramp)
    expect(thin.length).toBeLessThan(ramp.length / 10)
    expect(thin[0]).toBe(ramp[0])
    expect(thin.at(-1)).toBe(ramp.at(-1))
    expect(Math.max(...ramp.map(p => distanceToPolyline(p, thin)))).toBeLessThanOrEqual(1e-9)
    // Order kept: the thinned points are a subsequence of the walked ones.
    let j = 0
    for (const p of ramp) if (p === thin[j]) j++
    expect(j).toBe(thin.length)
  })
})
