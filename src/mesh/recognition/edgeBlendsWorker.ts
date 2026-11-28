import { recognizeEdgeBlends } from './edgeBlends'
import type { EdgeBlendReply, EdgeBlendRequest } from './edgeBlendsClient'

// Geometry only: no kernel initialization or controller access is needed.
self.onmessage = ({ data }: MessageEvent<EdgeBlendRequest>) => {
  let reply: EdgeBlendReply
  try {
    reply = { result: recognizeEdgeBlends(data.mesh, data.sourceFacetIds) }
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : String(error) }
  }
  self.postMessage(reply)
}
