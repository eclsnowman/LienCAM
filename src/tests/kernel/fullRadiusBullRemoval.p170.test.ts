import { expect, it } from 'vitest'
import { linkFaceMoves } from '../../lib/cam/operationManifest'
import type { ToolpathMove } from '../../types'

// P1-70 (Fable 11-22 on #1809): the final travel proof now replays a bull's cuts. Its removal
// cutter is the tool shrunk by 0.002 mm on the diameter; a full-radius bull (6 mm, r3) kept
// its 3 mm corner on a 2.999 mm radius, which the stock sweep refuses. The corner is clamped
// to the shrunk radius: a smaller ball with the same tip lies inside the tool, so it still
// under-removes.
const point = (x: number, y: number, z: number, role: ToolpathMove['role'] = 'cut', type: ToolpathMove['type'] = 'feed'): ToolpathMove => ({ x, y, z, type, role, feed: 600 })
const moves: ToolpathMove[] = [point(-6, 0, 10, 'rapid', 'rapid'), point(-6, 0, -1, 'plunge'), point(6, 0, -1),
  point(6, 0, 10, 'rapid', 'rapid'), point(6, 4, 10, 'rapid', 'rapid'), point(6, 4, -1, 'plunge'), point(-6, 4, -1),
  point(-6, 4, 10, 'rapid', 'rapid')]

it.each([3, 2.9995, 1])('a bull with corner %s on a 6 mm tool replays its cuts in the final travel proof', cornerRadius => {
  const cutter = { kind: 'bull' as const, diameter: 6, cornerRadius }
  const out = linkFaceMoves(moves, { context: { stockBounds: { minX: -12, minY: -8, minZ: -3, maxX: 12, maxY: 12, maxZ: 0 },
    motion: { rapidRate: 5000, feedRate: 600, plungeRate: 200, floorHopMm: 1 } }, cutter, removalCutter: cutter,
    materialTopZ: 0, retractZ: 5, clearanceZ: 10, preserveTravel: true,
    isCut: m => m.role === 'cut', samples: i => [moves[i - 1], moves[i]] })
  expect(out.filter(m => m.role === 'cut')).toHaveLength(2)
})
