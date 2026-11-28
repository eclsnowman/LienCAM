// Review A-11: the picture trace runs here, off the page's thread, so choosing a picture or
// changing its width or threshold never freezes the app. One request in, one answer out.
import { traceBitmap, type GreyBitmap } from '../../lib/import/rasterTrace'
import type { Loop2D } from '../../types'

export interface TraceRequest {
  readonly id: number
  readonly bitmap: GreyBitmap
  readonly widthMm: number
  readonly threshold: number
}
export type TraceAnswer =
  | { readonly id: number; readonly ok: true; readonly loops: Loop2D[]; readonly holes: number }
  | { readonly id: number; readonly ok: false; readonly reason: string }

function inside(p: { x: number; y: number }, ring: Loop2D['points']): boolean {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

/** Holes by nesting: a loop inside an odd number of others is a hole. (The trace's own
 *  contour/hole tag is not used for the count: a hole it fits as a circle comes back tagged as a
 *  contour.) A loop's bounding box is checked before its points. */
export function countHoles(loops: readonly Loop2D[]): number {
  const boxes = loops.map(l => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of l.points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
    return { x0, y0, x1, y1 }
  })
  let holes = 0
  loops.forEach((l, i) => {
    const p = l.points[0]
    let depth = 0
    loops.forEach((other, j) => {
      const b = boxes[j]
      if (i !== j && p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 && inside(p, other.points)) depth++
    })
    if (depth % 2 === 1) holes++
  })
  return holes
}

/** The worker's whole job, as a plain function (the card's test calls it directly). */
export function answerTrace(req: TraceRequest): TraceAnswer {
  try {
    const loops = traceBitmap(req.bitmap, { widthMm: req.widthMm, threshold: req.threshold })
    return { id: req.id, ok: true, loops, holes: countHoles(loops) }
  } catch (err) {
    return { id: req.id, ok: false, reason: err instanceof Error ? err.message : String(err) }
  }
}

// In a worker, `self` has no `document`; the module is also imported by the card's tests, where it
// only exports answerTrace.
const scope = globalThis as unknown as { document?: unknown; onmessage: ((e: MessageEvent<TraceRequest>) => void) | null; postMessage: (a: TraceAnswer) => void }
if (typeof scope.document === 'undefined' && typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined') {
  scope.onmessage = (e) => scope.postMessage(answerTrace(e.data))
}
