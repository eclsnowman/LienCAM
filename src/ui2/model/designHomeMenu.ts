// Review B-15: a part card on the Design home only opened its part. It now has the one right-click
// menu (the context-menu host, opened at the pointer) and a hover ⋯ button that opens the same menu
// under it. Every entry is an action that already exists: Open, Rename (the card's own name field),
// Duplicate (Make a copy to edit's copy, left closed), Place in setup ▸ (each setup that does not
// link it yet), Configurations (while that preview is switched on) and Delete, which always asks
// first (a part made in Design names the rows it takes with it; a file part asks as Setup's Remove).
import { useCamStore } from '../../store'
import { removePart } from '../../store/slices/setup'
import { addPartsToSetup } from '../setup/setupWorkflow'
import { textFor } from '../../i18n'
import type { MessageKey } from '../../notices/types'
import type { MenuTarget, ObjectCommandContext, ObjectCommandSpec } from '../registry/types'
import { renameRequests } from '../context-menu/renameRequests'
import { objectKeyOf } from '../context-menu/targets'
import { deleteModel } from '../setup/layerCommands'
import { canCopyToEdit, duplicateClosed } from './copyPart'
import { canOpenPart, openPart } from './newPart'
import { partsLibrary, type LibraryPart } from './partsLibraryModel'
import { openConfigTable } from './configurations/tableOpen'

type DesignPart = Extract<MenuTarget, { kind: 'design-part' }>
const word = (key: string): MessageKey => `ui2-design.s3:${key}` as MessageKey
const store = () => useCamStore.getState()

/** The menu target of a Design home card. */
export const designPartTarget = (part: LibraryPart): DesignPart => ({ kind: 'design-part', partId: part.id, partKind: part.kind })

/** The card's rename key: the menu's Rename asks the card on screen to open its name field. */
export const designPartRenameKey = (partId: string): string => objectKeyOf({ kind: 'design-part', partId, partKind: 'model-item' })

const targetOf = (ctx: ObjectCommandContext): DesignPart | null => (ctx.target.kind === 'design-part' ? ctx.target : null)

/** The card's part, as the home lists it (null once it is gone). */
function libraryPartOf(ctx: ObjectCommandContext): LibraryPart | null {
  const t = targetOf(ctx)
  if (t === null) return null
  const p = store().project
  return partsLibrary({ geometry: p.geometry, workholding: p.workholding, setups: p.setups, modelItems: p.modelItems, stocks: p.stocks }).find(x => x.id === t.partId && canOpenPart(x)) ?? null
}

/** A part of its own (a model item, or one file row): not one layer of an older shared sketch. */
const ownPart = (part: LibraryPart | null): part is LibraryPart => part !== null && part.layerId === undefined

/** The setups a part could still be placed in: those that do not link it yet. */
function placeableSetups(part: LibraryPart): { id: string; name: string }[] {
  if (part.kind === 'model-item' && part.geometryIds.length === 0) return []
  const used = new Set(part.usedIn.map(c => c.setupId))
  return store().project.setups.filter(s => !used.has(s.id)).map(s => ({ id: s.id, name: s.name }))
}

/** Rename a card's part to `name` (blank or unchanged: nothing). */
export function renameDesignPart(part: Pick<LibraryPart, 'id' | 'kind' | 'name'>, name: string): void {
  const clean = name.trim()
  if (clean === '' || clean === part.name) return
  if (part.kind === 'model-item') store().renameModelItem(part.id, clean)
  else store().updateGeometryName(part.id, clean)
}

async function deleteDesignPart(part: LibraryPart): Promise<void> {
  if (part.kind === 'model-item') { await deleteModel(part.id); return }
  const g = store().project.geometry.find(row => row.id === part.id)
  if (g === undefined) return
  const t = textFor('ui2-setup.wo3294')
  const where = part.usedIn.map(c => c.name).join(', ')
  const ok = await store().requestConfirm({
    title: t('removeTitle', { name: g.name }),
    body: where === '' ? t('removeBody') : `${t('removeBody')} ${textFor('ui2-design.s3')('menuDeleteUsedIn', { setups: where })}`,
    confirmLabel: t('removeAction', { name: g.name }),
    cancelLabel: t('cancel'),
    tone: 'danger',
  })
  if (ok) removePart(g)
}

export const DESIGN_HOME_OBJECT_COMMANDS: readonly ObjectCommandSpec[] = [
  {
    id: 'designHome.open', labelKey: word('menuOpen'), icon: 'model-switch', appliesTo: ['design-part'], section: 'act', order: 10,
    present: ctx => libraryPartOf(ctx) !== null,
    run: ctx => { const p = libraryPartOf(ctx); if (p) openPart(p) },
  },
  {
    id: 'designHome.rename', labelKey: word('menuRename'), icon: 'text', appliesTo: ['design-part'], section: 'act', order: 20,
    present: ctx => { const p = libraryPartOf(ctx); return ownPart(p) && renameRequests.has(designPartRenameKey(p.id)) },
    run: ctx => { const p = libraryPartOf(ctx); if (p) renameRequests.ask(designPartRenameKey(p.id)) },
  },
  {
    id: 'designHome.duplicate', labelKey: word('menuDuplicate'), icon: 'copy-code', appliesTo: ['design-part'], section: 'more', order: 10,
    present: ctx => { const p = libraryPartOf(ctx); return ownPart(p) && canCopyToEdit({ partId: p.id, partKind: p.kind }) },
    run: async ctx => { const p = libraryPartOf(ctx); if (ownPart(p)) await duplicateClosed({ partId: p.id, partKind: p.kind }) },
  },
  {
    id: 'designHome.placeInSetup', labelKey: word('menuPlaceIn'), icon: 'import-part', appliesTo: ['design-part'], section: 'more', order: 20,
    present: ctx => { const p = libraryPartOf(ctx); return ownPart(p) && placeableSetups(p).length > 0 },
    submenu: ctx => {
      const p = libraryPartOf(ctx)
      if (!ownPart(p)) return []
      return placeableSetups(p).map(s => ({ id: s.id, label: s.name, run: () => { addPartsToSetup(s.id, [{ partId: p.id, partKind: p.kind }]) } }))
    },
    run: () => {},
  },
  {
    id: 'designHome.configurations', labelKey: word('menuConfigurations'), icon: 'parameters', appliesTo: ['design-part'], section: 'more', order: 30,
    present: ctx => { const p = libraryPartOf(ctx); return p?.kind === 'model-item' },
    run: ctx => { const p = libraryPartOf(ctx); if (p) openConfigTable(p.id) },
  },
  {
    id: 'designHome.delete', labelKey: word('menuDelete'), icon: 'close', appliesTo: ['design-part'], section: 'remove', order: 10, danger: true,
    present: ctx => ownPart(libraryPartOf(ctx)),
    run: async ctx => { const p = libraryPartOf(ctx); if (ownPart(p)) await deleteDesignPart(p) },
  },
]
