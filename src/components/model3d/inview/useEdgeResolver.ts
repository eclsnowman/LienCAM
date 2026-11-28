// In-view handles (B2, B3): finds a picked edge, or a face's rim, in the bodies the view draws now
// and places its handle there (edgeFrame.ts). Remembered per id and per body version, so a drag
// that rewrites the tool's value does not rescan the body's triangles every frame.
import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import type { CachedBody } from '../../../viewport3d/GeometryCache'
import { edgeFrame, faceRimFrame, type EdgeFrame } from './edgeFrame'

interface BodyCache { get(bodyId: string): CachedBody | undefined }

type Locate = (body: CachedBody, id: string) => EdgeFrame | null

function useFrameResolver(cacheRef: RefObject<BodyCache>, drawnBodyIds: () => Iterable<string>, has: (body: CachedBody, id: string) => boolean, locate: Locate): (id: string) => EdgeFrame | null {
  const memo = useRef(new Map<string, { key: string; frame: EdgeFrame | null }>())
  const drawn = useRef(drawnBodyIds)
  useLayoutEffect(() => { drawn.current = drawnBodyIds })
  return useCallback((id: string) => {
    const cache = cacheRef.current
    for (const bodyId of drawn.current()) {
      const body = cache.get(bodyId)
      if (body === undefined || !has(body, id)) continue
      const key = `${bodyId}@${body.version}`
      const hit = memo.current.get(`${id}\u0000${bodyId}`)
      if (hit !== undefined && hit.key === key) {
        if (hit.frame !== null) return hit.frame
        continue
      }
      const frame = locate(body, id)
      memo.current.set(`${id}\u0000${bodyId}`, { key, frame })
      // an id kept on a later body (an edit shows the part before and after) may only resolve there
      if (frame !== null) return frame
    }
    return null
  // has/locate are module-level functions below
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheRef])
}

function meshOf(body: CachedBody) {
  const position = body.geometry.getAttribute('position')
  const index = body.geometry.getIndex()
  return position === undefined || index === null ? null : { positions: position.array, index: index.array }
}

const hasEdge = (body: CachedBody, id: string) => body.edgeIds.includes(id)
const locateEdge: Locate = (body, id) => {
  const mesh = meshOf(body)
  return mesh === null ? null : edgeFrame({ ...mesh, triFace: body.triFace, edgeIds: body.edgeIds, edgeOffsets: body.edgeOffsets, edgePositions: body.edgePositions }, id)
}
const hasFace = (body: CachedBody, id: string) => body.faceIds.includes(id)
const locateFaceRim: Locate = (body, id) => {
  const mesh = meshOf(body)
  return mesh === null ? null : faceRimFrame({ ...mesh, triFace: body.triFace, faceIds: body.faceIds }, id)
}

export function useEdgeResolver(cacheRef: RefObject<BodyCache>, drawnBodyIds: () => Iterable<string>): (edgeId: string) => EdgeFrame | null {
  return useFrameResolver(cacheRef, drawnBodyIds, hasEdge, locateEdge)
}

export function useFaceRimResolver(cacheRef: RefObject<BodyCache>, drawnBodyIds: () => Iterable<string>): (faceId: string) => EdgeFrame | null {
  return useFrameResolver(cacheRef, drawnBodyIds, hasFace, locateFaceRim)
}
