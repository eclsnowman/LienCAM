// WO-3294: the Setup workspace's Browser sections. Nests live inside their Setup rows. Each
// maps the view-model's rows (src/store/slices/setup.ts) to the frame's nodes, with the same
// selection and the same actions the shipped tree runs.
import { projectRow } from './projectRow'
import { openNestEditor } from './NestContextSection'
import { design } from '../context-menu/editPart'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, TextField } from '../../components/kit'
import { textFor, useText } from '../../i18n'
import { useCamStore } from '../../store'
import { exportWorkholdingToFile } from '../../components/workholding/WorkholdingReuse'
import { objectPick } from './objectPick'
import { useClampUi } from '../../components/workholding/ClampEditor'
import {
  addAutoStockRow, addFixedStockRow, buildSetupBrowserModel, duplicatePart, getViewport, markWorkholding, setupCutTimeTexts,
  removePart, owningModelItemId, selectPart, togglePartVisible, type RowBadge, type SetupBrowserRow,
} from '../../store/slices/setup'
import { BrowserSectionView } from '../browser/BrowserSectionView'
import type { BrowserHoverAction, BrowserMenuItem, BrowserNode } from '../browser/types'
import { renaming, useRenamingKey } from './rename'
import { browserFrame } from '../browser/frameState'
import { buildBedTree, partChips, treeProjectOnBed } from './bedTree'
import { focusBed } from '../beds/bedMachineSync'
import type { Project } from '../../types'
import { bedsOf } from '../../lib/project/beds'
import { bedNodes } from './bedNodes'
import { partOfGeometry, type PartIdentity } from '../beds/sharedPart'
import { pickAndImport } from './importFile'
import { partPicks, usePartPicks } from './setupWorkflow'
import { newFolder } from './folderCommands'
import { originWordKey } from './originWords'
import { fmtArea, areaLabel, type Units } from '../../lib/ui/unitFormat'
import { units } from '../../lib/units'
import type { Loop2D } from '../../types'
import './setup.css'

type T = ReturnType<typeof useText<'ui2-setup.wo3294'>>

const BADGE_KEY = {
  edited: 'badgeEdited', stale: 'badgeStale', approx: 'badgeApprox', exact: 'badgeExact',
  locked: 'badgeLocked', hidden: 'badgeHidden', model: 'badgeModel', seed: 'badgeSeed',
} as const satisfies Record<RowBadge, string>

const ICON = {
  setup: 'setup-new', 'setup-stock': 'stock-auto', 'setup-origin': 'work-origin', 'setup-holding': 'vise',
  'stock-auto': 'stock-auto', 'stock-fixed': 'stock-fixed', 'stock-default': 'stock-auto',
  folder: 'block', part: 'step-file', layer: 'layer', 'mesh-edit': 'push-pull',
  vise: 'vise', clamp: 'clamps', 'holding-part': 'fixture', nest: 'nest', 'nest-part': 'import-part',
} as const satisfies Record<SetupBrowserRow['kind'], string>

const confirmRemove = async (name: string, t: T): Promise<boolean> =>
  useCamStore.getState().requestConfirm({
    title: t('removeTitle', { name }),
    body: t('removeBody'),
    confirmLabel: t('removeAction', { name }),
    cancelLabel: t('cancel'),
    tone: 'danger',
  })

function renameCommit(r: SetupBrowserRow, name: string): void {
  const s = useCamStore.getState()
  const clean = name.trim()
  if (clean === '') return
  switch (r.kind) {
    case 'setup': s.updateSetup(r.refId, { name: clean }); break
    case 'part': case 'holding-part': s.updateGeometryName(r.refId, clean); break
    case 'folder': s.renameGeometryFolder(r.refId, clean); break
    case 'layer': s.updateGeometryLayer(r.parentRefId ?? '', r.refId, { name: clean }); break
    case 'stock-fixed': s.updateFixedStock(r.refId, { name: clean }); break
    case 'stock-auto': s.updateAutoStock(r.refId, { name: clean }); break
    case 'nest': s.renameNest(r.refId, clean); break
    case 'vise': s.renameWorkholding(r.refId, clean); break
    default: break
  }
}

const RENAMABLE: ReadonlySet<SetupBrowserRow['kind']> = new Set(['setup', 'part', 'holding-part', 'folder', 'layer', 'stock-fixed', 'stock-auto', 'nest', 'vise'])

function menuFor(r: SetupBrowserRow, t: T, project: Project): BrowserMenuItem[] {
  const s = useCamStore.getState()
  const items: BrowserMenuItem[] = []
  const geo = () => project.geometry.find(g => g.id === r.refId)
  if (RENAMABLE.has(r.kind)) items.push({ id: 'rename', label: t('menuRename'), run: () => renaming.start(r.key) })
  switch (r.kind) {
    case 'setup':
      items.push({ id: 'edit', label: t('menuEdit'), run: () => s.openEditSetup(r.refId) })
      items.push({ id: 'remove', label: t('menuRemove'), danger: true, run: () => s.removeSetup(r.refId) })
      break
    case 'part': {
      const g = geo()
      if (!g) break
      if (r.facts.canDuplicate) items.push({ id: 'duplicate', label: t('menuDuplicate'), run: () => { void duplicatePart(g) } })
      items.push({ id: 'lock', label: r.facts.locked ? t('menuUnlock') : t('menuLock'), run: () => s.setGeometryLocked(g.id, !g.locked) })
      items.push({ id: 'workholding', label: t('menuMarkWorkholding'), run: () => markWorkholding(g.id, true) })
      // one part editor: Edit part lives in the part's object menu (withChips), never the old sketch editor
      // M3 B1: a new folder opens straight into rename
      items.push({ id: 'new-folder', label: t('menuNewFolder'), run: () => { newFolder(null) } })
      if (r.facts.canRemove) items.push({ id: 'remove', label: t('menuRemove'), danger: true, run: () => { void confirmRemove(g.name, t).then(ok => { if (ok) removePart(g) }) } })
      break
    }
    case 'holding-part': {
      const g = geo()
      if (g?.workholding) items.push({ id: 'unmark', label: t('menuUnmarkWorkholding'), run: () => markWorkholding(g.id, false) })
      break
    }
    case 'nest':
      items.push({ id: 'edit', label: t('menuEdit'), run: () => { openNestEditor(r.refId) } })
      items.push({ id: 'visibility', label: r.facts.hidden ? t('menuShow') : t('menuHide'), run: () => s.setNestVisible(r.refId, r.facts.hidden === true) })
      items.push({ id: 'recompute', label: t('menuRecompute'), run: () => s.recomputeNest(r.refId) })
      items.push({ id: 'explode', label: t('menuExplode'), run: () => s.explodeNest(r.refId) })
      items.push({ id: 'remove', label: t('menuRemove'), danger: true, run: () => s.removeNest(r.refId) })
      break
    case 'vise':
      items.push({ id: 'place-another', label: t('menuPlaceAnother'), run: () => { s.placeAnotherWorkholding(r.refId) } })
      items.push({ id: 'export', label: t('menuExport'), run: () => { void exportWorkholdingToFile(r.refId) } })
      items.push({ id: 'remove', label: t('menuRemove'), danger: true, run: () => s.removeWorkholding(r.refId) })
      break
    case 'mesh-edit':
      items.push({ id: 'remove', label: t('menuRemove'), danger: true, run: () => { void s.removeMeshEdit(r.parentRefId ?? '', r.refId) } })
      break
    default: break
  }
  return items
}

function hoverFor(r: SetupBrowserRow, t: T, project: Project): BrowserHoverAction[] {
  const s = useCamStore.getState()
  const actions: BrowserHoverAction[] = []
  if (r.kind === 'part') {
    const g = project.geometry.find(x => x.id === r.refId)
    if (g && r.facts.canToggleVisibility) {
      actions.push({ id: 'visible', label: r.facts.hidden ? t('show', { name: r.name }) : t('hide', { name: r.name }), icon: r.facts.hidden ? 'eye-off' : 'eye', run: () => togglePartVisible(g) })
    }
    // option C (the owner 11-05): one click on the part's Edit part opens it in Design (a sketch or
    // tool still open there asks first); a click on the row still picks it here
    const ref = { partId: r.refId, partKind: 'geometry' as const }
    if (g && design.canEditPart(ref, project)) {
      const m = textFor('ui2-context-menu.m3b3') as (k: string) => string
      actions.push({ id: 'edit-part', label: m('editInDesign'), icon: 'model-switch', run: () => design.editPart(ref) })
    }
  } else if (r.kind === 'layer') {
    actions.push({
      id: 'visible', label: r.facts.layerVisible ? t('hide', { name: r.name }) : t('show', { name: r.name }), icon: r.facts.layerVisible ? 'eye' : 'eye-off',
      run: () => s.toggleGeometryLayer(r.parentRefId ?? '', r.refId),
    })
    // M3 B1: the classic layer row's lock (blocks sketch editing; visibility and colour stay free)
    const lw = textFor('app-shell-settings-menus') as (k: string) => string
    actions.push({
      id: 'lock', label: r.facts.layerLocked ? lw('DesignTree.unlockLayer') : lw('DesignTree.lockLayer'), icon: r.facts.layerLocked ? 'lock' : 'unlock',
      run: () => s.updateGeometryLayer(r.parentRefId ?? '', r.refId, { locked: !r.facts.layerLocked }),
    })
  } else if (r.kind === 'setup') {
    // review A-07: the pencil renames the setup in place; its Work origin row edits the origin
    actions.push({ id: 'rename', label: t('menuRename'), icon: 'edit', run: () => renaming.start(r.key) })
  }
  return actions
}

function select(r: SetupBrowserRow, add = false): void {
  // A deliberate row pick takes Properties back even when its stored id is unchanged.
  projectRow.reset()
  const s = useCamStore.getState()
  switch (r.kind) {
    case 'setup':
      s.setSelectedStock(null); s.setActiveSetup(r.refId); s.setSelectedGeometry(null); getViewport()?.setSelectedPart?.(null)
      break
    case 'setup-stock': if (r.refId !== '') s.setSelectedStock(r.refId); break
    case 'setup-origin': s.openEditSetup(r.parentRefId ?? r.refId); break
    case 'stock-auto': case 'stock-fixed': s.setSelectedStock(r.refId); break
    case 'nest-part': selectPart(r.refId); break
    case 'part': case 'holding-part': {
      if (r.parentRefId !== undefined && r.kind !== 'part') break
      // W1: Ctrl/Shift-click adds a part to (or drops it from) the picks New setup from these takes
      const picked = r.kind === 'part' ? partPicks.click(r.refId, add) : [r.refId]
      selectPart(picked.includes(r.refId) ? r.refId : picked[picked.length - 1] ?? null)
      break
    }
    case 'layer': s.setSelectedLayer(r.refId, r.parentRefId ?? null); break
    case 'folder': s.setBrepSelections([]); s.setSelectedFolder(r.refId, 'geometry'); break
    case 'nest': objectPick.pickBed(null); useClampUi.getState().selectClamp(null); s.setSelectedNest(r.refId); break
    default: break
  }
}

function isSelected(r: SetupBrowserRow, viewer: ReturnType<typeof useCamStore.getState>['viewer'], activeSetupId: string | null, editingSetupId: string | null, picks: readonly string[] = []): boolean {
  // while the Work origin card edits a setup, that setup's Work origin row is the lit one (M1 picture)
  if (editingSetupId !== null) return r.kind === 'setup-origin' && r.parentRefId === editingSetupId
  switch (r.kind) {
    case 'setup': return viewer.setupSelectionDismissed !== true && activeSetupId === r.refId && viewer.selectedGeometryId === null && viewer.selectedStockId === null && viewer.selectedNestId === null
    case 'stock-auto': case 'stock-fixed': return viewer.selectedStockId === r.refId
    case 'nest-part': return viewer.selectedGeometryId === r.refId
    case 'part': case 'holding-part': return viewer.selectedGeometryId === r.refId || (r.kind === 'part' && picks.includes(r.refId))
    case 'nest': return viewer.selectedNestId === r.refId
    case 'folder': return viewer.selectedFolderId === r.refId
    case 'layer': return viewer.selectedLayerId === r.refId
    default: return false
  }
}

/** M3 B8: a stock row whose stock has no size yet (an auto stock with no parts) says so. */
function noSizeMeta(r: SetupBrowserRow): string | undefined {
  const sized = r.kind === 'stock-auto' || (r.kind === 'setup-stock' && r.refId !== '' && r.name !== '')
  return sized ? textFor('ui2-setup.m3b8')('stockNoSize') : undefined
}

function toNode(
  r: SetupBrowserRow, project: Project, t: T, renamingKey: string | null,
  viewer: ReturnType<typeof useCamStore.getState>['viewer'], activeSetupId: string | null,
  cutText: ReadonlyMap<string, string>, editingSetupId: string | null, picks: readonly string[] = [],
): BrowserNode {
  // the Work origin row reads as in the M1 picture: "Work origin", with the origin kind as its meta
  // review C-18: named by where the zero is (corner, centre, side centre), not by how it was bound
  const originSetup = r.kind === 'setup-origin' ? project.setups.find(s => s.id === r.refId) : undefined
  const originMeta = r.kind !== 'setup-origin' ? undefined
    : originSetup ? t(originWordKey(originSetup)) : t(`origin${r.name[0].toUpperCase()}${r.name.slice(1)}` as 'originCorner')
  const nw = textFor('ui2-setup-tree.m3b1')
  const nest = r.kind === 'nest' ? project.nests?.find(n => n.id === r.refId) : undefined
  const names = (nest?.sources ?? []).map(s => project.geometry.find(g => g.id === s.geometryId)?.name ?? s.geometryId)
  const name = nest ? nw('nestGroup', { name: nest.name, n: nest.placements?.length ?? 0, parts: names.length === 1 ? names[0] : nw('nestParts') }) : r.kind === 'setup-origin' ? t('cardWorkOrigin')
    : r.kind === 'setup-stock' && r.name === '' ? t('noStock') : r.name
  const editing = renamingKey === r.key
  const partBox = r.kind === 'part' ? project.geometry.find(g => g.id === r.refId)?.boundingBox : undefined
  const partSize = partBox ? `${(['x', 'y', 'z'] as const).map(a => units.formatLength(partBox.max[a] - partBox.min[a], { withUnit: false, trim: true })).join(' x ')} ${units.unitLabel('length')}` : r.meta
  return {
    key: r.key,
    name,
    tip: r.kind === 'part' ? partSize : r.kind === 'nest' ? nw('nestGroupHint', { name: r.name }) : r.kind === 'nest-part' ? nw('nestSeedHint') : undefined,
    startsOpen: r.kind === 'nest' ? false : undefined,
    meta: r.kind === 'part' ? undefined : r.kind === 'setup' && cutText.has(r.refId) ? `${cutText.get(r.refId)} · ${r.meta ?? ''}` : originMeta ?? r.meta ?? noSizeMeta(r),
    icon: ICON[r.kind],
    status: r.status,
    muted: r.muted,
    selected: isSelected(r, viewer, activeSetupId, editingSetupId, picks),
    searchText: r.facts.format,
    // every row here is a part, so no row is tagged as a model (one part, however it was made)
    badges: r.badges.filter(b => b !== 'model').map(b => t(BADGE_KEY[b])),
    hoverActions: hoverFor(r, t, project),
    // M3 B1: a folder's (and a layer's) more button and right-click open one menu: New subfolder,
    // Rename, Remove (a layer: Edit in Sketch, Convert to model, Rename, Colour, Lock, Delete)
    menu: r.kind === 'folder' || r.kind === 'layer' ? undefined : menuFor(r, t, project),
    menuTarget: r.kind === 'folder' ? { kind: 'part-folder', folderId: r.refId }
      : r.kind === 'layer' ? { kind: 'part-layer', geometryId: r.parentRefId ?? '', layerId: r.refId } : undefined,
    onSelect: how => select(r, how?.add === true),
    dragId: r.kind === 'part' ? r.refId : undefined,
    onDropOn: r.kind === 'folder' ? (id: string) => fileInto(id, r.refId) : undefined,
    // review A-07: a double-click opens the setup's own panel, as a click does
    onOpen: r.kind === 'setup' ? () => select(r) : r.kind === 'nest' ? () => openNestEditor(r.refId) : undefined,
    editor: editing ? (
      <RenameField initial={r.name} label={t('menuRename')} onCommit={v => { renameCommit(r, v); renaming.stop() }} onCancel={renaming.stop} />
    ) : undefined,
    children: r.children.map(c => toNode(c, project, t, renamingKey, viewer, activeSetupId, cutText, editingSetupId, picks)),
  }
}

function RenameField(p: { initial: string; label: string; onCommit(v: string): void; onCancel(): void }) {
  // Enter commits, Escape cancels
  const [value, setValue] = useState(p.initial)
  return (
    <form onSubmit={e => { e.preventDefault(); p.onCommit(value) }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); p.onCancel() } }}>
      <TextField testId="browser-rename" ariaLabel={p.label} value={value} onChange={setValue} />
    </form>
  )
}

function useSetupNodes(override?: Project, bedId?: string) {
  const t = useText('ui2-setup.wo3294')
  const liveProject = useCamStore(s => s.project)
  const project = override ?? liveProject
  const viewer = useCamStore(s => s.viewer)
  const rename = useRenamingKey()
  const renamingKey = bedId && override?.activeBedId !== liveProject.activeBedId ? null : rename
  const model = useMemo(() => buildSetupBrowserModel(project), [project])
  const activeSetupId = project.activeSetupId
  const cutText = useMemo(() => setupCutTimeTexts(project), [project])
  const editingSetupId = useCamStore(s => (s.activeModal === 'edit-setup' ? s.editingSetupId : null))
  const picks = usePartPicks()
  const map = (rows: readonly SetupBrowserRow[], source = project) => scopeBedNodes(rows.map(r => toNode(r, source, t, renamingKey, viewer, activeSetupId, cutText, editingSetupId, picks)), bedId, override === undefined || override.activeBedId === liveProject.activeBedId)
  return { t, model, map }
}

/** M3 B1: the Project tree: beds, the gear on their tables, and their setups. The beds are the top
 *  rows (the project itself is the document tab, whose right-click holds the project's menu). The
 *  active setup opens and the other setups fold each time the active setup changes. */
export function SetupsSection() {
  const { t, map } = useSetupNodes()
  const tt = useText('ui2-setup-tree.m3b1')
  const project = useCamStore(s => s.project)
  const selectedGeometryId = useCamStore(s => s.viewer.selectedGeometryId)
  const selectedClampId = useClampUi(s => s.selectedClampId)
  const activeSetupId = project.activeSetupId
  useEffect(() => { foldOtherSetups() }, [activeSetupId])
  const tree = useMemo(() => buildBedTree(project), [project])
  const nodes = tree.flatMap(b => {
    const model = buildSetupBrowserModel(b.project)
    const base = new Map(map(model.setups, b.project).map(n => [n.key, n]))
    const names = new Map(b.project.setups.map(x => [x.id, x.name]))
    const nodes = bedNodes([b], id => names.get(id) ?? id, {
      project: b.project,
      t: (key, vars) => (tt as (k: string, v?: Record<string, string | number>) => string)(key, vars),
      setupNode: id => base.get(`setup:${id}`),
      nestNode: id => map(model.nests, b.project).find(n => n.key === `nest:${id}`),
      selectedNestId: b.active ? useCamStore.getState().viewer.selectedNestId : null,
      selectedGeometryId: b.active ? selectedGeometryId : null,
      selectedClampId: b.active ? selectedClampId : null,
      viseMenu: { placeAnother: t('menuPlaceAnother'), exportFile: t('menuExport'), remove: t('menuRemove') },
    })
    // Keep legacy single-bed section ids while namespacing independent sections.
    const id = tree.length === 1 ? undefined : b.bed.id
    const scoped = project.activeBedId ? b.project : treeProjectOnBed(project, b.bed.id)
    return scopeBedNodes(nodes.map(n => ({ ...n,
      startsOpen: true,
      contentSearchText: [t('sectionParts'), t('sectionWorkholding'), t('sectionNests'), ...scoped.geometry.map(g => g.name), ...(scoped.modelItems ?? []).map(m => m.name), ...(scoped.nests ?? []).map(n => n.name)].join(' '),
      content: <BedContents project={scoped} bedId={b.bed.id} sectionId={id} />,
    })), b.bed.id, b.active)
  })
  return <BrowserSectionView id="setups" bare caption={t('sectionSetups')} homes={['setup']} count={1} nodes={nodes} emptyText={t('emptySetups')} />
}

/** Forget hand toggles on setup rows, so each follows its own start again: the active setup open,
 *  the others folded. */
function foldOtherSetups(): void {
  browserFrame.forget(key => key.startsWith('setup:') || key.includes('/setup:'))
}

/** A STEP import's progress (and its Cancel) is on the one progress card (WO-3375, ../jobs); a
 *  failure stays named here, above the parts, until dismissed (clicking it). */
function ImportStatus() {
  const t = useText('ui2-setup.wo3294')
  const error = useCamStore(s => s.brepImportError)
  const dismiss = useCamStore(s => s.setBrepImportError)
  if (!error) return null
  return (
    <div className="ui2-browser-frame-row">
      <button type="button" className="ui2-alert" data-testid="brep-import-error" data-tooltip={t('clickToDismiss')} onClick={() => dismiss(null)}>{error}</button>
    </div>
  )
}

/** M3 B1: a part row carries the A/B chips of the setups that link it, when more than one does.
 *  M3 B10: and stands for its part (a model's body for its model item), so it opens the part's
 *  right-click menu and takes the violet outline with the part's links. */
function withChips(nodes: readonly BrowserNode[], chipsOf: (partId: string) => BrowserNode['chips'], partOf: (geometryId: string) => PartIdentity | null): BrowserNode[] {
  return nodes.map(n => {
    const id = n.key.startsWith('part:') ? n.key.slice('part:'.length) : null
    const part = id === null ? null : partOf(id)
    return {
      ...n,
      chips: id !== null ? chipsOf(id) : n.chips,
      objectRef: part === null ? n.objectRef : { kind: 'part', partId: part.partId, partKind: part.partKind },
      // one part, one menu: the more button opens the same menu as the right-click (Edit part first)
      menu: part === null ? n.menu : undefined,
      children: n.children === undefined ? undefined : withChips(n.children, chipsOf, partOf),
    }
  })
}

/** A dragged row's id: a part's geometry id, or `model-item:<id>` for an empty model. */
function fileInto(dragId: string, folderId: string | null): void {
  const s = useCamStore.getState()
  if (dragId.startsWith('model-item:')) s.setModelItemFolderId(dragId.slice('model-item:'.length), folderId)
  else s.setGeometryFolderId(dragId, folderId)
}

interface PartExtras {
  readonly project: ReturnType<typeof useCamStore.getState>['project']
  readonly renamingKey: string | null
  readonly units: Units
  /** This lane's words (the tree's counts and group names). */
  words(key: string, params?: Record<string, string | number>): string
  rename(initial: string, commit: (name: string) => void): ReactNode
}

/** The classic tree's name for a loop: its own name, else its kind and area. */
function loopName(loop: Loop2D, units: Units): string {
  const w = textFor('app-shell-settings-menus') as (k: string, p?: Record<string, string>) => string
  if (loop.name?.trim()) return loop.name.trim()
  if (loop.type === 'open') return w('DesignTree.openPath')
  const area = `${fmtArea(loop.area, units)} ${areaLabel(units)}`
  return w(loop.type === 'hole' ? 'DesignTree.hole' : 'DesignTree.contour', { area })
}

/** An empty model (no body yet): a row of its own, as in the classic tree; double-click opens it. */
function emptyModelNode(item: { id: string; name: string }, x: PartExtras): BrowserNode {
  return {
    key: `model-item:${item.id}`,
    name: item.name,
    icon: 'model-switch',
    objectRef: { kind: 'part', partId: item.id, partKind: 'model-item' },
    dragId: `model-item:${item.id}`,
    onOpen: () => design.editPart({ partId: item.id, partKind: 'model-item' }),
    editor: x.renamingKey === `model-item:${item.id}` ? x.rename(item.name, n => useCamStore.getState().renameModelItem(item.id, n)) : undefined,
  }
}

/** M3 B1: a folder's meta: the parts in it, in words. */
function folderMeta(folderId: string, x: PartExtras): string {
  const n = x.project.geometry.filter(g => g.folderId === folderId).length
  return n === 0 ? x.words('folderEmpty') : x.words(n === 1 ? 'partCountOne' : 'partCount', { n })
}

/** M3 B1: the outlines an operation's face or edge pick made on a part ("Face 2 loops") go under one
 *  closed "Picked outlines" row that says where they came from, as the classic tree grouped them
 *  under Derived geometry; the part's own layers stay at the top. */
function withPickedGroup(geoId: string, kids: readonly BrowserNode[], x: PartExtras): BrowserNode[] {
  const geo = x.project.geometry.find(g => g.id === geoId)
  const derived = new Set((geo?.layers2d ?? []).filter(l => l.derived === true).map(l => `layer:${geoId}:${l.id}`))
  const picked = kids.filter(k => derived.has(k.key))
  if (picked.length === 0) return [...kids]
  return [
    ...kids.filter(k => !derived.has(k.key)),
    {
      key: `picked:${geoId}`,
      name: x.words('pickedOutlines'),
      icon: 'layer',
      meta: x.words(picked.length === 1 ? 'pickedOutlineCountOne' : 'pickedOutlineCount', { n: picked.length }),
      searchText: x.words('pickedOutlinesHint'),
      startsOpen: false,
      children: picked,
    },
  ]
}

/** M3 B1: what the classic Parts tree had that the view-model rows do not carry: a layer's loops
 *  (closed until opened; each with Rename and Move to layer), the empty models, and the model
 *  rename editor on a model's body row. */
function withPartExtras(nodes: readonly BrowserNode[], x: PartExtras): BrowserNode[] {
  const items = x.project.modelItems ?? []
  // a drawing adopted as a part (Edit part on a DXF or SVG) carries the part on its own row
  // (partItemId), so it is not an empty model: listing it too put a stray row under the parts
  const empty = items.filter(item => !x.project.geometry.some(g => owningModelItemId(g) === item.id || g.partItemId === item.id))
  let modelEditorShown = false
  const walk = (list: readonly BrowserNode[]): BrowserNode[] => list.map(n => {
    if (n.key.startsWith('layer:')) {
      const [, geoId, layerId] = n.key.split(':')
      const geo = x.project.geometry.find(g => g.id === geoId)
      const loops = (geo?.loops ?? []).filter(l => l.layerId === layerId)
      return {
        ...n,
        // M3 B1: the meta says what the number counts ("2 loops", not "2")
        meta: x.words(loops.length === 1 ? 'loopCountOne' : 'loopCount', { n: loops.length }),
        startsOpen: false,
        children: loops.map(loop => {
          const key = `loop:${geoId}:${loop.id}`
          return {
            key,
            name: loopName(loop, x.units),
            icon: loop.type === 'hole' ? 'hole' : 'form-loop',
            menuTarget: { kind: 'part-loop', geometryId: geoId, loopId: loop.id } as const,
            editor: x.renamingKey === key ? x.rename(loop.name ?? '', name => useCamStore.getState().updateGeometryLoopName(geoId, loop.id, name)) : undefined,
          }
        }),
      }
    }
    const ref = n.objectRef
    let editor = n.editor
    if (!modelEditorShown && ref?.kind === 'part' && ref.partKind === 'model-item' && x.renamingKey === `model-item:${ref.partId}`) {
      const item = items.find(m => m.id === ref.partId)
      if (item) { modelEditorShown = true; editor = x.rename(item.name, name => useCamStore.getState().renameModelItem(item.id, name)) }
    }
    const folderId = n.key.startsWith('folder:') ? n.key.slice('folder:'.length) : null
    const walked = n.children === undefined ? undefined : walk(n.children)
    const kids = n.key.startsWith('part:') && walked !== undefined ? withPickedGroup(n.key.slice('part:'.length), walked, x) : walked
    const extra = folderId === null ? [] : empty.filter(item => item.folderId === folderId).map(item => emptyModelNode(item, x))
    const all = kids === undefined && extra.length === 0 ? undefined : [...(kids ?? []), ...extra]
    // M3 B1: a folder says how many parts it holds in words ("3 parts", "empty")
    const meta = folderId === null ? n.meta : folderMeta(folderId, x)
    return { ...n, meta, editor, children: all }
  })
  const out = walk(nodes)
  // empty models at the top level sit after the folders, before the loose parts (classic order)
  const top = empty.filter(item => (item.folderId ?? null) === null).map(item => emptyModelNode(item, x))
  const firstPart = out.findIndex(n => !n.key.startsWith('folder:'))
  const at = firstPart < 0 ? out.length : firstPart
  return [...out.slice(0, at), ...top, ...out.slice(at)]
}

export function PartsSection({ project: override, bedId, sectionId }: BedContentProps = {}) {
  const { t, model, map } = useSetupNodes(override, bedId)
  const tt = useText('ui2-setup-tree.m3b1')
  const liveProject = useCamStore(s => s.project)
  const project = override ?? liveProject
  const importing = useCamStore(s => s.brepImportStatus !== null)
  const rename = useRenamingKey()
  const renamingKey = bedId && project.activeBedId !== liveProject.activeBedId ? null : rename
  const units = useCamStore(s => s.appSettings.displayUnits)
  const chipsOf = (partId: string): BrowserNode['chips'] => {
    const list = partChips(project, partId)
    if (list.length < 2) return undefined
    const names = new Map(project.setups.map(x => [x.id, x.name]))
    return list.map(c => ({ id: c.setupId, label: c.letter, filled: c.active, title: tt('chipTitle', { setup: names.get(c.setupId) ?? c.setupId }) }))
  }
  const extras: PartExtras = {
    project, renamingKey, units,
    words: (key, params) => (tt as (k: string, p?: Record<string, string | number>) => string)(key, params),
    rename: (initial, commit) => (
      <RenameField initial={initial} label={t('menuRename')} onCommit={v => { if (v.trim() !== '') commit(v.trim()); renaming.stop() }} onCancel={renaming.stop} />
    ),
  }
  return (
    <BrowserSectionView
      id={sectionId ? `parts:${sectionId}` : "parts"} caption={t('sectionParts')} homes={['setup', 'sketch']} count={model.counts.parts} nodes={scopeBedNodes(withPartExtras(withChips(map(model.parts), chipsOf, id => partOfGeometry(project, id)), extras), bedId, project.activeBedId === liveProject.activeBedId)}
      summary={t(model.counts.parts === 1 ? 'bodyCountOne' : 'bodyCount', { n: model.counts.parts })}
      emptyText={tt('partsEmpty')}
      header={<ImportStatus />}
      // the same import as the ribbon's Part and Stock > STEP / STL
      // M3 B1: and New folder beside it, so folders can be found (a right-click on the caption offers it too)
      actions={(
        <>
          <Button kind="momentary" form="icon" icon="folder" emphasis="ghost" testId="parts-new-folder" label={t('menuNewFolder')} onPress={() => { newFolder(null) }} />
          <Button kind="momentary" form="icon" icon="file-import" emphasis="ghost" testId="parts-import" label={tt('importPart')} onPress={() => pickAndImport('part')} />
        </>
      )}
      captionMenu={{ kind: 'parts-section' }}
      // while a part imports, the progress card is the next thing to look at, not the button
      emptyAction={importing ? undefined : <Button kind="momentary" form="small" icon="file-import" testId="parts-import-empty" label={tt('importPart')} onPress={() => pickAndImport('part')} />}
      onDropOnRoot={id => fileInto(id, null)}
    />
  )
}

/** M3 B1: workholding the Project tree does not hold: a vise on no bed's table, or a body marked as
 *  workholding that no vise or clamp uses. Vises on a table and clamps (hold-downs) are rows of the tree. */
export function WorkholdingSection({ project: override, bedId, sectionId }: BedContentProps = {}) {
  const { t, model, map } = useSetupNodes(override, bedId)
  const liveProject = useCamStore(s => s.project)
  const project = override ?? liveProject
  const onTables = new Set(bedsOf(project).flatMap(b => b.tableItemIds))
  const rows = model.workholding.filter(r => r.kind !== 'clamp' && !(r.kind === 'vise' && onTables.has(r.refId)))
  return <BrowserSectionView id={sectionId ? `workholding:${sectionId}` : "workholding"} hideWhenEmpty caption={t('sectionWorkholding')} homes={['setup']} count={rows.length} nodes={map(rows)} emptyText={t('emptyWorkholding')} />
}


export { addAutoStockRow, addFixedStockRow }

interface BedContentProps {
  project?: Project
  bedId?: string
  sectionId?: string
}

function scopeBedNodes(nodes: readonly BrowserNode[], bedId?: string, active = true): BrowserNode[] {
  return nodes.map(n => ({ ...n,
    frameKey: bedId ? `${bedId}/${n.key}` : n.frameKey,
    selected: active && n.selected,
    beforeAction: bedId ? () => { focusBed(bedId) } : n.beforeAction,
    // Group rows and empty model rows also select their owning workspace.
    onSelect: n.onSelect ?? (bedId ? () => { focusBed(bedId) } : undefined),
    children: n.children ? scopeBedNodes(n.children, bedId, active) : undefined,
  }))
}

function BedContents(props: BedContentProps) {
  return <div className="ui2-bed-contents" onClickCapture={e => {
    const target = e.target as HTMLElement
    if (target.closest('.kit-section-header, .kit-browserrow-chevron')) return
    if (props.bedId && target.closest('button, input')) focusBed(props.bedId)
  }} onContextMenuCapture={() => { if (props.bedId) focusBed(props.bedId) }} onDropCapture={() => { if (props.bedId) focusBed(props.bedId) }}>
    <PartsSection {...props} />
    <WorkholdingSection {...props} />
  </div>
}
