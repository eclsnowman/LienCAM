import { describe, it, expect } from 'vitest'
import { buildBoreToolpath } from '../../lib/cam/bore2d'
import type { BoreParams, BoreWorkerPayload, LoopData } from '../../lib/cam/types'
import type { HeightParams, LinkingParams, PassParams, Tool, ToolpathMove } from '../../types'

function makeTool(diameter = 6): Tool {
  return {
    id: 't1', name: `D${diameter} flat`, type: 'flat_end_mill', diameter,
    fluteLength: 25, shankDiameter: diameter, overallLength: 60,
    numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: {
      rpm: 12000, feedRate: 900, plungeRate: 250, rampFeedrate: 350,
      finishFeedrate: 700, depthOfCut: 2, stepover: 2,
    } },
  } as Tool
}

function makeHeights(bottom = -4): HeightParams {
  return {
    clearanceHeight: 10, clearanceHeightMode: 'absolute',
    retractHeight: 5, feedHeight: 1,
    topHeight: 0, topHeightMode: 'absolute',
    bottomHeight: bottom, bottomHeightMode: 'absolute',
  }
}

const passes: PassParams = {
  stepdown: 2, stepover: 1.5, stockToLeave: 0.1, floorStockToLeave: 0,
  finishPasses: 1, springPasses: 0, overlapMm: 0,
}

const linking: LinkingParams = {
  entryType: 'ramp_helical', rampAngle: 3, rampLength: 0,
  leadInRadius: 0, leadOutRadius: 0,

}

function circleLoop(id: string, dia = 12, cx = 0, cy = 0, n = 64): LoopData {
  const r = dia / 2
  const points = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI
    points.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
  }
  return { id, closed: true, type: 'contour', points }
}

function makeParams(over: Partial<BoreParams> = {}): BoreParams {
  return {
    geometryId: 'g1', loopIds: [], direction: 'climb',
    sortStrategy: 'by_x', geometrySource: 'loop',
    heightReference: 'geometry_face', planeOffset: 0, ...over,
  }
}

function makePayload(
  params: BoreParams,
  loops: LoopData[] = [circleLoop('b1')],
  opts: { heights?: HeightParams; tool?: Tool; boreBottoms?: Record<string, number>; wcsZ?: number } = {},
): BoreWorkerPayload {
  return {
    opId: 'op', setupId: 'su', params,
    heights: opts.heights ?? makeHeights(), passes, linking,
    tool: opts.tool ?? makeTool(), loops,
    wcsOrigin: { x: 0, y: 0, z: opts.wcsZ ?? 0 },
    ...(opts.boreBottoms ? { boreBottoms: opts.boreBottoms } : {}),
  }
}

// rc1 (Architect 11-14): the default 6 mm Bore on the NEMA17 plate refused the WHOLE op because
// one picked hole was 5.05 mm. Bore bores every hole the tool can enter, skips only the ones it
// cannot, and says one console line naming them and the fix. All too small still refuses.

const BIG = circleLoop('pilot', 22, 0, 0)
const SMALL_A = circleLoop('m-a', 5.05, -15.5, -15.5)
const SMALL_B = circleLoop('m-b', 5.05, 15.5, 15.5)
const near = (m: ToolpathMove, cx: number, cy: number, r: number) => Math.hypot(m.x - cx, m.y - cy) <= r
const cutting = (m: ToolpathMove) => m.type !== 'rapid' && m.role !== 'rapid'

describe('Bore skips the holes the tool cannot enter and bores the rest (rc1)', () => {
  it('22 mm + two 5.05 mm with a 6 mm tool: the 22 mm hole is bored, both 5.05 mm holes skipped with one line', () => {
    const notices: string[] = []
    const moves = buildBoreToolpath(
      makePayload(makeParams({ loopIds: ['pilot', 'm-a', 'm-b'] }), [BIG, SMALL_A, SMALL_B], { tool: makeTool(6) }),
      undefined, message => notices.push(message),
    )
    expect(moves.some(m => cutting(m) && near(m, 0, 0, 11) && m.z < 0)).toBe(true)
    for (const [cx, cy] of [[-15.5, -15.5], [15.5, 15.5]]) {
      expect(moves.some(m => cutting(m) && near(m, cx, cy, 2.6) && m.z < 0), `hole at ${cx},${cy}`).toBe(false)
    }
    const skipped = notices.filter(n => /skipped/i.test(n))
    expect(skipped, JSON.stringify(notices)).toHaveLength(1)
    expect(skipped[0]).toMatch(/2 holes of 5\.05 mm/i)
    expect(skipped[0]).toMatch(/tool under 5\.05 mm/i)
  })

  it('every picked hole too small: Bore still refuses, as today', () => {
    expect(() => buildBoreToolpath(
      makePayload(makeParams({ loopIds: ['m-a', 'm-b'] }), [SMALL_A, SMALL_B], { tool: makeTool(6) }),
    )).toThrow(/too small/i)
  })
})
