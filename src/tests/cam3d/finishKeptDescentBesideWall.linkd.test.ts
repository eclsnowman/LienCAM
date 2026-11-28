// @vitest-environment node
//
// Rule 11, spec S1 / S4 / E1 (PR #1271 item 3; Architect ruling 2026-11-18 on PR #1301:
// Waterline after a rough must generate). Tray, Adaptive Rough (3D) then Waterline with a
// 30 mm flute: Generate refused with "link contract: the retract entry crosses remaining
// stock". Both links below are cut from that program, with the stock around them.
//
// 1. The kept descent rapids to Z -1.51 and feeds as a link to Z -5.60, 3.1 mm from a wall
//    whose top is Z 2.0. The landing proof (whole stock cells) allows a rapid only to about
//    Z 0.2 there.
// 2. The kept fed link ends at Z -13.40, where the stock field stands under the cutter, and
//    the pass's own plunge goes on down from there.
//
// The final proof now stops the rapid one cleared-floor standoff above where the landing
// proof is clear and feeds the rest as the pass's entry, at the slower of the feeds that
// were on that descent. Nothing is refused and no rapid or link ends in the stock.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { linkFaceMoves, linkRuntime } from '../../lib/cam/operationManifest'
import { landingIntrusion } from '../../kernel/linking/landingProof'
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling'
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from '../../lib/heights/moveRoles'
import type { ToolpathMove } from '../../types'

interface Fixture {
  cutter: { kind: 'ball'; diameter: number }
  materialTopZ: number; clearanceZ: number; retractZ: number
  motion: unknown; proofResolutionMm: number; stockBounds: unknown
  cases: { name: string; moves: ToolpathMove[]; remaining: Record<string, unknown> & { topZ: number[] } }[]
}
const fixture = JSON.parse(readFileSync('src/tests/cam3d/fixtures/waterlineKeptDescentBesideWall.json', 'utf8')) as Fixture

describe('3D finish after a rough: a kept descent beside a wall is re-proved, not refused (rule 11, S1)', () => {
  for (const c of fixture.cases) {
    it(c.name, () => {
      const context = { proofResolutionMm: fixture.proofResolutionMm, motion: fixture.motion, stockBounds: fixture.stockBounds,
        remaining: { ...c.remaining, topZ: Float32Array.from(c.remaining.topZ) } }
      const moves = c.moves
      const out = linkFaceMoves(moves, { context, cutter: fixture.cutter, removalCutter: fixture.cutter,
        materialTopZ: fixture.materialTopZ, clearanceZ: fixture.clearanceZ, retractZ: fixture.retractZ, preserveTravel: true,
        preserveFinishedSurfaceGap: true, // the store's rule for Waterline (finishedSurfaceGapInFinalProof, board #4)
        samples: (i: number) => sampleArcMovesForLinearConsumers([moves[i - 1], moves[i]], { maxChordMm: 0.1, maxAngleDeg: 1, maxSegmentsPerArc: 65536 }),
        isCut: (m: ToolpathMove) => isStockCuttingRole(motionRoleClass(effectiveMoveRole(m), m.motionRole)),
      } as never) as ToolpathMove[]
      const stock = linkRuntime().stock(context as never, fixture.cutter)!
      // The pass still starts where it did, entered by a fed plunge at the plunge feed.
      const plunge = moves.find(m => m.role === 'plunge')!
      const entry = out.filter(m => m.role === 'plunge')
      expect(entry.at(-1)).toMatchObject({ x: plunge.x, y: plunge.y, z: plunge.z, feed: 200 })
      expect(entry.every(m => m.feed === 200), 'the whole fed descent runs at the plunge feed').toBe(true)
      // No rapid and no link comes down into the stock.
      const descents = out.flatMap((m, i) => i > 0 && (m.type === 'rapid' || m.role === 'link') && m.x === out[i - 1].x && m.y === out[i - 1].y && m.z < out[i - 1].z
        ? [{ from: out[i - 1], to: m }] : [])
      expect(descents.length).toBeGreaterThan(0)
      for (const { from, to } of descents) {
        expect(landingIntrusion(stock, { x0: from.x, y0: from.y, z0: from.z, x1: to.x, y1: to.y, z1: to.z }, fixture.cutter),
          `${to.type} down to Z ${to.z.toFixed(3)}`).toBeLessThanOrEqual(0)
      }
      // Every cut of the passes is still there.
      expect(out.filter(m => m.role === 'cut').length).toBe(moves.filter(m => m.role === 'cut').length)
    })
  }
})
