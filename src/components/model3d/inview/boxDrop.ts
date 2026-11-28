// P2-27 (owner tryout 11-22): an in-view value box (a hole's Diameter and Depth) can be dragged out of
// the way. Until it is dragged it tracks its handle (placeBox, every frame); once dropped it stays
// where it was put, in the view's own pixels, while that tool stays open. A double-click on the box
// puts it back on its handle. A new tool starts with every box on its handle again.

export interface BoxPoint { x: number; y: number }

/** Where the open tool's boxes were dropped, by field id. One per handle layer. */
export interface BoxDrops {
  /** The tool now open (the running card's kind, null for none): a different tool forgets every drop. */
  forTool(kind: string | null): void
  get(fieldId: string): BoxPoint | undefined
  set(fieldId: string, at: BoxPoint): void
  /** Back on its handle. */
  release(fieldId: string): void
  /** Changes on every set or release, so a frame loop can tell a drop moved. */
  readonly version: number
}

export function createBoxDrops(): BoxDrops {
  let tool: string | null = null
  let version = 0
  const at = new Map<string, BoxPoint>()
  return {
    forTool(kind) {
      if (kind === tool) return
      tool = kind
      if (at.size > 0) { at.clear(); version += 1 }
    },
    get: (id) => at.get(id),
    set(id, p) { at.set(id, p); version += 1 },
    release(id) { if (at.delete(id)) version += 1 },
    get version() { return version },
  }
}

/** Kept this far inside the view's edges (px), as placeBox keeps a tracking box. */
const MARGIN = 4

/** A box of `size` at `p`, kept wholly inside `bounds` (MARGIN px in), so a box dropped near an edge,
 *  or left there when the view shrinks, can always be grabbed again. */
export function clampBox(p: BoxPoint, size: { w: number; h: number }, bounds: { w: number; h: number }): BoxPoint {
  return {
    x: Math.max(MARGIN, Math.min(p.x, bounds.w - size.w - MARGIN)),
    y: Math.max(MARGIN, Math.min(p.y, bounds.h - size.h - MARGIN)),
  }
}

/** The box's top-left while it is dragged: where it started, moved by the pointer's travel since the
 *  grab (screen pixels, divided by the shell's CSS zoom), kept inside the view. */
export function dragBoxTo(start: BoxPoint, grab: BoxPoint, pointer: BoxPoint, zoom: number,
  size: { w: number; h: number }, bounds: { w: number; h: number }): BoxPoint {
  const z = zoom > 0 ? zoom : 1
  return clampBox({ x: start.x + (pointer.x - grab.x) / z, y: start.y + (pointer.y - grab.y) / z }, size, bounds)
}
