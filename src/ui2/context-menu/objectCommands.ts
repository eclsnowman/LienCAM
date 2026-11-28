// M3 (B3): the right-click entries that work today, declared once as object commands. Each names
// the object kinds it applies to; the menu host lists them for any row or 3D pick of that kind.
// Every entry runs a store action the shipped tree already runs for the same press. Entries whose
// feature is still being built (mate to table, lock gear, turn a link over, save to the machine
// kit or the shop library) are declared by the lane that builds it, in its own registration.
import { READY, type Availability } from '../../commands/types'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { duplicatePart, partMenuFacts, removePart, togglePartVisible } from '../../store/slices/setup'
import { textFor } from '../../i18n'
import type { ImportedGeometry } from '../../types'
import type { MenuTarget, ObjectCommandContext, ObjectCommandSpec } from '../registry/types'
import { setupIntent } from '../setup/intent'
import { useClampUi } from '../../components/workholding/ClampEditor'
import { quickAccessPins } from './quickAccessPins'
import { openSetupStock } from '../setup/openSetupStock'
import { canCloseOnStock, runCloseOnStock } from './closeJaws'
import { definitionOf, instanceOf, menuKey, objectKeyOf, operationOf, partGeometry } from './targets'
import { design, partRefOfTarget, type PartRef } from './editPart'
import { renameRequests } from './renameRequests'
import { selectTarget } from './selectTarget'
import { exportOperationToolpath } from '../../components/panels/exportOperationToolpath'
import { panelPrefs } from '../shell/prefs'
import { canFocusBed, focusBed } from '../beds/bedMachineSync'
import { nextSetupCopyOffset, setupCopyOffset } from '../../lib/project/setupTransfer'
import { operationSelection } from '../toolpath/operationSelection'

type Of<K extends MenuTarget['kind']> = Extract<MenuTarget, { kind: K }>
const as = <K extends MenuTarget['kind']>(ctx: ObjectCommandContext, kind: K): Of<K> | null =>
  (ctx.target.kind === kind ? ctx.target as Of<K> : null)
const store = () => useCamStore.getState()
const setupWords = () => textFor('ui2-setup.wo3294')

const meshPart = (g: ImportedGeometry) => g.format === 'stl' || g.format === 'step' || g.format === 'model'
const partOf = (ctx: ObjectCommandContext) => partGeometry(store().project, ctx.target)
/** The part a part or part-link target stands for (a geometry row or a model item). */
const partRefOf = (ctx: ObjectCommandContext): PartRef | null => partRefOfTarget(ctx.target)
const ownPart = (ctx: ObjectCommandContext) => (ctx.target.kind === 'part' ? partOf(ctx) : undefined)
const opOf = (ctx: ObjectCommandContext) => {
  const t = as(ctx, 'operation')
  return t === null ? undefined : operationOf(store().project, t.setupId, t.operationId)
}
const setupIdOf = (ctx: ObjectCommandContext): string | null =>
  ('setupId' in ctx.target && typeof ctx.target.setupId === 'string') ? ctx.target.setupId : null
const gearKind = (instanceId: string) => {
  const project = store().project
  const inst = instanceOf(project, instanceId)
  return inst === undefined ? undefined : definitionOf(project, inst)?.kind
}
/** The Properties card of the workspace shows: unfolded, or opened from its rail when the window is
 *  too narrow to dock it. */
function openProperties(workspace: string): void {
  store().setActivePanel('properties')
  panelPrefs.set(workspace, 'properties', { folded: false })
  requestAnimationFrame(() => {
    const slot = document.querySelector<HTMLElement>('[data-ui2-card="properties"][data-railed="true"]')
    if (slot !== null && slot.dataset.open !== 'true') slot.querySelector<HTMLElement>('.ui2-rail-button')?.click()
  })
}

type ViewFlag = 'showStock' | 'showWorkpiece' | 'showToolpath' | 'showGrid'
type ViewCamera = { fitAll?(): void; setCameraView?(view: 'iso' | 'top'): void }
const camera = () => (Reflect.get(window, '__cncViewport') as ViewCamera | undefined)
/** Hide X / Show X for one thing the 3D view draws: the entry says what a press does now. */
const viewToggle = (flag: ViewFlag, hideKey: string, showKey: string, order: number): ObjectCommandSpec[] => [
  { id: `view.hide.${flag}`, labelKey: menuKey(hideKey), appliesTo: ['view'], section: 'show', order, present: () => store().viewer[flag], run: () => store().toggleViewerFlag(flag) },
  { id: `view.show.${flag}`, labelKey: menuKey(showKey), appliesTo: ['view'], section: 'show', order, present: () => !store().viewer[flag], run: () => store().toggleViewerFlag(flag) },
]

/** Where an operation is in its setup's list (for Move up / Move down). */
const opPlace = (ctx: ObjectCommandContext): { setupId: string; index: number; count: number } | null => {
  const t = as(ctx, 'operation')
  const setup = t === null ? undefined : store().project.setups.find(s => s.id === t.setupId)
  const index = setup === undefined || t === null ? -1 : setup.operations.findIndex(o => o.id === t.operationId)
  return setup === undefined || index < 0 ? null : { setupId: setup.id, index, count: setup.operations.length }
}

/** The row's Export toolpath as SVG / DXF: a failure is a console line, as on the row. */
function exportToolpath(setupId: string, operationId: string, format: 'svg' | 'dxf'): void {
  void exportOperationToolpath(setupId, operationId, format).catch((error: unknown) => {
    store().addConsoleEvent({ source: 'app', severity: 'error', message: String(error) })
  })
}

const COMPUTING: Availability = { ready: false, reason: 'ui2-toolpath-post.wo3296:reasonComputing' as MessageKey }
const SUPPRESSED: Availability = { ready: false, reason: 'ui2-toolpath-post.wo3296:reasonSuppressedOp' as MessageKey }

const transferMenu = (ctx: ObjectCommandContext, mode: 'copy' | 'move') => {
  const target = as(ctx, 'operation')
  if (!target) return []
  const ids = operationSelection(target.setupId, target.operationId)
  const project = store().project
  return project.setups.filter(s => s.id !== target.setupId).map(s => ({
    id: s.id, label: `${s.name} (G${setupCopyOffset(project, s)})`,
    run: () => store().transferOperations(target.setupId, ids, s.id, mode),
  }))
}
const transferAvailability = (ctx: ObjectCommandContext): Availability => {
  const target = as(ctx, 'operation')
  if (!target) return READY
  const ids = operationSelection(target.setupId, target.operationId)
  // A move includes the carve's owned clearing operation too.
  return store().project.setups.find(s => s.id === target.setupId)?.operations.some(op =>
    (ids.includes(op.id) || (typeof op.params?.carveOpId === 'string' && ids.includes(op.params.carveOpId)))
      && op.status === 'computing') ? COMPUTING : READY
}

export const OBJECT_COMMANDS: readonly ObjectCommandSpec[] = [
  // ---- bed
  { id: 'bed.newSetup', labelKey: menuKey('newSetup'), icon: 'setup-new', appliesTo: ['bed'], section: 'act', order: 10, shortcutOf: 'setup.newSetup', run: () => setupIntent.openNew() },
  // the machine window edits the active bed's machine, so this bed becomes the active one first
  {
    id: 'bed.machine', labelKey: menuKey('machine'), icon: 'settings', appliesTo: ['bed'], section: 'act', order: 20,
    present: ctx => ctx.target.kind === 'bed' && canFocusBed(ctx.target.bedId),
    run: ctx => { if (ctx.target.kind === 'bed' && focusBed(ctx.target.bedId)) store().openModal('machine-config') },
  },

  // ---- setup, its work origin and its stock
  {
    id: 'setupRow.makeActive', labelKey: menuKey('makeActive'), appliesTo: ['setup'], section: 'act', order: 10,
    present: ctx => store().project.activeSetupId !== setupIdOf(ctx), run: ctx => store().setActiveSetup(setupIdOf(ctx)),
  },
  { id: 'setupRow.edit', labelKey: menuKey('editSetup'), icon: 'setup-new', appliesTo: ['setup'], section: 'act', order: 20, run: ctx => { const id = setupIdOf(ctx); if (id) store().openEditSetup(id) } },
  { id: 'setupRow.editOrigin', labelKey: menuKey('editOrigin'), icon: 'work-origin', appliesTo: ['work-origin'], section: 'act', order: 10, run: ctx => { const id = setupIdOf(ctx); if (id) store().openEditSetup(id) } },
  { id: 'setupRow.editStock', labelKey: menuKey('editStock'), icon: 'stock-fixed', appliesTo: ['stock'], section: 'act', order: 10, run: ctx => { const id = setupIdOf(ctx); if (id) openSetupStock(id) } },
  {
    id: 'setupRow.newOperation', labelKey: menuKey('newOperation'), icon: 'plus', appliesTo: ['setup'], section: 'act', order: 30,
    run: ctx => { const id = setupIdOf(ctx); if (!id) return; store().setActiveSetup(id); store().openModal('new-operation') },
  },
  { id: 'setupRow.flipSide', labelKey: menuKey('flipSide'), icon: 'flip-side', appliesTo: ['setup'], section: 'more', order: 10, run: ctx => setupIntent.openNew(setupIdOf(ctx)) },
  {
    id: 'setupRow.duplicate', labelKey: menuKey('duplicate'), icon: 'copy-code', appliesTo: ['setup'], section: 'more', order: 11,
    run: () => {},
    submenu: ctx => {
      const project = store().project
      const setup = project.setups.find(s => s.id === setupIdOf(ctx))
      if (!setup) return []
      const t = textFor('ui2-context-menu.m3b3'), next = nextSetupCopyOffset(project)
      return [
        { id: 'same', label: t('keepOffset', { offset: `G${setupCopyOffset(project, setup)}` }), run: () => store().duplicateSetup(setup.id, 'same') },
        ...(next === undefined ? [] : [{ id: 'next', label: t('nextOffset', { offset: `G${next}` }), run: () => store().duplicateSetup(setup.id, 'next') }]),
      ]
    },
  },
  { id: 'setupRow.remove', labelKey: menuKey('removeSetup'), appliesTo: ['setup'], section: 'remove', order: 10, danger: true, icon: 'close', run: ctx => { const id = setupIdOf(ctx); if (id) store().removeSetup(id) } },

  // ---- gear on the table, and hold-downs in a setup. Close jaws on part opens the vise's
  // Properties. Mate, turn, lock, slide and pattern are lane A2's entries (src/ui2/workholding).
  {
    // the vise starts on the stock; Close on part is for later operations, once the part is free
    id: 'gear.closeJawsOnStock', labelKey: menuKey('closeJawsOnStock'), icon: 'seat-vise', appliesTo: ['table-item'], section: 'more', order: 4,
    present: ctx => { const t = as(ctx, 'table-item'); return t !== null && gearKind(t.instanceId) === 'vise' && canCloseOnStock(t.instanceId) },
    run: ctx => { const t = as(ctx, 'table-item'); if (t) runCloseOnStock(t.instanceId) },
  },
  {
    id: 'gear.closeJaws', labelKey: menuKey('closeJaws'), icon: 'seat-vise', appliesTo: ['table-item'], section: 'more', order: 5,
    present: ctx => { const t = as(ctx, 'table-item'); return t !== null && gearKind(t.instanceId) === 'vise' },
    run: ctx => { const t = as(ctx, 'table-item'); if (t) useClampUi.getState().selectClamp(t.instanceId) },
  },
  {
    id: 'gear.placeAnother', labelKey: menuKey('placeAnother'), icon: 'place-another', appliesTo: ['table-item'], section: 'more', order: 10,
    run: ctx => { const t = as(ctx, 'table-item'); if (t) store().placeAnotherWorkholding(t.instanceId, store().project.activeSetupId) },
  },
  { id: 'gear.remove', labelKey: menuKey('removeFromBed'), appliesTo: ['table-item'], section: 'remove', order: 10, danger: true, icon: 'close', run: ctx => { const t = as(ctx, 'table-item'); if (t) store().removeWorkholding(t.instanceId) } },
  {
    id: 'holdDown.placeAnother', labelKey: menuKey('placeAnother'), icon: 'place-another', appliesTo: ['hold-down'], section: 'more', order: 10,
    run: ctx => { const t = as(ctx, 'hold-down'); if (t) store().duplicateClamps([t.instanceId]) },
  },
  { id: 'holdDown.remove', labelKey: menuKey('remove'), appliesTo: ['hold-down'], section: 'remove', order: 10, danger: true, icon: 'close', run: ctx => { const t = as(ctx, 'hold-down'); if (t) store().removeWorkholding(t.instanceId) } },

  // ---- parts, and a part linked into a setup
  {
    id: 'design.editPart', labelKey: menuKey('editInDesign'), icon: 'model-switch', appliesTo: ['part', 'part-link'], section: 'act', order: 10,
    present: ctx => { const ref = partRefOf(ctx); return ref !== null && design.canEditPart(ref) },
    run: ctx => { const ref = partRefOf(ctx); if (ref) design.editPart(ref) },
  },
  // M3-B6: the boolean of an imported mesh with a model body (the shipped Setup tree's two entries,
  // the same dialog): on a mesh while a model body exists to cut it with, and Edit on a result row
  {
    id: 'part.booleanWithModel', labelKey: 'app-shell-settings-menus:TreeMenuLabels.booleanWithModelBody' as MessageKey, icon: 'boolean', appliesTo: ['part'], section: 'act', order: 12,
    present: ctx => { const g = ownPart(ctx); return g !== undefined && partMenuFacts(store().project.geometry, g).canBooleanWithModel },
    run: ctx => { const g = ownPart(ctx); if (g) store().openBooleanMeshDialog(g.id) },
  },
  {
    id: 'part.editBoolean', labelKey: 'app-shell-settings-menus:TreeMenuLabels.editBoolean' as MessageKey, icon: 'boolean', appliesTo: ['part'], section: 'act', order: 11,
    present: ctx => { const g = ownPart(ctx); return g !== undefined && partMenuFacts(store().project.geometry, g).canEditBoolean },
    run: ctx => { const g = ownPart(ctx); if (g) store().openBooleanMeshDialog(null, g.id) },
  },
  {
    id: 'object.openProperties', labelKey: menuKey('openProperties'), icon: 'parameters', appliesTo: ['part', 'part-link', 'stock'], section: 'act', order: 15,
    // the menu itself selects nothing, so Properties is pointed at this object first
    run: ctx => { selectTarget(ctx.target); openProperties(ctx.workspace) },
  },
  {
    id: 'part.lock', labelKey: menuKey('lock'), icon: 'c-fix', appliesTo: ['part', 'part-link'], section: 'act', order: 20,
    present: ctx => { const g = partOf(ctx); return g !== undefined && g.locked !== true }, run: ctx => { const g = partOf(ctx); if (g) store().setGeometryLocked(g.id, true) },
  },
  {
    id: 'part.unlock', labelKey: menuKey('unlock'), icon: 'c-fix', appliesTo: ['part', 'part-link'], section: 'act', order: 20,
    present: ctx => partOf(ctx)?.locked === true, run: ctx => { const g = partOf(ctx); if (g) store().setGeometryLocked(g.id, false) },
  },
  {
    id: 'part.duplicate', labelKey: menuKey('duplicate'), icon: 'copy-code', appliesTo: ['part'], section: 'more', order: 10,
    present: ctx => { const g = ownPart(ctx); return g !== undefined && g.format !== 'model' }, run: ctx => { const g = ownPart(ctx); if (g) void duplicatePart(g) },
  },
  {
    id: 'part.hide', labelKey: menuKey('hide'), icon: 'eye', appliesTo: ['part'], section: 'show', order: 10,
    present: ctx => { const g = ownPart(ctx); return g !== undefined && meshPart(g) && g.hidden !== true }, run: ctx => { const g = ownPart(ctx); if (g) togglePartVisible(g) },
  },
  {
    id: 'part.show', labelKey: menuKey('show'), appliesTo: ['part'], section: 'show', order: 10,
    present: ctx => { const g = ownPart(ctx); return g !== undefined && meshPart(g) && g.hidden === true }, run: ctx => { const g = ownPart(ctx); if (g) togglePartVisible(g) },
  },
  {
    id: 'part.remove', labelKey: menuKey('remove'), appliesTo: ['part'], section: 'remove', order: 10, danger: true, icon: 'close',
    present: ctx => { const g = ownPart(ctx); return g !== undefined && g.format !== 'model' },
    run: async ctx => {
      const g = ownPart(ctx)
      if (!g) return
      // the same question the Setup tree asks before it removes a part
      const t = setupWords()
      const ok = await store().requestConfirm({ title: t('removeTitle', { name: g.name }), body: t('removeBody'), confirmLabel: t('removeAction', { name: g.name }), cancelLabel: t('cancel'), tone: 'danger' })
      if (ok) removePart(g)
    },
  },

  // ---- operations
  { id: 'operation.edit', labelKey: menuKey('editOperation'), icon: 'parameters', appliesTo: ['operation'], section: 'act', order: 10, run: ctx => { const t = as(ctx, 'operation'); if (t) store().openEditOperation(t.setupId, t.operationId) } },
  {
    id: 'operation.generateOne', labelKey: menuKey('generate'), icon: 'generate', appliesTo: ['operation'], section: 'act', order: 20, shortcutOf: 'toolpath.generate',
    availability: ctx => {
      const op = opOf(ctx)
      return op?.enabled === false ? SUPPRESSED : op?.status === 'computing' ? COMPUTING : READY
    },
    run: ctx => { const t = as(ctx, 'operation'); if (t) void store().computeOperationToolpath(t.setupId, t.operationId) },
  },
  {
    id: 'operation.rename', labelKey: menuKey('rename'), appliesTo: ['operation'], section: 'act', order: 30,
    present: ctx => renameRequests.has(objectKeyOf(ctx.target)), run: ctx => { renameRequests.ask(objectKeyOf(ctx.target)) },
  },
  { id: 'operation.duplicate', labelKey: menuKey('duplicate'), appliesTo: ['operation'], section: 'more', order: 10, run: ctx => { const t = as(ctx, 'operation'); if (t) store().duplicateOperation(t.setupId, t.operationId) } },
  { id: 'operation.copyToSetup', labelKey: menuKey('copyToSetup'), appliesTo: ['operation'], section: 'more', order: 11,
    run: () => {}, submenu: ctx => transferMenu(ctx, 'copy') },
  { id: 'operation.moveToSetup', labelKey: menuKey('moveToSetup'), appliesTo: ['operation'], section: 'more', order: 12,
    availability: transferAvailability, run: () => {}, submenu: ctx => transferMenu(ctx, 'move') },
  {
    id: 'operation.moveUp', labelKey: menuKey('moveUp'), appliesTo: ['operation'], section: 'more', order: 20,
    present: ctx => (opPlace(ctx)?.index ?? 0) > 0,
    run: ctx => { const p = opPlace(ctx); if (p) store().reorderOperations(p.setupId, p.index, p.index - 1) },
  },
  {
    id: 'operation.moveDown', labelKey: menuKey('moveDown'), appliesTo: ['operation'], section: 'more', order: 21,
    present: ctx => { const p = opPlace(ctx); return p !== null && p.index < p.count - 1 },
    run: ctx => { const p = opPlace(ctx); if (p) store().reorderOperations(p.setupId, p.index, p.index + 1) },
  },
  {
    id: 'operation.moveToFolder', labelKey: menuKey('moveToFolder'), appliesTo: ['operation'], section: 'more', order: 30,
    run: () => {},
    submenu: ctx => {
      const t = as(ctx, 'operation')
      const op = opOf(ctx)
      if (!t || !op) return []
      const setup = store().project.setups.find(s => s.id === t.setupId)
      const words = textFor('ui2-toolpath-post.wo3296')
      const folders = (setup?.operationFolders ?? []).filter(f => f.id !== op.folderId)
        .map(f => ({ id: f.id, label: f.name, run: () => store().setOperationFolderId(t.setupId, t.operationId, f.id) }))
      return op.folderId != null
        ? [...folders, { id: 'out', label: words('outOfFolder'), run: () => store().setOperationFolderId(t.setupId, t.operationId, null) }]
        : folders
    },
  },
  {
    id: 'operation.exportSvg', labelKey: menuKey('exportSvg'), appliesTo: ['operation'], section: 'more', order: 40,
    run: ctx => { const t = as(ctx, 'operation'); if (t) exportToolpath(t.setupId, t.operationId, 'svg') },
  },
  {
    id: 'operation.exportDxf', labelKey: menuKey('exportDxf'), appliesTo: ['operation'], section: 'more', order: 41,
    run: ctx => { const t = as(ctx, 'operation'); if (t) exportToolpath(t.setupId, t.operationId, 'dxf') },
  },
  {
    id: 'operation.suppress', labelKey: menuKey('suppress'), appliesTo: ['operation'], section: 'show', order: 10,
    present: ctx => opOf(ctx)?.enabled === true, run: ctx => { const t = as(ctx, 'operation'); if (t) store().updateOperation(t.setupId, t.operationId, { enabled: false }) },
  },
  {
    id: 'operation.unsuppress', labelKey: menuKey('unsuppress'), appliesTo: ['operation'], section: 'show', order: 10,
    present: ctx => opOf(ctx)?.enabled === false, run: ctx => { const t = as(ctx, 'operation'); if (t) store().updateOperation(t.setupId, t.operationId, { enabled: true }) },
  },
  { id: 'operation.remove', labelKey: menuKey('deleteOperation'), appliesTo: ['operation'], section: 'remove', order: 10, danger: true, icon: 'close', run: ctx => { const t = as(ctx, 'operation'); if (t) store().removeOperation(t.setupId, t.operationId) } },

  // ---- a ribbon tool: pin it to its workspace's Quick access group
  {
    id: 'quickAccess.pin', labelKey: menuKey('pin'), appliesTo: ['ribbon-action'], section: 'more', order: 10,
    present: ctx => { const t = as(ctx, 'ribbon-action'); return t !== null && !quickAccessPins.isPinned(t.workspace, t.actionId) },
    run: ctx => { const t = as(ctx, 'ribbon-action'); if (t) quickAccessPins.pin(t.workspace, t.actionId) },
  },
  {
    id: 'quickAccess.unpin', labelKey: menuKey('unpin'), appliesTo: ['ribbon-action'], section: 'more', order: 10,
    present: ctx => { const t = as(ctx, 'ribbon-action'); return t !== null && quickAccessPins.isPinned(t.workspace, t.actionId) },
    run: ctx => { const t = as(ctx, 'ribbon-action'); if (t) quickAccessPins.unpin(t.workspace, t.actionId) },
  },

  // ---- the 3D view itself (a right-click over empty space): the camera, and what the view draws
  { id: 'view.fitAll', labelKey: menuKey('fitAll'), appliesTo: ['view'], section: 'act', order: 10, run: () => camera()?.fitAll?.() },
  { id: 'view.iso', labelKey: menuKey('viewIso'), appliesTo: ['view'], section: 'act', order: 20, run: () => camera()?.setCameraView?.('iso') },
  { id: 'view.top', labelKey: menuKey('viewTop'), appliesTo: ['view'], section: 'act', order: 30, run: () => camera()?.setCameraView?.('top') },
  ...viewToggle('showStock', 'hideStock', 'showStock', 10),
  ...viewToggle('showWorkpiece', 'hideParts', 'showParts', 20),
  ...viewToggle('showToolpath', 'hideToolpaths', 'showToolpaths', 30),
  ...viewToggle('showGrid', 'hideGrid', 'showGrid', 40),
]
