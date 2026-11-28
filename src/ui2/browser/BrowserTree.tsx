// WO-3294: the Browser's rows. One flat list of kit BrowserRows from a tree of BrowserNodes, with
// the frame's search and open state applied, two hover actions and a row menu per row.
import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { Icon } from '../../components/kit/actions/icon'
import { BrowserRow } from '../../components/kit'
import { useText } from '../../i18n'
import { browserFrame, isOpen, matchesQuery, useBrowserFrame, type BrowserFrameState } from './frameState'
import { openMenuAt, useRowMenu } from '../context-menu/useRowMenu'
import { RibbonDropPanel, useDropMenu } from '../ribbon-menu/RibbonDropMenu'
import { editPartOnOpen } from '../context-menu/editPart'
import { useCamStore } from '../../store'
// M3 (B10): the violet outline on every row of the selected part
import { rowSharesPart, useLitPart, type PartIdentity } from '../beds/sharedPart'
import { usePanelRailItems, type PanelRailItem } from '../shell/cards'
import type { BrowserNode } from './types'
import './browser.css'
import './chips.css'

/** The drag payload type the Browser's rows trade (a row's dragId). */
export const DRAG_TYPE = 'application/x-browser-row'

function nodeMatches(query: string, node: BrowserNode): boolean {
  return matchesQuery(query, node.name, node.meta, node.searchText)
}

/** The node and its descendants that hold the query; a node that matches keeps all its children. */
export function pruneNodes(nodes: readonly BrowserNode[], query: string): BrowserNode[] {
  if (query.trim() === '') return [...nodes]
  const out: BrowserNode[] = []
  for (const node of nodes) {
    if (nodeMatches(query, node)) { out.push(node); continue }
    const kids = pruneNodes(node.children ?? [], query)
    if (kids.length > 0 || (node.content !== undefined && matchesQuery(query, node.contentSearchText))) out.push({ ...node, children: kids })
  }
  return out
}

/** A hover action's glyph: the row tools (eye, edit) come from the line set, others from the icon set. */
function HoverGlyph({ id }: { id: string }) {
  switch (id) {
    case 'eye': return <Glyph id="eye" size={14} aria-hidden="true" />
    case 'eye-off': return <Glyph id="eye-off" size={14} aria-hidden="true" />
    case 'edit': return <Glyph id="edit" size={14} aria-hidden="true" />
    case 'lock': return <Glyph id="lock" size={14} aria-hidden="true" />
    case 'unlock': return <Glyph id="lock-open" size={14} aria-hidden="true" />
    default: return <Icon id={id} />
  }
}

/** The part every row of it is outlined for (null: none). */
const LitPart = createContext<PartIdentity | null>(null)

/** M3 (B10): a row that stands for a project object opens that object's right-click menu from its
 *  more button too, at the button, so the hover action and the right-click are one menu. */
function ObjectMenuButton({ node }: { node: BrowserNode }) {
  const t = useText('ui2-setup.wo3294')
  return (
    <button
      type="button"
      className="ui2-rowbutton"
      data-testid={`browser-menu-${node.key}`}
      aria-label={t('rowMenu', { name: node.name })}
      aria-haspopup="menu"
      onClick={e => {
        e.stopPropagation()
        const box = e.currentTarget.getBoundingClientRect()
        node.beforeAction?.()
        openMenuAt(node.menuTarget ?? node.objectRef ?? null, { x: box.left, y: box.bottom })
      }}
    >
      <Glyph id="more" size={14} aria-hidden="true" />
    </button>
  )
}

function RowMenu({ node }: { node: BrowserNode }) {
  const t = useText('ui2-setup.wo3294')
  const drop = useDropMenu()
  const wrap = useRef<HTMLSpanElement>(null)
  const items = node.menu ?? []
  if (items.length === 0) return node.objectRef === undefined && node.menuTarget === undefined ? null : <ObjectMenuButton node={node} />
  return (
    <span ref={wrap} className="ui2-rowmenu" {...drop.wrapProps} onKeyDown={e => { if (e.key === 'Escape' && drop.anchor !== null) { e.stopPropagation(); drop.close() } }}>
      <button
        type="button"
        className="ui2-rowbutton"
        data-testid={`browser-menu-${node.key}`}
        aria-label={t('rowMenu', { name: node.name })}
        aria-haspopup="menu"
        aria-expanded={drop.anchor !== null}
        onClick={e => { e.stopPropagation(); node.beforeAction?.(); drop.toggle(wrap.current) }}
      >
        <Glyph id="more" size={14} aria-hidden="true" />
      </button>
      {drop.anchor !== null && (
        <RibbonDropPanel anchor={drop.anchor} label={t('rowMenu', { name: node.name })} testId={`browser-menu-list-${node.key}`} className="ui2-rowmenu-list" role="menu" align="end" onClose={drop.close}>
          {items.map(item => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="ui2-rowmenu-item kit-menuitem"
              data-danger={item.danger === true || undefined}
              data-testid={`browser-menu-item-${item.id}`}
              onClick={e => { e.stopPropagation(); drop.close(); node.beforeAction?.(); item.run() }}
            >
              {item.label}
            </button>
          ))}
        </RibbonDropPanel>
      )}
    </span>
  )
}

function rowActions(node: BrowserNode): ReactNode {
  const hover = node.hoverActions ?? []
  if (hover.length === 0 && (node.menu ?? []).length === 0 && node.objectRef === undefined && node.menuTarget === undefined) return undefined
  return (
    <>
      {hover.slice(0, 2).map(action => (
        <button
          key={action.id}
          type="button"
          className="ui2-rowbutton"
          data-testid={`browser-action-${action.id}-${node.key}`}
          data-eye-off-button={action.icon === 'eye-off' || undefined}
          aria-label={action.label}
          data-tooltip={action.label}
          onClick={e => { e.stopPropagation(); node.beforeAction?.(); action.run() }}
        >
          <HoverGlyph id={action.icon} />
        </button>
      ))}
      <RowMenu node={node} />
    </>
  )
}

function Chips({ node }: { node: BrowserNode }): ReactNode {
  const chips = node.chips ?? []
  if (chips.length === 0) return undefined
  return (
    <span className="ui2-browser-chips">
      {chips.map(c => (
        <span key={c.id} className="ui2-browser-chip" data-filled={c.filled === true || undefined} data-testid={`browser-chip-${node.key}-${c.id}`} data-tooltip={c.title} aria-label={c.title}>
          {c.label}
        </span>
      ))}
    </span>
  )
}

/** W1: whether the click being handled held Ctrl, Cmd or Shift (read once by the row's select). */
let clickAdds = false

/** One row and, while it is open, its children. The row stands for its project object, so a
 *  right-click (or the Menu key) opens that object's menu. */
function Row({ node, depth, searching, frame, t }: { node: BrowserNode; depth: number; searching: boolean; frame: BrowserFrameState; t: RowText }) {
  const target = node.menuTarget ?? node.objectRef
  // P11-8: the menu's keys and right-click stay on the wrapper; the row itself says it has a menu
  const { 'aria-haspopup': _menuPopup, ...menu } = useRowMenu(target ?? null)
  const kids = node.children ?? []
  const expandable = kids.length > 0 || node.content !== undefined
  const expanded = !expandable ? undefined : searching || isOpen(frame, node.frameKey ?? node.key, node.startsOpen ?? true)
  const shared = rowSharesPart(useCamStore.getState().project, node.objectRef, useContext(LitPart))
  // a hidden row keeps its closed eye in view, as the plan draws it (the other actions wait for hover)
  const eyeOff = (node.hoverActions ?? []).some(a => a.icon === 'eye-off')
  return (
    <div className="ui2-browser-node" data-testid={`browser-node-${node.key}`}>
      <div
        {...(target === undefined ? {} : menu)}
        onContextMenuCapture={() => node.beforeAction?.()}
        data-shared-part={shared || undefined}
        data-eye-off={eyeOff || undefined}
        onDoubleClick={() => { node.beforeAction?.(); (node.onOpen ?? editPartOnOpen(node.objectRef))?.() }}
        onClickCapture={e => { clickAdds = e.ctrlKey || e.metaKey || e.shiftKey }}
        data-tooltip={node.tip ?? node.name}
        draggable={node.dragId !== undefined || undefined}
        onDragStart={node.dragId === undefined ? undefined : e => { node.beforeAction?.(); e.dataTransfer.setData(DRAG_TYPE, node.dragId ?? ''); e.dataTransfer.effectAllowed = 'move' }}
        onDragOver={node.onDropOn === undefined ? undefined : e => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move' } }}
        onDrop={node.onDropOn === undefined ? undefined : e => {
          const id = e.dataTransfer.getData(DRAG_TYPE)
          if (id === '') return
          e.preventDefault(); e.stopPropagation()
          node.beforeAction?.()
          node.onDropOn?.(id)
        }}
      >
        <BrowserRow
          depth={depth}
          name={node.name}
          icon={node.icon}
          meta={node.badges !== undefined && node.badges.length > 0 ? [...node.badges, node.meta].filter(Boolean).join(' · ') : node.meta}
          status={node.status}
          selected={node.selected}
          muted={node.muted}
          expanded={expanded}
          onToggle={!expandable ? undefined : () => browserFrame.toggle(node.frameKey ?? node.key, node.startsOpen ?? true)}
          toggleLabel={expanded ? t('collapseRow', { name: node.name }) : t('expandRow', { name: node.name })}
          onSelect={node.onSelect === undefined ? undefined : () => { const add = clickAdds; clickAdds = false; node.beforeAction?.(); node.onSelect?.({ add }) }}
          actions={rowActions(node)}
          after={Chips({ node })}
          testId={`browser-row-${node.key}`}
          hasMenu={target !== undefined}
        />
      </div>
      {/* P11-8: an editor or a block of content under a row (a bed's parts, its Add buttons) is a
          group of that row in the tree, not a stray button among its rows */}
      {node.editor !== undefined && <div className="ui2-browser-editor" role="group" aria-label={node.name}>{node.editor}</div>}
      {expanded === true && <>
        <Rows nodes={kids} depth={node.flatChildren === true ? depth : depth + 1} />
        {node.content !== undefined && <div className="ui2-browser-content" role="group" aria-label={node.name}>{node.content}</div>}
      </>}
    </div>
  )
}

/** The text lookup is taken once per list and handed to its rows, not once per row. */
type RowText = ReturnType<typeof useText<'ui2-setup.wo3294'>>

function Rows({ nodes, depth }: { nodes: readonly BrowserNode[]; depth: number }) {
  const frame = useBrowserFrame()
  const t = useText('ui2-setup.wo3294')
  const searching = frame.query.trim() !== ''
  return <>{nodes.map(node => <Row key={node.key} node={node} depth={depth} searching={searching} frame={frame} t={t} />)}</>
}

/** The rows a reader sees now, top to bottom: a row's children count only while it is open. */
function visibleRows(nodes: readonly BrowserNode[], frame: BrowserFrameState): BrowserNode[] {
  const searching = frame.query.trim() !== ''
  const out: BrowserNode[] = []
  for (const node of nodes) {
    out.push(node)
    const kids = node.children ?? []
    if (kids.length > 0 && (searching || isOpen(frame, node.frameKey ?? node.key, node.startsOpen ?? true))) out.push(...visibleRows(kids, frame))
  }
  return out
}

export function BrowserTree({ nodes }: { nodes: readonly BrowserNode[] }) {
  // the folded card's rail shows one icon per visible row, the selected one lit (M1 small-window rail)
  // sections build their nodes afresh on every render, so the rail follows what the rows show (a
  // signature), and a press runs the row's current select
  const frame = useBrowserFrame()
  const shown = visibleRows(nodes, frame)
  const latest = useRef(new Map<string, BrowserNode>())
  useLayoutEffect(() => { latest.current = new Map(shown.map(n => [n.frameKey ?? n.key, n])) })
  const signature = shown.map(n => `${n.frameKey ?? n.key}\t${n.icon ?? ''}\t${n.name}\t${n.selected === true ? 1 : 0}`).join('\n')
  const rail = useMemo<PanelRailItem[]>(() => signature === '' ? [] : signature.split('\n').map(line => {
    const [id, icon, label, active] = line.split('\t')
    return { id, icon, label, active: active === '1', onSelect: () => { const node = latest.current.get(id); node?.beforeAction?.(); node?.onSelect?.() } }
  }), [signature])
  usePanelRailItems(rail)
  return <LitPart.Provider value={useLitPart()}><Rows nodes={nodes} depth={0} /></LitPart.Provider>
}
