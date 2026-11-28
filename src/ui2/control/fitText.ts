// WO-3298: readouts that always show every digit. The DRO cells size their type from their row
// (control.css); on a host whose faces set wider than ours, or a value longer than the layout
// planned for, the type steps down from the measured text until the value fits its cell. Nothing
// is cut, and nothing changes where the value already fits.
//
// Owner 2026-11-17 at the machine: "the dro cannot absolutely cannot be wrong ... I don't care if
// the CPU is pegged at 100%". A CPU profile of the Control screen during a 50 mm move put 58.7% of
// all main-thread time in this file: the DRO remounts its input on every new value, and each
// mount ran a full measure loop (a new canvas, up to 16 getComputedStyle + fontSize writes, up to
// 8 forced-layout scrollWidth reads) synchronously inside a MutationObserver. Fitting is now:
//   - deferred to ONE animation-frame pass per frame (the value is never delayed - only its type
//     size is settled a frame later),
//   - remembered per cell shape: a DRO whose width and value length did not change reuses the
//     size it fitted last time without measuring,
//   - measured with one shared canvas and one getComputedStyle read, the size solved in one step
//     (text width is proportional to font size) with a single checked correction.
import { useLayoutEffect, type RefObject } from 'react'

/** The cells that must show their whole value. */
export const FIT_TEXT_SELECTOR = 'input.control-dro-work, input.control-dro-machine, .control-offsets-row input'
/** Below this the readout is no longer a readout; the layout keeps cells wide enough above it. */
const MIN_FONT_PX = 7
/** A DRO reserves room for this readout so the type does not jump as digits come and go. */
const DRO_RESERVE = '-123.456'

let sharedCtx: CanvasRenderingContext2D | null | undefined
function measureCtx(): CanvasRenderingContext2D | null {
  if (sharedCtx === undefined) sharedCtx = document.createElement('canvas').getContext('2d')
  return sharedCtx
}

/** Fitted DRO sizes by cell shape (class, width, stylesheet size, value key). */
const droSizes = new Map<string, number>()

/** Shrink one input's type until its value fits; restore the stylesheet's size first, so a cell
 *  grows back when the value gets shorter or the cell wider. */
export function fitInputText(el: HTMLInputElement): void {
  const width = el.clientWidth
  if (width === 0) return // not laid out (a hidden tab): fitted when it shows
  const dro = el.matches('.control-dro-work, .control-dro-machine')
  if (dro) {
    // Up to the reserve's length the reserve decides the size (tabular digits), so the key is the
    // length; a longer value is keyed by itself.
    const valueKey = el.value.length <= DRO_RESERVE.length ? `#${el.value.length}` : el.value
    const key = `${el.className}|${width}|${valueKey}`
    const known = droSizes.get(key)
    if (known !== undefined) {
      const want = known > 0 ? `${known}px` : ''
      if (el.style.fontSize !== want) el.style.fontSize = want
      return
    }
    el.style.fontSize = ''
    const style = getComputedStyle(el)
    const base = Number(style.fontSize.replace('px', ''))
    let size = base
    const ctx = measureCtx()
    const room = width - Number(style.paddingLeft.replace('px', '')) - Number(style.paddingRight.replace('px', '')) - 4.25
    if (ctx && room > 0 && base > 0) {
      const spacing = Number(style.letterSpacing.replace('px', '')) || 0
      const neededAt = (px: number) => {
        ctx.font = `${style.fontWeight} ${px}px ${style.fontFamily}`
        const w = (text: string) => ctx.measureText(text).width + spacing * text.length
        return Math.max(w(el.value), w(DRO_RESERVE) - spacing * DRO_RESERVE.length + Math.max(.08 * px, spacing * 8))
      }
      let needed = neededAt(size)
      if (needed > room) {
        size = Math.max(MIN_FONT_PX, Math.floor(size * room / needed * 20) / 20)
        // one checked correction for hinting/rounding
        needed = neededAt(size)
        if (needed > room && size > MIN_FONT_PX) size = Math.max(MIN_FONT_PX, Math.floor(size * room / needed * 20) / 20 - .05)
        el.style.fontSize = `${size}px`
      }
    }
    if (el.scrollWidth > el.clientWidth && size > MIN_FONT_PX) {
      size = Math.max(MIN_FONT_PX, Math.floor(size * (el.clientWidth / el.scrollWidth) * 20 - 1) / 20)
      el.style.fontSize = `${size}px`
    }
    droSizes.set(key, size === base ? 0 : size)
    return
  }
  // Offsets rows: rare (typed or on offset change). Fit their actual value; a one-pixel
  // difference is zoom/border rounding, not clipped text.
  el.style.fontSize = ''
  let size = Number(getComputedStyle(el).fontSize.replace('px', ''))
  for (let i = 0; i < 8 && el.scrollWidth > el.clientWidth + 1 && size > MIN_FONT_PX; i++) {
    size = Math.max(MIN_FONT_PX, Math.floor(size * (el.clientWidth / el.scrollWidth) * 20 - 1) / 20)
    el.style.fontSize = `${size}px`
  }
}

/** Keep every readout under `root` fitted: on mount, when its value length changes,
 *  and when the view changes size. All requests
 *  in a frame are fitted together in one pass on the next animation frame. */
export function useFitText(root: RefObject<HTMLElement | null>, selector = FIT_TEXT_SELECTOR): void {
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const pending = new Set<HTMLInputElement>()
    let frame = 0
    const flush = () => {
      frame = 0
      const cells = [...pending]
      pending.clear()
      for (const input of cells) if (input.isConnected) fitInputText(input)
    }
    const request = (input: HTMLInputElement) => {
      pending.add(input)
      if (frame === 0) frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(flush) : (setTimeout(flush, 0) as unknown as number)
    }
    // each cell is watched too: a cell that was in a hidden tab is fitted when it shows. Only a
    // real width change refits - a font-size write must never re-trigger the fit.
    const widths = new WeakMap<Element, number>()
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
      for (const entry of entries) {
        if (!(entry.target instanceof HTMLInputElement)) continue
        const w = Math.round(entry.contentRect.width)
        if (widths.get(entry.target) === w) continue
        widths.set(entry.target, w)
        request(entry.target)
      }
    })
    const lengths = new WeakMap<HTMLInputElement, number>()
    const take = (input: HTMLInputElement) => { lengths.set(input, input.value.length); request(input); resized?.observe(input) }
    for (const input of el.querySelectorAll<HTMLInputElement>(selector)) take(input)
    const onInput = (e: Event) => {
      const input = e.target
      if (!(input instanceof HTMLInputElement) || !input.matches(selector) || lengths.get(input) === input.value.length) return
      lengths.set(input, input.value.length)
      request(input)
    }
    el.addEventListener('input', onInput)
    el.addEventListener('control-readout-change', onInput)
    const added = new MutationObserver(records => {
      for (const r of records) {
        for (const node of r.removedNodes) {
          if (node instanceof HTMLInputElement) { resized?.unobserve(node); pending.delete(node) }
          else if (node instanceof HTMLElement) for (const input of node.querySelectorAll<HTMLInputElement>(selector)) { resized?.unobserve(input); pending.delete(input) }
        }
        for (const node of r.addedNodes) {
          if (!(node instanceof HTMLElement)) continue
          if (node instanceof HTMLInputElement && node.matches(selector)) take(node)
          else for (const input of node.querySelectorAll<HTMLInputElement>(selector)) take(input)
        }
      }
    })
    added.observe(el, { childList: true, subtree: true })
    return () => {
      el.removeEventListener('input', onInput); el.removeEventListener('control-readout-change', onInput); added.disconnect(); resized?.disconnect()
      if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      pending.clear()
    }
  }, [root, selector])
}
