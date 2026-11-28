// Rule 11 (stand-in 11-14): a reach-trimmed operation carries WHAT stopped it, so the pill, the
// Post diagnostic and the help text name the same remedy as the console line: a longer reach
// (holder or shank), a cutter that fits beside the part, or a setup that holds the part clear.
import { beforeAll, describe, expect, it } from 'vitest'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import { trimToolpathToToolReach, type ReachShortfallBlocker } from '../../lib/cam/holderClearanceGate'
import type { ClearanceMesh } from '../../lib/cam/holderClearance'
import type { Tool, ToolHolder, ToolpathMove } from '../../types'

type Box = readonly [number, number, number, number, number, number]
function meshOf(boxes: readonly Box[]): ClearanceMesh {
  const positions: number[] = [], indices: number[] = []
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    const base = positions.length / 3
    for (const z of [z0, z1]) for (const y of [y0, y1]) for (const x of [x0, x1]) positions.push(x, y, z)
    for (const [a, b, c, d] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]])
      indices.push(base + a, base + b, base + c, base + a, base + c, base + d)
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}
const HOLDER: ToolHolder = { id: 'h', name: 'ER20', segments: [{ height: 40, lowerDiameter: 20, upperDiameter: 20 }] }
const TOOL = { id: 't', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 8, shankDiameter: 6,
  overallLength: 60, lengthBelowHolder: 12, numberOfFlutes: 2, material: 'carbide', coating: 'none', holderId: 'h', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 1.5 } } } as unknown as Tool
// One straight cut at Z 5 along Y 0, X -20 -> 20.
const MOVES: ToolpathMove[] = [{ type: 'rapid', x: -20, y: 0, z: 30 }, { type: 'feed', x: -20, y: 0, z: 5, feed: 300 },
  ...Array.from({ length: 41 }, (_, i) => ({ type: 'feed' as const, x: -20 + i, y: 0, z: 5, feed: 1000 })),
  { type: 'rapid', x: 20, y: 0, z: 30 }]

const trim = (part: Box[], workholding: Box[]) => trimToolpathToToolReach({ operation: 'Contour', moves: MOVES, tool: TOOL,
  holder: HOLDER, clearancePart: part.length ? meshOf(part) : undefined, workholding: workholding.map(b => meshOf([b])),
  noEarlierOperations: true, clearanceAllowanceMm: 0.25 })

beforeAll(ensureClipperReady)

describe('the reach shortfall names its blocker', () => {
  const cases: Array<[ReachShortfallBlocker, Box[], Box[], RegExp]> = [
    // a wall 4 mm off the path clears the 3 mm cutter, but rises into the 10 mm holder 12 mm up
    ['reach', [[-4, 4, 0, 4, 10, 40]], [], /a tool with a longer reach cuts the rest/],
    // a boss below the shank that the cutter itself would cut into beside the path
    ['fit', [[-4, 1, 0, 4, 10, 12]], [], /a cutter that fits beside the part cuts the rest/],
    // a jaw across the path
    ['workholding', [], [[-4, -10, 0, 4, 10, 20]], /a setup that holds the part clear of this spot cuts the rest/],
  ]
  for (const [blocker, part, jaw, remedy] of cases) it(blocker, () => {
    const result = trim(part, jaw)
    expect(result.shortfall?.blocker).toBe(blocker)
    expect(result.notices.join('\n')).toMatch(remedy)
  })
})
