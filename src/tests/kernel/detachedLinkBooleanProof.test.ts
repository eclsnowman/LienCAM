// Scallop link-question speed (11-18): detached step-off proofs ask the runtime's
// Boolean clear instead of measuring the worst intrusion and comparing it with the
// tolerance. The two must agree on every sweep, after cuts land, on fine and
// coarse proof fields, for every cutter and envelope the step-off proofs use.
import { describe, expect, it } from 'vitest'
import '../../lib/cam/rasterLinkRuntime'
import { linkRuntime, type CutterSpec, type LinearSweep } from '../../kernel/linking/runtime'

const box = { minX: 0, minY: 0, minZ: -10, maxX: 40, maxY: 30, maxZ: 10 }

describe('detached step-off proofs: Boolean clear equals worst intrusion within tolerance', () => {
  it.each([0.05, 0.1])('agrees on point and segment sweeps after cuts on a %s mm field', cell => {
    const runtime = linkRuntime()
    const stock = runtime.stock({ stockBounds: box, proofResolutionMm: cell }, { kind: 'ball', diameter: 6 })!
    let seed = 11
    const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    const cutters: CutterSpec[] = [
      { kind: 'ball', diameter: 6 }, { kind: 'ball', diameter: 6.16 },
      { kind: 'flat', diameter: 8.16 }, { kind: 'flat', diameter: 4.5 },
    ]
    let p = { x: 20, y: 15, z: 4 }, agreed = 0, rejected = 0
    for (let i = 0; i < 300; i++) {
      // A ball finishing walk lowers the stock between questions.
      const q = { x: Math.min(36, Math.max(4, p.x + (rand() - .5) * 6)), y: Math.min(26, Math.max(4, p.y + (rand() - .5) * 6)), z: Math.min(9, Math.max(-6, p.z + (rand() - .6) * 1.5)) }
      runtime.remove(stock, { x0: p.x, y0: p.y, z0: p.z, x1: q.x, y1: q.y, z1: q.z }, { kind: 'ball', diameter: 6 })
      p = q
      for (const cutter of cutters) {
        const at = { x: 3 + rand() * 34, y: 3 + rand() * 24, z: -6 + rand() * 16 }
        const to = { x: at.x + (rand() - .5) * 4, y: at.y + (rand() - .5) * 4, z: at.z + (rand() - .5) * .5 }
        for (const move of [
          { x0: at.x, y0: at.y, z0: at.z, x1: at.x, y1: at.y, z1: at.z },
          { x0: at.x, y0: at.y, z0: at.z, x1: to.x, y1: to.y, z1: to.z },
        ] satisfies LinearSweep[]) {
          const measured = runtime.intrusion(stock, move, cutter).intrusionMm <= runtime.intrusionToleranceMm
          expect(runtime.clear(stock, move, cutter)).toBe(measured)
          agreed++
          if (!measured) rejected++
        }
      }
    }
    // Both answers occur, so the comparison is not vacuous.
    expect(agreed).toBe(2400)
    expect(rejected).toBeGreaterThan(200)
    expect(agreed - rejected).toBeGreaterThan(200)
  })
})
