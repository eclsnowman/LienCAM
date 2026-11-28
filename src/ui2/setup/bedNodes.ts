// M3 B1: the Project tree's rows. Maps the bed tree (./bedTree) to the Browser's nodes: a bed, its
// "On the table" gear, and each setup with Work origin, Stock, part links (A/B chips), gear links,
// Hold-downs and Operations. The setup row and its Work origin and Stock rows are the WO-3294 rows,
// with their selection and actions, handed in by the Setups section.
import { nestHome, placementOfLink } from './nestMembership'
import { linkModelRows } from '../../store/configurationRows'
import { useCamStore } from '../../store'
import { resolveOwningModelItemId, selectPart } from '../../store/slices/setup'
import { exportWorkholdingToFile } from '../../components/workholding/WorkholdingReuse'
import { rowDrawnInstanceIds } from '../../lib/workholding/reuse'
import { selectClamp, useClampUi } from '../../components/workholding/ClampEditor'
import type { NestRecord, Project } from '../../types'
import { isObjectHidden } from '../../lib/project/beds'
import type { ProjectObjectRef } from '../../types/beds'
import type { BrowserChip, BrowserHoverAction, BrowserMenuItem, BrowserNode } from '../browser/types'
import type { BedTreeBed, BedTreeGearLink, BedTreeHoldDown, BedTreeLink, BedTreeSetup, BedTreeStockMember, BedTreeTableItem, SetupChip } from './bedTree'
import { treeVisibility } from './treeVisibility'
import { profileRowOfPart } from '../../lib/project/parts'
import { design } from '../context-menu/editPart'
import { textFor } from '../../i18n'
import { focusBed } from '../beds/bedMachineSync'
import { objectPick } from './objectPick'

type Words = (key: BedWordKey, vars?: Record<string, string | number>) => string

export type BedWordKey =
  | 'bedName' | 'bedSetupCount' | 'bedSetupCountOne' | 'bedTip' | 'setupTip' | 'onTheTable' | 'gearLocked' | 'gearHole' | 'gearSlot' | 'gearCorner' | 'gearOpen' | 'gearOff'
  | 'linkTurnedX' | 'linkTurnedY' | 'holdDowns' | 'holdDownsOnEdge' | 'holdDownAlong' | 'operations'
  | 'chipTitle' | 'show' | 'hide' | 'linkInSetup' | 'memberOfStock'

/** What the Setups section hands the tree: its words, the WO-3294 setup rows, and the selection. */
export interface BedNodeContext {
  readonly project?: Project
  readonly t: Words
  /** The WO-3294 node of a setup (its Work origin and Stock rows as children). */
  setupNode(setupId: string): BrowserNode | undefined
  nestNode?(nestId: string): BrowserNode | undefined
  readonly selectedNestId?: string | null
  readonly selectedGeometryId: string | null
  readonly selectedClampId: string | null
  /** The vise words of the WO-3294 menu (Place another, Export, Remove). */
  readonly viseMenu: { placeAnother: string; exportFile: string; remove: string }
}

/** Selecting a bed works on it: its first setup becomes the active one, unless one of its setups
 *  already is. */
function activateBed(b: BedTreeBed): void {
  focusBed(b.bed.id)
  objectPick.pickBed(b.bed.id)
}

/** The eye on a row. */
function eye(ref: ProjectObjectRef, name: string, t: Words, project?: Project): BrowserHoverAction[] {
  const hidden = hiddenNow(ref, project)
  return [{ id: 'visible', label: hidden ? t('show', { name }) : t('hide', { name }), icon: hidden ? 'eye-off' : 'eye', run: () => treeVisibility.toggle(ref) }]
}

const hiddenNow = (ref: ProjectObjectRef, project?: Project): boolean => project ? isObjectHidden(project, ref) : treeVisibility.isHidden(ref)

function chips(list: readonly SetupChip[], setupName: (id: string) => string, t: Words): BrowserChip[] {
  return list.map(c => ({ id: c.setupId, label: c.letter, filled: c.active, title: t('chipTitle', { setup: setupName(c.setupId) }) }))
}

function viseMenu(instanceId: string, ctx: BedNodeContext): BrowserMenuItem[] {
  const s = useCamStore.getState()
  return [
    { id: 'place-another', label: ctx.viseMenu.placeAnother, run: () => { s.placeAnotherWorkholding(instanceId) } },
    { id: 'export', label: ctx.viseMenu.exportFile, run: () => { void exportWorkholdingToFile(instanceId) } },
    { id: 'remove', label: ctx.viseMenu.remove, danger: true, run: () => s.removeWorkholding(instanceId) },
  ]
}

/** What a piece of table gear is mated to (plan page: "plate C3"), else whether it is locked. */
function mateText(item: BedTreeTableItem, t: Words): string | undefined {
  const target = item.instance.tableMate?.target
  if (target?.kind === 'grid-hole') return t('gearHole', { hole: target.hole })
  if (target?.kind === 't-slot') return t('gearSlot', { slot: target.slot })
  if (target?.kind === 'table-corner') return t('gearCorner')
  return item.locked ? t('gearLocked') : undefined
}

function tableItemNode(bedId: string, item: BedTreeTableItem, ctx: BedNodeContext): BrowserNode {
  const project = ctx.project ?? useCamStore.getState().project
  const ref: ProjectObjectRef = { kind: 'table-item', bedId, instanceId: item.instance.id }
  const name = item.definition.name
  const body = item.definition.components.find(c => !c.joint) ?? item.definition.components[0]
  return {
    key: `table-item:${bedId}:${item.instance.id}`,
    objectRef: ref,
    name,
    icon: item.definition.kind === 'fixture' ? 'fixture' : 'vise',
    meta: mateText(item, ctx.t),
    muted: hiddenNow(ref, ctx.project),
    selected: ctx.selectedClampId === item.instance.id || (ctx.selectedClampId === null
      && rowDrawnInstanceIds(project.workholding).has(item.instance.id)
      && ctx.selectedGeometryId !== null && item.definition.components.some(c => c.geometryId === ctx.selectedGeometryId)),
    // the gear is selected through its fixed body, as the view selects it
    onSelect: body === undefined ? undefined : () => selectClamp(item.instance.id),
    hoverActions: eye(ref, name, ctx.t, ctx.project),
    menu: item.definition.kind === 'clamp' ? undefined : viseMenu(item.instance.id, ctx),
  }
}

/** The row a part link stands for in its stock: the imported row, or (Architect follow-up on C-21) a
 *  part made in Design's own profile row, so that part also shows once. */
function linkRowId(l: BedTreeLink, project = useCamStore.getState().project): string | null {
  if (l.link.partKind === 'geometry') return l.link.partId
  return profileRowOfPart(project, l.link.partId)?.id ?? null
}

/** Every row that stands for a link's part in a stock: the imported row, a flat part's profile row
 *  or a 3D part's bodies (a new part joins its stock by its bodies). */
function linkRowIds(l: BedTreeLink, project = useCamStore.getState().project): string[] {
  if (l.link.partKind === 'geometry') return [l.link.partId]
  const flat = profileRowOfPart(project, l.link.partId)
  return [...(flat ? [flat.id] : []), ...linkModelRows(project, l.link, g => resolveOwningModelItemId(g) === l.link.partId).map(g => g.id)]
}

/** Option C (the owner 11-05): the part's Edit part, one click from the setup's row (a click on the
 *  row still picks the part here); a sketch or tool open in Design asks first. */
function editPart(l: BedTreeLink, project?: Project): BrowserHoverAction[] {
  const ref = { partId: l.link.partId, partKind: l.link.partKind }
  if (!design.canEditPart(ref, project)) return []
  const m = textFor('ui2-context-menu.m3b3') as (k: string) => string
  return [{ id: 'edit-part', label: m('editInDesign'), icon: 'model-switch', run: () => design.editPart(ref) }]
}

function linkNode(setupId: string, l: BedTreeLink, setupName: (id: string) => string, ctx: BedNodeContext, inStock: ReadonlySet<string>): BrowserNode {
  const ref: ProjectObjectRef = { kind: 'part-link', setupId, linkId: l.link.id }
  const geometry = linkRowId(l, ctx.project)
  return {
    key: `part-link:${setupId}:${l.link.id}`,
    objectRef: ref,
    name: l.name,
    icon: 'step-file',
    // W2e (spec 6.7, a thing is one row): the part shows once, here; that it is in the setup's stock
    // is a detail on this row, not a second row under the stock
    meta: [linkRowIds(l, ctx.project).some(id => inStock.has(id)) ? ctx.t('memberOfStock') : null, l.turn === 'x' ? ctx.t('linkTurnedX') : l.turn === 'y' ? ctx.t('linkTurnedY') : null].filter(Boolean).join(' · ') || undefined,
    chips: l.chips.length > 1 ? chips(l.chips, setupName, ctx.t) : undefined,
    muted: hiddenNow(ref, ctx.project),
    selected: geometry !== null && ctx.selectedGeometryId === geometry,
    hoverActions: [...eye(ref, l.name, ctx.t, ctx.project), ...editPart(l, ctx.project)],
    onSelect: geometry === null ? undefined : () => selectPart(geometry),
  }
}

function stockMemberNode(setupId: string, m: BedTreeStockMember, setupName: (id: string) => string, ctx: BedNodeContext): BrowserNode {
  return {
    key: `stock-member:${setupId}:${m.geometryId}`,
    objectRef: { kind: 'part', partId: m.geometryId, partKind: 'geometry' },
    name: m.name,
    icon: 'step-file',
    meta: ctx.t('memberOfStock'),
    chips: m.chips.length > 1 ? chips(m.chips, setupName, ctx.t) : undefined,
    selected: ctx.selectedGeometryId === m.geometryId,
    onSelect: () => selectPart(m.geometryId),
  }
}

function gearLinkNode(bedId: string, setupId: string, g: BedTreeGearLink, ctx: BedNodeContext): BrowserNode {
  const project = ctx.project ?? useCamStore.getState().project
  const ref: ProjectObjectRef = { kind: 'table-item', bedId, instanceId: g.instance.id, setupId }
  const name = g.definition.name
  return {
    // the WO-3294 key of a setup's vise row
    key: `setup-holding:${setupId}:${g.instance.id}`,
    objectRef: ref,
    selected: ctx.selectedClampId === g.instance.id || (ctx.selectedClampId === null
      && rowDrawnInstanceIds(project.workholding).has(g.instance.id)
      && ctx.selectedGeometryId !== null && g.definition.components.some(c => c.geometryId === ctx.selectedGeometryId)),
    onSelect: () => { useCamStore.getState().setActiveSetup(setupId); selectClamp(g.instance.id) },
    name,
    icon: g.definition.kind === 'fixture' ? 'fixture' : 'vise',
    meta: g.off ? ctx.t('gearOff') : g.openingMm !== null ? ctx.t('gearOpen', { mm: Math.round(g.openingMm * 100) / 100 }) : undefined,
    muted: g.off || hiddenNow(ref, ctx.project),
    hoverActions: eye(ref, name, ctx.t, ctx.project),
  }
}

function holdDownNode(setupId: string, h: BedTreeHoldDown, ctx: BedNodeContext): BrowserNode {
  const ref: ProjectObjectRef = { kind: 'hold-down', setupId, instanceId: h.instance.id }
  const name = h.number === null ? h.definition.name : `${h.definition.name} ${h.number}`
  return {
    key: `hold-down:${setupId}:${h.instance.id}`,
    objectRef: ref,
    name,
    icon: 'clamps',
    meta: h.alongPercent === null ? undefined : ctx.t('holdDownAlong', { percent: h.alongPercent }),
    muted: hiddenNow(ref, ctx.project),
    selected: ctx.selectedClampId === h.instance.id,
    // selecting the clamp opens its card, as the view does
    onSelect: () => selectClamp(h.instance.id),
    hoverActions: eye(ref, name, ctx.t, ctx.project),
  }
}

/** One row per placed instance. The first placement of each source is its seed row,
 *  which keeps the route to the owned toolpath source without adding an extra instance. */
function nestInstanceNodes(base: BrowserNode, nest: NestRecord, project: Project, links: ReadonlyMap<string, BrowserNode> = new Map()): BrowserNode[] {
  const seen = new Set<string>()
  const nw = textFor('ui2-setup-tree.m3b1')
  return nest.placements.map((pl, i) => {
    const first = !seen.has(pl.partId)
    seen.add(pl.partId)
    const seed = first ? base.children?.find(n => n.key === `nest-part:${nest.id}:${pl.partId}`) : undefined
    if (seed) return seed
    return links.get(pl.instanceId) ?? {
      key: `nest-copy:${nest.id}:${pl.instanceId}`,
      name: project.geometry.find(g => g.id === pl.partId)?.name ?? pl.partId,
      icon: 'import-part', meta: nw('nestCopy', { n: i + 1 }),
      tip: nw('nestCopyHint', { name: nest.name }),
      onSelect: () => selectPart(pl.partId),
    }
  })
}

function setupNode(bedId: string, s: BedTreeSetup, setupName: (id: string) => string, ctx: BedNodeContext): BrowserNode {
  const base = ctx.setupNode(s.setup.id)
  const ref: ProjectObjectRef = { kind: 'setup', setupId: s.setup.id }
  const kids = base?.children ?? []
  const origin = kids.find(k => k.key.startsWith('setup-origin:'))
  const stock = kids.find(k => k.key.startsWith('setup-stock:'))
  const withEye = (n: BrowserNode | undefined, r: ProjectObjectRef): BrowserNode[] =>
    n ? [{ ...n, objectRef: r, muted: n.muted === true || hiddenNow(r, ctx.project), hoverActions: [...eye(r, n.name, ctx.t, ctx.project), ...(n.hoverActions ?? [])] }] : []
  const holdDowns: BrowserNode[] = s.holdDowns.length === 0 ? [] : [{
    key: `hold-downs:${s.setup.id}`,
    name: ctx.t('holdDowns'),
    icon: 'clamps',
    meta: s.holdDowns.every(h => h.alongPercent !== null) ? ctx.t('holdDownsOnEdge', { n: s.holdDowns.length }) : String(s.holdDowns.length),
    children: s.holdDowns.map(h => holdDownNode(s.setup.id, h, ctx)),
  }]
  // W2e: a stock member that is also linked to the setup shows once, as its link row
  // E2E audit (11-04): a part made in Design is linked as its part, and its body row is a stock
  // member too: the setup listed it twice ("Part 2 - Extrude F1" and "Part 2")
  const project = ctx.project ?? useCamStore.getState().project
  const geometry = project.geometry
  const linked = new Set(s.links.flatMap(l => {
    // A configured copy can hold different body rows than the part's ordinary history rows.
    const rows = linkRowIds(l, project)
    const own = l.link.partKind === 'geometry' ? [] : geometry.filter(g => g.configurationId === undefined && (resolveOwningModelItemId(g) === l.link.partId || g.partItemId === l.link.partId)).map(g => g.id)
    return [...rows, ...own]
  }))
  const inStock = new Set(s.stockMembers.map(m => m.geometryId))
  const linkNodes = s.links.map(l => linkNode(s.setup.id, l, setupName, ctx, inStock))
  const grouped = new Set<string>()
  const nw = textFor('ui2-setup-tree.m3b1')
  const nests = (project.nests ?? []).filter(n => nestHome(project, n) === s.setup.id).flatMap(nest => {
    const base = ctx.nestNode?.(nest.id)
    if (!base) return []
    const copies = new Map<string, BrowserNode>()
    s.links.forEach((l, i) => {
      const pl = placementOfLink(project, s.setup, nest, l.link)
      if (!pl) return
      grouped.add(l.link.id)
      if (copies.has(pl.instanceId)) return
      const node = linkNodes[i]
      copies.set(pl.instanceId, { ...node, chips: undefined, meta: nw('nestCopy', { n: nest.placements.indexOf(pl) + 1 }),
        tip: nw('nestCopyHint', { name: nest.name }) })
    })
    return [{ ...base, selected: ctx.selectedNestId === nest.id,
      onSelect: () => {
        objectPick.pickBed(null)
        useClampUi.getState().selectClamp(null)
        useCamStore.getState().setActiveSetup(s.setup.id)
        useCamStore.getState().setSelectedNest(nest.id)
      },
      children: nestInstanceNodes(base, nest, project, copies).map(node => ({ ...node,
        onSelect: () => { useCamStore.getState().setActiveSetup(s.setup.id); node.onSelect?.() },
      })) }]
  })
  const children: BrowserNode[] = [
    // plan page: Work origin, Stock, the linked parts, the bed's gear, Hold-downs. W2e (spec 6.7, no
    // dead rows): the Operations count row did nothing in Setup, so it is gone; Toolpath lists them.
    ...withEye(origin, { kind: 'work-origin', setupId: s.setup.id }),
    ...withEye(stock, { kind: 'stock', setupId: s.setup.id }).map(n => ({
      ...n,
      // the classic tree's Member parts: which parts this stock holds, open under the active setup
      startsOpen: s.active,
      children: s.stockMembers.filter(m => !linked.has(m.geometryId)).map(m => stockMemberNode(s.setup.id, m, setupName, ctx)),
    })),
    ...nests,
    ...linkNodes.filter((_, i) => !grouped.has(s.links[i].link.id)),
    ...s.gear.map(g => gearLinkNode(bedId, s.setup.id, g, ctx)),
    ...holdDowns,
  ]
  const name = base?.name ?? s.setup.name
  return {
    ...(base ?? { key: `setup:${s.setup.id}`, name }),
    objectRef: ref,
    muted: base?.muted === true || hiddenNow(ref, ctx.project),
    // the eye first, then the WO-3294 Edit; the row shows two hover actions
    hoverActions: [...eye(ref, name, ctx.t, ctx.project), ...(base?.hoverActions ?? [])],
    startsOpen: s.active,
    tip: ctx.t('setupTip', { name }),
    children,
  }
}

/** What kind of bed it is, by the gear on its table (plan page: "machine", "vise"). */
/** "2 setups" on a bed row. */
function setupCount(b: BedTreeBed, t: Words): string {
  return b.setups.length === 1 ? t('bedSetupCountOne') : t('bedSetupCount', { n: b.setups.length })
}

/** The Project tree: one node per bed. */
export function bedNodes(tree: readonly BedTreeBed[], setupName: (id: string) => string, ctx: BedNodeContext): BrowserNode[] {
  return tree.map(b => {
    const ref: ProjectObjectRef = { kind: 'bed', bedId: b.bed.id }
    const name = ctx.t('bedName', { name: b.bed.name, machine: b.machineName })
    const table: BrowserNode[] = b.tableItems.length === 0 ? [] : [{
      key: `on-the-table:${b.bed.id}`,
      name: ctx.t('onTheTable'),
      icon: 'on-the-table',
      meta: String(b.tableItems.length),
      children: b.tableItems.map(i => tableItemNode(b.bed.id, i, ctx)),
    }]
    return {
      key: `bed:${b.bed.id}`,
      objectRef: ref,
      name,
      icon: 'bed',
      meta: setupCount(b, ctx.t),
      tip: ctx.t('bedTip', { name }),
      muted: hiddenNow(ref, ctx.project),
      startsOpen: b.active || tree.length === 1,
      hoverActions: eye(ref, name, ctx.t, ctx.project),
      onSelect: () => activateBed(b),
      children: [...table, ...b.setups.map(s => setupNode(b.bed.id, s, setupName, ctx)),
        ...(b.project.nests ?? []).filter(n => b.active && nestHome(b.project, n) === null).flatMap(n => { const node = ctx.nestNode?.(n.id); return node ? [{ ...node, children: nestInstanceNodes(node, n, b.project) }] : [] })],
    }
  })
}
