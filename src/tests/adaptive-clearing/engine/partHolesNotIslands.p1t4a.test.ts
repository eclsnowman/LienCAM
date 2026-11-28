// P1-T4a (spec T4; Architect ruling 11-11): a hole in the part is not an island.
// An island is part material to keep; a hole is where the part is not. A plate's
// top face is cleared through the rim of a hole (its wall runs DOWN to a lower
// edge chain), and still keeps out of a boss (its wall runs UP).

import { describe, expect, it } from 'vitest'
import { buildAdaptiveClearingToolpath } from '../../../lib/cam/adaptiveClearing2d/engine'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import type { ACParams, ACWorkerPayload, LoopData } from '../../../lib/cam/types'
import type { HeightParams, LinkingParams, PassParams, Tool } from '../../../types'

const TOOL: Tool = {
  id: 't1', name: 'O6 flat', type: 'flat_end_mill',
  diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 50,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 1.5 } },
}
// Stock top 9, the plate face (the cleared floor) at 4.
const HEIGHTS: HeightParams = {
  clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 12, feedHeight: 10,
  topHeight: 9, topHeightMode: 'absolute', bottomHeight: 4, bottomHeightMode: 'absolute',
}
const PASSES: PassParams = { stepdown: 5, stepover: 1.5, stockToLeave: 0.3, finishPasses: 0, springPasses: 0 }
const LINKING: LinkingParams = {
  entryType: 'ramp_helical', rampAngle: 3, rampLength: 10, leadInRadius: 0, leadOutRadius: 0,
}
const square = (id: string, c: number, half: number, z: number, type: 'contour' | 'hole'): LoopData => ({
  id, closed: true, type, z, points: type === 'contour'
    ? [{ x: c - half, y: c - half }, { x: c + half, y: c - half }, { x: c + half, y: c + half }, { x: c - half, y: c + half }]
    : [{ x: c - half, y: c - half }, { x: c - half, y: c + half }, { x: c + half, y: c + half }, { x: c + half, y: c - half }],
})

function plate(partnerZ: number): ACWorkerPayload {
  return {
    opId: 'op1', setupId: 'setup1',
    params: {
      geometryId: 'g1', loopIds: ['outer', 'rim'],
      stepDistance: 1, thetaMax: Math.PI / 3, climb: true, rampAngle: 3, completionTolerance: 1,
      helixDiameter: 5, tolerance: 0.05, wallFinish: false,
    } as ACParams,
    heights: HEIGHTS, passes: PASSES, linking: LINKING, tool: TOOL,
    // The picked face: the plate outline and a 12 mm square rim on it, both at Z 4.
    // The rim's unpicked partner chain is the other end of its wall.
    loops: [square('outer', 0, 20, 4, 'contour'), square('rim', 0, 6, 4, 'hole'), square('partner', 0, 6, partnerZ, 'hole')],
    wcsOrigin: { x: 0, y: 0, z: 0 },
  }
}

describe('P1-T4a: adaptive roughing clears through holes in the part and keeps bosses', () => {
  it('a hole (wall down to Z 0) is cleared; a boss (wall up to Z 8) is kept', async () => {
    await ensureEngineClipperReady()
    const inside = (moves: Awaited<ReturnType<typeof buildAdaptiveClearingToolpath>>, reach: number) =>
      moves.filter(m => m.type !== 'rapid' && m.role !== 'link' && Math.abs(m.x) < reach && Math.abs(m.y) < reach && m.z < 9)
    const hole = await buildAdaptiveClearingToolpath(plate(0))
    // The tool centre reaches over the hole: no 12 mm post is left standing on the face.
    expect(inside(hole, 3).length, 'cuts over the hole').toBeGreaterThan(0)
    const boss = await buildAdaptiveClearingToolpath(plate(8))
    // The cutter disk never enters the 12 mm boss: every cutting centre keeps the tool
    // radius (3) plus the wall allowance (0.3) from it, less the 0.05 tolerance.
    const intoBoss = boss.filter(m => m.type !== 'rapid' && m.role !== 'link' && m.z < 9
      && Math.hypot(Math.max(Math.abs(m.x) - 6, 0), Math.max(Math.abs(m.y) - 6, 0)) < 3 + 0.3 - 0.05)
    expect(boss.length).toBeGreaterThan(100)
    expect(intoBoss.length, 'no cut reaches into the boss').toBe(0)
  }, 240_000)
})
