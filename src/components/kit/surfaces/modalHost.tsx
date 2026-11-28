// P2-11 (the owner 11-21: "we still have the assets bleeding through modals"): a window opened from
// inside a panel (Edit macros from the Control column, say) sat in that panel's stacking context,
// so the 3D view's buttons, view cube and cards painted over its dimmed backdrop. Every modal scrim
// mounts through ModalHost: the outermost one moves up to the New UI shell (the frame that holds
// every screen, with its theme and interface scale) and sits above the whole page; a window opened
// from inside another window stays in place, inside the scrim that already covers the page, so it
// still paints above its parent. Without a shell (unit tests, old screens) it renders in place.
//
// A window keeps the look it had where it was opened: Control re-themes tokens, buttons and type
// for what sits inside its columns and modules. So the moved window is wrapped in box-less
// (display: contents) div copies of the panels it was opened from, with their classes, data
// attributes and inline custom properties but never their ids or test ids. Every class-scoped
// rule and inherited size that reached it there still reaches it (a rule naming a panel's tag
// would not; none of Control's does). Only its stacking changes.
//
// The window is drawn into its own box-less container from its first render, and ModalHost puts
// that container in place from its layout effect - which runs before the effects of the window
// that owns it - so a window's own first-mount code (placing itself, taking focus) already finds
// it on the page, at the shell's scale.
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const InModal = createContext(false)

/** The frame a window moves to: the shell (it carries the interface scale), else the New UI root. */
const HOSTS = ['.ui2-shell', '[data-ui2]']

const KEEP_ATTR = /^data-(?!testid$|ui2$|modal-host)/i
/** Make `el` a box-less copy of `from`: its classes, data attributes and inline style, never its id or test id. */
function copyLook(el: HTMLElement, from: Element | null, mark: string): void {
  for (const a of Array.from(el.attributes)) el.removeAttribute(a.name)
  if (from !== null) {
    for (const a of Array.from(from.attributes)) if (a.name === 'class' || KEEP_ATTR.test(a.name)) el.setAttribute(a.name, a.value)
    el.setAttribute('style', from.getAttribute('style') ?? '')
  }
  // P1-85: a window opened inside a hidden panel stays hidden where it moves to (the New UI keeps a
  // tool's dialog mounted but hidden while its feature card stands in for it).
  el.style.display = from !== null && from.hasAttribute('hidden') ? 'none' : 'contents'
  el.setAttribute(mark, '')
}

/** The one place ModalHost puts a node: into the shell (or a copy of a panel under it), or in place. */
function put(into: Element, node: Element, before: Node | null): void {
  into.insertBefore(node, before)
}

/** Draw a modal scrim above the whole page: see the file note. */
export function ModalHost({ children }: { children: ReactNode }) {
  const nested = useContext(InModal)
  const marker = useRef<HTMLSpanElement>(null)
  const [content] = useState(() => (typeof document === 'undefined' ? null : document.createElement('div')))
  useLayoutEffect(() => {
    if (nested || content === null) return
    const parent = marker.current?.parentElement
    if (parent == null) return
    let clones: HTMLElement[] = []
    let shape = ''
    const read = () => {
      const host = HOSTS.map((h) => parent.closest<HTMLElement>(h)).find((h) => h != null) ?? null
      if (host === null) {
        // no shell: in place, right where it was opened
        copyLook(content, null, 'data-modal-host-content')
        if (content.previousSibling !== marker.current) put(parent, content, marker.current!.nextSibling)
        return
      }
      const chain: Element[] = []
      for (let e: Element | null = parent; e !== null && e !== host; e = e.parentElement) chain.unshift(e)
      const nextShape = String(chain.length)
      if (nextShape !== shape) {
        // a different chain of panels: build the copies again (rare - a panel's look changing only
        // updates the copies in place below, so a focused field inside never moves)
        for (const c of clones) c.remove()
        clones = chain.slice(0, -1).map(() => document.createElement('div'))
        shape = nextShape
        let at: HTMLElement = host
        for (const c of clones) { put(at, c, null); at = c }
        put(at, content, null)
      }
      chain.slice(0, -1).forEach((e, i) => copyLook(clones[i], e, 'data-modal-host-layer'))
      // the container itself stands for the innermost panel
      copyLook(content, chain.at(-1) ?? null, chain.length > 0 ? 'data-modal-host-layer' : 'data-modal-host-content')
      if (content.parentElement === null) put(host, content, null)
    }
    read()
    // a panel's size class or theme can change while the window is open
    const watch = new MutationObserver(read)
    for (let e: HTMLElement | null = parent; e !== null; e = e.parentElement) watch.observe(e, { attributes: true })
    return () => {
      watch.disconnect()
      content.remove()
      clones[0]?.remove()
    }
  }, [nested, content])
  if (nested || content === null) return <>{children}</>
  const inner = <InModal.Provider value>{children}</InModal.Provider>
  return (
    <>
      <span ref={marker} hidden data-modal-host-marker="" />
      {createPortal(inner, content)}
    </>
  )
}
