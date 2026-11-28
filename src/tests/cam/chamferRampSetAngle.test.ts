// Spec EN2: a chamfer's ramp-in descends at the operator's ramp angle. It used to run to the
// next corner of the loop, so on a long edge it was shallower than set and the rest of that
// edge went at ramp feed (fixture plate: 0.65 degrees for a set 2, 115 mm at ramp feed).
import { describe, expect, it } from 'vitest'
import { buildChamferToolpath } from '../../lib/cam/chamfer2d'
import type { ChamferParams, ChamferWorkerPayload, LoopData } from '../../lib/cam/types'
import type { HeightParams, LinkingParams, PassParams, Tool } from '../../types'

const heights: HeightParams = { clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
  topHeight: 0, topHeightMode: 'absolute', bottomHeight: -1, bottomHeightMode: 'absolute' }
const passes: PassParams = { stepdown: 1, stepover: 1, stockToLeave: 0, finishPasses: 1, springPasses: 0 }
const loop: LoopData = { id: 'outer', closed: true, type: 'contour',
  points: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 80 }, { x: 0, y: 80 }] }
const tool = { id: 't', name: '90 deg chamfer', type: 'chamfer_mill', diameter: 6, fluteLength: 12, shankDiameter: 6,
  overallLength: 50, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', angleFromAxisDeg: 45,
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 400, plungeRate: 150, depthOfCut: 0.5, stepover: 2 } } } as unknown as Tool

function build(rampAngle: number) {
  const params: ChamferParams = { geometryId: 'g', loopIds: [loop.id], loopSides: { [loop.id]: 'outer' }, direction: 'climb',
    chamferWidth: 0.5, tipOffset: 0.3, overlapMm: 1, heightReference: 'geometry_face', planeOffset: 0 }
  const linking: LinkingParams = { entryType: 'ramp_linear', rampAngle, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 }
  const payload: ChamferWorkerPayload = { opId: 'op', setupId: 'su', params, heights, passes, linking, tool, loops: [loop],
    wcsOrigin: { x: 0, y: 0, z: 0 } }
  return buildChamferToolpath(payload)
}

describe('chamfer ramp-in honours the set ramp angle (spec EN2)', () => {
  for (const angle of [2, 5]) it(`${angle} degrees on a 120 mm edge`, () => {
    const moves = build(angle)
    const first = moves.findIndex(m => m.role === 'ramp')
    const ramps = moves.filter(m => m.role === 'ramp')
    const start = moves[first - 1], end = ramps.at(-1)!
    let run = 0
    for (let i = first; i < first + ramps.length; i++) run += Math.hypot(moves[i].x - moves[i - 1].x, moves[i].y - moves[i - 1].y)
    const drop = start.z - end.z
    expect(drop).toBeGreaterThan(0.8)
    // Never steeper than set; at most a hair shallower when the landing has to clear a vertex.
    const measured = Math.atan2(drop, run) * 180 / Math.PI
    expect(measured).toBeLessThanOrEqual(angle + 1e-9)
    expect(measured).toBeGreaterThan(angle - 0.05)
    // The ramp lands on the edge it is on, short of the corner; the old ramp ran the whole edge.
    expect(run).toBeLessThan(110)
    // Depth is reached at the landing point and every cut after it is at full depth and cutting feed.
    const cuts = moves.slice(first + ramps.length).filter(m => m.role === 'cut')
    expect(cuts.every(m => m.z === end.z && m.feed === 400)).toBe(true)
    // No zero-length feed where the ramp hands over to the loop.
    const next = moves[first + ramps.length]
    expect(Math.hypot(next.x - end.x, next.y - end.y)).toBeGreaterThan(1)
    // The loop is still cut all the way round at depth: the cut length covers the perimeter plus the overlap.
    let cut = 0
    for (let i = first + ramps.length; i < moves.length; i++) if (moves[i].role === 'cut') cut += Math.hypot(moves[i].x - moves[i - 1].x, moves[i].y - moves[i - 1].y)
    expect(cut).toBeGreaterThan(2 * (120 + 80))
    // The lap closes at the landing point: perimeter of the offset loop plus the 1 mm overlap and
    // nothing more. It used to run on to the next corner and cut that stretch twice (spec F2).
    let perimeter = 0
    const lap = moves.slice(first + ramps.length - 1).filter((m, i) => i === 0 || m.role === 'cut')
    const closing = lap.findIndex((m, i) => i > 0 && Math.hypot(m.x - end.x, m.y - end.y) < 1e-9)
    for (let i = 1; i <= closing; i++) perimeter += Math.hypot(lap[i].x - lap[i - 1].x, lap[i].y - lap[i - 1].y)
    expect(closing).toBeGreaterThan(0)
    expect(cut).toBeCloseTo(perimeter + 1, 6)
    // No feed move shorter than 0.1 mm anywhere.
    for (let i = 1; i < moves.length; i++) if (moves[i].type === 'feed') {
      const len = Math.hypot(moves[i].x - moves[i - 1].x, moves[i].y - moves[i - 1].y, moves[i].z - moves[i - 1].z)
      expect(len, `move ${i}`).toBeGreaterThanOrEqual(0.1)
    }
  })
})
