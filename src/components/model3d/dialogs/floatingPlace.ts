// 11-05 (3840 off-screen cards): where a floating tool card goes, in the card's own CSS pixels. The
// New UI zooms its shell (1.5 on a 3840 screen) and a fixed box inside it is laid out in the shell's
// CSS pixels, while the window and the pointer report screen pixels: both are divided by the one
// zoom the card is drawn at (cssZoomOf). Sizes come from the measured viewport and the measured
// card, never a fixed screen size.
import { cssZoomOf } from '../inview/cssZoom'

export interface FloatingBox {
  readonly zoom: number
  /** The card's size, CSS px. */
  readonly width: number
  readonly height: number
  /** The viewport, CSS px. */
  readonly viewW: number
  readonly viewH: number
}

/** The card and the viewport in the card's CSS pixels; null before the card is mounted. */
export function floatingBox(el: Element | null | undefined): FloatingBox | null {
  if (el == null) return null
  const zoom = cssZoomOf(el)
  const r = el.getBoundingClientRect()
  return { zoom, width: r.width / zoom, height: r.height / zoom, viewW: window.innerWidth / zoom, viewH: window.innerHeight / zoom }
}

/** A dragged card's place: the pointer (screen px) less the grab offset (screen px), in CSS px,
 *  kept `margin` inside the viewport. */
export function draggedPlace(box: FloatingBox, clientX: number, clientY: number, offsetX: number, offsetY: number, margin = 8): { x: number; y: number } {
  return {
    x: Math.max(margin, Math.min(box.viewW - box.width - margin, (clientX - offsetX) / box.zoom)),
    y: Math.max(margin, Math.min(box.viewH - box.height - margin, (clientY - offsetY) / box.zoom)),
  }
}

/** A card's place kept inside the viewport (after a resize, or on open when it was set before the
 *  card could be measured). */
export function keptInside(box: FloatingBox, at: { x: number; y: number }, margin = 8): { x: number; y: number } {
  return {
    x: Math.max(margin, Math.min(box.viewW - box.width - margin, at.x)),
    y: Math.max(margin, Math.min(box.viewH - box.height - margin, at.y)),
  }
}
