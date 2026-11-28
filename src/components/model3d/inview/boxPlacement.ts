// Where an in-view value box goes when several handles share the view (a hole's diameter, depth,
// bolt radius and start angle): its preferred spot beyond its own tip, or the nearest spot that
// covers no other handle's box, arrow, arc or grip. Everything is measured from the live layer
// (box sizes, arrow ends), so it adapts to the zoom, the font and the camera; no fixed offsets.

import { cssZoomOf } from './cssZoom'

export interface Rect { x: number; y: number; w: number; h: number }
export interface Seg { x1: number; y1: number; x2: number; y2: number }
export interface Obstacles { rects: Rect[]; segs: Seg[] }

/** Breathing room kept around a box (px). */
const PAD = 3

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w + PAD && b.x < a.x + a.w + PAD && a.y < b.y + b.h + PAD && b.y < a.y + a.h + PAD
}

function segHitsRect(s: Seg, r: Rect): boolean {
  const x0 = r.x - PAD, y0 = r.y - PAD, x1 = r.x + r.w + PAD, y1 = r.y + r.h + PAD
  // Liang-Barsky clip: does any part of the segment fall inside the padded rect?
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1
  let t0 = 0, t1 = 1
  for (const [p, q] of [[-dx, s.x1 - x0], [dx, x1 - s.x1], [-dy, s.y1 - y0], [dy, y1 - s.y1]] as const) {
    if (p === 0) { if (q < 0) return false; continue }
    const t = q / p
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t } else { if (t < t0) return false; if (t < t1) t1 = t }
  }
  return true
}

/** True when the box at `r` covers nothing in `o`. */
export function isClear(r: Rect, o: Obstacles): boolean {
  return o.rects.every((b) => !overlaps(r, b)) && o.segs.every((s) => !segHitsRect(s, r))
}

/** The box's top-left: `pref` when clear, else the nearest clear spot, moving out along the
 *  arrow (`dir`, unit) first and then sideways, in steps of half the box's height. Stays inside
 *  `bounds` (4 px margin). Then tries the edges of large obstacles. With no clear spot it keeps `pref`. */
export function placeBox(pref: { x: number; y: number }, w: number, h: number, dir: { dx: number; dy: number },
  o: Obstacles, bounds: { w: number; h: number }): { x: number; y: number } {
  const clamp = (x: number, y: number) => ({
    x: Math.min(Math.max(4, x), bounds.w - w - 4),
    y: Math.min(Math.max(4, y), bounds.h - h - 4),
  })
  const first = clamp(pref.x, pref.y)
  if (o.rects.length === 0 && o.segs.length === 0) return first
  const step = Math.max(8, h / 2)
  const len = Math.hypot(dir.dx, dir.dy)
  const ax = len > 0 ? dir.dx / len : 0, ay = len > 0 ? dir.dy / len : -1
  const px = -ay, py = ax
  const tries: Array<[number, number]> = [[0, 0]]
  for (let k = 1; k <= 10; k += 1) tries.push([k, 0], [0, k], [0, -k], [k, k], [k, -k])
  for (const [a, s] of tries) {
    const c = clamp(pref.x + (ax * a + px * s) * step, pref.y + (ay * a + py * s) * step)
    if (isClear({ x: c.x, y: c.y, w, h }, o)) return c
  }
  // Floating panels can be wider than the local handle search. Try their actual edges,
  // nearest first, rather than leaving a value box underneath a large card.
  const edges = o.rects.flatMap(r => [clamp(r.x - w - PAD, first.y), clamp(r.x + r.w + PAD, first.y),
    clamp(first.x, r.y - h - PAD), clamp(first.x, r.y + r.h + PAD)])
    .sort((a, b) => Math.hypot(a.x - first.x, a.y - first.y) - Math.hypot(b.x - first.x, b.y - first.y))
  for (const c of edges) if (isClear({ ...c, w, h }, o)) return c
  return first
}

/** The shown elements matching `selector`, as rects in `frame`'s own pixels: screen pixels from
 *  its corner, divided once by its zoom (cssZoom.ts). */
export function rectsIn(frame: HTMLElement, selector: string, root: ParentNode = frame.ownerDocument): Rect[] {
  const at = frame.getBoundingClientRect()
  const zoom = cssZoomOf(frame)
  const out: Rect[] = []
  for (const el of root.querySelectorAll<HTMLElement>(selector)) {
    if (getComputedStyle(el).visibility === 'hidden') continue
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) continue
    out.push({ x: (r.left - at.left) / zoom, y: (r.top - at.top) / zoom, w: r.width / zoom, h: r.height / zoom })
  }
  return out
}

/** Every label the view draws over the part (any element marked data-inview-label, such as the
 *  Narrowest gap number) in `host`'s pixels. A box keeps clear of them like another handle's box. */
export const viewLabelRects = (host: HTMLElement): Rect[] => rectsIn(host, '[data-inview-label]')

/** Every in-view handle's grip in `frame`'s pixels. A grip stands on the part and never moves for a
 *  label, so a view label steps off it (and the boxes then step off the label: one way, no chase). */
export const gripRects = (frame: HTMLElement): Rect[] => rectsIn(frame, '.inview-grip')

/** Owner 2026-11-08: panels and view furniture are obstacles for every in-view edit.
 * Read visible surfaces, including a rail's open flyout, in the layer's own pixels.
 * Scope to this workspace: a mounted, hidden Design view contributes no obstacles. */
export function viewFurnitureRects(frame: HTMLElement): Rect[] {
  const workspace = frame.closest('.ui2-cam[data-floating="true"]')
  return workspace ? rectsIn(frame,
    ':scope > .ui2-panelslot > :not(.ui2-panel-edge), .ui2-overlay-left, .ui2-overlay-right, .ui2-vtool', workspace) : []
}
