// 11-19 (owner at the machine, 1680x979: "That's hanging off the right side. That's a failure that
// needs fixing."): the ONE placement rule for a popup dropped from something on screen (a card from
// an app-bar pill, a "more" list from a bar). Its CSS puts it next to its anchor; this keeps the whole
// box inside the window at every size: flip to the anchor's other edge first, then clamp. No popup
// carries a one-off offset of its own.
import { useLayoutEffect, type RefObject } from 'react'

/** Pixels kept free between a popup and the window edge. */
export const WINDOW_EDGE = 8

export interface Box { left: number; top: number; width: number; height: number }
export interface Edges { left: number; top: number; right: number; bottom: number }

/** Where a popup drawn at `box` must move so it stays inside a `win`-sized window. When it runs off
 *  the right (or left) side and an anchor is known, it first flips to line up with the anchor's other
 *  edge; when it runs off the bottom and fits above the anchor, it flips above. Whatever still sticks
 *  out is clamped. A popup wider or taller than the window keeps its left/top edge on screen. */
export function fitInWindow(box: Box, win: { width: number; height: number }, anchor?: Edges, edge = WINDOW_EDGE): { left: number; top: number } {
  let { left, top } = box
  const maxLeft = win.width - edge - box.width
  const maxTop = win.height - edge - box.height
  if (anchor && left > maxLeft) left = anchor.right - box.width
  else if (anchor && left < edge) left = anchor.left
  if (anchor && top > maxTop && anchor.top - box.height - (box.top - anchor.bottom) >= edge) top = anchor.top - box.height - (box.top - anchor.bottom)
  left = Math.max(edge, Math.min(left, maxLeft))
  top = Math.max(edge, Math.min(top, maxTop))
  return { left, top }
}

/** Keeps the popup at `ref` inside the window: measured before paint, moved with a translate (so its
 *  own CSS placement stays the starting point), and placed again whenever its anchor or the window
 *  moves or resizes. `anchor`
 *  is the element it drops from (its offset parent when not given). `shown` re-runs it on open. */
export function useStayInWindow(ref: RefObject<HTMLElement | null>, shown: unknown, anchor?: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const place = () => {
      el.style.translate = ''
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) return
      const from = (anchor?.current ?? el.offsetParent) as HTMLElement | null
      const a = from?.getBoundingClientRect()
      const at = fitInWindow(
        { left: r.left, top: r.top, width: r.width, height: r.height },
        { width: document.documentElement.clientWidth || window.innerWidth, height: document.documentElement.clientHeight || window.innerHeight },
        a ? { left: a.left, top: a.top, right: a.right, bottom: a.bottom } : undefined,
      )
      // under the interface scale's zoom the popup's own pixels are drawn larger (WO-3385)
      const zoom = (Reflect.get(el, 'currentCSSZoom') as number | undefined) || 1
      const dx = (at.left - r.left) / zoom
      const dy = (at.top - r.top) / zoom
      if (dx !== 0 || dy !== 0) el.style.translate = `${dx}px ${dy}px`
    }
    place()
    // the anchor can move without the window resizing (the app bar re-flows when a pill's name or a
    // tab changes): follow it frame by frame while the popup is up, as the kit tooltip does
    let frame = 0
    let seen = ''
    const watch = () => {
      const from = (anchor?.current ?? el.offsetParent) as HTMLElement | null
      const a = from?.getBoundingClientRect()
      const key = a ? `${a.left},${a.top},${a.width},${a.height},${window.innerWidth},${window.innerHeight}` : ''
      if (key !== seen) { seen = key; place() }
      frame = requestAnimationFrame(watch)
    }
    frame = requestAnimationFrame(watch)
    return () => { cancelAnimationFrame(frame); el.style.translate = '' }
  }, [ref, anchor, shown])
}
