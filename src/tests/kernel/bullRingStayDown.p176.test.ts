// @vitest-environment node
import { expect, it } from 'vitest'
import { buildLinkedPath } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import type { RingStepOutcome } from '../../kernel/linking/finishLinker3d'
import { linkRuntime } from '../../lib/cam/operationManifest'
import { cuttingTransitionSync } from '../../kernel/linking/cuttingTransition'

// P1-76: replay bull cuts before proving the next ring step. A full-radius bull
// also exercises the valid, under-removing corner profile on coarse proof stock.
it('joins bull-nose finish rings at cutting depth after replaying their own sweeps', async () => {
  const cutter = { kind: 'bull' as const, diameter: 6, cornerRadius: 3 }
  const remaining = createStockState({ minX: -24, minY: -24, minZ: 0, maxX: 24, maxY: 24, maxZ: 1.3 }, 0.1)
  const passes = Array.from({ length: 3 }, (_, k) => {
    const ring = new Float64Array(181 * 3), radius = 20 - k
    for (let j = 0; j <= 180; j++) {
      const a = (j % 180) * Math.PI / 90
      ring.set([radius * Math.cos(a), radius * Math.sin(a), 1], j * 3)
    }
    return ring
  })
  const steps: RingStepOutcome[] = []
  const moves = await buildLinkedPath(passes, { clearanceZ: 10, retractZ: 8, feedZ: 5, materialTopZ: 1.3 }, {
    cutter, cutterContactRadiusMm: 3, stepover: 1, zigzag: false,
    linking: { remaining, motion: { rapidRate: 8000, feedRate: 800, plungeRate: 300 } },
    onRingStep: step => steps.push(step),
  }, async xy => new Float64Array(xy.length / 2).fill(1))
  expect(steps.filter(s => s.bridged), 'both ring steps use the shared cutting bridge').toHaveLength(2)
  const firstCut = moves.findIndex(m => m.role === 'cut'), lastCut = moves.findLastIndex(m => m.role === 'cut')
  expect(moves.slice(firstCut, lastCut + 1).every(m => m.t !== 'rapid' && Math.abs(m.z - 1) < 1e-9)).toBe(true)
  // Rotating a ring to meet its tangent bridge must retain every original cutting sample.
  const cut = new Set(moves.filter(m => m.role === 'cut').map(m => `${m.x},${m.y},${m.z}`))
  for (const pass of passes) for (let j = 0; j < pass.length; j += 3)
    expect(cut.has(`${pass[j]},${pass[j + 1]},${pass[j + 2]}`)).toBe(true)
})

// Unlike the level rings, this plane gives the biarc nonzero sag margins.
// Reverting only the bull joint clearance forces an unnecessary radius-scaled lift.
it('clears the surface at the joints of a sloping bull biarc', () => {
  const cutter = { kind: 'bull' as const, diameter: 6, cornerRadius: 1 }
  const remaining = createStockState({ minX: 0, minY: 0, minZ: 0, maxX: 40, maxY: 40, maxZ: 1 }, 0.1)
  const surface = (x: number, y: number) => 2 - 0.3 * (x - 20) + 0.3 * (y - 10)
  const from = { x: 20, y: 10, z: surface(20, 10), heading: { x: 0, y: 1 } }
  const to = { x: 19, y: 15, z: surface(19, 15), heading: { x: 0, y: 1 } }
  const result = cuttingTransitionSync({ from, to, cutter,
    stock: linkRuntime().stock({ remaining }, cutter)!, cutFeed: 800,
    rampAngleDeg: 60, engagementLimitMm: 1,
    surface: xy => Float64Array.from({ length: xy.length / 2 }, (_, k) => surface(xy[2 * k], xy[2 * k + 1])),
  })
  expect(result.ok, JSON.stringify(result)).toBe(true)
  if (!result.ok) return
  expect(result.moves.some(m => m.t === 'arc')).toBe(true)
  let at = from, walked = 0
  for (const m of result.moves) {
    if (m.t === 'arc') {
      const cx = at.x + m.i!, cy = at.y + m.j!, r = Math.hypot(m.i!, m.j!), sign = m.cw ? -1 : 1
      const a0 = Math.atan2(at.y - cy, at.x - cx)
      let sweep = sign * (Math.atan2(m.y - cy, m.x - cx) - a0)
      while (sweep <= 0) sweep += 2 * Math.PI
      for (let k = 1; k <= 32; k++) {
        const t = k / 32, x = cx + r * Math.cos(a0 + sign * sweep * t), y = cy + r * Math.sin(a0 + sign * sweep * t)
        expect(at.z + (m.z - at.z) * t, 'full arc remains above the plane').toBeGreaterThanOrEqual(surface(x, y) - 1e-6)
      }
    }
    const radius = m.t === 'arc' ? Math.hypot(m.i!, m.j!) : 0
    const chord = Math.hypot(m.x - at.x, m.y - at.y)
    walked += radius ? 2 * radius * Math.asin(Math.min(1, chord / (2 * radius))) : chord
    const t = walked / result.lengthMm, blend = from.z + (to.z - from.z) * t * t * (3 - 2 * t)
    expect(m.z, 'joint clearance needs no radius-scaled lift').toBeLessThanOrEqual(Math.max(blend, surface(m.x, m.y)) + 0.01)
    at = { ...from, ...m }
  }
  expect(result.moves.at(-1)).toMatchObject({ x: to.x, y: to.y, z: to.z })
})
