// M3 (B3): the kit ContextMenu, the one right-click menu of the New UI. A title row names what it is
// about, then entries in bands with a rule between them (icon, label, shortcut), the remove band
// last in the danger colour. It opens at a point and stays inside the window. It joins the one
// dialog stack; Escape, read on the menu's own keys, closes it and nothing under it, and focus goes
// back to what opened it. Arrows, Home and End move between entries; a press outside, a scroll or
// a resize closes it.
// M3 File/Help: a band may carry a caption (a small heading over its first entry), and an entry may
// hold a submenu: it shows a chevron and opens a second card beside it on a press, on hover, or on
// the right arrow (the left arrow or Escape closes only that card). Picking in the submenu closes
// the whole menu.
// Ribbon drop-downs (10-31): an entry may carry a short hover line (`hint`), a lit state (`on`,
// the armed tool) and a pin that puts the tool on the ribbon; a pin press keeps the menu open. A menu
// never scrolls: one taller than the window splits into columns instead.
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../actions/icon'
import { menuGlyph, menuTitleGlyph } from './menuGlyphs'
import { Tooltip, useTooltip } from './tooltip'
import { useModal } from './modal'
import './surfaces.css'

export interface ContextMenuItem {
  readonly id: string
  readonly label: string
  readonly icon?: string
  /** Shown at the right (the key that does the same to the selection). */
  readonly shortcut?: string
  /** Entries with a different band from the one before get a rule above them. */
  readonly band?: string
  readonly danger?: boolean
  /** Replaces the default `kit-ctxmenu-item-<id>` test id. */
  readonly testId?: string
  /** Set when it cannot run now: the entry is dimmed and this says why (rule 11). */
  readonly reason?: string
  /** A small heading drawn over this entry when it starts a band ("Bring in"). */
  readonly caption?: string
  /** The entries of a submenu: the entry opens them beside itself and `run` is not called. */
  readonly submenu?: readonly ContextMenuItem[]
  /** A short hover line saying what it does (depth belongs in Help). */
  readonly hint?: string
  /** Lit: the tool that is armed now. */
  readonly on?: boolean
  /** A pin at the row's end: on, the tool also shows on the ribbon. A press keeps the menu open. */
  readonly pin?: ContextMenuPin
  run(): void
}

export interface ContextMenuPin {
  readonly pinned: boolean
  /** The pin's tooltip and accessible name ("Pin to ribbon" / "Unpin from ribbon"). */
  readonly label: string
  toggle(): void
}

export interface ContextMenuProps {
  /** The title row and the menu's accessible name ("Vise 1 · on the table"). */
  readonly title: string
  readonly titleIcon?: string
  /** The app bar's File and Help menus name themselves by their button: no title row. */
  readonly untitled?: boolean
  readonly items: readonly ContextMenuItem[]
  /** Where it opens, in window pixels (the pointer, or a row's corner from the keyboard). */
  readonly at: { readonly x: number; readonly y: number }
  onClose(): void
  /** Where focus goes when it closes (the row or view that opened it); else what had focus. */
  readonly returnFocus?: HTMLElement | null
  readonly testId?: string
  /** Set on a submenu by its parent: the menu tree it belongs to (a press inside any card of the
   *  tree is not "outside"), and what closes the whole tree once an entry is picked. */
  readonly tree?: string
  readonly onPicked?: () => void
  /** Set on a submenu: the left arrow closes it, as Escape does. */
  readonly nested?: boolean
  /** Icon audit 2: a context menu is chrome, so its rows draw line glyphs ('chrome', the default); the
   *  ribbon's drop-downs keep the command pictures of the buttons they extend ('command'). */
  readonly look?: 'chrome' | 'command'
}

const EDGE = 8

function keyboardFocus(el: HTMLElement): boolean {
  try { return el.matches(':focus-visible') } catch { return true }
}

function PinButton({ pin, testId }: { pin: ContextMenuPin; testId: string }) {
  return (
    <Tooltip text={pin.label}>
      <button
        type="button"
        className="kit-ctxmenu-pin"
        aria-label={pin.label}
        aria-pressed={pin.pinned}
        data-testid={testId}
        // a pin press is not a pick: the menu stays open and the row's command does not run
        onClick={e => { e.stopPropagation(); pin.toggle() }}
      >
        <Icon id="pin" />
      </button>
    </Tooltip>
  )
}

function Entry({ item, open, onPick, onHover, look }: { item: ContextMenuItem; open: boolean; look: 'chrome' | 'command'; onPick(item: ContextMenuItem, el: HTMLElement): void; onHover(item: ContextMenuItem, el: HTMLElement): void }) {
  const tip = useTooltip(item.reason ?? item.hint ?? '')
  const off = item.reason !== undefined
  const sub = item.submenu !== undefined
  const testId = item.testId ?? `kit-ctxmenu-item-${item.id}`
  return (
    <>
      <div className="kit-ctxmenu-row" role="none">
      <button
        type="button"
        role="menuitem"
        className="kit-ctxmenu-item"
        data-danger={item.danger === true || undefined}
        data-open={open || undefined}
        data-on={item.on === true || undefined}
        aria-disabled={off || undefined}
        aria-haspopup={sub ? 'menu' : undefined}
        aria-expanded={sub ? open : undefined}
        data-testid={testId}
        onClick={e => { if (!off) onPick(item, e.currentTarget) }}
        onPointerEnter={e => onHover(item, e.currentTarget)}
        {...tip.props}
        // the menu focuses its first entry as it opens: a hover line opens on focus only from the keyboard
        onFocus={e => { if (keyboardFocus(e.currentTarget)) tip.props.onFocus(e) }}
      >
        {(() => {
          const id = look === 'chrome' ? menuGlyph(item.id, item.icon) : item.icon
          return id !== undefined ? <Icon id={id} /> : <span className="kit-ctxmenu-noicon" aria-hidden="true" />
        })()}
        <span className="kit-ctxmenu-label">{item.label}</span>
        {item.shortcut !== undefined && <span className="kit-ctxmenu-key" aria-hidden="true">{item.shortcut}</span>}
        {sub && <span className="kit-ctxmenu-more" aria-hidden="true"><Icon id="right" /></span>}
      </button>
      {item.pin !== undefined && <PinButton pin={item.pin} testId={`${testId}-pin`} />}
      </div>
      {tip.tip}
    </>
  )
}

export function ContextMenu(p: ContextMenuProps) {
  const frame = useRef<HTMLDivElement>(null)
  const ownTree = useId()
  const tree = p.tree ?? ownTree
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)
  /** Columns, when one is taller than the window (a menu never scrolls), and one column's width. */
  const [cols, setCols] = useState<{ n: number; width: number }>({ n: 1, width: 0 })
  /** The open submenu: its entry and where it opens (the entry's right edge). */
  const [child, setChild] = useState<{ item: ContextMenuItem; at: { x: number; y: number }; from: HTMLElement } | null>(null)
  const close = useRef(p.onClose)
  useLayoutEffect(() => { close.current = p.onClose })
  const trap = useModal(true, 'kit-context-menu', () => close.current(), frame, p.returnFocus)

  // open at the point, turned back inside the window when it would run off an edge. The point is in
  // window pixels; the menu's left and top are in its own (scaled) pixels when the interface scale
  // zooms it, so both sides are read in the menu's pixels: the scale is its drawn width over its
  // own width.
  useLayoutEffect(() => {
    const el = frame.current
    if (!el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const drawn = el.getBoundingClientRect().width
    const scale = w > 0 && drawn > 0 ? drawn / w : 1
    const x = p.at.x / scale
    const y = p.at.y / scale
    const width = window.innerWidth / scale
    const height = window.innerHeight / scale
    // taller than the window: split into as many columns as it takes, then place again
    if (cols.n === 1 && h + 2 * EDGE > height && height > 4 * EDGE) {
      setCols({ n: Math.ceil(h / (height - 2 * EDGE)), width: w })
      return
    }
    const left = x + w + EDGE > width ? Math.max(EDGE, x - w) : x
    const top = y + h + EDGE > height ? Math.max(EDGE, height - h - EDGE) : y
    setPlace({ left, top })
  }, [p.at.x, p.at.y, p.items.length, cols.n])

  // a press outside, a scroll, a resize or leaving the window closes it
  useLayoutEffect(() => {
    const inTree = (target: EventTarget | null) => target instanceof Element && (target.closest('[data-kit-menu-tree]') as HTMLElement | null)?.dataset.kitMenuTree === tree
    const outside = (e: Event) => { if (!frame.current?.contains(e.target as Node | null) && !inTree(e.target)) close.current() }
    const away = () => close.current()
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('contextmenu', outside, true)
    window.addEventListener('scroll', outside, true)
    window.addEventListener('resize', away)
    window.addEventListener('blur', away)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('contextmenu', outside, true)
      window.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', away)
      window.removeEventListener('blur', away)
    }
  }, [tree])

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    // a submenu is drawn inside this card: its keys are its own
    if (e.target instanceof Element && e.target.closest('.kit-ctxmenu') !== frame.current) return
    const list = [...(frame.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])].filter(el => el.closest('.kit-ctxmenu') === frame.current)
    if (e.key === 'Tab') { e.preventDefault(); close.current(); return }
    if (e.key === 'Escape' || (e.key === 'ArrowLeft' && p.nested === true)) { e.preventDefault(); e.stopPropagation(); close.current(); return }
    if (e.key === 'ArrowRight') {
      const el = document.activeElement as HTMLElement | null
      const item = p.items.find(i => el?.dataset.testid === (i.testId ?? `kit-ctxmenu-item-${i.id}`))
      if (item?.submenu !== undefined && el && item.reason === undefined) { e.preventDefault(); openChild(item, el) }
      return
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    const at = list.indexOf(document.activeElement as HTMLElement)
    let next: number | undefined
    if (step !== undefined) next = (at + step + list.length) % list.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = list.length - 1
    if (next === undefined) { trap(e); return }
    e.preventDefault()
    list[next]?.focus()
  }

  const openChild = (item: ContextMenuItem, el: HTMLElement) => {
    const box = el.getBoundingClientRect()
    setChild({ item, at: { x: box.right, y: box.top - 4 }, from: el })
  }
  const pick = (item: ContextMenuItem, el: HTMLElement) => {
    if (item.submenu !== undefined) { openChild(item, el); return }
    close.current()
    p.onPicked?.()
    item.run()
  }
  const hover = (item: ContextMenuItem, el: HTMLElement) => {
    if (item.submenu !== undefined && item.reason === undefined) { if (child?.item.id !== item.id) openChild(item, el) }
    else if (child !== null) setChild(null)
  }

  return (
    <div
      ref={frame}
      className="kit-ctxmenu"
      role="menu"
      aria-label={p.title}
      data-kit="ContextMenu"
      data-untitled={p.untitled === true || undefined}
      data-kit-menu-tree={tree}
      data-testid={p.testId}
      data-cols={cols.n > 1 ? cols.n : undefined}
      style={{
        ...(place === null ? { left: 0, top: 0, opacity: 0 } : { left: place.left, top: place.top }),
        ...(cols.n > 1 ? { columnCount: cols.n, width: cols.width * cols.n, maxWidth: 'none' } : {}),
      }}
      onKeyDown={keys}
      onContextMenu={e => e.preventDefault()}
    >
      {p.untitled !== true && (
        <div className="kit-ctxmenu-title" aria-hidden="true">
          {p.titleIcon !== undefined && <Icon id={(p.look ?? 'chrome') === 'chrome' ? menuTitleGlyph(p.titleIcon) : p.titleIcon} />}
          <span>{p.title}</span>
        </div>
      )}
      {p.items.map((item, i) => {
        const starts = i === 0 || item.band !== p.items[i - 1].band
        return (
          <div key={item.id} role="none" className="kit-ctxmenu-slot" data-rule={i > 0 && starts ? '' : undefined} data-captioned={starts && item.caption !== undefined ? '' : undefined}>
            {starts && item.caption !== undefined && <div className="kit-ctxmenu-caption kit-menucaption" role="presentation">{item.caption}</div>}
            <Entry item={item} open={child?.item.id === item.id} onPick={pick} onHover={hover} look={p.look ?? 'chrome'} />
          </div>
        )
      })}
      {child !== null && child.item.submenu !== undefined && (
        <ContextMenu
          title={child.item.label}
          untitled
          nested
          look={p.look}
          tree={tree}
          items={child.item.submenu}
          at={child.at}
          returnFocus={child.from}
          onClose={() => setChild(null)}
          onPicked={() => close.current()}
          testId={`${child.item.testId ?? `kit-ctxmenu-item-${child.item.id}`}-submenu`}
        />
      )}
    </div>
  )
}
