// The owner 11-27: a Chamfer picks its side from the geometry, and the operator can always change it.
// A machinist's failures this catches: a chamfer that bevels the wrong side of an edge (into the
// part instead of off its corner) with no way to flip it, and an open edge that could not be
// chamfered at all.
import { describe, expect, it } from 'vitest'

import { buildChamferToolpath } from '../../lib/cam/chamfer2d'
import { chamferAutoOpenSide, chamferClosedSide } from '../../lib/cam/chamferSide'
import type { ChamferParams, ChamferWorkerPayload, LoopData } from '../../lib/cam/types'
import type { HeightParams, LinkingParams, PassParams, Tool, ToolpathMove } from '../../types'

const heights: HeightParams = {
  clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
  topHeight: 0, topHeightMode: 'absolute', bottomHeight: -1, bottomHeightMode: 'absolute',
}
const passes: PassParams = { stepdown: 1, stepover: 1, stockToLeave: 0, finishPasses: 1, springPasses: 0 }
const linking: LinkingParams = { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 }
const tool: Tool = {
  id: 'vbit', name: '90 deg V-bit', type: 'v_bit', diameter: 6, fluteLength: 6, shankDiameter: 6, overallLength: 40,
  numberOfFlutes: 1, material: 'carbide', coating: 'none', notes: '', angleFromAxisDeg: 45, cutHand: 'right',
  feedsAndSpeeds: { default: { rpm: 18_000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 1 } },
}

const R = 3
const OUTLINE: LoopData = { id: 'outline', closed: true, type: 'contour', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }] }
const HOLE: LoopData = {
  id: 'hole', closed: true, type: 'hole',
  points: Array.from({ length: 64 }, (_, k) => ({ x: 10 + R * Math.cos(-2 * Math.PI * k / 64), y: 10 + R * Math.sin(-2 * Math.PI * k / 64) })),
}
/** An open edge drawn along the outline's bottom, left to right: the part is above it. */
const EDGE: LoopData = { id: 'edge', closed: false, type: 'open', points: [{ x: 5, y: 0 }, { x: 35, y: 0 }] }

function run(loops: LoopData[], params: Partial<ChamferParams>): ToolpathMove[] {
  const full: ChamferParams = {
    geometryId: 'g', loopIds: [], loopSides: {}, direction: 'climb', chamferWidth: 1,
    // 1 mm tip offset on a 90 deg bit: the tool centre sits 1 mm off the edge, on the air side
    tipOffset: 1, overlapMm: 0, heightReference: 'geometry_face', planeOffset: 0, ...params,
  }
  return buildChamferToolpath({
    opId: 'c', setupId: 's', params: full, heights, passes, linking, tool, loops, wcsOrigin: { x: 0, y: 0, z: 0 },
  } as ChamferWorkerPayload)
}
const cuts = (moves: ToolpathMove[]) => moves.filter(m => m.type === 'feed' && m.role === 'cut' && m.z < -0.5)
const holeRadius = (moves: ToolpathMove[]) => Math.max(...cuts(moves).map(m => Math.hypot(m.x - 10, m.y - 10)))

describe('Chamfer side: smart default, operator override', () => {
  it('a hole is chamfered from inside by default, and the flip moves it outside', () => {
    expect(holeRadius(run([HOLE], { loopIds: ['hole'] }))).toBeCloseTo(R - 1, 1)
    expect(holeRadius(run([HOLE], { loopIds: ['hole'], side: 'outer' }))).toBeCloseTo(R + 1, 1)
  })

  it('the flip wins over a per-loop side, and Auto gives the per-loop side back', () => {
    expect(chamferClosedSide({ side: 'inner', loopSides: { hole: 'outer' } }, HOLE)).toBe('inner')
    expect(chamferClosedSide({ loopSides: { hole: 'outer' } }, HOLE)).toBe('outer')
    expect(chamferClosedSide({ loopSides: {} }, OUTLINE)).toBe('outer')
  })

  it('an open edge on the outline bevels the part side: the tool rides 1 mm outside the part', () => {
    expect(chamferAutoOpenSide(EDGE, [OUTLINE, EDGE])).toBe('right')
    const moves = run([OUTLINE, EDGE], { loopIds: ['edge'] })
    const auto = cuts(moves)
    expect(auto.length).toBeGreaterThan(0)
    for (const m of auto) expect(m.y).toBeCloseTo(-1, 6)
    // climb keeps the material on the cutter's right: the part is above, so it travels right to left
    expect(moves.find(m => m.role === 'plunge')!.x).toBeCloseTo(35, 6)
    expect(auto[auto.length - 1].x).toBeCloseTo(5, 6)
  })

  it('flipping the open edge moves the bevel to the other side', () => {
    const moves = run([OUTLINE, EDGE], { loopIds: ['edge'], openSide: 'left' })
    const flipped = cuts(moves)
    for (const m of flipped) expect(m.y).toBeCloseTo(1, 6)
    expect(moves.find(m => m.role === 'plunge')!.x).toBeCloseTo(5, 6)
    expect(flipped[flipped.length - 1].x).toBeCloseTo(35, 6)
  })

  it('an open line beside the part runs the cutter on the side away from the part; a lone line cuts on its right', () => {
    const above: LoopData = { id: 'above', closed: false, type: 'open', points: [{ x: 5, y: 30 }, { x: 35, y: 30 }] }
    expect(chamferAutoOpenSide(above, [OUTLINE, above])).toBe('left')
    // none picked and no closed loop: the drawing's paths are cut, cutter on the right (part on the left)
    const line: LoopData = { id: 'line', closed: false, type: 'open', points: [{ x: 0, y: 5 }, { x: 40, y: 5 }] }
    expect(chamferAutoOpenSide(line, [line])).toBe('right')
    for (const m of cuts(run([line], {}))) expect(m.y).toBeCloseTo(4, 6)
  })

  it('an unpicked open path is not cut when closed loops are there', () => {
    const plunges = run([OUTLINE, EDGE], {}).filter(m => m.role === 'plunge')
    expect(plunges).toHaveLength(1)
  })
})
