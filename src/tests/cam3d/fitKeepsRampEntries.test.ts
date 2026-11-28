// P1-A3D: this regression covers the opt-in Adaptive method; keep its motion oracle unchanged.
// T7 F15 (Full Suite X part): a coarser line/arc fit merged a helix entry's last descent arc and its floor turn into
// one arc of another centre, so the descent stopped being one circle and every entry scored as a full-width cut.
// An entry (role 'ramp', like 'helix') is the family's authored geometry: the fit passes it through untouched.
import { describe, expect, it, afterAll, vi } from 'vitest'
import { fitTangentRuns } from '../../cam3d/rough/smoothPath'
import type { ToolpathMove } from '../../types'

describe('tangent fit keeps ramp entries', () => {
  it('passes a densely sampled ramp floor turn through unchanged, at any tolerance', () => {
    const floorTurn: ToolpathMove[] = []
    // A quarter circle of radius 3 at the entry floor, sampled every 3 degrees (a fit would make it one arc).
    for (let k = 0; k <= 30; k++) {
      const a = (k * 3 * Math.PI) / 180
      floorTurn.push({ type: 'feed', x: 3 * Math.cos(a), y: 3 * Math.sin(a), z: 11.5, feed: 750, role: 'ramp' })
    }
    const cut: ToolpathMove[] = [{ type: 'feed', x: -1, y: 4, z: 11.5, feed: 1500, role: 'cut' }]
    const moves: ToolpathMove[] = [{ type: 'rapid', x: 3, y: 0, z: 14, role: 'rapid' }, ...floorTurn, ...cut]
    for (const arcTolerance of [0.0125, 0.025, 0.05]) {
      const out = fitTangentRuns(moves, { arcTolerance, minArcRadius: 0.2, maxArcRadius: 100_000 })
      const ramp = out.filter(m => m.role === 'ramp')
      expect(ramp).toEqual(floorTurn)
    }
  })
})

vi.hoisted(() => { vi.stubEnv('VITE_ADAPTIVE_3D', 'new') })
afterAll(() => vi.unstubAllEnvs())
