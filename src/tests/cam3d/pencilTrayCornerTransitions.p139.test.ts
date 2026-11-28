// @vitest-environment node
//
// P1-39 (rule 11: a built operation stopped working). Since #1445 Pencil Finish on the tray (25 % and 40 %,
// 6 mm ball) refused Generate with "link contract: the retract entry crosses remaining stock". The refusal is
// the store's final stock proof (linkFaceMoves, preserveTravel), not Pencil's own linker: Pencil's #1468
// step-off feeds along the pocket floor onto a corner pass start (and off a corner pass end), and in the
// final proof's 0.23 mm field the bare cutter at that pass start/end meets the corner by 0.002 / 0.005 mm,
// the corner material Pencil is there to finish. No raised plane can prove a pose the cut itself occupies.
//
// The fed transitions now run as the pass's own exit (lead_out) and entry (lead_in), on the same geometry at
// the same feed, when the bare cutter at that pass end/start meets material by no more than the finish
// microhop band (0.127 mm, the band #1410 board #3 rules for a vertical descent onto the finished surface).
// The travel between them is proved in full. Both links below are cut from that program with the field the
// final proof had at that point.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { linkFaceMoves, linkRuntime } from '../../lib/cam/operationManifest'
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling'
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from '../../lib/heights/moveRoles'
import type { ToolpathMove } from '../../types'

interface Fixture {
  cutter: { kind: 'ball'; diameter: number }
  materialTopZ: number; clearanceZ: number; retractZ: number; motion: unknown
  cases: { name: string; moves: ToolpathMove[]; stockBounds: unknown; remaining: Record<string, unknown> & { topZ: number[] } }[]
}
const fixture = JSON.parse(readFileSync('src/tests/cam3d/fixtures/pencilTrayCornerTransitions.json', 'utf8')) as Fixture
const same = (a: ToolpathMove, b: ToolpathMove) => a.x === b.x && a.y === b.y && a.z === b.z

describe('P1-39: Pencil corner wall transitions on the finished surface pass the final stock proof', () => {
  for (const c of fixture.cases) {
    it(c.name, () => {
      const context = { motion: fixture.motion, stockBounds: c.stockBounds, remaining: { ...c.remaining, topZ: Float32Array.from(c.remaining.topZ) } }
      const moves = c.moves
      const out = linkFaceMoves(moves, { context, cutter: fixture.cutter, removalCutter: fixture.cutter,
        materialTopZ: fixture.materialTopZ, clearanceZ: fixture.clearanceZ, retractZ: fixture.retractZ, preserveTravel: true,
        preserveFinishedSurfaceGap: false, // the store's rule for Pencil (finishedSurfaceGapInFinalProof)
        samples: (i: number) => sampleArcMovesForLinearConsumers([moves[i - 1], moves[i]], { maxChordMm: 0.1, maxAngleDeg: 1, maxSegmentsPerArc: 65536 }),
        isCut: (m: ToolpathMove) => isStockCuttingRole(motionRoleClass(effectiveMoveRole(m), m.motionRole)),
      } as never) as ToolpathMove[]
      // Every cut is still there, in order, untouched.
      const cuts = (p: ToolpathMove[]) => p.filter(m => m.role === 'cut')
      expect(cuts(out)).toEqual(cuts(moves))
      // Each fed wall transition is kept on its own geometry at its own feed, now as the pass's own exit or entry.
      const stock = linkRuntime().stock(context as never, fixture.cutter)!
      for (const phase of moves.filter(m => m.linkPhase)) {
        const kept = out.find(m => same(m, phase))
        expect(kept, `${phase.linkPhase} kept`).toBeDefined()
        expect(kept!.feed).toBe(phase.feed)
        if (kept!.role === 'link') continue
        expect(kept!.role).toBe(phase.linkPhase === 'arrival' ? 'lead_in' : 'lead_out')
        // Only where the cutter at that pass start/end is on the finished surface (finish microhop band).
        const hit = linkRuntime().intrusion(stock, { x0: phase.x, y0: phase.y, z0: phase.z, x1: phase.x, y1: phase.y, z1: phase.z }, fixture.cutter)
        expect(hit.intrusionMm).toBeLessThanOrEqual(0.127)
      }
      expect(out.some(m => m.role === 'lead_in'), 'the arrival is the pass entry').toBe(true)
      // No rapid ends in the stock: every rapid is proved by the final proof itself; the program still lifts to clearance.
      expect(out.at(-1)!.z).toBe(fixture.clearanceZ)
    })
  }
  it('real stock above the band keeps the refusal', () => {
    const c = fixture.cases[0]
    // Raise the field 0.5 mm around the arrival's pass start: the fed arrival would now really cut.
    const arrival = c.moves.find(m => m.linkPhase === 'arrival')!
    const r = c.remaining as unknown as { bounds: { minX: number; minY: number }; resolutionMm: number; nx: number; ny: number; topZ: number[] }
    const topZ = Float32Array.from(r.topZ)
    for (let y = 0; y < r.ny; y++) for (let x = 0; x < r.nx; x++) {
      const px = r.bounds.minX + (x + .5) * r.resolutionMm, py = r.bounds.minY + (y + .5) * r.resolutionMm
      if (Math.hypot(px - arrival.x, py - arrival.y) < 3.2) topZ[y * r.nx + x] = Math.max(topZ[y * r.nx + x], arrival.z + .5)
    }
    const context = { motion: fixture.motion, stockBounds: c.stockBounds, remaining: { ...c.remaining, topZ } }
    const moves = c.moves
    expect(() => linkFaceMoves(moves, { context, cutter: fixture.cutter, removalCutter: fixture.cutter,
      materialTopZ: fixture.materialTopZ, clearanceZ: fixture.clearanceZ, retractZ: fixture.retractZ, preserveTravel: true,
      samples: (i: number) => sampleArcMovesForLinearConsumers([moves[i - 1], moves[i]], { maxChordMm: 0.1, maxAngleDeg: 1, maxSegmentsPerArc: 65536 }),
      isCut: (m: ToolpathMove) => isStockCuttingRole(motionRoleClass(effectiveMoveRole(m), m.motionRole)),
    } as never)).toThrow(/crosses remaining stock|setup heights/)
  })
})
