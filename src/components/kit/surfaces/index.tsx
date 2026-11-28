// WO-3279 (UI M2 W1-B): the kit surfaces. Card, Section, PropRow, Pill, Tooltip, Dialog, Window,
// Confirm and BrowserRow, against the props in ../types. Looks come from surfaces.css on the
// token custom properties; focus, Escape, keyboard and accessibility live here, never in screens.
// Dialog, Window and Confirm join the ONE dialog stack in src/commands (Escape closes the top
// one only); this folder adds no keydown listener of its own beyond the element-level keys of
// the part being used.
import { ModalHost } from './modalHost'

import {
  Fragment, createContext, useContext, useId, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type PointerEvent, type ReactNode,
} from 'react'
import type {
  BrowserRowProps, CardAction, CardProps, ConfirmProps, DialogProps, FieldHelpProps, PillProps, PropRowProps, SectionProps, WindowNavItem, WindowProps,
} from '../types'
import { Icon as GlyphIcon } from '../actions/icon'
import { Glyph } from '../actions/Glyph'
import { Footer } from './frame'
import { Button } from '../actions/Button'
import { useModal } from './modal'
import { Tooltip } from './tooltip'
import './surfaces.css'
import './anatomy.css'

/** A summary that is only a number with a unit ("738 mm") reads in mono (UI-DESIGN-RULES section 3). */
const NUMBER_WITH_UNIT = /^-?\d[\d.,]*\s*(mm|in|%|rpm|ms|mm\/min|in\/min|deg|°)$/i

export { Tooltip, TOOLTIP_DELAY_MS } from './tooltip'
export { ContextMenu, type ContextMenuItem, type ContextMenuPin, type ContextMenuProps } from './ContextMenu'
export { SlotFill, useSlotElement } from './slotFill'
export { EmptyState, Notes, ReadOnlyValue } from './anatomy'
export { MenuRow } from './MenuRow'
export { fitInWindow, useStayInWindow, WINDOW_EDGE, type Box, type Edges } from './anchored'
export { useOneOpenSection, resetOneOpenSections, type OneOpenSection } from './oneOpen'

// WO-3295: a card header, a nav item and a browser row draw the shipped icon set too (WO-3318's
// Icon); an id outside the set keeps its reserved slot
function Icon({ id }: { id: string | undefined }) {
  // a known id draws its glyph, as the actions' Icon does (WO-3318)
  return id === undefined ? null : <GlyphIcon id={id} />
}

// ---------------------------------------------------------------- Pill
export function Pill(p: PillProps) {
  return <span className="kit-pill" data-kit="Pill" data-tone={p.tone} data-testid={p.testId}>{p.label}</span>
}

// ---------------------------------------------------------------- Card
type CardShellProps = CardProps & {
  /** Window only: lets the header act as the move handle. */
  readonly headerProps?: HTMLAttributes<HTMLElement> & { 'data-testid'?: string }
  readonly danger?: boolean
  /** Window only (WO-3302): content after the title, and a Help button before close. */
  readonly headerExtra?: ReactNode
  readonly help?: CardAction
  /** Window only (WO-3321): the header strip's parts around the title, and the footer's lead. */
  readonly headerStart?: ReactNode
  readonly headerEnd?: ReactNode
  readonly footerStart?: readonly CardAction[]
}

function CardShell(p: CardShellProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const { 'data-testid': handleId, ...handle } = p.headerProps ?? {}
  // WO-3302: with a tag or header content the title keeps its own width and a spacer takes the rest
  const fit = p.tag !== undefined || p.headerContent !== undefined || p.headerExtra !== undefined
  return (
    <section className="kit-card" data-kit="Card" data-view-obstacle="" data-testid={p.testId} aria-label={p.title}>
      <header className="kit-card-header" data-testid={handleId} {...handle}>
        <Icon id={p.icon} />
        {p.headerStart}
        {p.headerContent !== undefined
          ? <span className="kit-card-headcontent">{p.headerContent}</span>
          : <span className="kit-card-title" data-fit={fit ? '' : undefined} onPointerEnter={fullTextTip}>{p.title}</span>}
        {p.tag && <span className="kit-pill kit-card-tag" data-kit="Pill" data-tone={p.tag.tone} data-testid={p.tag.testId}>{p.tag.label}</span>}
        {p.headerEnd}
        {p.headerExtra}
        {fit && <span className="kit-card-spacer" />}
        {p.status && <Pill {...p.status} />}
        {p.headerTools}
        {p.help && (
          <button type="button" className="kit-card-help" aria-label={p.help.label} onClick={p.help.onPress}><Glyph id="help" size={16} /></button>
        )}
        {p.menu !== undefined && (
          <span
            className="kit-card-menuwrap"
            onKeyDown={e => { if (e.key === 'Escape' && menuOpen) { e.stopPropagation(); setMenuOpen(false) } }}
            onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setMenuOpen(false) }}
          >
            <button type="button" className="kit-card-more" aria-label={p.menuLabel ?? p.title} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)} />
            {menuOpen && <div className="kit-card-menu" role="menu" onClick={() => setMenuOpen(false)}>{p.menu}</div>}
          </span>
        )}
        {p.onClose && <button type="button" className="kit-card-close" data-kit-close="" aria-label={p.closeLabel} onClick={p.onClose} />}
      </header>
      <div className="kit-card-body">{p.children}</div>
      <Footer footer={p.footer} danger={p.danger} start={p.footerStart} />
    </section>
  )
}

export function Card(p: CardProps) {
  return <CardShell {...p} />
}

// ---------------------------------------------------------------- tree hosts (P11-8)
/** A browser row tells the list it sits in that it is a tree, so a screen reader hears "tree" and
 *  the rows' levels. A list that is its own tree (role="tree") gives its rows null: no nesting. */
const TreeHost = createContext<(() => void) | null>(null)
export function OwnTree(p: { readonly children: ReactNode }) {
  return <TreeHost.Provider value={null}>{p.children}</TreeHost.Provider>
}

// ---------------------------------------------------------------- Section
export function Section(p: SectionProps) {
  const [own, setOwn] = useState(p.defaultOpen ?? true)
  const [tree, setTree] = useState(false)
  const bodyId = useId()
  const captionId = useId()
  const open = p.open ?? own
  const toggle = () => { setOwn(!open); p.onToggle?.(!open) }
  const header = (
    <button type="button" className="kit-section-header" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
      <span className="kit-section-caption" id={captionId}>{p.caption}</span>
      {p.summary !== undefined && <span className="kit-section-summary" data-numeric={typeof p.summary === 'string' && NUMBER_WITH_UNIT.test(p.summary) ? '' : undefined} onPointerEnter={fullTextTip}>{p.summary}</span>}
    </button>
  )
  return (
    <div className="kit-section" data-kit="Section" data-testid={p.testId} data-open={open}>
      {p.actions === undefined ? header : <div className="kit-section-head">{header}{p.actions}</div>}
      {open && (
        <div id={bodyId} className="kit-section-body" role={tree ? 'tree' : undefined} aria-labelledby={tree ? captionId : undefined}>
          <TreeHost.Provider value={tree ? null : () => setTree(true)}>{p.children}</TreeHost.Provider>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- PropRow
export function PropRow(p: PropRowProps) {
  const labelId = useId()
  const row = useRef<HTMLDivElement>(null)
  const [helpInValue, setHelpInValue] = useState(false)
  const restoreFocus = useRef(false)
  const hasHelp = p.help !== undefined
  useLayoutEffect(() => {
    if (!hasHelp) return
    const el = row.current
    const label = el?.querySelector<HTMLElement>('.kit-proprow-label')
    const text = el?.querySelector<HTMLElement>('.kit-proprow-labeltext')
    const help = el?.querySelector<HTMLElement>('.kit-fieldhelp')
    if (!el || !label || !text || !help) return
    const fit = () => {
      if (label.clientWidth === 0) return
      const gap = Number(getComputedStyle(label).columnGap.replace('px', '')) || 0
      const overflow = !p.stacked && text.scrollWidth + help.offsetWidth + gap > label.clientWidth
      restoreFocus.current = document.activeElement === el.querySelector('.kit-fieldhelp')
      setHelpInValue(overflow)
    }
    fit()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    observer?.observe(label)
    observer?.observe(text)
    let active = true
    void document.fonts?.ready.then(() => { if (active) fit() })
    return () => { active = false; observer?.disconnect() }
  }, [hasHelp, p.label, p.stacked])
  useLayoutEffect(() => {
    if (restoreFocus.current) row.current?.querySelector<HTMLElement>('.kit-fieldhelp')?.focus()
    restoreFocus.current = false
  }, [helpInValue])
  return (
    <div ref={row} className="kit-proprow" role="group" aria-labelledby={labelId} data-kit="PropRow" data-testid={p.testId} data-stacked={p.stacked ? 'true' : undefined}>
      {p.help === undefined
        ? <span id={labelId} className="kit-proprow-label">{p.label}</span>
        : (
          <span className="kit-proprow-label" data-helped="true">
            <span id={labelId} className="kit-proprow-labeltext">{p.label}</span>
            {!helpInValue && <FieldHelp {...p.help} />}
          </span>
        )}
      <div className="kit-proprow-value">{p.help !== undefined && helpInValue && <FieldHelp {...p.help} />}{p.children}</div>
    </div>
  )
}

// ---------------------------------------------------------------- FieldHelp
/** M3-B4: a field's help glyph: "?" in a ring, its text in the kit tooltip (the Operation card's
 *  glyph, for every card). */
export function FieldHelp(p: FieldHelpProps) {
  return (
    <Tooltip text={p.text}>
      <button type="button" className="kit-fieldhelp" data-kit="FieldHelp" data-opens={p.onPress === undefined ? undefined : 'true'} aria-label={p.label} data-testid={p.testId} onClick={p.onPress}><Glyph id="help" size={16} /></button>
    </Tooltip>
  )
}

// ---------------------------------------------------------------- Dialog
/** Owner 2026-11-10: a window takes the size of what it holds. While it stays open it never
 *  shrinks: a shorter page or a filtered list keeps the size the window already took, so the
 *  controls under the pointer do not jump. The window's own maximum still caps it. */
/** A computed CSS length such as "1104.5px" as a number; NaN for "auto". It is a layout measurement,
 *  not operator-entered text, so it does not go through the locale-aware units parser. */
function cssPx(v: string): number { return v.endsWith('px') ? Number(v.slice(0, -2)) : NaN }

function useGrowOnly(frame: { readonly current: HTMLDivElement | null }, on: boolean) {
  useLayoutEffect(() => {
    const el = frame.current
    if (!on || el === null || typeof ResizeObserver === 'undefined') return
    let w = 0
    let h = 0
    const keep = () => {
      // layout px, not screen px: the interface scale (CSS zoom) must not feed back into the size.
      // Fractional, not the rounded offset size (P11-17): rounding up resized the window inside its
      // own resize callback and Chrome reported a ResizeObserver loop.
      const used = getComputedStyle(el)
      const nw = cssPx(used.width) || el.offsetWidth
      const nh = cssPx(used.height) || el.offsetHeight
      if (nw > w) { w = nw; el.style.minWidth = `min(${w}px, calc(100% - 2 * var(--sp4)))` }
      if (nh > h) { h = nh; el.style.minHeight = `min(${h}px, calc(100% - 2 * var(--sp4)))` }
    }
    const watch = new ResizeObserver(keep)
    watch.observe(el)
    return () => { watch.disconnect(); el.style.minWidth = ''; el.style.minHeight = '' }
  }, [frame, on])
}

function DialogFrame(p: { open: boolean; kind: 'dialog' | 'window' | 'alertdialog'; title: string; onClose(): void; testId?: string; style?: CSSProperties; children: ReactNode; className: string; danger?: boolean; describedBy?: string; size?: 'full'; panes?: boolean; dismissOnBackdrop?: boolean }) {
  const id = useId()
  const frame = useRef<HTMLDivElement>(null)
  const onKeyDown = useModal(p.open, `${p.kind}:${id}`, p.onClose, frame)
  useGrowOnly(frame, p.open && p.kind === 'window')
  if (!p.open) return null
  return (
    <ModalHost>
    <div className="kit-scrim" data-testid={p.testId === undefined ? undefined : `${p.testId}-backdrop`}
      onMouseDown={p.dismissOnBackdrop ? e => { if (e.target === e.currentTarget) p.onClose() } : undefined}>
      <div
        ref={frame}
        className={p.className}
        role={p.kind === 'window' ? 'dialog' : p.kind}
        aria-modal="true"
        aria-label={p.title}
        aria-describedby={p.describedBy}
        tabIndex={-1}
        data-kit={p.kind === 'dialog' ? 'Dialog' : p.kind === 'window' ? 'Window' : 'Confirm'}
        data-testid={p.testId}
        data-size={p.size}
        data-panes={p.panes ? '' : undefined}
        data-danger={p.danger === undefined ? undefined : p.danger}
        style={p.style}
        onKeyDown={onKeyDown}
      >
        {p.children}
      </div>
    </div>
    </ModalHost>
  )
}

export function Dialog(p: DialogProps) {
  return (
    <DialogFrame open={p.open} kind="dialog" title={p.title} onClose={p.onClose} testId={p.testId} className="kit-dialog">
      <CardShell title={p.title} onClose={p.onClose} closeLabel={p.closeLabel} footer={p.footer}>{p.children}</CardShell>
    </DialogFrame>
  )
}

// ---------------------------------------------------------------- Window
const placed = new Map<string, { x: number; y: number }>()
const NUDGE = 16
/** Header px that always stay inside the viewport. */
const HEADER_KEEP = 80

/** The window's page list: items in order, a caption above each run of one group, a round badge for
 *  a count. Up and Down move between items across groups. */
/** Beta QA 11-27: a page-list row that shows its whole name needs no tip (the root tooltip used to
 *  repeat the words under the pointer and cover the row below: the machine just added). It gets one
 *  only while its label is cut short. */
function navRowTip(e: PointerEvent<HTMLButtonElement>) {
  const row = e.currentTarget
  const label = row.querySelector<HTMLElement>('.kit-window-navlabel') ?? row
  if (label.scrollWidth > label.clientWidth + 1 || row.scrollWidth > row.clientWidth + 1) {
    row.setAttribute('data-tooltip', (row.textContent ?? '').trim())
  } else row.removeAttribute('data-tooltip')
}

/** The window's page list. `panes` (a full window's navigation card, WO-3321) draws the label,
 *  meta and badge as their own parts; otherwise the list keeps its partial-window look (WO-3304). */
function WindowNav({ items, active, onNav, panes }: { items: readonly WindowNavItem[]; active?: string; onNav?(id: string): void; panes?: boolean }) {
  return (
    <nav className="kit-window-nav">
      {items.map((n, i) => (
        <Fragment key={n.id}>
          {n.group !== undefined && n.group !== items[i - 1]?.group && (
            panes ? <div className="kit-window-navgroup">{n.group}</div> : <span className="kit-window-nav-group">{n.group}</span>
          )}
          <button
            type="button"
            data-testid={n.testId}
            data-sub={n.sub ? 'true' : undefined}
            aria-current={n.id === active ? 'page' : undefined}
            onClick={() => onNav?.(n.id)}
            onPointerEnter={navRowTip}
            onKeyDown={e => {
              const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
              if (!step) return
              e.preventDefault()
              const all = [...e.currentTarget.closest('nav')!.querySelectorAll<HTMLElement>('button')]
              all[(all.indexOf(e.currentTarget) + step + all.length) % all.length].focus()
            }}
          >
            <Icon id={n.icon} />
            {panes ? <span className="kit-window-navlabel">{n.label}</span> : n.label}
            {n.meta !== undefined && <span className="kit-window-navmeta">{n.meta}</span>}
            {n.badge !== undefined && n.badge > 0 && <span className="kit-window-navbadge" aria-label={n.badgeLabel}>{n.badge}</span>}
            {n.trailing !== undefined && <span className="kit-window-nav-trailing">{n.trailing}</span>}
          </button>
        </Fragment>
      ))}
    </nav>
  )
}

export function Window(p: WindowProps) {
  const full = p.size === 'full'
  const key = p.testId ?? p.title
  const [pos, setPos] = useState(() => placed.get(key) ?? { x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number } } | null>(null)
  const move = (x: number, y: number) => {
    // the window is 80% of the viewport, centred: keep its header on screen
    const W = window.innerWidth
    const H = window.innerHeight
    const next = {
      x: Math.max(-(0.9 * W - HEADER_KEEP), Math.min(0.9 * W - HEADER_KEEP, x)),
      y: Math.max(-0.1 * H, Math.min(0.9 * H - HEADER_KEEP, y)),
    }
    placed.set(key, next)
    setPos(next)
  }
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return
    const d = ({ ArrowLeft: [-NUDGE, 0], ArrowRight: [NUDGE, 0], ArrowUp: [0, -NUDGE], ArrowDown: [0, NUDGE] } as Record<string, number[]>)[e.key]
    if (d) { e.preventDefault(); move(pos.x + d[0], pos.y + d[1]) }
  }
  const handle = {
    'data-testid': p.testId === undefined ? undefined : `${p.testId}-handle`,
    tabIndex: 0,
    onKeyDown: onKey,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      // a control in the header (a button, or WO-3302's header select) is used, never dragged
      if (e.button !== 0 || (e.target !== e.currentTarget && (e.target as HTMLElement).closest('button, select, input, textarea, [role="combobox"]'))) return
      drag.current = { x: e.clientX, y: e.clientY, from: pos }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current
      if (d) move(d.from.x + e.clientX - d.x, d.from.y + e.clientY - d.y)
    },
    onPointerUp: () => { drag.current = null },
    onPointerCancel: () => { drag.current = null },
  }
  return (
    <DialogFrame
      open={p.open}
      kind="window"
      title={p.title}
      onClose={p.onClose}
      testId={p.testId}
      className={p.panels ? 'kit-window kit-window-panels' : 'kit-window'}
      size={full ? 'full' : undefined}
      panes={full && p.nav !== undefined}
      style={{ '--kit-x': `${pos.x}px`, '--kit-y': `${pos.y}px` } as CSSProperties}
    >
      <CardShell
        title={p.title} icon={p.icon} onClose={p.onClose} closeLabel={p.closeLabel} footer={p.footer} headerProps={handle}
        headerExtra={p.headerExtra} headerStart={p.headerStart} headerEnd={p.headerEnd} help={p.help} footerStart={p.footerStart}
      >
        <div className="kit-window-split">
          {p.nav && (full ? (
            <section className="kit-card kit-window-navcard" aria-label={p.navTitle ?? p.title}>
              {p.navTitle !== undefined && (
                <header className="kit-card-header">
                  <span className="kit-card-title" onPointerEnter={fullTextTip}>{p.navTitle}</span>
                  {p.navActions}
                </header>
              )}
              <WindowNav items={p.nav} active={p.activeNav} onNav={p.onNav} panes />
            </section>
          ) : <WindowNav items={p.nav} active={p.activeNav} onNav={p.onNav} />)}
          <div className="kit-window-page">{p.children}</div>
        </div>
      </CardShell>
    </DialogFrame>
  )
}

// ---------------------------------------------------------------- Confirm
export function Confirm(p: ConfirmProps) {
  const danger = p.danger ?? false
  const sentenceId = useId()
  const card: CardShellProps = p.closeLabel === undefined
    ? { title: p.title, icon: danger ? 'warning' : 'help', danger }
    : { title: p.title, icon: danger ? 'warning' : 'help', danger, onClose: p.onCancel, closeLabel: p.closeLabel }
  return (
    <DialogFrame describedBy={p.sentence ? sentenceId : undefined} open={p.open} kind="alertdialog" title={p.title} onClose={p.onCancel} testId={p.testId} className="kit-confirm" danger={danger} dismissOnBackdrop={p.dismissOnBackdrop}>
      <CardShell {...card}>
        {p.sentence && <p id={sentenceId} className="kit-confirm-sentence" data-testid={p.testId === undefined ? undefined : `${p.testId}-body`}>{p.sentence}</p>}
        <footer className="kit-confirm-actions">
          {/* The labels already name these actions. A focus tooltip must not consume Escape. */}
          {p.altLabel && p.onAlt && <span className="kit-confirm-alt"><Button kind="momentary" hint="" emphasis="ghost" label={p.altLabel} onPress={p.onAlt} testId={p.testId === undefined ? undefined : `${p.testId}-alt`} /></span>}
          <Button kind="momentary" hint="" emphasis="ghost" label={p.cancelLabel} onPress={p.onCancel} testId={p.testId === undefined ? undefined : `${p.testId}-cancel`} />
          <Button kind="momentary" hint="" emphasis={danger ? 'danger' : 'primary'} label={p.actionLabel} onPress={p.onConfirm} initialFocus={p.focusAction} testId={p.testId === undefined ? undefined : `${p.testId}-confirm`} />
        </footer>
      </CardShell>
    </DialogFrame>
  )
}

// ---------------------------------------------------------------- BrowserRow
/** Text cut short (it ellipsizes) shows in full in the root tooltip: the data-tooltip is set as the
 *  pointer comes in, and only while the text does not fit (layout sweep 11-04, F5; M9 layout census).
 *  Use it as onPointerEnter on any one-line text that may end in an ellipsis. */
export function fullTextTip(e: PointerEvent<HTMLElement>) {
  const el = e.currentTarget
  if (el.scrollWidth > el.clientWidth + 1) el.setAttribute('data-tooltip', (el.textContent ?? '').trim())
  else el.removeAttribute('data-tooltip')
}

const cut = (el: Element | null): boolean => el instanceof HTMLElement && el.scrollWidth > el.clientWidth + 1

/** A browser row's name: cut short, or with its meta squeezed out of sight (a list that gives the
 *  meta way first, Toolpath), the name's hover shows the name and the meta in full (M9 census). */
function rowNameTip(e: PointerEvent<HTMLSpanElement>) {
  const el = e.currentTarget
  const meta = el.parentElement?.querySelector(':scope > .kit-browserrow-meta') ?? null
  const name = (el.textContent ?? '').trim()
  if (cut(meta)) el.setAttribute('data-tooltip', `${name} · ${(meta?.textContent ?? '').trim()}`)
  else if (cut(el)) el.setAttribute('data-tooltip', name)
  else el.removeAttribute('data-tooltip')
}

/** P11-8: Up, Down, Home and End move between the drawn rows of the same tree (or,
 *  in a list drawn without one, the same card), the way every file tree moves. */
function treeRowStep(row: HTMLElement, key: string): HTMLElement | null {
  const scope = row.closest('[role="tree"]') ?? row.closest('[data-kit="Card"]') ?? row.ownerDocument.body
  const rows = [...scope.querySelectorAll<HTMLElement>('[data-kit="BrowserRow"]')].filter(r => r === row || r.closest('[hidden], [aria-hidden="true"]') === null)
  const at = rows.indexOf(row)
  if (at < 0) return null
  const to = key === 'Home' ? 0 : key === 'End' ? rows.length - 1 : key === 'ArrowDown' ? at + 1 : key === 'ArrowUp' ? at - 1 : at
  return to === at || to < 0 || to >= rows.length ? null : rows[to]
}
const TREE_STEP_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End'])

export function BrowserRow(p: BrowserRowProps) {
  const host = useContext(TreeHost)
  useLayoutEffect(() => { host?.() }, [host])
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return
    if (TREE_STEP_KEYS.has(e.key)) {
      const next = treeRowStep(e.currentTarget, e.key)
      if (next !== null) { e.preventDefault(); next.focus() }
      return
    }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onSelect?.() }
    else if (e.key === 'ArrowRight' && p.expanded === false) { e.preventDefault(); p.onToggle?.() }
    else if (e.key === 'ArrowLeft' && p.expanded === true) { e.preventDefault(); p.onToggle?.() }
  }
  return (
    <div
      className="kit-browserrow"
      role="treeitem"
      tabIndex={0}
      aria-selected={p.selected ?? false}
      aria-expanded={p.expanded}
      aria-level={p.depth + 1}
      aria-haspopup={p.hasMenu === true ? 'menu' : undefined}
      data-kit="BrowserRow"
      data-testid={p.testId}
      data-status={p.status}
      data-muted={p.muted ?? false}
      style={{ '--kit-depth': String(p.depth) } as CSSProperties}
      onClick={p.onSelect}
      onKeyDown={onKeyDown}
    >
      {p.expanded !== undefined
        ? <button type="button" className="kit-browserrow-chevron" data-expanded={p.expanded} aria-label={p.toggleLabel} tabIndex={-1} onClick={e => { e.stopPropagation(); p.onToggle?.() }} />
        : <span className="kit-browserrow-chevron" aria-hidden="true" />}
      <Icon id={p.icon} />
      {p.status && <span className="kit-browserrow-status" aria-hidden="true" />}
      <span className="kit-browserrow-name" onPointerEnter={rowNameTip}>{p.name}{p.after}</span>
      {p.meta !== undefined && <span className="kit-browserrow-meta" onPointerEnter={fullTextTip}>{p.meta}</span>}
      {p.actions && <span className="kit-browserrow-actions">{p.actions}</span>}
    </div>
  )
}
