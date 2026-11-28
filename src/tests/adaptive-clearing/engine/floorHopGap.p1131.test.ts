import { readFileSync, writeFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import type { Loop2D, Operation, Tool } from '../../../types'
import type { ACWorkerPayload, WorkerRequestMsg, WorkerResponseMsg } from '../../../lib/cam/types'
import type { ToolReachInputs } from '../../../lib/cam/holderClearanceGate'
import { ZDexelField } from '../../../cam3d/stock'
import { profileQualityTarget } from '../../../lib/analysis/toolpathQualityTarget'
import { scoreToolpath } from '../../../lib/analysis/toolpathQuality'
import { qualityFinalAllowances } from '../../../lib/analysis/toolpathQualityLimits'
import { resolveFeedrates } from '../../../lib/cam/feedrates'

// This is an actual browser store request, not a hand-built engine recipe.
// Owner 2026-11-26 P1-131: zero flights under 0.92 mm, at most 14 retracts.
it('keeps Full Suite planner floor-hop flights clear of unfinished stock without more retracts', async () => {
  const input = JSON.parse(readFileSync('src/tests/fixtures/P1-131/floor-hop-fullsuite.json', 'utf8')) as {
    source: string; operation: Operation; tool: Tool
    payload: ACWorkerPayload & ToolReachInputs
  }
  const responses: WorkerResponseMsg[] = []
  const worker = { postMessage: (message: WorkerResponseMsg) => responses.push(message),
    onmessage: null as ((event: { data: WorkerRequestMsg }) => Promise<void>) | null }
  vi.stubGlobal('self', worker)
  try {
    await import('../../../lib/cam/toolpathWorker')
    await worker.onmessage!({ data: { type: 'COMPUTE_ADAPTIVE_CLEARING', payload: input.payload } })
  } finally { vi.unstubAllGlobals() }
  const complete = responses.find(message => message.type === 'TOOLPATH_COMPLETE')
  if (!complete || complete.type !== 'TOOLPATH_COMPLETE') throw Error(JSON.stringify(responses))
  expect(complete).not.toHaveProperty('reachShortfall')
  const { payload, operation: op, tool } = input, box = payload.stockBlock!
  const stock = ZDexelField.fromBox({ minX: box.min.x, minY: box.min.y, minZ: box.min.z,
    maxX: box.max.x, maxY: box.max.y, maxZ: box.max.z }, 0.1, 2_000_000)
  const allowances = qualityFinalAllowances(op, 'adaptive_clearing_2d')
  const floor = op.resolvedHeights!.machine.bottom
  // Worker transport omits document-only layer/area metadata. The scorer
  // uses the captured points; restore metadata without changing the request.
  const loops = payload.loops.map<Loop2D>(loop => ({ ...loop,
    type: loop.type === 'hole' ? 'hole' : loop.closed ? 'contour' : 'open',
    layerId: 'captured-worker-profile',
    area: Math.abs(loop.points.reduce((sum, p, i, points) => {
      const next = points[(i + 1) % points.length]
      return sum + p.x * next.y - next.x * p.y
    }, 0) / 2) }))
  const target = profileQualityTarget(stock, loops, floor, 'pocket', allowances)
  const feeds = resolveFeedrates(tool, op.feedrateOverride, payload.machineRapidRate)
  const score = scoreToolpath({ moves: complete.moves, stock, model: target.target, gapModel: target.gapTarget,
    tool, sideGapMm: 0.92, family: 'adaptive_clearing_2d', ...allowances,
    radialLimitMm: null, requestedStepoverMm: null, requestedScallopMm: null,
    motion: payload.machineMotion ?? null, rapidRate: payload.machineRapidRate!,
    fastTraverseRate: feeds.fastTraverseRate, finishRate: feeds.finishRate,
    retractZ: op.resolvedHeights!.machine.retract, floorHopMm: 0.3,
    context: { source: input.source, capture: 'Full Suite Setup 1 AC1 browser request', sideGapMm: 0.92 },
  })
  if (process.env.P1131_REGRESSION_CAPTURE) writeFileSync(process.env.P1131_REGRESSION_CAPTURE,
    JSON.stringify({ source: input.source, moves: complete.moves, score }))
  expect(score.metrics.stockContactTravelMoves).toBe(0)
  expect(score.metrics.rapidBelowClearedMoves).toBe(0)
  expect(score.metrics.linkGapViolations, 'P1-131: flights keep at least 0.92 mm from uncut stock').toBe(0)
  expect(score.metrics.retractCount).toBeLessThanOrEqual(14)
}, 360_000)
