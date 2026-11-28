// WO-3294: one section of the Browser (Setups, Stock, Parts, ...): a kit Section whose body is the
// frame's rows. The frame's search prunes it; its scope hides it on tabs it does not belong to.
import { OwnTree, Section } from '../../components/kit'
import type { Workspace } from '../../commands/types'
import { useText } from '../../i18n'
import { useActiveWorkspaceId } from '../shell/workspaces'
import { browserFrame, isOpen, useBrowserFrame } from './frameState'
import { BrowserTree, DRAG_TYPE, pruneNodes } from './BrowserTree'
import type { BrowserNode } from './types'
import type { MenuTarget } from '../registry/types'
import { useRowMenu } from '../context-menu/useRowMenu'

/** Whether a section whose home tabs are `homes` shows now: on a home tab always, elsewhere only
 *  when the operator picked Everything (M06). */
export function useSectionVisible(homes: readonly Workspace[]): boolean {
  const frame = useBrowserFrame()
  const active = useActiveWorkspaceId()
  return frame.scope === 'everything' || homes.includes(active)
}

export interface BrowserSectionViewProps {
  readonly id: string
  readonly caption: string
  readonly homes: readonly Workspace[]
  readonly nodes: readonly BrowserNode[]
  readonly emptyText: string
  readonly count: number
  /** The caption's right-hand text in place of the bare count ("1 body"). */
  readonly summary?: string
  /** Buttons drawn above the rows (Import, New folder). */
  readonly header?: React.ReactNode
  /** Buttons on the section's caption line (Parts: Import part). */
  readonly actions?: React.ReactNode
  /** A button under the empty text, for the first thing to do (Parts: Import part). */
  readonly emptyAction?: React.ReactNode
  /** Draw the rows without the collapsible caption (the Setups tree is the Browser's own body). */
  readonly bare?: boolean
  /** Draw nothing while the section has no rows (Stock, Workholding and Nests appear when they have something to list). */
  readonly hideWhenEmpty?: boolean
  /** A row dropped on the section's own empty space or its caption (moves it out of its folder). */
  onDropOnRoot?(dragId: string): void
  /** What a right-click on the caption opens a menu on (Parts: New folder). */
  readonly captionMenu?: MenuTarget
}

/** M3 B1: the caption line takes a right-click (its menu) and a dropped row (onDropOnRoot). */
function CaptionEvents(p: { menu?: MenuTarget; onDrop?(dragId: string): void; children: React.ReactNode }) {
  const menu = useRowMenu(p.menu ?? null)
  const onCaption = (e: React.SyntheticEvent): boolean => (e.target as Element).closest?.('.kit-section-head, .kit-section-header') != null
  return (
    <div
      className="ui2-browser-sectionwrap"
      onContextMenu={p.menu === undefined ? undefined : e => { if (onCaption(e)) menu.onContextMenu(e) }}
      onDragOver={p.onDrop === undefined ? undefined : e => { if (onCaption(e) && e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
      onDrop={p.onDrop === undefined ? undefined : e => {
        if (!onCaption(e)) return
        const id = e.dataTransfer.getData(DRAG_TYPE)
        if (id === '') return
        e.preventDefault()
        p.onDrop?.(id)
      }}
    >
      {p.children}
    </div>
  )
}

export function BrowserSectionView(p: BrowserSectionViewProps) {
  const t = useText('ui2-setup.wo3294')
  const frame = useBrowserFrame()
  const visible = useSectionVisible(p.homes)
  if (!visible) return null
  const searching = frame.query.trim() !== ''
  const nodes = pruneNodes(p.nodes, frame.query)
  if (searching && nodes.length === 0) return null
  if (p.hideWhenEmpty === true && p.count === 0) return null
  const body = (
    <>
      {p.header}
      <div
        className="ui2-browser-dropzone"
        data-testid={`browser-drop-${p.id}`}
        // P11-8: the rows are tree items, so their list is the tree a screen reader walks
        role={nodes.length === 0 ? undefined : 'tree'}
        aria-label={nodes.length === 0 ? undefined : p.caption}
        onDragOver={p.onDropOnRoot === undefined ? undefined : e => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }}
        onDrop={p.onDropOnRoot === undefined ? undefined : e => {
          const id = e.dataTransfer.getData(DRAG_TYPE)
          if (id === '') return
          e.preventDefault()
          p.onDropOnRoot?.(id)
        }}
      >
        {nodes.length === 0
          ? (
            <>
              <p className="ui2-browser-empty" data-testid={`browser-empty-${p.id}`}>{p.emptyText}</p>
              {p.emptyAction}
            </>
          )
          : <OwnTree><BrowserTree nodes={nodes} /></OwnTree>}
      </div>
      {searching && <span className="ui2-visually-hidden">{t('noMatch', { query: frame.query })}</span>}
    </>
  )
  if (p.bare === true) return <div className="ui2-browser-bare" data-testid={`browser-section-${p.id}`}>{body}</div>
  const section = (
    <Section
      caption={p.caption}
      summary={p.summary ?? String(p.count)}
      open={searching || isOpen(frame, `section:${p.id}`)}
      onToggle={() => browserFrame.toggle(`section:${p.id}`)}
      actions={p.actions}
      testId={`browser-section-${p.id}`}
    >
      {body}
    </Section>
  )
  if (p.captionMenu === undefined && p.onDropOnRoot === undefined) return section
  return <CaptionEvents menu={p.captionMenu} onDrop={p.onDropOnRoot}>{section}</CaptionEvents>
}
