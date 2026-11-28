import { readFileSync, writeFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../../lib/cam/types'
import type { ToolReachInputs } from '../../../lib/cam/holderClearanceGate'
import { captureToolpathQuality, type CaptureInput } from '../../../lib/analysis/toolpathQualityCapture'

// Captured through WO-2694's real store/worker after landed P1-104 integration.
// Replay the actual worker input, preserving every authored value and stock cell.
it('reserves the full flight gap beside the Face route\'s unfinished skin', async () => {
  const input = JSON.parse(readFileSync('src/tests/fixtures/P1-109/face-loopback.json', 'utf8'), (_key, value) => {
    if (!value?.__array) return value
    const data = value.runs.flatMap(([n, count]: [number, number]) => Array<number>(count).fill(n))
    if (value.__array === 'Float32Array') return Float32Array.from(data)
    if (value.__array === 'Uint32Array') return Uint32Array.from(data)
    throw Error(`Unexpected captured array ${value.__array}`)
  }) as
    Pick<CaptureInput, 'operation' | 'tool' | 'machine' | 'prior' | 'stockBounds' | 'targetLoops'>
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
  expect(complete).not.toHaveProperty('reachShortfall')
  const moves = complete.moves
  expect(moves.filter(m => m.role === 'cut').length).toBeGreaterThan(0)
  expect(Math.min(...moves.map(m => m.z))).toBe(input.payload.heights.bottomHeight + input.payload.wcsOrigin.z)
  const score = await captureToolpathQuality({ ...input,
    operation: { ...input.operation, toolpathMoves: moves },
    fixture: 'WO-2694 captured production Adaptive after Face', family: 'adaptive_clearing_2d',
    positions: new Float32Array(), authoredProfile: true, cellMm: 0.1, retainPerMove: true,
  })
  if (process.env.P1109_GAP_CAPTURE) writeFileSync(process.env.P1109_GAP_CAPTURE, JSON.stringify({ moves, score }))
  expect(score.metrics.stockContactTravelMoves).toBe(0)
  expect(score.metrics.rapidBelowClearedMoves).toBe(0)
  expect(score.metrics.partContactMoves).toBe(0)
  expect(score.metrics.allowanceViolationMm).toBe(0)
  expect(score.metrics.linkGapViolations, 'L3: unfinished skin is standing stock').toBe(0)
}, 60_000)
