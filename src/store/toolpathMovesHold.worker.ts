// S5 A2: the generated moves of one operation, held off the page. The page sends them in slices
// (each postMessage copy is short), then asks for the runtime estimate and, once the operation is
// published, for the IndexedDB write. Both run here, on this copy, so neither freezes the page.
import { estimateRuntimeMsOrError } from '../lib/cam/runtime'
import { writeCachedMoves } from './toolpathMovesCache'
import type { HoldReply, HoldRequest } from './toolpathMovesHold'
import type { ToolpathMove } from '../types'

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<HoldRequest>) => void
  postMessage(reply: HoldReply): void
}
let moves: ToolpathMove[] = []
scope.onmessage = async event => {
  const request = event.data
  if (request.kind === 'slice') {
    for (const move of request.moves) moves.push(move)
    return
  }
  if (request.kind === 'estimate') {
    const a = request.args
    scope.postMessage({ kind: 'estimate', result: estimateRuntimeMsOrError(moves, a.rapidRate, a.fastTraverseRate, a.finishRate, a.motion, a.caps) })
    return
  }
  try {
    await writeCachedMoves(request.key, { fingerprint: request.fingerprint, moves })
    scope.postMessage({ kind: 'remembered', ok: true })
  } catch (error) {
    scope.postMessage({ kind: 'remembered', ok: false, error: error instanceof Error ? error.message : String(error) })
  }
  moves = []
}
