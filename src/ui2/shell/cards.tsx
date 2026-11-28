// WO-3310: the Browser and Properties cards as the workspace registry fills them, one place for the
// shell grid (and any workspace grid that mounts them). The Browser card takes a lane's header (its
// title and icon buttons) when one is registered, else the word "Browser"; a Properties card that
// draws its own kit Card is mounted bare in the slot, because cards never nest (spec 6.3).
import {
  createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode,
} from 'react'
import { glyphComponent } from '../../components/kit/actions/Glyph'
import { useText } from '../../i18n'
import { Card, type CardProps } from '../../components/kit'
import { Icon } from '../../components/kit/actions/icon'
import type { IconId } from '../../commands/types'
import { resolveMessage } from '../../notices'
import { useCamStore } from '../../store'
import {
  useRegistryVersion, useWorkspaceRegistry,
  type BrowserHeaderRegistration, type BrowserSectionRegistration, type PropertiesCardRegistration, type Workspace,
} from '../registry'
import { panelLayout, type FrameMetrics, type PanelSide } from './layout'
import { panelPrefs, useWorkspacePanels } from './prefs'
import './panels.css'

/** A section registered with `placement: 'header'` draws among the card header's tools, not in the body. */
const inBody = (s: BrowserSectionRegistration) => s.placement !== 'header'

function HeaderSections({ sections }: { sections: readonly BrowserSectionRegistration[] }) {
  const tools = sections.filter(s => !inBody(s))
  return tools.length === 0 ? null : <>{tools.map(s => <s.Component key={s.id} />)}</>
}

function SectionList({ sections }: { sections: readonly BrowserSectionRegistration[] }) {
  return (
    <div className="ui2-sections" data-registry="browser">
      {sections.filter(inBody).map(section => (
        <section key={section.id} className="ui2-section" data-testid={`ui2-browser-section-${section.id}`} aria-label={resolveMessage(section.titleKey)}>
          <section.Component />
        </section>
      ))}
    </div>
  )
}

interface BrowserCardProps {
  readonly workspace: Workspace
  readonly testId: string
  /** Set while the Browser is a rail flyout: the card's close button folds it. */
  onClose?(): void
  /** Today's hosted panel, for a workspace with no registered section. */
  readonly fallback?: ReactNode
  /** Drawn after the sections either way (Model: the runtime's own panel, until its parts move here). */
  readonly after?: ReactNode
}

function HeaderedCard({ header, sections, ...p }: BrowserCardProps & { header: BrowserHeaderRegistration; sections: readonly BrowserSectionRegistration[] }) {
  const t = useText('ui2-shell.wo3285')
  const { Title, Actions, Below } = header
  return (
    <Card
      title={resolveMessage(header.titleKey)}
      headerContent={<Title />}
      testId={p.testId}
      headerTools={<>{Actions && <Actions />}<HeaderSections sections={sections} /></>}
      onClose={p.onClose} closeLabel={t('browserClose')}
    >
      {Below && <Below />}
      {sections.some(inBody) ? <SectionList sections={sections} /> : p.fallback}
      {p.after}
    </Card>
  )
}

const fixedTitle = () => undefined

/** A card whose header section names it live (WO-3299: the open sketch); keyed by that section, so
 *  the hook is always the same one. */
function TitledCard({ useTitle = fixedTitle, ...props }: CardProps & { useTitle?: () => string | undefined }) {
  const live = useTitle()
  return <Card {...props} title={live ?? props.title} />
}

export function RegistryBrowserCard(p: BrowserCardProps) {
  const t = useText('ui2-shell.wo3285')
  const registry = useWorkspaceRegistry()
  useRegistryVersion()
  const sections = registry.browserSections(p.workspace)
  const header = registry.browserHeader(p.workspace)
  if (header) return <HeaderedCard {...p} header={header} sections={sections} />
  const headerSection = sections.find(s => !inBody(s))
  return (
    <TitledCard
      key={headerSection?.id} useTitle={headerSection?.useTitle}
      title={headerSection ? resolveMessage(headerSection.titleKey) : t('browser')} testId={p.testId}
      headerTools={headerSection ? <HeaderSections sections={sections} /> : undefined}
      onClose={p.onClose} closeLabel={t('browserClose')}
    >
      {sections.some(inBody) ? <SectionList sections={sections} /> : p.fallback}
      {p.after}
    </TitledCard>
  )
}

/** A registered card in the shell's frame, with the header pill and footer its chrome hook gives. */
function RegisteredPropertiesCard({ card, testId }: { card: PropertiesCardRegistration; testId: string }) {
  const chrome = card.useChrome?.()
  return (
    <Card title={card.titleKey ? resolveMessage(card.titleKey) : ''} icon={card.icon} status={chrome?.status} footer={chrome?.footer} testId={testId}>
      <div className="ui2-sections" data-registry="properties" data-help-key={`card:${card.id}`} data-testid={`ui2-properties-card-${card.id}`}><card.Component /></div>
    </Card>
  )
}

export function RegistryPropertiesCard({ workspace, testId, fallback }: { workspace: Workspace; testId: string; fallback?: ReactNode }) {
  const t = useText('ui2-shell.wo3285')
  const registry = useWorkspaceRegistry()
  useRegistryVersion()
  const cardId = useCamStore(st => registry.propertiesCards(workspace).find(c => c.matches(st))?.id)
  const card = registry.propertiesCards(workspace).find(c => c.id === cardId)
  const dismissed = useCamStore(st => st.viewer.setupSelectionDismissed === true)
  if (card?.ownHeader) {
    return (
      <div className="ui2-own-card" data-testid={testId}>
        <div className="ui2-sections" data-registry="properties" data-help-key={`card:${card.id}`} data-testid={`ui2-properties-card-${card.id}`}><card.Component /></div>
      </div>
    )
  }
  if (card?.frame === 'own') {
    return <div className="ui2-ownframe" data-registry="properties" data-help-key={`card:${card.id}`} data-testid={`ui2-properties-card-${card.id}`}><card.Component /></div>
  }
  if (card) return <RegisteredPropertiesCard key={card.id} card={card} testId={testId} />
  if (dismissed && (workspace === 'setup' || workspace === 'toolpath') && fallback === undefined) return null
  return <Card title={t('properties')} testId={testId}>{fallback}</Card>
}

// M3-B4: the slot a card sits in beside the view. Docked, it takes its column at the width the
// operator dragged (the edge on the view side; arrows and Home/End from the keyboard, Enter or a
// double click back to the M1 width) and folds from a small tab below the header, outside the card. Folded, the column is
// the M1 small-window rail: a narrow card with the chevron that brings the card back and an icon
// for each row the card lists (a lane gives them with `usePanelRailItems`). Resting on the rail
// opens the card over the view and it tucks back when the pointer leaves; the chevron in a window
// too small to dock opens it until a press elsewhere or Escape. Widths and folds are remembered
// per workspace. A compact window's Browser is always a rail, as before.
const HOVER_OPEN_MS = 200
const HOVER_CLOSE_MS = 350
const KEY_STEP = 8

type Flyout = 'closed' | 'hover' | 'pinned'

/** One icon on a folded card's rail: a row of the card (an operation, a setup's work origin). */
export interface PanelRailItem {
  readonly id: string
  readonly icon: IconId
  readonly label: string
  /** The row the card has selected: drawn tinted with the accent bar, as in the tree. */
  readonly active?: boolean
  onSelect?(): void
}

type RailRegister = (owner: string, items: readonly PanelRailItem[] | null) => void
const RailContext = createContext<RailRegister | null>(null)

/** A card's rows as rail icons, while the card is folded. Call it from a Browser section (or a
 *  Properties card); outside a panel slot it does nothing. The items go away with the caller. */
export function usePanelRailItems(items: readonly PanelRailItem[]): void {
  const register = useContext(RailContext)
  const owner = useId()
  useEffect(() => {
    register?.(owner, items)
  }, [register, owner, items])
  useEffect(() => () => register?.(owner, null), [register, owner])
}

const ChevronLeft = glyphComponent('left')
const ChevronRight = glyphComponent('right')
const ListTree = glyphComponent('list-tree')
const SlidersHorizontal = glyphComponent('sliders')

const PANEL_ICONS = {
  browser: { card: ListTree, unfold: ChevronRight, fold: ChevronLeft },
  properties: { card: SlidersHorizontal, unfold: ChevronLeft, fold: ChevronRight },
} as const

const PANEL_WORDS = {
  browser: { open: 'openBrowser', dock: 'dockBrowser', fold: 'foldBrowser', resize: 'resizeBrowser' },
  properties: { open: 'openProperties', dock: 'dockProperties', fold: 'foldProperties', resize: 'resizeProperties' },
} as const

export interface PanelSlotProps {
  readonly side: PanelSide
  /** The workspace whose widths and folds this slot remembers (and whose flyout closes when it changes). */
  readonly workspace: string
  readonly metrics: FrameMetrics
  /** The window's width in logical px (after interface scale), for the view's share. */
  readonly logicalWidth: number
  readonly testId: string
  /** The rail's chevron (the shell's tests know the Browser's as `ui2-rail-button`). */
  readonly railTestId?: string
  /** The card. `close` is set while it is a flyout, for a card whose header has a close button. */
  readonly children: (close: (() => void) | undefined) => ReactNode
}

export function PanelSlot({ side, workspace, metrics, logicalWidth, testId, railTestId, children }: PanelSlotProps) {
  const t = useText('ui2-panels.m3b4')
  const stored = useWorkspacePanels(workspace)
  const layout = panelLayout(metrics, logicalWidth, stored)[side]
  const slotRef = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const drag = useRef<{ x: number; width: number; perPx: number } | null>(null)
  const [dragWidth, setDragWidth] = useState<number | null>(null)
  const [railItems, setRailItems] = useState<ReadonlyMap<string, readonly PanelRailItem[]>>(new Map())
  const register = useCallback<RailRegister>((owner, items) => setRailItems(prev => {
    if (items === null ? !prev.has(owner) : prev.get(owner) === items) return prev
    const next = new Map(prev)
    if (items === null) next.delete(owner)
    else next.set(owner, items)
    return next
  }), [])
  // the flyout belongs to the workspace it was opened on and closes when the tab changes
  const [flyout, setFlyout] = useState<{ on: string; mode: Flyout }>({ on: workspace, mode: 'closed' })
  if (flyout.on !== workspace) setFlyout({ on: workspace, mode: 'closed' })
  const mode: Flyout = layout.folded && flyout.on === workspace ? flyout.mode : 'closed'
  const open = mode !== 'closed'
  const show = (next: Flyout) => { clearTimeout(timer.current); setFlyout({ on: workspace, mode: next }) }
  const later = (next: Flyout, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => setFlyout({ on: workspace, mode: next }), ms) }
  useEffect(() => () => clearTimeout(timer.current), [])
  // the card's own close button (a pending timer can only be a tuck-back, which agrees)
  const close = useCallback(() => setFlyout({ on: workspace, mode: 'closed' }), [workspace])

  // an open flyout tucks back on a press anywhere else; Escape inside it is the slot's own key below
  useEffect(() => {
    if (mode === 'closed') return
    const away = (e: Event) => { if (!slotRef.current?.contains(e.target as Node)) setFlyout({ on: workspace, mode: 'closed' }) }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [mode, workspace])

  const width = dragWidth ?? layout.width
  // Widths still reserve the same clear area for furniture and Fit view. Height
  // changes only resize the card, never this anchor or the camera projection.
  useLayoutEffect(() => {
    const host = slotRef.current?.parentElement
    if (!host || host.dataset.floating !== 'true') return
    host.style.setProperty(`--ui2-${side}-inset`, `${(layout.folded ? layout.column : width) + metrics.panelGutter}px`)
    // A rail flyout is also an obstacle for view furniture, without moving the camera's anchor.
    host.style.setProperty(`--ui2-${side}-overlay-inset`, `${(layout.folded ? layout.column + (open ? width : 0) : width) + metrics.panelGutter}px`)
    const sync = () => host.style.setProperty('--ui2-panel-max-h', `${host.clientHeight}px`)
    sync()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(sync)
    observer.observe(host)
    return () => observer.disconnect()
  }, [side, width, layout.folded, layout.column, metrics.panelGutter, workspace, open])
  const save = (next: number | undefined) => panelPrefs.set(workspace, side, { width: next === layout.initial ? undefined : next })
  const clampWidth = (w: number) => Math.round(Math.min(layout.max, Math.max(layout.min, w)))
  const towardView = side === 'browser' ? 1 : -1

  const onEdgeDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return
    const rect = slotRef.current?.getBoundingClientRect()
    // the shell is zoomed by the interface scale: a screen px is this many logical px
    const perPx = rect && rect.width > 0 ? slotRef.current!.offsetWidth / rect.width : 1
    drag.current = { x: e.clientX, width: layout.width, perPx }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    e.preventDefault()
  }
  const onEdgeMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (d) setDragWidth(clampWidth(d.width + (e.clientX - d.x) * d.perPx * towardView))
  }
  const onEdgeUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    drag.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    if (dragWidth !== null) save(dragWidth)
    setDragWidth(null)
  }
  const onEdgeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? KEY_STEP * towardView : e.key === 'ArrowLeft' ? -KEY_STEP * towardView : 0
    const next = step !== 0 ? clampWidth(layout.width + step) : e.key === 'Home' ? layout.min : e.key === 'End' ? layout.max : e.key === 'Enter' ? layout.initial : null
    if (next === null) return
    e.preventDefault()
    save(next)
  }

  const Icons = PANEL_ICONS[side]
  const words = PANEL_WORDS[side]
  const items = [...railItems.values()].flat()
  // the chevron docks the card again; where it cannot dock, it opens the card over the view
  const onChevron = () => {
    if (!layout.forced) { show('closed'); panelPrefs.set(workspace, side, { folded: false }) }
    else show(mode === 'pinned' ? 'closed' : 'pinned')
  }
  // a press on the rail's empty space does what the chevron does: the whole rail expands the card
  const onRailPress = (e: MouseEvent<HTMLElement>) => {
    if (!(e.target as Element).closest('button')) onChevron()
  }
  const style = { '--ui2-panel-w': `${width}px`, '--ui2-panel-col': `${layout.folded ? layout.column : width}px` } as CSSProperties
  return (
    <div
      ref={slotRef}
      className={`ui2-slot ui2-slot-${side} ui2-panelslot`}
      data-view-obstacle=""
      data-ui2-card={side}
      data-testid={testId}
      data-side={side}
      data-railed={layout.folded}
      data-open={open}
      data-flyout={mode}
      data-resizing={dragWidth !== null || undefined}
      style={style}
      onPointerEnter={() => { if (mode === 'hover') clearTimeout(timer.current) }}
      onPointerLeave={() => { if (mode === 'hover') later('closed', HOVER_CLOSE_MS); else if (mode === 'closed') clearTimeout(timer.current) }}
      // working inside a card opened by resting on the rail keeps it open
      onFocus={e => { if (mode === 'hover' && !(e.target as Element).closest('.ui2-panel-rail')) show('pinned') }}
      // Escape with the focus in the open card or on its rail tucks the card back, and goes no
      // further (the shell's shortcut listener does not also act on it)
      onKeyDown={e => { if (e.key === 'Escape' && mode !== 'closed') { e.stopPropagation(); show('closed') } }}
    >
      {layout.folded && (
        <nav
          className="ui2-panel-rail"
          data-testid={`${testId}-rail`}
          aria-label={t(words.open)}
          onPointerEnter={() => { if (mode === 'closed') later('hover', HOVER_OPEN_MS) }}
          onClick={onRailPress}
        >
          <div className="ui2-panel-rail-head">
            <button
              type="button"
              className="ui2-rail-button"
              data-testid={railTestId ?? `${testId}-rail-open`}
              aria-expanded={layout.forced ? open : false}
              aria-label={layout.forced ? t(words.open) : t(words.dock)}
              data-tooltip={layout.forced ? t(words.open) : t(words.dock)}
              onClick={onChevron}
            >
              <Icons.unfold size={20} aria-hidden="true" />
            </button>
          </div>
          <div className="ui2-panel-rail-items">
            {items.length > 0
              ? items.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className="ui2-panel-rail-item"
                  data-testid={`${testId}-rail-item-${item.id}`}
                  aria-label={item.label}
                  aria-current={item.active || undefined}
                  data-tooltip={item.label}
                  onClick={() => item.onSelect?.()}
                ><Icon id={item.icon} /></button>
              ))
              : (
                <button
                  type="button"
                  className="ui2-panel-rail-item"
                  data-testid={`${testId}-rail-card`}
                  aria-label={layout.forced ? t(words.open) : t(words.dock)}
                  data-tooltip={layout.forced ? t(words.open) : t(words.dock)}
                  onClick={onChevron}
                ><Icons.card size={20} aria-hidden="true" /></button>
              )}
          </div>
        </nav>
      )}
      <RailContext.Provider value={register}>
        {children(layout.folded ? close : undefined)}
      </RailContext.Provider>
      {!layout.folded && (
        <>
          <div
            className="ui2-panel-edge"
            data-testid={`${testId}-edge`}
            role="separator"
            aria-orientation="vertical"
            aria-label={t(words.resize)}
            aria-valuemin={layout.min}
            aria-valuemax={layout.max}
            aria-valuenow={width}
            tabIndex={0}
            onPointerDown={onEdgeDown}
            onPointerMove={onEdgeMove}
            onPointerUp={onEdgeUp}
            onPointerCancel={onEdgeUp}
            onDoubleClick={e => { if (e.target === e.currentTarget) save(layout.initial) }}
            onKeyDown={onEdgeKey}
          />
          <button
            type="button"
            className="ui2-panel-fold"
            data-testid={`${testId}-fold`}
            aria-label={t(words.fold)}
            data-tooltip={t(words.fold)}
            onClick={() => panelPrefs.set(workspace, side, { folded: true })}
          >
            <Icons.fold size={14} aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  )
}
