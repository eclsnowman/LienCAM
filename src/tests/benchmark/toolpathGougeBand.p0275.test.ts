import { expect, it } from 'vitest'
import { compareQuality, scoreToolpath, type QualityInput, type QualityScore } from '../../lib/analysis/toolpathQuality'
import { ZDexelField } from '../../cam3d/stock'
import type { Tool } from '../../types'

it('uses Q11 relative dip resolution while keeping over-tolerance, contact and clearance comparisons strict', () => {
  const stock = ZDexelField.fromBox({ minX: 0, minY: 0, minZ: -1, maxX: 2, maxY: 2, maxZ: 0 }, .1)
  const input: QualityInput = { moves: [{ type: 'feed', role: 'cut', x: 0, y: 0, z: 3, feed: 600 },
    { type: 'feed', role: 'cut', x: 2, y: 0, z: 3, feed: 600 }], stock, model: stock, tool: { type: 'ball_end_mill', diameter: 2 } as Tool,
    radialLimitMm: null, requestedStepoverMm: null, requestedScallopMm: null, radialLeaveMm: 0, axialLeaveMm: 0,
    rapidRate: 3000, fastTraverseRate: 1800, finishRate: 600,
    motion: { axisAccelerations: { x: 1000, y: 1000, z: 1000 } }, context: {} }
  const score = scoreToolpath(input)
  const withMetrics = (metrics: Partial<QualityScore['metrics']>) => ({ ...score, metrics: { ...score.metrics, ...metrics } })
  const before = withMetrics({ maxGougeMm: .02151758856886321 })
  const after = withMetrics({ maxGougeMm: .021602160519760716 })
  expect(compareQuality(before, after).rows.find(r => r.metric === 'maxGougeMm')?.result).toBe('same')
  expect(compareQuality(before, withMetrics({ maxGougeMm: .032 })).verdict).toBe('WORSE')
  for (const metric of ['gougeOverToleranceMm', 'partContactMoves', 'stockContactTravelMoves',
    'rapidBelowClearedMoves', 'linkGapViolations', 'allowanceViolationMm'] as const) {
    expect(compareQuality(score, withMetrics({ [metric]: metric.endsWith('Moves') || metric === 'linkGapViolations' ? 1 : .000001 }))
      .rows.find(r => r.metric === metric)?.result).toBe('worse')
  }
})
