// Rule 11 (stand-in 11-14): the Operation card's Stopped short pill and the Post dialog's
// partial-result line name the remedy the console line names. A cut the cutter itself would
// cut into the part beside says "a cutter that fits beside the part", never "a longer reach"
// (the journey's Adaptive: 49 m left uncut and told to buy a longer tool).
import { beforeAll, describe, expect, it } from 'vitest'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import { trimToolpathToToolReach } from '../../lib/cam/holderClearanceGate'
import type { ClearanceMesh } from '../../lib/cam/holderClearance'
import type { Operation, Tool, ToolHolder, ToolpathMove } from '../../types'
import { operationState } from '../../ui2/operation-card/operationState'
import { reachShortfallMessage } from '../../components/cam/ReachShortfallNotice'

type Box = readonly [number, number, number, number, number, number]
function meshOf([x0, y0, z0, x1, y1, z1]: Box): ClearanceMesh {
  const positions: number[] = [], indices: number[] = []
  for (const z of [z0, z1]) for (const y of [y0, y1]) for (const x of [x0, x1]) positions.push(x, y, z)
  for (const [a, b, c, d] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]])
    indices.push(a, b, c, a, c, d)
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}
const HOLDER: ToolHolder = { id: 'h', name: 'ER20', segments: [{ height: 40, lowerDiameter: 20, upperDiameter: 20 }] }
const TOOL = { id: 't', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 8, shankDiameter: 6,
  overallLength: 60, lengthBelowHolder: 12, numberOfFlutes: 2, material: 'carbide', coating: 'none', holderId: 'h', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 1.5 } } } as unknown as Tool
// Two levels along Y 0, X -20 -> 20: Z 5 passes over a 3 mm high boss beside the path, Z 2 would
// cut into it with the cutter itself, so the deepest cut asked is not reached.
const level = (z: number): ToolpathMove[] => [{ type: 'rapid', x: -20, y: 0, z: 30 }, { type: 'feed', x: -20, y: 0, z, feed: 300 },
  ...Array.from({ length: 41 }, (_, i) => ({ type: 'feed' as const, x: -20 + i, y: 0, z, feed: 1000 })),
  { type: 'rapid', x: 20, y: 0, z: 30 }]
const MOVES: ToolpathMove[] = [...level(5), ...level(2)]

beforeAll(ensureClipperReady)

describe('rule 11: the pill and Post say the console line\'s remedy', () => {
  it('a cutter that would cut the part beside the cut is told to fit beside it, not to reach further', () => {
    const result = trimToolpathToToolReach({ operation: 'Adaptive', moves: MOVES, tool: TOOL, holder: HOLDER,
      clearancePart: meshOf([-30, 1, 0, 30, 10, 3]), noEarlierOperations: true, clearanceAllowanceMm: 0.25 })
    const shortfall = result.shortfall!
    expect(result.notices.join('\n')).toMatch(/a cutter that fits beside the part cuts the rest/)
    const card = operationState({ status: 'ready', reachShortfall: shortfall } as unknown as Operation)
    expect(card.pill.label).toMatch(/stopped short/i)
    for (const said of [card.reason!, reachShortfallMessage(shortfall)]) {
      expect(said).toMatch(/a cutter that fits beside the part cuts the rest\.$/)
      expect(said).not.toMatch(/longer reach/)
    }
  })

  it('a trim that reached the depth names what stopped it, not "rub" for a cutter that would cut the part', () => {
    // the journey Contour: depth reached, 1951 mm trimmed because the cutter itself would cut the part
    const said = (blocker?: 'reach' | 'fit' | 'workholding') =>
      reachShortfallMessage({ reachedZ: -25, askedZ: -25, uncutMm: 1951.365, ...(blocker ? { blocker } : {}) })
    expect(said('fit')).toBe('1951.4 mm left uncut: cutter would cut the part.')
    expect(said('workholding')).toBe('1951.4 mm left uncut: tool would hit the workholding.')
    expect(said('reach')).toBe('1951.4 mm of path left uncut where the tool would rub.')
    expect(said()).toBe(said('reach'))
  })
})
