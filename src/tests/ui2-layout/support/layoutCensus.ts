// M9 (beta plan): the layout census. In the real app in Chromium, at every target window size,
// every surface listed by a workspace entry is measured for the two things an operator sees as
// broken layout:
//   clip     text cut off by a box that hides its overflow. An ellipsis is allowed only when the
//            full text is in the element's tooltip (data-tooltip, aria-label or title).
//   overlap  two separate pieces of text or controls drawn on top of each other.
// Text or controls scrolled out of a scrolling panel are not clipped: the panel scrolls.
// A surface that measured nothing fails: a census that saw nothing proves nothing.
import type { Page } from 'playwright'

export interface CensusSize { readonly width: number; readonly height: number; readonly scale: string; readonly name: string }

export interface CensusSurface {
  /** Workspace and surface, as a finding names it ("Control, the Run page"). */
  readonly name: string
  /** Opens the surface from the booted app (the fixture plate open, dark). */
  readonly open: (page: Page) => Promise<void>
  /** Puts the app back for the next surface. */
  readonly close?: (page: Page) => Promise<void>
  /** CSS selector of the region measured; the whole New UI shell when absent. */
  readonly within?: string
}

export interface CensusResult { readonly measured: number; readonly findings: readonly string[] }

/** Runs in the page: measure `within` (or the shell) and name each clip and overlap. */
export function measureLayoutInPage(within: string | null): CensusResult {
  const root = (within ? document.querySelector(within) : null) ?? document.querySelector('.ui2-shell') ?? document.body
  const SLACK = 1
  type Box = { left: number; top: number; right: number; bottom: number }
  const boxOf = (r: DOMRect | Box): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
  const meet = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) })
  const empty = (b: Box) => b.right - b.left <= SLACK || b.bottom - b.top <= SLACK
  const view: Box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }

  const shown = (el: Element): boolean => {
    if (el.getClientRects().length === 0) return false
    for (let e: Element | null = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false
      // Visually hidden text for screen readers (the sr-only pattern: a 1 px box clipped to nothing)
      // is meant to be cut; it draws nothing, so it is never a clip finding.
      if (cs.position === 'absolute' && (cs.clipPath === 'inset(50%)' || cs.clip === 'rect(0px, 0px, 0px, 0px)')) return false
      if (e.getAttribute('aria-hidden') === 'true' && e.closest('svg') === null && e.matches('.kit-sr-only, [hidden]')) return false
    }
    return true
  }
  const hides = (cs: CSSStyleDeclaration, axis: 'x' | 'y') => {
    const v = axis === 'x' ? cs.overflowX : cs.overflowY
    return v === 'hidden' || v === 'clip'
  }
  const scrolls = (cs: CSSStyleDeclaration, axis: 'x' | 'y') => {
    const v = axis === 'x' ? cs.overflowX : cs.overflowY
    return v === 'auto' || v === 'scroll'
  }
  /** The part of the window an element can be seen in: every hiding or scrolling ancestor's box. */
  const visibleBox = (el: Element): Box => {
    let box = view
    for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (cs.position === 'fixed') break
      // display: contents draws no box of its own, so its overflow hides nothing
      if (cs.display === 'contents') continue
      const r = e.getBoundingClientRect()
      if (hides(cs, 'x') || scrolls(cs, 'x')) box = meet(box, { left: r.left, top: box.top, right: r.right, bottom: box.bottom })
      if (hides(cs, 'y') || scrolls(cs, 'y')) box = meet(box, { left: box.left, top: r.top, right: box.right, bottom: r.bottom })
    }
    return box
  }
  /** The nearest ancestor that cuts the element off on an axis, with its box: one that hides, or a
   *  scroller the element cannot be scrolled whole into (the Architect, M9). */
  const hidingBox = (el: Element): { el: Element; box: Box; x: boolean; y: boolean } | null => {
    for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (cs.position === 'fixed') return null
      if (cs.display === 'contents') continue
      const x = hides(cs, 'x'), y = hides(cs, 'y')
      // a box that hides one axis and scrolls the other cuts only on the axis it hides
      if (x || y) return { el: e, box: boxOf(e.getBoundingClientRect()), x, y }
      // A row scrolled out of sight is not cut off ONLY when its scroller really scrolls (there is
      // more to scroll to) and the row fits whole in the scroller's box once scrolled to. A box that
      // only says auto, or a row taller (or wider) than the box, still cuts it.
      const sx = scrolls(cs, 'x'), sy = scrolls(cs, 'y')
      if (sx || sy) {
        const box = boxOf(e.getBoundingClientRect())
        const really = (sx && e.scrollWidth > e.clientWidth + SLACK) || (sy && e.scrollHeight > e.clientHeight + SLACK)
        // the scroller's inside (no border or scroll bar) in window pixels, so a scaled app compares alike
        const k = (e as HTMLElement).offsetHeight > 0 ? (box.bottom - box.top) / (e as HTMLElement).offsetHeight : 1
        const row = el.getBoundingClientRect()
        const fits = row.width <= e.clientWidth * k + SLACK && row.height <= e.clientHeight * k + SLACK
        if (really && fits) return null
        return { el: e, box, x: sx, y: sy }
      }
    }
    return null
  }
  const ownText = (el: Element) => [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '') as Text[]
  const textBox = (nodes: Text[]): Box | null => {
    let out: Box | null = null
    for (const n of nodes) {
      const range = document.createRange(); range.selectNodeContents(n)
      for (const r of range.getClientRects()) {
        if (r.width === 0 || r.height === 0) continue
        out = out === null ? boxOf(r) : { left: Math.min(out.left, r.left), top: Math.min(out.top, r.top), right: Math.max(out.right, r.right), bottom: Math.max(out.bottom, r.bottom) }
      }
    }
    return out
  }
  /** The hover text an operator gets on this element: data-tooltip (the one tooltip), title or aria-label, set at rest or
   *  as the pointer comes in (a row name sets its full text only while it is cut short). */
  const tipAt = (el: Element): string => {
    el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
    // A DOM-built row (the Control console) sets its tip on a native pointerenter, which does not
    // bubble and is not synthesised from pointerover outside React: send it too, as the pointer does.
    el.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false }))
    let found = ''
    for (let e: Element | null = el; e && e !== root.parentElement; e = e.parentElement) {
      // the Architect (#571): data-tooltip, title or aria-label; a cut text passes only on its full words
      const t = e.getAttribute('data-tooltip') ?? e.getAttribute('title') ?? e.getAttribute('aria-label')
      if (t) { found = t; break }
    }
    el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }))
    return found
  }
  /** Its own hover, or, for text squeezed too small to point at, the hover of a sibling on its line
   *  (a row's name names its squeezed meta). */
  const tipOf = (el: Element, hoverable: boolean): string => {
    if (hoverable) return tipAt(el)
    return [...(el.parentElement?.children ?? [])].filter(s => s !== el && (s as HTMLElement).clientWidth >= 8).map(tipAt).join(' ')
  }
  const name = (el: Element): string => {
    const tid = el.closest('[data-testid]')?.getAttribute('data-testid')
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : ''
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${tid ? ` [${tid}]` : ''}${text ? ` "${text}"` : ''}`
  }

  const findings: string[] = []
  type Atom = { el: Element; box: Box; kind: 'text' | 'control' }
  const atoms: Atom[] = []
  const CONTROL = 'button, input, select, textarea, [role="button"], [role="radio"], [role="switch"], [role="tab"], [role="checkbox"], [role="slider"]'

  /** Inside a 3D object (the view cube's faces cross in 2D by design) or a dev-build-only bar. */
  const outOfScope = (el: Element): boolean => {
    if (el.closest('svg, canvas, .kit-tip, [role="tooltip"], [data-testid="ui2-devbar"]')) return true
    for (let e: Element | null = el; e && e !== root; e = e.parentElement) {
      if (getComputedStyle(e).transformStyle === 'preserve-3d') return true
    }
    return false
  }
  /** A shape cut out of its box (the jog wedges): its box is not what you see, so it is not compared. */
  const shaped = (el: Element): boolean => {
    for (let e: Element | null = el; e && e !== root; e = e.parentElement) if (getComputedStyle(e).clipPath !== 'none') return true
    return false
  }
  /** A drawn adornment of a sibling control (the search box's "/" key): not hit-testable, placed over it on purpose. */
  const adornmentOf = (a: Element, b: Element): boolean => {
    const cs = getComputedStyle(a)
    return cs.pointerEvents === 'none' && (cs.position === 'absolute' || cs.position === 'fixed') && a.parentElement !== null && a.parentElement.contains(b)
  }

  for (const el of root.querySelectorAll('*')) {
    if (outOfScope(el)) continue
    if (!shown(el)) continue
    const visible = visibleBox(el)
    const isControl = el.matches(CONTROL)
    const text = ownText(el)
    const cs = getComputedStyle(el)
    // A scrollable text pane (for example a program preview) displays a bounded
    // viewport onto its contents. Its off-screen lines are not overlapping siblings.
    const selfScrolls = (scrolls(cs, 'x') && el.scrollWidth > el.clientWidth + SLACK)
      || (scrolls(cs, 'y') && el.scrollHeight > el.clientHeight + SLACK)
    const selfBox = boxOf(el.getBoundingClientRect())
    const paneFits = selfBox.left >= visible.left - SLACK && selfBox.right <= visible.right + SLACK
      && selfBox.top >= visible.top - SLACK && selfBox.bottom <= visible.bottom + SLACK
    if (text.length > 0 && selfScrolls && paneFits) {
      const seen = meet(selfBox, visible)
      if (!empty(seen)) atoms.push({ el, box: seen, kind: 'text' })
      continue
    }
    if (text.length > 0) {
      const tb = textBox(text)
      if (tb !== null) {
        // clip: the element's own text runs past a box that hides its overflow
        const cs = getComputedStyle(el)
        const ellipsis = cs.textOverflow === 'ellipsis'
        const full = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
        const hoverable = el.clientWidth >= 8
        const tipped = tipOf(el, hoverable).replace(/\s+/g, ' ').trim()
        // Across: any text past the edge is cut. Down: the slack is the font's own glyph overhang, no
        // more (the Architect, #579; rule 7). A line's glyph box (its content area) is taller than a tight
        // line-height and is centred on the line, so it pokes out (glyph - line) / 2 on each side with no
        // ink lost. Measured, DM Sans in Chromium: the glyph box is 1.333 em (12 px text: 16.0 px at 1920,
        // 24.0 px at 3840 at scale 1.5), so at line-height 1 it overhangs 0.167 em a side, 16.7 % of the
        // line. The census measures it on each element (its first line's glyph box against its
        // line-height, in window pixels under the app's scale): line-height normal overhangs nothing.
        const elBox = boxOf(el.getBoundingClientRect())
        // The app's scale as CSS zoom (offsetHeight rounds 14.4 px to 14, which overstates it 3 %).
        const scale = (Reflect.get(el, 'currentCSSZoom') as number | undefined) || 1
        const firstLine = (() => { const range = document.createRange(); range.selectNodeContents(text[0]); return range.getClientRects()[0] })()
        const lineBox = (parseFloat(cs.lineHeight) || 0) * scale
        const overhang = firstLine && lineBox > 0 ? Math.max(0, (firstLine.height - lineBox) / 2) : 0
        const downSlack = overhang + SLACK
        const selfCut = (hides(cs, 'x') && el.scrollWidth > el.clientWidth + SLACK)
          || (hides(cs, 'y') && (tb.bottom > elBox.bottom + downSlack || tb.top < elBox.top - downSlack))
        const hider = hidingBox(el)
        // what is left of the text after the element's own box has cut it, for the ancestor test
        const kept = { left: hides(cs, 'x') ? Math.max(tb.left, elBox.left) : tb.left, right: hides(cs, 'x') ? Math.min(tb.right, elBox.right) : tb.right, top: hides(cs, 'y') ? Math.max(tb.top, elBox.top) : tb.top, bottom: hides(cs, 'y') ? Math.min(tb.bottom, elBox.bottom) : tb.bottom }
        const parentCut = hider !== null && ((hider.x && (kept.left < hider.box.left - SLACK || kept.right > hider.box.right + SLACK)) || (hider.y && (kept.top < hider.box.top - downSlack || kept.bottom > hider.box.bottom + downSlack)))
        if (selfCut || parentCut) {
          const explained = ellipsis && selfCut && !parentCut && tipped !== '' && tipped.includes(full)
          if (!explained) findings.push(`clip: ${name(el)}${ellipsis ? ' (ellipsis without the full text in its tooltip)' : ''}`)
        }
        // the element's own hidden overflow hides its own text too
        const own = hides(cs, 'x') || hides(cs, 'y') ? meet(visible, elBox) : visible
        const seen = meet(tb, own)
        if (!empty(seen)) atoms.push({ el, box: seen, kind: 'text' })
      }
    }
    if (isControl && text.length === 0) {
      const seen = meet(boxOf(el.getBoundingClientRect()), visible)
      if (!empty(seen)) atoms.push({ el, box: seen, kind: 'control' })
    }
  }

  // overlap: two atoms, neither inside the other, whose seen boxes cross
  for (let i = 0; i < atoms.length; i++) {
    for (let j = i + 1; j < atoms.length; j++) {
      const a = atoms[i], b = atoms[j]
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue
      if (shaped(a.el) || shaped(b.el)) continue
      if (adornmentOf(a.el, b.el) || adornmentOf(b.el, a.el)) continue
      // text that labels a control (inside the same control, or the control's own label) is one thing
      const ac = a.el.closest(CONTROL), bc = b.el.closest(CONTROL)
      if (ac !== null && (ac === bc || ac === b.el || bc === a.el)) continue
      const lab = (x: Element) => x.closest('label')
      if (lab(a.el) !== null && lab(a.el) === lab(b.el)) continue
      if (!empty(meet(a.box, b.box))) findings.push(`overlap: ${name(a.el)} × ${name(b.el)}`)
    }
  }
  return { measured: atoms.length, findings: [...new Set(findings)] }
}

/** Measure a surface that is already open. */
export async function measureLayout(page: Page, surface: CensusSurface): Promise<CensusResult> {
  return page.evaluate(measureLayoutInPage, surface.within ?? null)
}
