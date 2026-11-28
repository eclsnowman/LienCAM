// Option C (the owner 11-05): there is no part-level Done. A part stays open until another part (or the
// Design home) takes its place, and switching keeps every change. Two ways out remain here:
//   closePart  keep the changes and close the part (the Design home's way back);
//   revertPart put the part back as it was when it opened, and stay in it (a part made by New part in
//              this visit is removed). It is the right-click menu's and the part card's Revert part.
import { useCamStore } from '../../store'
import { textFor } from '../../i18n'
import { clearLoadedDocument, forgetLiveDocument, stashLoadedDocument } from '../../doc/documentHolder'
import type { ImportedGeometry } from '../../types'
import { enterWorkspace } from '../shell/workspaces'
import { designTripSetupId, forgetDesignTrip } from './designTrip'
import { closeOpenPart, openPartId, openPartVisit, subscribeOpenPart, type PartVisit } from './openPart'
import { cancelPartWriteBack } from '../../store/slices/partEditor'
import { openPartChanged } from './partChanges'
import { refreshPartStock } from './partDestination'
import { design } from '../context-menu/editPart'

const text = textFor('ui2-design.s2')

/** E2E audit (11-04): leaving the part says so on the status line; it kept the part editor's last
 *  line ("Redid Extrude F1") on Design home or Setup. */
const say = (message: string) => { useCamStore.getState().addConsoleEvent({ severity: 'success', source: 'workbench', message }) }

/** Let the changes a press made settle (a closed sketch goes back to the model view). */
const settle = () => new Promise<void>(resolve => { setTimeout(resolve, 0) })

/** Leave the part: to the setup Design was entered from, else Design with no part open. False
 *  when the model could not be kept (it says why), so the part stays open. */
async function leave(tripSetupId: string | null, keepModel: boolean): Promise<boolean> {
  const s = useCamStore.getState()
  if (s.workspace === 'part') {
    if (keepModel) await s.finishModelItem()
    else s.setWorkspace('cam')
    if (useCamStore.getState().workspace === 'part') return false
  }
  const now = useCamStore.getState()
  if (tripSetupId !== null && now.project.setups.some(x => x.id === tripSetupId)) {
    forgetDesignTrip()
    if (now.project.activeSetupId !== tripSetupId) now.setActiveSetup(tripSetupId)
    enterWorkspace('setup')
  } else {
    if (now.workspace !== 'cam') now.setWorkspace('cam')
    now.setViewerMode('sketch', { blankSketch: false })
  }
  closeOpenPart()
  return true
}

/** With no Done, the stock check that Done ran happens as the part is left: when Design leaves the
 *  part editor (another tab, the Design home) and when another part takes its place. Bodies made
 *  since a new part settled join its stock, and the fit check runs again. */
const checked = new Set<string>()
/** Once per visit: leaving the editor and the part closing are often the same move. */
function checkStock(id: string): void {
  if (checked.has(id)) return
  checked.add(id)
  refreshPartStock(id)
}
let lastOpen = openPartId()
subscribeOpenPart(() => {
  const now = openPartId()
  if (lastOpen !== null && lastOpen !== now) checkStock(lastOpen)
  if (now !== null) checked.delete(now)
  lastOpen = now
})
let lastWorkspace = useCamStore.getState().workspace
useCamStore.subscribe(s => {
  const was = lastWorkspace
  lastWorkspace = s.workspace
  const id = openPartId()
  if (id === null) return
  // back in the editor: the next leave checks again
  if (s.workspace === 'part' && was !== 'part') checked.delete(id)
  else if (was === 'part' && s.workspace !== 'part') checkStock(id)
})

/** Keep the changes (an open sketch is finished) and close the part: the Design home's way back. */
export async function closePart(): Promise<boolean> {
  if (openPartId() === null) return false
  const trip = designTripSetupId()
  if (useCamStore.getState().activeSketch !== null) {
    useCamStore.getState().finishSketch()
    await settle()
  }
  // the stock check runs as the part editor is left (above)
  return leave(trip, true)
}

/** Is `g` one of the rows that stand for the visit's part? */
function ownedBy(v: PartVisit, g: ImportedGeometry): boolean {
  if (v.record !== undefined) return g.configurationId === undefined && (g.modelItemId === v.partId || g.partItemId === v.partId)
  return v.rows.some(r => r.id === g.id)
}

/** The geometry list with the part's rows as they were: changed rows put back in place, rows made
 *  since removed, rows removed since added back at the end. */
export function restoredGeometry(geometry: readonly ImportedGeometry[], v: PartVisit): ImportedGeometry[] {
  const before = new Map(v.rows.map(r => [r.id, r]))
  const seen = new Set<string>()
  const out: ImportedGeometry[] = []
  for (const g of geometry) {
    const was = before.get(g.id)
    if (was !== undefined) { out.push(was); seen.add(g.id) } else if (!ownedBy(v, g)) out.push(g)
  }
  for (const r of v.rows) if (!seen.has(r.id)) out.push(r)
  return out
}

function nameOf(v: PartVisit): string {
  const project = useCamStore.getState().project
  if (v.record !== undefined) return project.modelItems?.find(m => m.id === v.partId)?.name ?? v.record.name
  const slash = v.partId.indexOf('/')
  if (slash >= 0) {
    const layerId = v.partId.slice(slash + 1)
    return v.rows[0]?.layers2d?.find(l => l.id === layerId)?.name ?? ''
  }
  return v.rows[0]?.name ?? ''
}

/** Put the part back as it was when it opened: its rows, and a model's document. */
function restore(v: PartVisit): void {
  const s = useCamStore.getState()
  s.pushHistory()
  useCamStore.setState(st => ({
    project: { ...st.project, geometry: restoredGeometry(st.project.geometry, v) },
    viewportRefreshTrigger: st.viewportRefreshTrigger + 1,
  }))
  if (v.record === undefined) return
  // the editor is still mounted: its unmount must not write the edits back over the restore
  forgetLiveDocument(v.partId)
  if (v.archive !== undefined) stashLoadedDocument(v.archive, v.partId)
  else clearLoadedDocument(v.partId)
  useCamStore.getState().markModelItemDocumentDirty(v.partId)
}

/** Reopen the part that was just put back, so the editor loads it as it now is (the editor that
 *  held the changes was let go without writing them back). */
async function reopen(v: PartVisit): Promise<void> {
  const s = useCamStore.getState()
  if (s.workspace === 'part') {
    s.setWorkspace('cam')
    await settle()
  }
  if (v.record !== undefined) await useCamStore.getState().openModelItem(v.partId)
  else design.editPart({ partId: v.partId, partKind: 'geometry' })
}

/** Revert part: throw away the changes since the part opened and stay in it. It asks first only
 *  when there is something to lose (Architect order B, 11-03); an unchanged part is left alone.
 *  A part made by New part in this visit is removed, and Design goes to its home. */
export async function revertPart(): Promise<boolean> {
  const v = openPartVisit()
  if (v === null) return false
  if (!openPartChanged(v)) {
    useCamStore.getState().addConsoleEvent({ severity: 'info', source: 'workbench', message: text('nothingToRevert') })
    return true
  }
  const name = nameOf(v)
  const ok = await useCamStore.getState().requestConfirm({
    title: v.fresh ? text('revertNewTitle', { name }) : text('revertTitle', { name }),
    body: v.fresh ? text('revertNewBody') : text('revertBody'),
    confirmLabel: text('revert'),
    cancelLabel: text('keepEditing'),
    tone: 'danger',
  })
  if (!ok || openPartVisit() !== v) return false
  cancelPartWriteBack()
  if (useCamStore.getState().activeSketch !== null) {
    useCamStore.getState().cancelActiveSketch()
    await settle()
  }
  if (v.fresh) {
    forgetDesignTrip()
    const left = await leave(null, false)
    useCamStore.getState().removeModelItem(v.partId)
    if (left) say(text('removedNewLine', { name }))
    return left
  }
  restore(v)
  closeOpenPart()
  await reopen(v)
  say(text('revertedLine', { name }))
  return true
}
