import { useText } from '../../../i18n'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { patternForSelection } from '../../../lib/sketch/patterns'
import { SketchPatternEditor } from './SketchPatternEditor'
import { useSketcherTool } from '../../../lib/sketch/sketcher/useSketcherTool'
import { sketcherTools } from '../../../lib/sketch/sketcher/toolController'
import {
  buildSketchContextMenu,
  groupSketchContextMenu,
  type ContextMenuAction,
} from '../../../lib/sketch/contextMenu'
import type { SketcherOverlaysPort } from '../../../lib/sketch/sketcher/overlays/port'
import { Glyph } from '../../kit/actions/Glyph'
import { sketchMenuGlyph } from '../../kit/surfaces/menuGlyphs'
import { useNewUi } from '../../../ui2/newUiSwitch'

/** Icon audit 2: in the New UI every row of a card draws a line glyph, or no row of it does (Classic: none). */
function RowGlyph({ id, on }: { id: string | undefined; on: boolean }) {
  if (!on || id === undefined) return null
  return <span className="sketch-context-icon" aria-hidden="true"><Glyph id={id} size={14} /></span>
}
const allGlyphs = (ids: readonly string[]) => ids.length > 0 && ids.every(id => sketchMenuGlyph(id) !== undefined)

/** Gap kept between a menu card and the window edge (px). */
const EDGE = 4

interface FlyoutRow { id: string; label: string; color?: string; disabled?: boolean; separatorBefore?: boolean; pick(): void }

/**
 * One top-level row that opens a card of its rows SIDEWAYS (hover, click, or Enter/ArrowRight): to
 * the right of the row, flipped to the left near the right edge, slid up near the bottom. Used for
 * the menu's own groups and a host's selection submenus alike, so both hosts get one mechanism.
 */
function Flyout({ id, label, rows, open, onOpen, separatorBefore }: {
  id: string; label: string; rows: readonly FlyoutRow[]; open: boolean; onOpen(id: string | null): void; separatorBefore?: boolean
}) {
  const rowRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  // icon audit 2: the New UI draws the kit chevron every other menu uses (Classic keeps its text mark)
  const ui2 = useNewUi()
  useLayoutEffect(() => {
    const row = rowRef.current
    const card = cardRef.current
    if (!open || !row || !card) return
    const r = row.getBoundingClientRect()
    const c = card.getBoundingClientRect()
    const left = r.right + c.width + EDGE > window.innerWidth ? r.left - c.width : r.right
    const top = Math.min(r.top - EDGE, window.innerHeight - c.height - EDGE)
    card.style.left = `${Math.max(EDGE, left)}px`
    card.style.top = `${Math.max(EDGE, top)}px`
  }, [open])
  return (
    <div data-submenu={id} onMouseEnter={() => onOpen(id)}>
      {separatorBefore && <div className="sketch-context-sep" />}
      <button
        ref={rowRef}
        className="sketch-context-item sketch-context-parent"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => onOpen(open ? null : id)}
        onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); onOpen(id) } }}
      >
        <RowGlyph id={sketchMenuGlyph(id) ?? 'list-tree'} on={ui2} />
        <span>{label}</span><span className="sketch-context-chevron" aria-hidden="true">{ui2 ? <Glyph id="right" size={14} /> : '›'}</span>
      </button>
      {open && (
        <div ref={cardRef} role="menu" aria-label={label} className="sketch-context-menu sketch-context-sub">
          {rows.map((row) => (
            <div key={row.id}>
              {row.separatorBefore && <div className="sketch-context-sep" />}
              <button className="sketch-context-item sketch-context-subitem" role="menuitem" disabled={row.disabled} onClick={row.pick}>
                <RowGlyph id={sketchMenuGlyph(row.id)} on={ui2 && row.color === undefined && allGlyphs(rows.map(r => r.id))} />
                {row.color !== undefined && (
                  <svg className="sketch-context-swatch" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect width="10" height="10" rx="2" fill={row.color} /></svg>
                )}
                {row.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

interface Props {
  port: SketcherOverlaysPort
  /** Menu anchor in CLIENT coordinates (the right-click position). Owned by the package's own
   *  ./menuStore.ts and passed down by <SketcherOverlays/>, so this stays a pure render. */
  at: { x: number; y: number }
  onClose: () => void
}

/**
 * Sketch-mode right-click context menu (interaction framework). Renders
 * the pure buildSketchContextMenu model verbatim — tool-aware items
 * while a tool is armed, valid constraint shortcuts + launchers for a
 * selection, tool launchers on empty space — and dispatches each item
 * through the SAME actions the toolbox and keyboard take. Closes
 * on item click, outside click, or Esc (Esc is swallowed so it cannot
 * also cancel the armed tool).
 *
 * WO SKC-14C: tool items dispatch to the package; the two DOCUMENT items
 * (apply-constraint, delete-selection) go out through the host port, which is
 * right — both are document edits that own their own undo step, and a panel
 * button shares them.
 */
export function SketchContextMenu({ port, at, onClose }: Props) {
  const workbenchText = useText('sketch-and-model-workbench')
  const ui2 = useNewUi()
  const tool = useSketcherTool((s) => s.tool)
  const chain = useSketcherTool((s) => s.chain)
  const sketch = port.useSketch()
  const selectedIds = port.useSelectedIds()
  const constructionMode = useSketcherTool((s) => s.constructionMode)
  const menuRef = useRef<HTMLDivElement>(null)
  const [editingPattern, setEditingPattern] = useState(false)
  // a host submenu opens in place under its row (the menu scrolls, so a flyout would be clipped)
  const [openSub, setOpenSub] = useState<string | null>(null)

  // Esc closes the MENU only: capture-phase window listener runs before
  // the viewport's bubble-phase sketch key handler, and stopPropagation
  // keeps the Esc from also cancelling the armed tool.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  // Keep the menu inside the window (flip up/left when it would clip).
  useEffect(() => {
    const el = menuRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    // flip left / open upward at the edges, then clamp: the whole menu stays inside the window
    if (r.right > window.innerWidth) el.style.left = `${Math.max(EDGE, Math.min(at.x - r.width, window.innerWidth - r.width - EDGE))}px`
    if (r.bottom > window.innerHeight) el.style.top = `${Math.max(EDGE, Math.min(at.y - r.height, window.innerHeight - r.height - EDGE))}px`
  }, [at])

  // SKC-BLOCKS Stage 4: `?.() ?? null` because useBlockEditId is OPTIONAL on
  // SketcherOverlaysPort (a host that does not offer block edit-in-place --
  // e.g. the workbench mount today -- simply never has this field; the call
  // is unconditional per render for any GIVEN port, so hook order is stable).
  const blockEditId = port.useBlockEditId?.() ?? null

  const items = buildSketchContextMenu({
    state: { tool, chain },
    sketch,
    selectedIds,
    constructionMode,
    blockEditActive: blockEditId != null,
  })

  const dispatch = (action: ContextMenuAction) => {
    switch (action.kind) {
      case 'edit-pattern':
        setEditingPattern(true)
        return
      case 'break-pattern':
        sketcherTools.breakSelectedPattern()
        break
      case 'confirm-step':
        sketcherTools.end()
        break
      case 'cancel-tool':
        sketcherTools.armTool('select')
        break
      case 'toggle-construction':
        sketcherTools.toggleConstruction()
        break
      case 'apply-constraint':
        port.applyConstraint(action.constraint)
        break
      case 'copy-selection':
        sketcherTools.copySelection()
        break
      case 'paste-selection':
        sketcherTools.pasteSelection()
        break
      case 'delete-selection':
        port.deleteSelection()
        break
      case 'group-block':
        port.groupSelectionIntoBlock()
        break
      case 'explode-block':
        port.explodeSelectedBlock()
        break
      case 'insert-instance':
        port.insertInstance()
        break
      case 'edit-block': {
        const blockId = selectedIds.find((id) => sketch?.entities.find((e) => e.id === id)?.kind === 'block')
        if (blockId) port.beginBlockEdit?.(blockId)
        break
      }
      case 'finish-block-edit':
        port.finishBlockEdit?.()
        break
      case 'cancel-block-edit':
        port.cancelBlockEdit?.()
        break
      case 'arm-tool':
        sketcherTools.armTool(action.tool)
        break
    }
    onClose()
  }

  const host = port.hostMenu?.(selectedIds.length > 0 ? 'selection' : 'empty', selectedIds)
  const submenus = host?.submenus ?? []
  const hostRows = host?.items ?? []
  // a long menu folds into sideways flyouts (Edit, Pattern, Modify, Transform...): it never runs off the page
  const entries = groupSketchContextMenu(items)

  const pattern = sketch && patternForSelection(sketch, selectedIds)
  if (editingPattern && pattern && sketch) return <SketchPatternEditor pattern={pattern} entities={sketch.entities} onClose={onClose} />

  return (
    <>
      {/*
        Click-away overlay (also swallows the click).

        WO SKC-14-R1: this backdrop no longer handles `contextmenu`. The sketcher component owns
        that gesture now, on a NATIVE listener at the viewport root -- which fires BEFORE React's
        delegated handlers, not after them. Keeping a backdrop handler here would have inverted the
        old net behaviour: a right-click while the menu is open must MOVE the menu to the new point
        (previously: backdrop closed, then the root's handler reopened at the new spot). The
        component already calls preventDefault across the whole sketch surface, so the browser menu
        stays suppressed.
      */}
      <div className="sketch-context-overlay" onPointerDown={onClose} />
      <div
        ref={menuRef}
        className="sketch-context-menu"
        style={{ left: at.x, top: at.y }}
        role="menu"
        aria-label={workbenchText('SketchContextMenu.sketchContextMenu')}
      >
        {entries.map((entry, i) => {
          const sep = entry.separatorBefore && <div className="sketch-context-sep" />
          if (entry.kind === 'item') {
            const item = entry.item
            return (
              <div key={item.id} onMouseEnter={() => setOpenSub(null)}>
                {sep}
                <button className="sketch-context-item" role="menuitem" disabled={item.disabled} onClick={() => dispatch(item.action)}>
                  <RowGlyph id={sketchMenuGlyph(item.id)} on={ui2} />
                  {item.label}
                </button>
              </div>
            )
          }
          return (
            <Flyout key={`group-${entry.id}`} id={entry.id} label={entry.label} separatorBefore={i > 0 && entry.separatorBefore === true}
              open={openSub === entry.id} onOpen={setOpenSub}
              rows={entry.items.map((item) => ({ id: item.id, label: item.label, disabled: item.disabled, separatorBefore: item.separatorBefore, pick: () => dispatch(item.action) }))} />
          )
        })}
        {submenus.map((sub, i) => (
          <Flyout key={`sub-${sub.id}`} id={sub.id} label={sub.label} separatorBefore={i === 0 && entries.length > 0}
            open={openSub === sub.id} onOpen={setOpenSub}
            rows={sub.items.map((entry) => ({ id: entry.id, label: entry.label, color: entry.color, pick: () => { entry.run(); onClose() } }))} />
        ))}
        {hostRows.map((row, i) => (
          <div key={`host-${row.id}`} data-host-item={row.id} onMouseEnter={() => setOpenSub(null)}>
            {i === 0 && entries.length > 0 && <div className="sketch-context-sep" />}
            <button className="sketch-context-item" role={row.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={row.checked} data-tooltip={row.hint} onClick={() => { row.run(); onClose() }}>
              {ui2 ? <RowGlyph id={row.checked === false ? 'eye-off' : sketchMenuGlyph(row.id) ?? 'plus'} on /> : row.checked === true ? '✓ ' : ''}{row.label}
            </button>
          </div>
        ))}
      </div>
    </>
  )
}
