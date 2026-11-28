// @vitest-environment node
//
// Spec S1 / I4, ST3 (PR #1271, tray Pencil after a rough): a fed link descended 0.053 mm
// into the stock (limit 0.05) at x -86.81 y 5.28, Z 8.146 to 7.710, feed 800.
// The finish linker searched for the lowest height its descent stays in air with the cutter
// grown sideways only, so a ball's tip had no allowance for the stock field's own cell. The
// descent that is still a link stops where the shared landing proof (whole cells, the tip
// included) says it is clear, plus the cleared-floor standoff; from there down it is the
// pass's cutting ramp. Architect ruling 2026-11-18 on PR #1301: safety wins over the few
// millimetres of ramp this feeds through air.
// The link planner made the same kind of move: it lands on the deepest entry vertex in air
// and feeds the last of the way down as a link, onto a vertex that can sit at the stock.
import { describe, expect, it } from 'vitest'
import { buildLinkedPath, linkRuntime } from '../../lib/cam/operationManifest'
import { landingIntrusion } from '../../kernel/linking/landingProof'
import { createStockState } from '../../lib/cam/stockState'

describe('3D finish: a fed link descent stops clear of the stock under the whole cutter (S1, ST3)', () => {
  // A block roughed down to Z 5.07 (not on a cell multiple of anything the search steps by),
  // and two passes too short to ramp onto, 1.07 mm under the roughed floor.
  const cases = [
    { name: 'the first approach and the retract entry end where the landing proof is clear',
      passes: [[8, 5, 4, 12, 5, 4], [8, 12, 4, 12, 12, 4]] },
    // 1 mm passes: the entry's zigzag has a vertex 0.13 mm over the roughed floor, and the link
    // planner lands on it. The fed tail down to that vertex is the entry, not a link.
    { name: 'a landing on a vertex of the entry is not a link down to the stock',
      passes: [[8, 5, 4, 9, 5, 4], [8, 12, 4, 9, 12, 4]] },
  ]
  for (const c of cases) {
    it(c.name, async () => {
      const remaining = createStockState({ minX: 0, minY: 0, minZ: 0, maxX: 40, maxY: 20, maxZ: 10 }, 0.25)
      remaining.topZ.fill(5.07)
      const cutter = { kind: 'ball' as const, diameter: 6 }
      const linking = { remaining, motion: { rapidRate: 8000, feedRate: 800, plungeRate: 300 } }
      const moves = await buildLinkedPath(c.passes.map(p => new Float64Array(p)), { clearanceZ: 15, retractZ: 12, feedZ: 11, materialTopZ: 10 },
        { stepover: 2, cutterContactRadiusMm: 3, cutter, linking, zigzag: false } as never, async xy => new Float64Array(xy.length / 2))
      const stock = linkRuntime().stock(linking as never, cutter)!
      const fedLinks = moves.flatMap((m, i) => i > 0 && m.t === 'feed' && m.role === 'link' && m.x === moves[i - 1].x && m.y === moves[i - 1].y && m.z < moves[i - 1].z
        ? [{ from: moves[i - 1], to: m }] : [])
      expect(moves.some(m => m.role === 'lead_in'), 'the passes are entered by a ramp').toBe(true)
      expect(fedLinks.length).toBeGreaterThan(0)
      for (const { from, to } of fedLinks) {
        const into = landingIntrusion(stock, { x0: from.x, y0: from.y, z0: from.z, x1: to.x, y1: to.y, z1: to.z }, cutter)
        expect(into, `fed link down to Z ${to.z.toFixed(3)} at (${to.x}, ${to.y})`).toBeLessThanOrEqual(0)
      }
      // No travel or link pose within the field's cell of the roughed floor.
      const lowest = Math.min(...moves.filter(m => m.t === 'rapid' || m.role === 'link').map(m => m.z))
      expect(lowest).toBeGreaterThanOrEqual(5.07 + 0.25)
      // Both passes are still cut, and the second is still reached by the low hop.
      expect(moves.filter(m => m.role === 'cut').length).toBe(2)
      expect(Math.max(...moves.slice(1, -1).filter(m => m.t === 'rapid' && m.y === 12).map(m => m.z)), 'no lift to the top').toBeLessThan(11)
    })
  }
})
