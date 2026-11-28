import { expect, it } from 'vitest'
import { buildPocketToolpath } from '../../lib/cam/pocket2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling'
import type { PocketWorkerPayload } from '../../lib/cam/types'

it('P4-90: a ring step joining beside the corner keeps the whole cutter inside the wall', async () => {
  await ensureClipperReady()
  // The New UI witness in docs/planning/evidence/P4-90 uses the same geometry
  // and ring-step settings. Its old final bridge cut 0.148 mm into X=0.
  const payload = {
    opId: 'op', setupId: 'setup', wcsOrigin: { x: 0, y: 0, z: 0 },
    params: { geometryId: 'geometry', loopIds: [], direction: 'climb', orderStrategy: 'by_depth',
      fillStrategy: 'inside_out', floorStockToLeave: 0, finishContour: false,
      helixDiameter: 90, overlapMm: 1.05, stepoverLeadIn: 'arc', stayDown: false, stayDownLift: 1 },
    heights: { clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -2, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 2.4, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
    linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
    tool: { id: 'tool', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 20,
      shankDiameter: 6, overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
      feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 2.4 } } },
    loops: [{ id: 'pocket', closed: true, type: 'contour',
      points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }] }],
  } as PocketWorkerPayload
  const moves = sampleArcMovesForLinearConsumers(buildPocketToolpath(payload), { maxChordMm: 0.01, maxAngleDeg: 0.1 })
  const steps = moves.filter(m => m.role === 'stepover' && m.z < 0)
  expect(steps.length).toBeGreaterThan(0)
  // Rectangle signed clearance is independent of the linker's stock proof.
  // Q11: 0.01 mm is the existing practical geometry comparison budget.
  const minimum = Math.min(...steps.map(m => Math.min(m.x, 60 - m.x, m.y, 40 - m.y) - 3))
  expect(minimum, 'whole-cutter wall clearance in mm').toBeGreaterThanOrEqual(-0.01)
})
