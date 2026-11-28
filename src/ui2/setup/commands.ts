// WO-3294: the Setup workspace's commands, declared once (M2 standard 6). The ribbon, the command
// search and the shortcuts read these; `setup.import` and `setup.enterNest` are the ids other lanes
// call (the Home menu's Import, the Nest entry from Parts). Availability names only what the
// software cannot do now (rule 11): a placing tool with no part selected has nothing to act on.
import type { CommandSpec } from '../../commands/types'
import { READY } from '../../commands/types'
import type { Availability } from '../../commands/types'
import type { MessageKey } from '../../notices/types'
import { useCamStore } from '../../store'
import { markWorkholding } from '../../store/slices/setup'
import { openSetupStock } from './openSetupStock'
import { addPartsToSetup, importTargetSetup, newSetupWithStock } from './setupWorkflow'
import { textFor } from '../../i18n'
import { useClampUi } from '../../components/workholding/ClampEditor'
import { useSeatInViseUi } from '../../components/viewport/SeatInViseStrip'
import { placeAnotherVise } from '../../components/workholding/WorkholdingReuse'
import { pickAndImport } from './importFile'
import { flatAlreadyAt, layFlatSelected, placeablePartId, placement, solidPartId, usePlacement } from './placement'
import { setupIntent } from './intent'
import { nestBus } from './nestBus'
import { openShopLibrary, openShopLibraryToPlace } from '../shop-library'
import { newBedMenu } from '../beds/newBed'
import { openMachineKit } from '../machine/windowState'
import { bedOfSetup, bedsOf, partLinksOf } from '../../lib/project/beds'
import { workholdingComponentGeometryIds } from '../../lib/workholding/resolveWorkholding'
import { pickedInstance } from './objectPick'
import { hasTargets, namedPart, namedSetup, targetsOf } from '../workflow/targets'
import { createSetup } from '../../components/modals/useSetupForm'
import { starterVisePicker } from '../workholding/starterVises'
import { importFileInto } from '../workflow/workflowActions'
import type { CommandContext } from '../../commands/types'
import { beginCardCreation } from '../../store/cardCreation'

export const setupKey = (key: string): MessageKey => `ui2-setup.wo3294:${key}`
/** M3 B8: the words this lane adds (the plan page's ribbon, cards and strip). */
export const b8Key = (key: string): MessageKey => `ui2-setup.m3b8:${key}`

const unavailable = (key: string): Availability => ({ ready: false, reason: setupKey(key) })
/** M3 B8 (new-user audit 11): what to do first when a command needs a setup. With none in the project
 *  that is New setup; with setups but none active, picking one in the Project tree (the panel's name). */
const needsSetup = (): Availability => {
  const p = useCamStore.getState().project
  if (p.setups.length === 0) return { ready: false, reason: b8Key('reasonNoSetupYet') }
  return p.activeSetupId === null ? { ready: false, reason: b8Key('reasonPickSetup') } : READY
}

const selectedGeo = () => {
  const s = useCamStore.getState()
  const id = s.viewer.selectedGeometryId
  return id === null ? undefined : s.project.geometry.find(g => g.id === id)
}
const needsPart = (): Availability => (placeablePartId() === null ? unavailable('reasonSelectPart') : READY)
/** Drop to floor, Lay on face and Settle: any selected part. A 2D part has one face, so each of
 *  them lays it flat; Drop to floor sits it on the stock's bottom, the other two on its top.
 *  Review A-17: on a 2D part that already lies there, the press would do nothing, so it is off and
 *  says where the part lies (it was on, did nothing and said nothing). */
const needsPlaceableAt = (at: 'stock-top' | 'stock-bottom') => (): Availability => {
  const part = needsPart()
  if (!part.ready) return part
  const already = flatAlreadyAt(at)
  if (already === 'stock-top') return unavailable('reasonFlatOnStockTop')
  if (already === 'stock-bottom') return unavailable('reasonFlatOnStockBottom')
  return already === 'flat' ? unavailable('reasonFlatAlready') : READY
}
/** M3 B8: the selected part, when it is a part (not a workholding shape) the active setup does not
 *  link yet; what Link part adds. */
function partToLink(ctx?: CommandContext): { setupId: string; partId: string; partKind: 'geometry' | 'model-item' } | Availability {
  const s = useCamStore.getState()
  // W4: a caller may name the setup and the part; the active setup and the selection are the default
  const t = targetsOf(ctx)
  const setupId = t.setupId ?? s.project.activeSetupId
  const setup = t.setupId !== undefined ? namedSetup(t.setupId) : s.project.setups.find(x => x.id === setupId)
  if (setupId === null || setup === undefined) { const need = needsSetup(); return need.ready ? { ready: false, reason: b8Key('reasonPickSetup') } : need }
  const named = t.partId !== undefined ? namedPart(t.partId) : undefined
  const geo = named !== undefined ? s.project.geometry.find(g => g.id === named.id) : selectedGeo()
  if (geo === undefined || geo.workholding === true || workholdingComponentGeometryIds(s.project.workholding).has(geo.id)) return unavailable('reasonSelectPart')
  // Design parts D3: a Design part (2D or 3D) links as its model item, an imported file as its row.
  const part = geo.modelItemId !== undefined
    ? { partId: geo.modelItemId, partKind: 'model-item' as const }
    : { partId: geo.id, partKind: 'geometry' as const }
  if (partLinksOf(s.project, setup).some(l => l.partId === geo.id || l.partId === part.partId)) return { ready: false, reason: b8Key('reasonPartLinked'), params: { part: geo.name, setup: setup.name } }
  return { setupId, ...part }
}

const pickedNow = () => { const s = useCamStore.getState(); return pickedInstance(s.project, s.viewer.selectedGeometryId) }
const needsHolding = (): Availability => (selectedGeo()?.workholding === true ? READY : unavailable('reasonSelectWorkholding'))

/** M3 B8: with no workholding body selected, Vise and Clamps open the Shop library on that kind;
 *  its primary button places the pick on the active setup's bed (a vise) or on the setup's stock
 *  edge (a clamp). With a body selected they make one from it, as before. */
function openLibraryFor(kind: 'vise' | 'clamp'): void {
  const w = textFor('ui2-setup.m3b8')
  const project = useCamStore.getState().project
  const setupId = project.activeSetupId
  const setup = project.setups.find(x => x.id === setupId)
  // Owner 11-05: workholding goes on the bed with or without a setup: the active setup's bed, else the first
  const bed = (setupId !== null && (project.beds ?? []).length > 0 ? bedOfSetup(project, setupId) : null) ?? bedsOf(project)[0] ?? null
  openShopLibraryToPlace({
    kind, bedId: bed?.id ?? null, setupId: setup?.id ?? null,
    label: kind === 'clamp' ? (setup ? w('placeInSetup', { setup: setup.name }) : w('placeClamp'))
      : bed ? w('placeOnBed', { bed: bed.name }) : w('placeOnTable'),
    empty: kind === 'vise' ? w('libraryNoVises') : w('libraryNoClamps'),
  })
}
const holdingPicked = (): boolean => selectedGeo()?.workholding === true

type Spec = CommandSpec

/** The button that ran a command: the focused one (a press focuses it), else the ribbon's. */
function pressedButton(commandId: string): HTMLElement | null {
  const active = document.activeElement
  if (active instanceof HTMLElement && active.tagName === 'BUTTON' && active.closest('[data-testid^="ui2-ribbon-"]')) return active
  const short = commandId.slice(commandId.lastIndexOf('.') + 1)
  return document.querySelector<HTMLElement>(`[data-testid="ui2-ribbon-${commandId}"],[data-testid="ui2-ribbon-${short}"]`)
}

const spec = (s: Omit<Spec, 'place'>): Spec => ({
  place: 'setup',
  repeatable: (s.kind !== 'latched' || s.id === 'setup.place.layOnFace') && !s.id.startsWith('setup.nest.'),
  ...s,
})

/** W4: Import with a named file reads it (into the named setup); without one, the file picker. */
const importRun = (kind: 'part' | 'solid' | 'flat') => async (ctx?: CommandContext): Promise<void> => {
  const { file, setupId } = targetsOf(ctx)
  if (file === undefined) { if (setupId !== undefined) useCamStore.getState().setActiveSetup(namedSetup(setupId).id); pickAndImport(kind); return }
  await importFileInto(file, setupId)
}
/** W4: the setup a caller names, else the active one. */
const setupOf = (ctx?: CommandContext): string | null => {
  const { setupId } = targetsOf(ctx)
  return setupId !== undefined ? namedSetup(setupId).id : useCamStore.getState().project.activeSetupId
}
const needsSetupOf = (ctx?: CommandContext): Availability => (targetsOf(ctx).setupId !== undefined && setupOf(ctx) !== null ? READY : needsSetup())

export const nestEntry: { enter: () => void } = { enter: () => { useCamStore.getState().openModal('new-nest') } }

/** M3 B8: the tooltip of Vise and Clamps says which of the two a press does now. */
export const workholdingHint = (id: string): (() => MessageKey) | undefined => {
  if (id === 'setup.workholding.vise') return () => b8Key(holdingPicked() ? 'hintViseMake' : 'hintViseLibrary')
  if (id === 'setup.workholding.clamp') return () => b8Key(holdingPicked() ? 'hintClampMake' : 'hintClampLibrary')
  return undefined
}

export const SETUP_COMMANDS: readonly Spec[] = [
  spec({ id: 'setup.stock.fromPart', labelKey: setupKey('stockFromPartCommand'), helpKey: setupKey('hintStockFromPartCommand'), group: 'stock', kind: 'momentary', icon: 'stock-auto', availability: () => READY, run: () => setupIntent.openFromPart() }),
  spec({ id: 'setup.workholding.starters', labelKey: b8Key('starterVises'), helpKey: b8Key('starterViseHint'), group: 'workholding', kind: 'momentary', icon: 'starter-vises', availability: () => READY, run: () => starterVisePicker.open() }),
  spec({ id: 'setup.import', labelKey: setupKey('actImportPart'), group: 'import', kind: 'momentary', icon: 'import-part', availability: () => READY, run: importRun('part') }),
  spec({ id: 'setup.importSolid', labelKey: setupKey('actImportSolid'), group: 'import', kind: 'momentary', icon: 'step-file', availability: () => READY, run: importRun('solid') }),
  spec({ id: 'setup.importFlat', labelKey: setupKey('actImportFlat'), group: 'import', kind: 'momentary', icon: 'import-flat', availability: () => READY, run: importRun('flat') }),
  spec({ id: 'setup.enterNest', labelKey: setupKey('actNestParts'), group: 'import', kind: 'momentary', icon: 'nest', availability: () => READY, run: () => nestEntry.enter() }),

  spec({
    id: 'setup.place.move', labelKey: setupKey('actMove'), group: 'place', kind: 'choice', icon: 'place-move',
    availability: needsPart, run: () => placement.setMode('translate'), isOn: () => placement.get().mode === 'translate',
  }),
  spec({
    id: 'setup.place.rotate', labelKey: setupKey('actRotate'), group: 'place', kind: 'choice', icon: 'place-rotate',
    availability: needsPart, run: () => placement.setMode('rotate'), isOn: () => placement.get().mode === 'rotate',
  }),
  spec({
    id: 'setup.place.dropToFloor', labelKey: setupKey('actDropToFloor'), group: 'place', kind: 'momentary', icon: 'drop-floor',
    availability: needsPlaceableAt('stock-bottom'), run: () => { if (layFlatSelected('stock-bottom')) return; const id = solidPartId(); if (id) placement.dropToFloor(id) },
  }),
  spec({
    id: 'setup.place.layOnFace', labelKey: setupKey('actLayOnFace'), group: 'place', kind: 'latched', icon: 'lay-face',
    availability: needsPlaceableAt('stock-top'), run: () => { if (!layFlatSelected('stock-top')) placement.toggleLayOnFace() }, isOn: () => placement.get().layOnFace,
  }),
  spec({
    id: 'setup.place.settle', labelKey: setupKey('actSettle'), group: 'place', kind: 'momentary', icon: 'settle',
    availability: needsPlaceableAt('stock-top'), run: () => { if (layFlatSelected('stock-top')) return; const id = solidPartId(); if (id) placement.settle(id) },
  }),

  spec({
    id: 'setup.workholding.vise', labelKey: setupKey('actVise'), group: 'workholding', kind: 'momentary', icon: 'vise',
    availability: () => READY,
    run: () => {
      // the selected body's Properties card offers Make vise
      if (holdingPicked()) useCamStore.getState().setActivePanel('properties')
      else openLibraryFor('vise')
    },
  }),
  spec({
    id: 'setup.workholding.clamp', labelKey: setupKey('actClamp'), group: 'workholding', kind: 'momentary', icon: 'clamps',
    availability: () => READY,
    run: () => {
      const geo = selectedGeo()
      if (!geo || geo.workholding !== true) { openLibraryFor('clamp'); return }
      const definitionId = useCamStore.getState().makeClamp(geo.id)
      if (definitionId) useClampUi.getState().startPlacing({ definitionId, targetKind: 'stock' })
    },
  }),
  spec({
    id: 'setup.workholding.seat', labelKey: b8Key('actSeatStock'), group: 'workholding', kind: 'momentary', icon: 'seat-vise',
    availability: needsHolding, run: () => { const geo = selectedGeo(); if (geo) useSeatInViseUi.getState().openSeatInVise(geo.id) },
  }),
  spec({
    id: 'setup.workholding.mark', labelKey: b8Key('actMarkHolding'), group: 'workholding', kind: 'latched', icon: 'mark-workholding',
    availability: () => (selectedGeo() === undefined ? unavailable('reasonSelectPart') : READY),
    run: () => { const geo = selectedGeo(); if (geo) markWorkholding(geo.id, geo.workholding !== true) },
    isOn: () => selectedGeo()?.workholding === true,
  }),
  spec({
    id: 'setup.workholding.placeAnother', labelKey: setupKey('actPlaceAnother'), group: 'workholding', kind: 'momentary', icon: 'place-another',
    // M3 B8 (plan-clamps.png): a hold-down picked in the tree or the strip is placed again too
    availability: () => (pickedNow() !== null ? READY : unavailable('reasonSelectVise')),
    run: () => { const found = pickedNow(); if (found) placeAnotherVise(found.id) },
  }),

  spec({
    id: 'setup.nest.pickParts', labelKey: setupKey('actPickNestParts'), group: 'nest-parts', kind: 'momentary', icon: 'nest',
    availability: () => ((nestBus.get()?.displayGeos.length ?? 0) > 0 ? READY : unavailable('reasonNestNoParts')),
    run: () => { nestBus.get()?.startPartPicking() },
  }),
  spec({
    id: 'setup.nest.addPart', labelKey: setupKey('actAddNestPart'), group: 'nest-parts', kind: 'momentary', icon: 'dxf',
    availability: () => READY, run: () => nestBus.get()?.handleAddPart(),
  }),
  spec({
    id: 'setup.nest.calculate', labelKey: setupKey('actCalculateNest'), group: 'nest-run', kind: 'momentary', icon: 'nest-calc',
    availability: () => {
      const form = nestBus.get()
      if (form === null || !form.canCalculate) return unavailable('reasonNestNoParts')
      return form.isPacking ? unavailable('reasonNestPacking') : READY
    },
    run: () => nestBus.get()?.handleCalculate(),
  }),
  spec({
    id: 'setup.nest.accept', labelKey: setupKey('actKeepNest'), group: 'nest-run', kind: 'momentary', icon: 'nest',
    availability: () => (nestBus.get()?.canAccept === true ? READY : unavailable('reasonNestCalculateFirst')),
    run: () => nestBus.get()?.handleAccept(),
  }),

  spec({ id: 'setup.newSetup', labelKey: setupKey('actNewSetup'), group: 'setup', kind: 'momentary', icon: 'setup-new', availability: () => READY,
    // W4: with a name, parts or a stock named, the setup the card's Create makes, with no card
    run: ctx => {
      if (!hasTargets(ctx, ['name', 'partIds', 'stockId'])) { setupIntent.openNew(); return }
      const { name, partIds, stockId } = targetsOf(ctx)
      createSetup({ ...(name !== undefined ? { name } : {}), ...(partIds !== undefined ? { partIds } : {}), ...(stockId !== undefined ? { stockId } : {}) })
    },
  }),
  spec({
    id: 'setup.workOrigin', labelKey: setupKey('actWorkOrigin'), group: 'setup', kind: 'momentary', icon: 'work-origin',
    availability: needsSetupOf,
    run: ctx => { const id = setupOf(ctx); if (id !== null) useCamStore.getState().openEditSetup(id) },
  }),
  spec({
    id: 'setup.flipSide', labelKey: setupKey('actFlipSide'), group: 'setup', kind: 'momentary', icon: 'flip-side',
    availability: needsSetupOf,
    run: ctx => setupIntent.openNew(setupOf(ctx)),
  }),

  // M3 B8 (plan-bed.png): the Bed group, Stock and Link part, and Fixture
  spec({
    id: 'setup.newBed', labelKey: b8Key('actNewBed'), group: 'bed', kind: 'momentary', icon: 'bed', availability: () => READY,
    // W1: a bed always has a machine; the press opens the machines under the button
    run: () => newBedMenu.open(pressedButton('setup.newBed')),
  }),
  spec({ id: 'setup.machineKit', labelKey: b8Key('actMachineKit'), group: 'bed', kind: 'momentary', icon: 'machine-kit', availability: () => READY, run: () => openMachineKit() }),
  spec({
    id: 'setup.tableGrid', labelKey: b8Key('actTableGrid'), group: 'bed', kind: 'latched', icon: 'table-grid', availability: () => READY,
    run: () => useCamStore.getState().toggleViewerFlag('showGrid'), isOn: () => useCamStore.getState().viewer.showGrid,
  }),
  spec({
    id: 'setup.stock', labelKey: b8Key('actStock'), group: 'stock', kind: 'momentary', icon: 'stock-fixed',
    // W3 (decision 3): the one Stock button opens the setup's card, whose Stock section is the only
    // place a stock is edited (Auto, Fixed, the parts in it); W4: an explicit setup id, else the active one.
    // Owner 11-05 ("we should always be able to create stock"): with no setup yet, the press makes one
    // on a new fixed block, as Import part makes one around a part, and opens its Stock section.
    availability: ctx => (targetsOf(ctx).setupId !== undefined ? needsSetupOf(ctx) : READY),
    run: ctx => {
      const done = beginCardCreation()
      openSetupStock(setupOf(ctx) ?? importTargetSetup(useCamStore.getState().project) ?? newSetupWithStock('fixed'))
      done()
    },
  }),
  spec({
    id: 'setup.linkPart', labelKey: b8Key('actLinkPart'), group: 'stock', kind: 'momentary', icon: 'link-part',
    availability: ctx => { const p = partToLink(ctx); return 'ready' in p ? p : READY },
    run: ctx => {
      const p = partToLink(ctx)
      // Link part lands the part beside the setup's parts, never on top of one (addPartsToSetup)
      if (!('ready' in p)) addPartsToSetup(p.setupId, [{ partId: p.partId, partKind: p.partKind }])
    },
  }),
  spec({
    // fixtures you own come from the Shop library (a project copies what it uses)
    id: 'setup.workholding.fixture', labelKey: b8Key('actFixture'), group: 'workholding', kind: 'momentary', icon: 'fixture',
    availability: () => READY, run: () => openShopLibrary(),
  }),

]

export { usePlacement }
