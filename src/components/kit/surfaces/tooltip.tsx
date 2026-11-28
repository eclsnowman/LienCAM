// WO-3279: the kit Tooltip. It replaces title=: it opens after a delay on hover (at once on
// keyboard focus), shows the text and the shortcut, closes on leave, blur, press and Escape, and
// sits below its control (above when there is no room), never over it, and stays inside the
// viewport. It renders into the New UI root (a portal), outside any transformed ancestor such as
// a Window, and is placed from its own measured box, so it lands right whatever contains it.
// A tooltip stops only an Escape it uses: with no text, or none showing, the key passes through
// to the one dialog stack (a focused dialog button must close its dialog on the first Escape).
// M3-B4: a tooltip follows its control. It never opens on a control that has no box (hidden row
// actions, a control that left the page), and it closes as soon as its control loses its box,
// moves, or loses the pointer, even when no leave event arrives, so it can never be left behind
// (at the window's corner, or beside a row the pointer has left). useTooltipDelegate gives every button
// and tab without a tooltip of its own the same tooltip from its name, and every data-tooltip its
// text, from one handler set on the New UI root.
import {
  cloneElement, useEffect, useId, useLayoutEffect, useRef, useState,
  type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import type { TooltipProps } from '../types'
import { anchored, rootTipTarget } from './tooltipTargets'

/** Hover delay before a tooltip opens: 1 s, the ONE hover-delay number (people move more slowly
 *  than computers). Anything else that reveals on hover imports this; never a second number. */
export const TOOLTIP_DELAY_MS = 1000
const GAP = 6
/** Space kept between a tooltip and the viewport edge. */
const EDGE = 4

/** The control's box in viewport coordinates, and where its tooltip renders. */
interface Shown { readonly el: HTMLElement; readonly box: { readonly left: number; readonly top: number; readonly bottom: number }; readonly host: HTMLElement }

type Handler = ((e: never) => void) | undefined

/** The tooltip itself, opened on a given control: shared by the per-control hook and the root
 *  delegate. */
function useTipCore(text: string, shortcut?: string, testId?: string) {
  const id = useId()
  const [shown, setShown] = useState<Shown | null>(null)
  /** The control the pointer is over, until the delay has run out. */
  const [hover, setHover] = useState<HTMLElement | null>(null)
  const active = text !== ''

  const tipRef = useRef<HTMLSpanElement>(null)

  const place = (el: HTMLElement) => {
    // a tooltip never sits over an open menu (a hover, or the focus bouncing back to the row the
    // menu opened from): only the menu's own controls may show one
    const menu = el.ownerDocument.querySelector('[role="menu"]')
    if (!anchored(el) || (menu && !menu.contains(el))) { setShown(null); return }
    const r = el.getBoundingClientRect()
    setShown({ el, box: { left: r.left, top: r.top, bottom: r.bottom }, host: el.closest<HTMLElement>('[data-ui2]') ?? document.body })
  }
  // Placed from the tooltip's own measured box, before paint: the offset of its containing block
  // is read with the tooltip at 0,0, so a transformed ancestor cannot shift it, and the
  // viewport edges flip it above or slide it left.
  useLayoutEffect(() => {
    const tipEl = tipRef.current
    if (!tipEl || !shown) return
    tipEl.style.setProperty('--kit-x', '0px')
    tipEl.style.setProperty('--kit-y', '0px')
    const origin = tipEl.getBoundingClientRect()
    const w = origin.width
    const h = origin.height
    const below = shown.box.bottom + GAP + h <= window.innerHeight - EDGE
    const top = below ? shown.box.bottom + GAP : Math.max(EDGE, shown.box.top - GAP - h)
    const left = Math.max(EDGE, Math.min(shown.box.left, window.innerWidth - w - EDGE))
    // WO-3385: the offsets are in window pixels; under the interface scale's zoom (1.5 on a 4K
    // screen at Auto) the tooltip's own pixels are drawn larger, so the offset is read in its pixels
    // (the browser's own effective zoom on it), or it lands 1.5 times too far.
    const zoom = (Reflect.get(tipEl, 'currentCSSZoom') as number | undefined) || 1
    tipEl.style.setProperty('--kit-x', `${(left - origin.left) / zoom}px`)
    tipEl.style.setProperty('--kit-y', `${(top - origin.top) / zoom}px`)
    tipEl.dataset.placement = below ? 'below' : 'above'
    tipEl.dataset.ready = 'true'
  }, [shown])
  useEffect(() => {
    if (!hover) return undefined
    const timer = setTimeout(() => { setHover(null); place(hover) }, TOOLTIP_DELAY_MS)
    return () => clearTimeout(timer)
  }, [hover])
  const close = () => { setHover(null); setShown(null) }
  // A leave or blur can be lost (the control hid or moved under a still pointer, or the page was
  // busy): while a tooltip is pending or showing, it closes the frame its control loses its box,
  // moves (a scrolled list, a dragged window), or, once the pointer has been on it, has neither
  // the pointer nor the focus any more.
  const watched = shown?.el ?? hover
  const at = shown?.box
  useEffect(() => {
    if (!watched) return undefined
    let frame = 0
    let pointed = false
    const check = () => {
      const r = at === undefined ? undefined : watched.getBoundingClientRect()
      const moved = r !== undefined && at !== undefined && (Math.abs(r.left - at.left) > 1 || Math.abs(r.top - at.top) > 1)
      const hovered = watched.matches(':hover')
      pointed ||= hovered
      const left = pointed && !hovered && !watched.matches(':focus-within')
      if (anchored(watched) && !moved && !left) frame = requestAnimationFrame(check)
      else { setHover(null); setShown(null) }
    }
    frame = requestAnimationFrame(check)
    return () => cancelAnimationFrame(frame)
  }, [watched, at])

  const tip: ReactNode = shown && active && createPortal(
    <span ref={tipRef} id={id} role="tooltip" className="kit-tooltip" data-kit="Tooltip" data-testid={testId} data-ui78-sanctioned="">
      <span>{text}</span>
      {shortcut && <kbd className="kit-tooltip-key">{shortcut}</kbd>}
    </span>,
    shown.host,
  )
  return { id, shown, pending: hover !== null, active, setHover, place, close, tip }
}

/** The handlers a control needs to carry a tooltip, and the tooltip itself (null while it is not
 *  showing). A part that already renders its own control spreads `props` on it and renders `tip`
 *  next to it, so the control is the same element whether or not it has a tooltip text.
 *  Empty text = no tooltip: nothing shows and no key is stopped. */
export function useTooltip(text: string, shortcut?: string, testId?: string) {
  const { id, shown, active, setHover, place, close, tip } = useTipCore(text, shortcut, testId)
  const props = {
    'aria-describedby': shown ? id : undefined,
    // the root delegate leaves a control that carries its own tooltip alone
    'data-kit-tipped': active ? '' : undefined,
    // The delegate ignores kit-owned triggers; inspection can still read
    // their full hint without opening a second tooltip or waiting for hover.
    'data-tooltip': active ? text : undefined,
    onMouseEnter: (e: MouseEvent<HTMLElement>) => { if (active) setHover(e.currentTarget) },
    onMouseLeave: () => close(),
    onMouseDown: (e: MouseEvent<HTMLElement>) => { e.currentTarget.dataset.kitPressed = '1'; close() },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      setHover(null)
      if (e.currentTarget.dataset.kitPressed) delete e.currentTarget.dataset.kitPressed
      else if (active) place(e.currentTarget)
    },
    onBlur: (e: FocusEvent<HTMLElement>) => { delete e.currentTarget.dataset.kitPressed; close() },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === 'Escape' && active && shown) { e.stopPropagation(); close() }
    },
  }
  return { props, tip }
}

/** One tooltip for every button and tab without its own, and every data-tooltip, under the element the props go on
 *  (the New UI root):
 *  hover opens it after the delay, keyboard focus at once, and leave, press, blur and Escape close
 *  it, like a kit Tooltip. React handlers on the root, so it adds no document listener. */
export function useTooltipDelegate() {
  const [name, setName] = useState('')
  const [key, setKey] = useState<string | undefined>(undefined)
  const { shown, pending, active, setHover, place, close, tip } = useTipCore(name, key, 'kit-auto-tooltip')
  const on = useRef<HTMLElement | null>(null)
  const pressed = useRef(false)
  // a control pressed (a click or a right-click that opens its menu) keeps its tooltip closed until
  // the pointer leaves it, so a tip never sits over the menu the press opened
  const pressedOn = useRef<HTMLElement | null>(null)
  const props = {
    onMouseOver: (e: MouseEvent<HTMLElement>) => {
      const hit = rootTipTarget(e.target)
      if (hit && hit.el === pressedOn.current) return
      // still on the same control; one whose tooltip closed on its own may open again
      if (hit?.el === on.current && (pending || shown !== null)) return
      on.current = hit?.el ?? null
      close()
      if (hit) { setName(hit.name); setKey(hit.shortcut); setHover(hit.el) }
    },
    onMouseOut: (e: MouseEvent<HTMLElement>) => {
      const held = pressedOn.current
      if (held && !(e.relatedTarget instanceof Node && held.contains(e.relatedTarget))) pressedOn.current = null
      const cur = on.current
      if (!cur || (e.relatedTarget instanceof Node && cur.contains(e.relatedTarget))) return
      on.current = null
      close()
    },
    onMouseDown: (e: MouseEvent<HTMLElement>) => { pressed.current = true; pressedOn.current = rootTipTarget(e.target)?.el ?? null; close() },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      const hit = rootTipTarget(e.target)
      // a press focuses its control: only keyboard focus opens the tooltip at once
      if (pressed.current) { pressed.current = false; return }
      if (hit) { on.current = hit.el; setName(hit.name); setKey(hit.shortcut); place(hit.el) }
    },
    onBlur: () => { pressed.current = false; if (shown) close() },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      pressed.current = false
      if (e.key === 'Escape' && active && shown) { e.stopPropagation(); close() }
    },
  }
  return { props, tip }
}

export function Tooltip(p: TooltipProps) {
  const { props, tip } = useTooltip(p.text, p.shortcut, p.testId)
  const child = p.children as ReactElement<Record<string, unknown>>
  const own = child.props as Record<string, Handler>
  // its text rides on the control as data-tooltip too, as useTooltip's own props carry it, so an
  // inspection (the layout census) reads the full hint a cut label is explained by
  const merged: Record<string, unknown> = { 'aria-describedby': props['aria-describedby'] ?? child.props['aria-describedby'], 'data-kit-tipped': props['data-kit-tipped'], 'data-tooltip': props['data-tooltip'] ?? child.props['data-tooltip'] }
  for (const name of ['onMouseEnter', 'onMouseLeave', 'onMouseDown', 'onFocus', 'onBlur', 'onKeyDown'] as const) {
    const ours = props[name] as (e: never) => void
    merged[name] = (e: never) => { own[name]?.(e); ours(e) }
  }
  return (
    <>
      {cloneElement(child, merged)}
      {tip}
    </>
  )
}
