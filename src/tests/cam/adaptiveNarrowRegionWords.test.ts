// Owner 11-13 (#1051, rule 11): a region narrower than the tool plus the stock to leave is
// refused in mm: the notice names the region's width, the tool, the stock and what they
// need, and nothing about the entry (the entry is never that reason).
import { beforeAll, describe, expect, it } from 'vitest'
import { buildAdaptiveClearingToolpath } from '../../lib/cam/adaptiveClearing2d/engine'
import { ensureEngineClipperReady } from '../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import type { ACWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool } from '../../types'

const tool = {
  id: 't1', name: 'flat', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, rampFeedrate: 600, depthOfCut: 2, stepover: 1.5 } },
} as unknown as Tool

const slot = (width: number): LoopData => ({
  id: 'slot', closed: true, type: 'contour',
  points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: width }, { x: 0, y: width }],
})

const payload = (width: number): ACWorkerPayload => ({
  opId: 'op1', setupId: 's1',
  params: { geometryId: 'g1', loopIds: [], stepDistance: 1, thetaMax: Math.PI / 3, climb: true, rampAngle: 3, completionTolerance: 1, helixDiameter: 90, tolerance: 0.02 },
  heights: {
    clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
    topHeight: 0, topHeightMode: 'absolute', bottomHeight: -2, bottomHeightMode: 'absolute',
  },
  passes: { stepdown: 2, stepover: 1.2, stockToLeave: 0.5, finishPasses: 0, springPasses: 0 },
  linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 10, leadInRadius: 1, leadOutRadius: 1 },
  tool, loops: [slot(width)], wcsOrigin: { x: 0, y: 0, z: 0 },
})

describe('Adaptive 2D: a region the tool does not fit names its widths', () => {
  beforeAll(async () => { await ensureEngineClipperReady() })

  it('refuses a 6.8 mm slot for a 6 mm tool with 0.5 mm stock, naming the widths', async () => {
    // 6 mm tool + 2 x 0.5 mm stock (+ the 0.02 mm path tolerance) needs 7.02 mm.
    const refused: string[] = []
    await buildAdaptiveClearingToolpath(payload(6.8), undefined, n => refused.push(n)).catch(e => refused.push(String(e)))
    expect(refused.join('\n')).toMatch(/the region is 6\.8\d? mm wide; the tool \(6 mm\) plus stock to leave \(2 x 0\.5 mm\) needs 7\.0\d? mm\. Use a smaller tool or leave less stock/)
    expect(refused.join('\n')).not.toMatch(/helix|plunge|entry/i)
  }, 120_000)
})
