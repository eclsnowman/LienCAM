// In-view handles: where a handle sits on screen (pure; split out of InViewHandles.tsx so the 3840
// check can pin it). Placements are in the overlay's own CSS pixels: projectToCanvas answers in
// screen pixels, and the New UI shell may be zoomed (Auto 1.5 at 3840), so every projected point
// is divided by the overlay's zoom before use. The one zoom read is cssZoomOf (cssZoom.ts), the
// same one AnchoredValueEntry and the sketch surface use (Architect, #460: one mechanism).
import type { SceneRuntime } from '../sceneRuntime'
import { cssZoomOf } from './cssZoom'
import { arcPoint, handleTip, type HandleSpec, type Vec3Tuple } from './handleSpec'

/** Shortest arrow drawn on screen (px): a tiny value still gets a grip you can take. */
const MIN_ARROW_PX = 36

export const vec = (v: Vec3Tuple) => ({ x: v[0], y: v[1], z: v[2] })

export interface Placement {
  ax: number; ay: number; tx: number; ty: number
  /** Angular: the arc on screen (an SVG points list), from 0 degrees to the value. */
  arc?: string
  /** Angular: the screen direction the arc runs at its tip (for the arrow head). */
  hx?: number; hy?: number
}

/** An angular handle on screen: the arc from 0 to the value, its tip and the way it runs there. */
function placeArc(runtime: Pick<SceneRuntime, 'projectToCanvas'>, spec: HandleSpec, value: number, zoom: number): Placement | null {
  const project = (v: ReturnType<typeof vec>) => local(runtime.projectToCanvas(v), zoom)
  const steps = Math.max(8, Math.ceil(Math.abs(value) / 5))
  const pts: string[] = []
  for (let i = 0; i <= steps; i += 1) {
    const p = project(vec(arcPoint(spec, (value * i) / steps)))
    if (p === null) return null
    pts.push(`${tenth(p.x)},${tenth(p.y)}`)
  }
  const a = project(vec(arcPoint(spec, 0)))
  const t = project(vec(arcPoint(spec, value)))
  const back = project(vec(arcPoint(spec, value - (value < 0 ? -2 : 2))))
  if (a === null || t === null || back === null) return null
  return { ax: a.x, ay: a.y, tx: t.x, ty: t.y, arc: pts.join(' '), hx: t.x - back.x, hy: t.y - back.y }
}

/** A projected point in the overlay's own CSS pixels (the shell may be zoomed; cssZoom.ts). */
function local(p: { x: number; y: number } | null, zoom: number): { x: number; y: number } | null {
  return p === null || zoom === 1 ? p : { x: p.x / zoom, y: p.y / zoom }
}

/** Where a handle's anchor, grip and (angular) arc sit, in the CSS pixels of `overlay` (the element
 *  the handles are laid out in; null = unzoomed). */
export function place(runtime: Pick<SceneRuntime, 'projectToCanvas'>, spec: HandleSpec, value: number, overlay: Element | null): Placement | null {
  const zoom = cssZoomOf(overlay)
  if (spec.kind === 'angular') return placeArc(runtime, spec, value, zoom)
  const a = local(runtime.projectToCanvas(vec(spec.anchor)), zoom)
  const t = local(runtime.projectToCanvas(vec(handleTip(spec, value))), zoom)
  if (a === null || t === null) return null
  let tx = t.x
  let ty = t.y
  const len = Math.hypot(tx - a.x, ty - a.y)
  if (len < MIN_ARROW_PX) {
    // too short to grab: draw it MIN_ARROW_PX long along the handle's screen direction
    // (the side the value is on: a negative signed distance points the other way)
    const unit = local(runtime.projectToCanvas(vec(handleTip(spec, (value < 0 ? -1 : 1) * Math.max(1, Math.abs(value))))), zoom)
    const dx = unit === null ? 0 : unit.x - a.x
    const dy = unit === null ? -1 : unit.y - a.y
    const d = Math.hypot(dx, dy) || 1
    tx = a.x + (dx / d) * MIN_ARROW_PX
    ty = a.y + (dy / d) * MIN_ARROW_PX
  }
  return { ax: a.x, ay: a.y, tx, ty }
}

export /** A screen coordinate to a tenth of a pixel (SVG points and the per-frame key). */
function tenth(v: number): number {
  return Math.round(v * 10) / 10
}
