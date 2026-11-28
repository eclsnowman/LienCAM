import { expect, it } from 'vitest'
import { createAdaptiveLinkStock, emitAdaptiveConnection, type EmitContext } from '../../../lib/cam/adaptiveClearing2d/engine/emit'
import { ensureEngineClipperReady } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { removeSweep } from '../../../cam3d/stock'
import { scoreToolpath } from '../../../lib/analysis/toolpathQuality'
import type { Tool, ToolpathMove } from '../../../types'

it('proves the standing-stock gap when recovering a physically clear high connection', async () => {
  await ensureEngineClipperReady()
  const ctx: EmitContext = {
    heights: { clearanceZ: 15, retractZ: 5, feedZ: 5, topZ: 0, bottomZ: -2 },
    feeds: { feedRate: 1000, plungeRate: 300, rampRate: 450, leadInRate: 1000, leadOutRate: 1000, fastTraverseRate: 8000, finishRate: 1000 },
    stepdown: 2, helixAngleDeg: 3, floorHopMm: .3, floorHopToolRadius: 2, returnSideGapMm: 0,
    wallBoundary: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]],
    wallStockToLeaveMm: .5,
  }
  const stock = createAdaptiveLinkStock(ctx)
  // Literal preceding 4 mm cutter sweeps open a low corridor and wider ends.
  // The direct return clears the cutter but lacks the standing-stock gap.
  const sweeps = [16, 18, 20, 22].map(y => ({ x0: 5, y0: y, z0: -2, x1: 45, y1: y, z1: -2 }))
  for (const x of [10, 40]) for (const y of [20, 22, 24]) sweeps.push({ x0: x - 2, y0: y, z0: -2, x1: x + 2, y1: y, z1: -2 })
  for (const sweep of sweeps) {
    removeSweep(stock.field, sweep, { kind: 'flat', diameter: 4 })
    removeSweep(stock.gapField, sweep, { kind: 'flat', diameter: 4 - 2 * stock.field.cell * Math.SQRT1_2 - .002 })
  }
  const before = stock.field.clone()
  const prefix: ToolpathMove[] = [{ type: 'feed', x: 8, y: 21.5, z: -2, feed: 1000, role: 'cut' },
    { type: 'feed', x: 10, y: 21.5, z: -2, feed: 1000, role: 'cut' }]
  const moves = [...prefix, ...emitAdaptiveConnection(prefix, [
    { type: 'link', points: [{ x: 10, y: 21.5 }, { x: 40, y: 21.5 }], jumpType: 2, liftReason: 'no-proved-stay-down', clearAirLanding: true },
    { type: 'cut', points: [{ x: 40, y: 21.5 }, { x: 42, y: 21.5 }] },
  ], { startZ: 0, z: -2, floorReplay: false }, ctx, stock)]
  const tool: Tool = { id: 'recovery-tool', name: '4 mm flat', type: 'flat_end_mill', diameter: 4,
    material: 'carbide', coating: 'none', notes: '', fluteLength: 20, shankDiameter: 4, overallLength: 40, numberOfFlutes: 2,
    feedsAndSpeeds: { default: { rpm: 12000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 1.6 } } }
  const model = before.clone(); model.top.fill(-2)
  const score = scoreToolpath({ moves, stock: before, model, tool,
    radialLimitMm: null, requestedStepoverMm: null, requestedScallopMm: null,
    radialLeaveMm: 0, axialLeaveMm: 0, motion: null, rapidRate: 8000,
    fastTraverseRate: 8000, finishRate: 1000, context: { fixture: 'recovery-gap' }, sideGapMm: 1 })
  expect(score.metrics.stockContactTravelMoves).toBe(0)
  expect(score.metrics.linkGapViolations, 'a recovery must prove the gap as well as physical clearance').toBe(0)
})
