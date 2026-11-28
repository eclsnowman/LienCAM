// S5 A2 (Speed Pack, plan step speed-S5): the runtime estimate and the IndexedDB write of a large
// generated toolpath ran on the page, one long task each (tray scallop, 2.5 M moves: 4.3 s and
// 2.0 s). Here the moves go once to a worker, in slices short enough that no copy is a long task,
// and the estimate and the write run there on that copy. Same code, same moves: the same ms and
// the same stored entry. A host without workers keeps the page path (null).
import { estimateRuntimeMsOrError, type CutTimeEstimate, type CutTimeMotion } from '../lib/cam/runtime'
import { registerOffPageMoveWriter } from './toolpathMovesCache'
import type { ToolpathMove } from '../types'

export interface EstimateArgs {
  rapidRate: number
  fastTraverseRate: number
  finishRate: number
  motion: CutTimeMotion | null | undefined
  caps: { x?: number; y?: number; z?: number } | undefined
}
export type HoldRequest =
  | { kind: 'slice'; moves: readonly ToolpathMove[] }
  | { kind: 'estimate'; args: EstimateArgs }
  | { kind: 'remember'; key: string; fingerprint: string }
export type HoldReply =
  | { kind: 'estimate'; result: CutTimeEstimate }
  | { kind: 'remembered'; ok: boolean; error?: string }

/** Below this many moves the page path is short already; a worker would only add its start. */
export const OFF_PAGE_ESTIMATE_MIN_MOVES = 50_000
export const HOLD_SLICE = 50_000
const yieldToPage = () => new Promise<void>(resolve => setTimeout(resolve, 0))
const newHoldWorker = () => new Worker(new URL('./toolpathMovesHold.worker.ts', import.meta.url), { type: 'module', name: 'toolpath-moves-hold' })

export interface HeldMoves {
  /** The runtime estimate of the held moves; the page computes it if the worker fails. */
  estimate(args: EstimateArgs): Promise<CutTimeEstimate>
  /** Let the worker go unless the IndexedDB write was handed to it. */
  release(): void
}

function abortError(): DOMException { return new DOMException('Aborted', 'AbortError') }

/** Send `moves` to a worker that keeps them for the estimate and the IndexedDB write. */
export async function holdMovesOffPage(moves: readonly ToolpathMove[], signal?: AbortSignal,
  startWorker: () => Worker = newHoldWorker): Promise<HeldMoves | null> {
  if (moves.length < OFF_PAGE_ESTIMATE_MIN_MOVES) return null
  if (typeof Worker === 'undefined' && startWorker === newHoldWorker) return null
  let worker: Worker
  try { worker = startWorker() } catch { return null }
  let failed = false
  let writing = false
  let pending: ((reply: HoldReply | null) => void) | null = null
  const finish = (reply: HoldReply | null) => { const done = pending; pending = null; done?.(reply) }
  worker.onmessage = (event: MessageEvent<HoldReply>) => finish(event.data)
  worker.onerror = event => { event.preventDefault?.(); failed = true; worker.terminate(); finish(null) }
  const ask = (request: HoldRequest) => new Promise<HoldReply | null>(resolve => {
    if (failed) { resolve(null); return }
    pending = resolve
    try { worker.postMessage(request) } catch { failed = true; worker.terminate(); finish(null) }
  })
  const release = () => { if (!writing) { failed = true; worker.terminate() } }
  try {
    for (let start = 0; start < moves.length; start += HOLD_SLICE) {
      if (signal?.aborted) throw abortError()
      worker.postMessage({ kind: 'slice', moves: moves.slice(start, start + HOLD_SLICE) } satisfies HoldRequest)
      await yieldToPage()
    }
  } catch (error) {
    worker.terminate()
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return null
  }
  if (failed) return null
  registerOffPageMoveWriter(moves, async (key, fingerprint) => {
    if (failed) throw new Error('toolpath moves worker unavailable')
    writing = true
    const reply = await ask({ kind: 'remember', key, fingerprint })
    worker.terminate()
    if (!reply || reply.kind !== 'remembered' || !reply.ok) throw new Error(reply?.kind === 'remembered' ? reply.error : 'toolpath moves worker unavailable')
  })
  return {
    async estimate(args) {
      const reply = await ask({ kind: 'estimate', args })
      if (reply?.kind === 'estimate') return reply.result
      return estimateRuntimeMsOrError(moves as ToolpathMove[], args.rapidRate, args.fastTraverseRate, args.finishRate, args.motion, args.caps)
    },
    release,
  }
}
