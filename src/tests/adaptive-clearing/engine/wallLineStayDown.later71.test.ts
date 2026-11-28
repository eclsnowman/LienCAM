import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../../lib/cam/types'
import type { ToolReachInputs } from '../../../lib/cam/holderClearanceGate'
import { captureToolpathQuality, type CaptureInput } from '../../../lib/analysis/toolpathQualityCapture'

// LATER-71: the GOOD corpus Tee, captured from the store's real worker
// request. After riding the left wall the tool links 23.6 mm down the same
// wall line to the next ride. Beside it stands the sliver that wall ride
// left, so the flight gap refuses the planner's straight stay-down and main
// lifted 2 mm over the stock and back. The link now steps off the wall line
// by the gap and stays down.
it('keeps the Tee wall-line link down beside the finished wall, at the full gap', async () => {
  const input = JSON.parse(readFileSync('src/tests/fixtures/LATER-71/tee-wall-line.json', 'utf8'), (_key, value) => {
    if (!value?.__array) return value
    const data = value.runs.flatMap(([n, count]: [number, number]) => Array<number>(count).fill(n))
    if (value.__array === 'Float32Array') return Float32Array.from(data)
    if (value.__array === 'Uint32Array') return Uint32Array.from(data)
    throw Error(`Unexpected captured array ${value.__array}`)
  }) as
    Pick<CaptureInput, 'operation' | 'tool' | 'machine' | 'stockBounds' | 'targetLoops'>
    & { payload: Extract<WorkerRequestMsg, { type: 'COMPUTE_ADAPTIVE_CLEARING' }>['payload'] & ToolReachInputs }
  const responses: WorkerResponseMsg[] = []
  const worker = {
    postMessage: (message: WorkerResponseMsg) => responses.push(message),
    onmessage: null as ((event: { data: WorkerRequestMsg }) => Promise<void>) | null,
  }
  vi.stubGlobal('self', worker)
  try {
    await import('../../../lib/cam/toolpathWorker')
    await worker.onmessage!({ data: { type: 'COMPUTE_ADAPTIVE_CLEARING', payload: input.payload } })
  } finally { vi.unstubAllGlobals() }
  const complete = responses.find(message => message.type === 'TOOLPATH_COMPLETE')
  if (!complete || complete.type !== 'TOOLPATH_COMPLETE') throw Error(JSON.stringify(responses))
  const moves = complete.moves
  const floor = Math.min(...moves.map(m => m.z))
  const near = (m: { x: number; y: number }, x: number, y: number) => Math.hypot(m.x - x, m.y - y) < 0.01
  // The left-wall ride ends at (-190.29, -10.77) and the next starts at (-190.29, -34.36).
  const start = moves.findIndex((m, i) => i > 0 && m.z === floor && near(m, -190.290, -10.768)
    && moves[i + 1]?.role !== 'wall_follow' && moves[i + 1]?.role !== 'cut')
  expect(start, 'the wall ride that ends the left wall').toBeGreaterThan(0)
  const end = moves.findIndex((m, i) => i > start && near(m, -190.290, -34.360))
  expect(end, 'the next wall ride starts').toBeGreaterThan(start)
  const link = moves.slice(start + 1, end + 1)
  expect(Math.max(...link.map(m => m.z)), 'stays down: no lift over the stock').toBe(floor)
  const score = await captureToolpathQuality({ ...input,
    operation: { ...input.operation, toolpathMoves: moves },
    fixture: 'LATER-71 Tee wall-line link', family: 'adaptive_clearing_2d',
    positions: new Float32Array(), authoredProfile: true, cellMm: 0.1, retainPerMove: true,
  })
  expect(score.metrics.stockContactTravelMoves).toBe(0)
  expect(score.metrics.rapidBelowClearedMoves).toBe(0)
  expect(score.metrics.partContactMoves).toBe(0)
  expect(score.metrics.allowanceViolationMm).toBe(0)
  // The stepped-off link keeps the full 1 mm gap: no spot under 0.92 mm is
  // added (main counts 66 here, all on floor hops elsewhere in the part).
  expect(score.metrics.linkGapViolations).toBeLessThanOrEqual(66)
}, 120_000)
