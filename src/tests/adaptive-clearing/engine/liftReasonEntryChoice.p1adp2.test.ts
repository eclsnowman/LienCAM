// P1-ADP2 (spec L6 + E2; Architect ruling 11-11): every lift names why it lifted, and
// every entry names what it used and which better entries it turned down.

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
const HEIGHTS: HeightParams = {
  clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 12, feedHeight: 10,
  topHeight: 9, topHeightMode: 'absolute', bottomHeight: 4, bottomHeightMode: 'absolute',
}
const PASSES: PassParams = { stepdown: 2, stepover: 1.5, stockToLeave: 0.3, finishPasses: 0, springPasses: 0 }
const LINKING: LinkingParams = {
  entryType: 'ramp_helical', rampAngle: 3, rampLength: 10, leadInRadius: 0, leadOutRadius: 0,
}
const pocket = (id: string, cx: number): LoopData => ({
  id, closed: true, type: 'contour',
  points: [{ x: cx - 12, y: -12 }, { x: cx + 12, y: -12 }, { x: cx + 12, y: 12 }, { x: cx - 12, y: 12 }],
})
// Two separate pockets, three levels each (9 -> 7 -> 5 -> 4): region changes,
// level changes and the end of the operation all lift.
const PAYLOAD: ACWorkerPayload = {
  opId: 'op1', setupId: 'setup1',
  params: {
    geometryId: 'g1', loopIds: ['a', 'b'],
    stepDistance: 1, thetaMax: Math.PI / 3, climb: true, rampAngle: 3, completionTolerance: 1,
    helixDiameter: 5, tolerance: 0.05, wallFinish: false,
  } as ACParams,
  heights: HEIGHTS, passes: PASSES, linking: LINKING, tool: TOOL,
  loops: [pocket('a', -20), pocket('b', 20)],
  wcsOrigin: { x: 0, y: 0, z: 0 },
}
const LIFT_REASONS = ['no-proved-stay-down', 'retract-faster', 'level-change', 'tool-change', 'end-of-op', 'operator-setting']
const ENTRY_KINDS = ['side-air', 'cleared-hole', 'helix', 'ramp', 'plunge']

describe('P1-ADP2: Adaptive 2D names a reason on every lift and a choice on every entry', () => {
  it('no lift without a liftReason; every entry carries entryChoice', async () => {
    await ensureEngineClipperReady()
    const moves = await buildAdaptiveClearingToolpath(PAYLOAD)
    const rises = moves.filter((m, i) => i > 0 && m.z > moves[i - 1].z + 1e-6)
    expect(rises.length, 'the two pockets need lifts').toBeGreaterThan(1)
    expect(rises.filter(m => !m.liftReason || !LIFT_REASONS.includes(m.liftReason)), 'lifts with no reason').toEqual([])
    expect(moves[moves.length - 1].liftReason).toBe('end-of-op')
    const entries = moves.filter(m => m.entryChoice)
    expect(entries.length, 'one entry per pocket at least').toBeGreaterThanOrEqual(2)
    for (const m of entries) {
      expect(ENTRY_KINDS).toContain(m.entryChoice!.used)
      for (const r of m.entryChoice!.rejected) expect(r.reason.length).toBeGreaterThan(0)
    }
  }, 240_000)
})
