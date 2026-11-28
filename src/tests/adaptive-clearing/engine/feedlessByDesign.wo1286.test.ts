// Owner 11-07 / C10a (11-08): shared return proof replaces legacy
// fast_traverse labels. Raised rapids have no feed; fed Links carry the
// machine feed used to price them. Cutting and finish feed contracts remain.

import { describe, expect, it } from 'vitest'
import { buildAdaptiveClearingToolpath } from '../../../lib/cam/adaptiveClearing2d/engine'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import type { ACParams, ACWorkerPayload, LoopData } from '../../../lib/cam/types'
import type { HeightParams, LinkingParams, PassParams, Tool } from '../../../types'

const TOOL: Tool = {
  id: 't1', name: 'O6 flat', type: 'flat_end_mill',
  diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 50,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 2 } },
}
const HEIGHTS: HeightParams = {
  clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
  topHeight: 0, topHeightMode: 'absolute', bottomHeight: -2, bottomHeightMode: 'absolute',
}
const PASSES: PassParams = { stepdown: 5, stepover: 1.2, stockToLeave: 0.5, finishPasses: 0, springPasses: 0 }
const LINKING: LinkingParams = {
  entryType: 'ramp_helical', rampAngle: 3, rampLength: 10, leadInRadius: 1, leadOutRadius: 1,

}
function rect(x0: number, y0: number, w: number, h: number): LoopData {
  return { id: 'rect', closed: true, type: 'contour', points: [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }] }
}
export function adaptivePayload(wallFinish: boolean): ACWorkerPayload {
  return {
    opId: 'op1', setupId: 'setup1',
    params: {
      geometryId: 'g1', loopIds: [],
      stepDistance: 1, thetaMax: Math.PI / 3, climb: true, rampAngle: 3, completionTolerance: 1,
      helixDiameter: 5, tolerance: 0.02, wallFinish,
    } as ACParams,
    heights: HEIGHTS, passes: PASSES, linking: LINKING, tool: TOOL,
    loops: [rect(100, 100, 40, 30)], wcsOrigin: { x: 0, y: 0, z: 0 },
  }
}

describe('WO-1286: the adaptive engine leaves the traverse and finish feeds to the machine', () => {
  for (const wallFinish of [false, true]) {
    it(`closed 40 x 30 pocket, wall finish ${wallFinish ? 'on' : 'off'}: shared returns carry machine feeds and finishes stay role-resolved`, async () => {
      await ensureEngineClipperReady()
      const moves = await buildAdaptiveClearingToolpath(adaptivePayload(wallFinish))
      // Owner 11-07 / C10a 11-08: the final stock proof emits shared Links
      // or raised rapids. The old fast_traverse spelling is no longer a pin.
      const traverses = moves.filter((m) => m.type === 'rapid' || m.role === 'link')
      const finish = moves.filter((m) => m.role === 'finish')
      const others = moves.filter((m) => m.type !== 'rapid' && m.role !== 'fast_traverse' && m.role !== 'link' && m.role !== 'finish')
      expect(traverses.length).toBeGreaterThan(0)
      expect(finish.length > 0).toBe(wallFinish)
      expect(others.length).toBeGreaterThan(100)
      for (const m of traverses) {
        if(m.type==='rapid') expect(m.feed).toBeUndefined()
        else expect(m.feed, 'a shared fed Link carries its priced machine feed').toBeGreaterThan(0)
      }
      for (const m of finish) expect(m.feed).toBeUndefined()
      for (const m of others) expect(m.feed, `${m.role} carries its own feed`).toBeGreaterThan(0)
    }, 120_000)
  }
})
