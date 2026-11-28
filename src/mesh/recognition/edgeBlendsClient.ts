import type { MeshBuffers } from '../types'
import type { EdgeBlendRecognition } from './edgeBlends'

export interface EdgeBlendRequest {
  mesh: MeshBuffers
  sourceFacetIds?: Uint32Array
}

export type EdgeBlendReply = { result: EdgeBlendRecognition } | { error: string }

// Keep at most one completed worker warm. Recreating its module and JIT state
// after every journal write made Apply pay the cold recognition cost again.
// Active requests still own separate workers; cancellation always kills theirs.
let idleWorker: Worker | null = null

export function disposeIdleEdgeBlendWorker(): void {
  idleWorker?.terminate()
  idleWorker = null
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', disposeIdleEdgeBlendWorker)

/** Structured clone preserves the model's live buffers for rendering/editing. */
export function recognizeEdgeBlendsOffThread(
  mesh: MeshBuffers,
  sourceFacetIds?: Uint32Array,
  signal?: AbortSignal,
): Promise<EdgeBlendRecognition> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return }
    const worker = idleWorker ?? new Worker(new URL('./edgeBlendsWorker.ts', import.meta.url), { type: 'module' })
    idleWorker = null
    const cleanup = (reuse = false) => {
      signal?.removeEventListener('abort', abort)
      worker.onmessage = null
      worker.onerror = null
      worker.onmessageerror = null
      if (reuse && idleWorker === null) idleWorker = worker
      else worker.terminate()
    }
    const abort = () => { cleanup(); reject(signal?.reason) }
    signal?.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<EdgeBlendReply>) => {
      cleanup(!('error' in data))
      if ('error' in data) reject(new Error(data.error))
      else resolve(data.result)
    }
    worker.onerror = (event) => {
      event.preventDefault()
      cleanup()
      reject(new Error(event.message || 'Edge-blend recognition worker failed.'))
    }
    worker.onmessageerror = () => {
      cleanup()
      reject(new Error('Edge-blend recognition reply could not be read.'))
    }
    try {
      worker.postMessage({ mesh, sourceFacetIds } satisfies EdgeBlendRequest)
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}
