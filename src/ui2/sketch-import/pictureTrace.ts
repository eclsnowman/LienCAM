// Review A-11: trace a picture for the Import card without blocking the page. The picture is
// decoded once (decodeRaster) and kept; each width or threshold change sends it to the trace
// worker, and only the newest answer is used.
import { decodeRaster, type GreyBitmap } from '../../lib/import/rasterTrace'
import type { Loop2D } from '../../types'
import { answerTrace, type TraceAnswer, type TraceRequest } from './traceWorker'

export interface PictureTrace {
  readonly loops: Loop2D[]
  /** Outlines of dark shapes, and holes inside them. */
  readonly shapes: number
  readonly holes: number
  readonly widthMm: number
  readonly heightMm: number
  readonly threshold: number
}

export type Tracer = (req: TraceRequest) => Promise<TraceAnswer>

let worker: Worker | null = null
const waiting = new Map<number, (a: TraceAnswer) => void>()

function workerTracer(req: TraceRequest): Promise<TraceAnswer> {
  if (!worker) {
    worker = new Worker(new URL('./traceWorker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<TraceAnswer>) => {
      const done = waiting.get(e.data.id)
      waiting.delete(e.data.id)
      done?.(e.data)
    }
    worker.onerror = (e) => {
      for (const [id, done] of waiting) done({ id, ok: false, reason: e.message || 'the trace stopped' })
      waiting.clear()
      worker?.terminate()
      worker = null
    }
  }
  return new Promise(resolve => {
    waiting.set(req.id, resolve)
    worker!.postMessage(req)
  })
}

/** The worker in the app; where there are no workers (the test runner) the same function runs
 *  in place, so a test drives exactly the code the worker runs. */
let tracer: Tracer = typeof Worker === 'function' ? workerTracer : async (req) => answerTrace(req)

/** Tests: run the trace through another function (a slow or failing one). */
export function setTracerForTest(next: Tracer | null): void {
  tracer = next ?? (typeof Worker === 'function' ? workerTracer : async (req) => answerTrace(req))
}

let nextId = 1

export function decodePicture(file: File): Promise<GreyBitmap> {
  return decodeRaster(file)
}

/** Trace the decoded picture. Resolves with the trace, or rejects with the trace's own reason. */
export async function tracePicture(bitmap: GreyBitmap, widthMm: number, threshold: number): Promise<PictureTrace> {
  const answer = await tracer({ id: nextId++, bitmap, widthMm, threshold })
  if (!answer.ok) throw new Error(answer.reason)
  return {
    loops: answer.loops, shapes: answer.loops.length - answer.holes, holes: answer.holes,
    widthMm, heightMm: (bitmap.height / bitmap.width) * widthMm, threshold,
  }
}
