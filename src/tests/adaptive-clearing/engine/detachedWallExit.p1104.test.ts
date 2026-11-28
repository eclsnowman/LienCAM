import { expect, it } from 'vitest'
import { emitFeature, type EmitContext } from '../../../lib/cam/adaptiveClearing2d/engine/emit'
import type { FeatureResult } from '../../../lib/cam/adaptiveClearing2d/engine/processFeature'
import { wallRideJoints } from '../../helpers/wallEntryTurns'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'

it('keeps a detached return low without reversing off the wall ride', async () => {
  await ensureEngineClipperReady()
  const room = [
    [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }],
    [{ x: 7, y: 5 }, { x: 13, y: 5 }, { x: 13, y: 15 }, { x: 7, y: 15 }],
  ]
  const from = { x: 10, y: 1 }, to = { x: 5, y: 19 }
  const feature: FeatureResult = {
    startPoint: { x: 9, y: 1 }, entries: [], cleared: [], cutRegion: room, residual: [],
    passes: [
      { type: 'wallfollow', points: [{ x: 9, y: 1 }, from] },
      { type: 'link', points: [from, to], jumpType: 2, clearAirLanding: true, liftReason: 'no-proved-stay-down' },
      { type: 'cut', points: [to, { x: 6, y: 19 }] },
    ],
    stats: { passes: 0, points: 0, cacheHits: 0, cacheMisses: 0, residualArea: 0, residualMaxInscribedR: 0 },
  }
  const ctx: EmitContext = {
    heights: { clearanceZ: 5, retractZ: 3, feedZ: 1, topZ: 0, bottomZ: -2 },
    feeds: { feedRate: 1000, plungeRate: 300, rampRate: 450, leadInRate: 1000, leadOutRate: 1000, fastTraverseRate: 8000, finishRate: 1000 },
    stepdown: 2, helixAngleDeg: 3, floorHopMm: .3, floorHopToolRadius: 1,
    returnSideGapMm: 1, wallBoundary: room, clearedHoles: room, clearedFloorZ: -2,
  }
  const moves = emitFeature(feature, ctx)
  const exits = wallRideJoints(moves).exits
  expect(exits.length, 'the low return still leaves the wall at depth').toBeGreaterThan(0)
  expect(exits.filter(joint => joint.turnDeg > 90 + 1e-6)).toEqual([])
  expect(moves.filter(m => m.role === 'link').length).toBeGreaterThan(0)
  expect(moves.slice(0, -1).every(m => m.z === -2), 'no lift replaces the useful return').toBe(true)
})
