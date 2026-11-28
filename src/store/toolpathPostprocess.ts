// WO-3085: the same reach and finish-link algorithms, off the page. Inputs are
// copied, never transferred: viewport and predecessor buffers remain owned by
// the store. Keep the synchronous implementation for hosts without workers.
import { i18n } from '../i18n'
import sourceMessages from '../i18n/locales/en/console-and-operator-messages'
import { trimToToolReachInPartFrame, type ToolReachInPartFrameInput } from './toolReachCalculation'
import { lowerFinishLinksAfterEarlierOperations } from './finishLinks'
import { applyConservativeStockOperation, createConservativeStockColumns, type ConservativeStockColumns, type StockCut } from '../lib/cam/stockState'
import { stockMoveWitnessSteps, type PreparedMoveWitness, stockCutSteps, runStockSteps, prepareStockCapture, type OperationStockBackend, type OperationStockInputs, type StockBeforeRequest, type StockReplay, type Captured } from '../lib/cam/operationStockAuthority'
import type { ToolpathMove } from '../types'
import { replayEarlierResult, type EarlierReplayRequest } from './toolReachInputs'
import type { StockState } from '../lib/cam/stockState'
import type {prepareReachGeometry} from '../lib/cam/holderClearanceGate'
import type { FrameRef } from '../lib/geometry/coordinateFrames'
import { prewarmFreshWorker, takeFreshWorker } from '../lib/workers/freshWorker'

type ReachResult = ReturnType<typeof trimToToolReachInPartFrame>
type LinkInput = Parameters<typeof lowerFinishLinksAfterEarlierOperations>[0]
type LinkResult = ReturnType<typeof lowerFinishLinksAfterEarlierOperations>
export type Request =
  | {kind:'reach-geometry'; input:Parameters<typeof prepareReachGeometry>[0]}
  | { kind: 'move-witness'; input: { moves: readonly ToolpathMove[] } }
  | { kind: 'stock-cuts'; input: { moves: readonly ToolpathMove[]; replay: StockReplay | undefined; frame: FrameRef<'world'> } }
  | { kind: 'stock-capture'; input: { inputs: OperationStockInputs; request: StockBeforeRequest } }
  | { kind: 'reach'; input: ToolReachInPartFrameInput; usePrepared?:boolean }
  | { kind: 'links'; input: LinkInput }
  | {kind:'stock';input:{stock:ConservativeStockColumns;cuts:readonly StockCut[]}}
  | { kind: 'earlier-replay'; input: EarlierReplayRequest }
export type Reply = { ok: true; result: null | ReachResult | LinkResult | ConservativeStockColumns | readonly StockCut[] | string | Captured | PreparedMoveWitness | StockState } | { ok: false; error: string }
const WORKER_NAME = 'toolpath-postprocess'
// WO-3: every request still owns a fresh worker; a spare is started ahead.
const newPostprocessWorker = () => new Worker(new URL('./toolpathPostprocess.worker.ts', import.meta.url), {type:'module',name:WORKER_NAME})
const startPostprocessWorker = () => takeFreshWorker(WORKER_NAME, newPostprocessWorker)
prewarmFreshWorker(WORKER_NAME, newPostprocessWorker)

function runOffPage<T>(request: Request, fallback: () => T | Promise<T>, signal?: AbortSignal, reuse?: {worker:Worker;keepAlive?:boolean}): Promise<T> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  if (!reuse && (typeof Worker === 'undefined' || typeof Worker.prototype.addEventListener !== 'function')) return Promise.resolve().then(fallback)
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = reuse?.worker ?? startPostprocessWorker()
    } catch { resolve(fallback()); return }
    const abort = () => { stop(); if(reuse?.keepAlive)worker.terminate(); reject(new DOMException('Aborted', 'AbortError')) }
    const stop = () => { signal?.removeEventListener('abort',abort); if(!reuse?.keepAlive)worker.terminate() }
    signal?.addEventListener('abort',abort,{once:true})
    worker.onmessage = (event: MessageEvent<Reply>) => {
      stop()
      if (event.data.ok) resolve(event.data.result as T)
      else reject(new Error(event.data.error))
    }
    worker.onerror = event => {
      event.preventDefault()
      stop()
      if(reuse?.keepAlive)worker.terminate()
      // Preserve the same method on a host that cannot start a module worker.
      try { resolve(fallback()) } catch (error) { reject(error) }
    }
    try { worker.postMessage({request,messages:{...sourceMessages,...i18n.getResourceBundle(i18n.language,'console-and-operator-messages')}}) }
    catch { stop(); if(reuse?.keepAlive)worker.terminate(); try { resolve(fallback()) } catch (error) { reject(error) } }
  })
}

export function trimToToolReachOffPage(input: ToolReachInPartFrameInput, signal?: AbortSignal, session?: ToolReachSession): Promise<ReachResult> {
  if(session)return session.finish(input)
  return runOffPage({kind:'reach',input}, () => trimToToolReachInPartFrame(input),signal)
}
export function lowerFinishLinksOffPage(input: LinkInput, signal?: AbortSignal): Promise<LinkResult> {
  // The shared calculation is an identity without predecessor stock. Avoid
  // starting a module worker and cloning the entire finished path for that case.
  if (!input.remaining) return Promise.resolve().then(() => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    return lowerFinishLinksAfterEarlierOperations(input)
  })
  return runOffPage({kind:'links',input}, () => lowerFinishLinksAfterEarlierOperations(input),signal)
}

// The authority already checks token currency after every awaited backend
// result. Only replay changes threads; whole-cell envelope math is identical.
export const offPageStockBackend: OperationStockBackend = {
  create: initial => createConservativeStockColumns(initial.bounds,initial.resolutionMm,initial.maxColumns,initial.volume),
  apply: async (stock,cuts) => {
    const result = await runOffPage({kind:'stock',input:{stock,cuts}},() => applyConservativeStockOperation(stock,cuts))
    return Object.freeze({...result,bounds:Object.freeze({...result.bounds}),
      topZ:Object.freeze([...result.topZ]),warnings:Object.freeze([...result.warnings])})
  },
}

export function prepareStockCutsOffPage(moves: readonly ToolpathMove[], replay: StockReplay | undefined, frame: FrameRef<'world'>): Promise<readonly StockCut[] | string> {
  return runOffPage({ kind: 'stock-cuts', input: { moves, replay, frame } },
    () => runStockSteps(stockCutSteps(moves, replay, frame)))
}
export function captureStockOffPage(inputs: OperationStockInputs, request: StockBeforeRequest): Promise<Captured> {
  return runOffPage({ kind: 'stock-capture', input: { inputs, request } }, () => prepareStockCapture(inputs, request))
}

/** An earlier operation's result replayed into the remaining-stock field, off the page. */
export async function replayEarlierResultOffPage(request: EarlierReplayRequest): Promise<StockState> {
  const result = await runOffPage<StockState>({ kind: 'earlier-replay', input: request }, () => replayEarlierResult(request))
  return { ...result, bounds: Object.freeze({ ...result.bounds }), warnings: Object.freeze([...result.warnings]) }
}

// WO-3: below this size the copy takes a few milliseconds on the page, much
// less than cloning the moves to a worker and back (25-100 ms per Generate).
export const ON_PAGE_WITNESS_MAX_MOVES = 10_000
export function prepareMoveWitnessOffPage(moves: readonly ToolpathMove[], signal?: AbortSignal): Promise<PreparedMoveWitness> {
  if (moves.length <= ON_PAGE_WITNESS_MAX_MOVES) return Promise.resolve().then(() => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const steps = stockMoveWitnessSteps(moves)
    for (;;) { const step = steps.next(); if (step.done) return step.value }
  })
  return runOffPage({ kind: 'move-witness', input: { moves } }, () => runStockSteps(stockMoveWitnessSteps(moves)), signal)
}

export interface ToolReachSession {
  finish(input:ToolReachInPartFrameInput):Promise<ReachResult>
}
/** One request owns this worker from geometry preparation through the final
 * reach result. Prepared arrays stay in that worker; only an acknowledgement
 * crosses the page. Errors fall back to the original full calculation.
 */
export function prepareToolReachSessionOffPage(input:Pick<ToolReachInPartFrameInput,'part'|'partToleranceMm'|'workholding'>,signal:AbortSignal):ToolReachSession {
  let worker:Worker|undefined
  if(!signal.aborted && typeof Worker!=='undefined' && typeof Worker.prototype.addEventListener==='function') {
    try {worker=startPostprocessWorker()} catch { /* normal fallback below */ }
  }
  const dispose=()=>{signal.removeEventListener('abort',dispose);worker?.terminate();worker=undefined}
  signal.addEventListener('abort',dispose,{once:true})
  const source={clearancePart:input.part,partToleranceMm:input.partToleranceMm,workholding:input.workholding}
  const ready=worker ? runOffPage<null>({kind:'reach-geometry',input:source},()=>{throw new Error('Reach preparation worker unavailable')},signal,{worker,keepAlive:true})
    .then(()=>{if(worker)worker.onerror=event=>{event.preventDefault();dispose()}}).catch(dispose) : Promise.resolve()
  let used=false
  return {finish:async current=>{
    if(used)throw new Error('Reach preparation belongs to one generation')
    used=true
    try {
      await ready
      const currentWorker=worker
      worker=undefined // runOffPage now owns termination and its abort listener
      return await runOffPage({kind:'reach',input:current,usePrepared:!!currentWorker},()=>trimToToolReachInPartFrame(current),signal,currentWorker ? {worker:currentWorker} : undefined)
    } finally {dispose()}
  }}
}
