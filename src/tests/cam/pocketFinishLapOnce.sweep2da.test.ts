// Spec sweep 2D-A, item 2 (T3, ST4): the wall of a Pocket is finished exactly once. With no
// stock to leave there is no finish skin: the wall ring the roughing cuts IS the finish path,
// and a "finish lap" over it cut air (toe clamps: one 32 mm lap per recess with 0 removed).
import { describe, it, expect } from 'vitest'
import { buildPocketToolpath } from '../../lib/cam/pocket2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import type { PocketWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'

await ensureClipperReady()

const tool = {
  id: 't1', name: 'O6 flat', type: 'flat_end_mill',
  diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 1.5 } },
} as Tool

const square: LoopData = {
  id: 'square', closed: true, type: 'contour',
  points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }],
}

function build(passes: { stockToLeave: number; finishPasses: number; springPasses: number }, finishContour = true) {
  const said: string[] = []
  const payload = {
    opId: 'op', setupId: 'su',
    params: {
      geometryId: 'g', loopIds: [], direction: 'climb', orderStrategy: 'by_region', fillStrategy: 'inside_out',
      floorStockToLeave: 0, finishContour, helixDiameter: 90, overlapMm: 0, stepoverLeadIn: 'none',
      stayDown: false, stayDownLift: 1,
    },
    heights: {
      clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -4, bottomHeightMode: 'absolute',
    },
    passes: { stepdown: 2, stepover: 1.5, ...passes },
    linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
    tool, loops: [square], wcsOrigin: { x: 0, y: 0, z: 0 },
  } as unknown as PocketWorkerPayload
  const moves = buildPocketToolpath(payload, undefined, message => said.push(message))
  return { moves, said }
}

/** Laps of the tool-centre path `inset` mm inside the 40 mm square, at depth `z`. */
function lapsAt(moves: ToolpathMove[], inset: number, z: number): number {
  const on = (m: ToolpathMove) => Math.abs(Math.max(Math.abs(m.x - 20), Math.abs(m.y - 20)) - (20 - inset)) < 1e-3
  let length = 0
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type !== 'feed' || Math.abs(b.z - z) > 1e-6 || Math.abs(a.z - z) > 1e-6) continue
    if (on(a) && on(b)) length += Math.hypot(b.x - a.x, b.y - a.y)
  }
  return length / (4 * (40 - 2 * inset))
}

describe('Pocket wall is finished exactly once (T3)', () => {
  it('no stock to leave: the wall ring is cut once per level and no air lap follows', () => {
    const { moves, said } = build({ stockToLeave: 0, finishPasses: 1, springPasses: 0 })
    expect(lapsAt(moves, 3, -2)).toBeCloseTo(1, 1)
    expect(lapsAt(moves, 3, -4)).toBeCloseTo(1, 1)
    expect(said.filter(line => /finish lap left out/i.test(line))).toHaveLength(1)
  })

  it('the same path as Finish contour off, apart from nothing', () => {
    const on = build({ stockToLeave: 0, finishPasses: 1, springPasses: 0 }).moves
    const off = build({ stockToLeave: 0, finishPasses: 1, springPasses: 0 }, false).moves
    expect(on).toEqual(off)
  })

  it('spring passes are the operator\'s own repeat laps and are kept', () => {
    const { moves, said } = build({ stockToLeave: 0, finishPasses: 1, springPasses: 1 })
    expect(lapsAt(moves, 3, -4)).toBeCloseTo(2, 1)
    expect(said.filter(line => /finish lap left out/i.test(line))).toHaveLength(0)
  })

  it('stock to leave: the skin is roughed short of the wall and finished once at size', () => {
    const { moves, said } = build({ stockToLeave: 0.3, finishPasses: 1, springPasses: 0 })
    expect(lapsAt(moves, 3.3, -4)).toBeCloseTo(1, 1)
    expect(lapsAt(moves, 3, -4)).toBeCloseTo(1, 1)
    expect(said.filter(line => /finish lap left out/i.test(line))).toHaveLength(0)
  })
})
