// "Edit part": the one way into the one part editor, from every part menu, double-click, the
// Design home and the parts switcher. Every part, flat or with a solid, opens in the part editor
// (src/store/slices/partEditor.ts). A drawing (DXF, SVG, an older sketch) becomes a part on its
// first edit, same row and loops; an imported solid opens through Edit as model. Rows Design
// cannot edit list no entry.
import { useCamStore } from '../../store'
import { owningModelItemId, partMenuFacts } from '../../store/slices/setup'
import type { ImportedGeometry, Project } from '../../types'
import type { PartLink } from '../../types/beds'
import type { MenuTarget } from '../registry/types'
import { linkOf } from './targets'
import { noteDesignTrip } from '../model/designTrip'
import { openModelWithProgress } from '../model/partOpening'
import { adoptAsPart } from '../../store/slices/parts'
import { openPartInEditor } from '../../store/slices/partEditor'
import { finishOpenWorkFirst, openWork } from '../model/switchGuard'
import { openPartId } from '../model/openPart'

export interface PartRef {
  readonly partId: string
  readonly partKind: PartLink['partKind']
}

type EditRoute =
  | { readonly kind: 'model'; readonly itemId: string }
  | { readonly kind: 'wrap'; readonly geoId: string }
  | { readonly kind: 'sketch'; readonly geoId: string }

const is2d = (g: ImportedGeometry) => (g.format === 'dxf' || g.format === 'svg' || g.format === 'sketch') && (g.layers2d?.length ?? 0) > 0

/** Where Design opens `ref`, or null when Design has nothing to edit for it. */
export function editRouteOf(ref: PartRef, project = useCamStore.getState().project): EditRoute | null {
  const items = project.modelItems ?? []
  if (ref.partKind === 'model-item') return items.some(m => m.id === ref.partId) ? { kind: 'model', itemId: ref.partId } : null
  const g = project.geometry.find(row => row.id === ref.partId)
  if (g === undefined || g.workholding === true) return null
  // a body row a part's history made (one saved before parts tagged their rows resolves too)
  const madeBy = g.modelItemId ?? g.pendingModelItemId ?? owningModelItemId(g) ?? undefined
  if (g.partItemId !== undefined && items.some(m => m.id === g.partItemId)) return { kind: 'model', itemId: g.partItemId }
  if (madeBy !== undefined && items.some(m => m.id === madeBy)) return { kind: 'model', itemId: madeBy }
  if (partMenuFacts(project.geometry, g).canEditAsModel) return { kind: 'wrap', geoId: g.id }
  if (is2d(g)) return { kind: 'sketch', geoId: g.id }
  return null
}

export const design = {
  /** Is there a part Design can open for editing? */
  canEditPart(ref: PartRef, project?: Project): boolean {
    return editRouteOf(ref, project) !== null
  },
  /** Switch to Design with `ref` the active part. A sketch or tool still open asks first (option C). */
  editPart(ref: PartRef): void {
    const route = editRouteOf(ref)
    if (route === null) return
    const project = useCamStore.getState().project
    const name = route.kind === 'model'
      ? project.modelItems?.find(m => m.id === route.itemId)?.name ?? ''
      : project.geometry.find(g => g.id === route.geoId)?.name ?? ''
    afterOpenWork(name, route.kind === 'model' ? route.itemId : null, () => { editRoute(route) })
  },
}

/** Run `go` now when nothing is open (or `itemId` is the part already open); otherwise ask once,
 *  Finish or Cancel, and run it after. Keep editing runs nothing. */
function afterOpenWork(name: string, itemId: string | null, go: () => void): void {
  if (openWork() === null || (itemId !== null && itemId === openPartId())) { go(); return }
  void finishOpenWorkFirst(name).then(ok => { if (ok) go() })
}

function editRoute(route: EditRoute): void {
  // W2: opened from Setup, Design offers the way back
  noteDesignTrip()
  const s = useCamStore.getState()
  // step 1 (b): a model open takes seconds; the bar shows from the press until it is ready
  if (route.kind === 'wrap') {
    const name = s.project.geometry.find(g => g.id === route.geoId)?.name ?? ''
    openModelWithProgress(name, null, () => s.wrapImportedGeometryAsModelItem(route.geoId))
    return
  }
  // One part editor: a drawing becomes a part (same row, same loops) and opens like any part
  const itemId = route.kind === 'model' ? route.itemId : adoptAsPart(route.geoId)
  if (itemId === null) return
  openPartNow(itemId)
}

/** Open part `itemId` in the part editor, with the opening bar; a sketch or tool still open asks first. */
export function openPart(itemId: string): void {
  const name = useCamStore.getState().project.modelItems?.find(m => m.id === itemId)?.name ?? ''
  afterOpenWork(name, itemId, () => { openPartNow(itemId) })
}

function openPartNow(itemId: string): void {
  const name = useCamStore.getState().project.modelItems?.find(m => m.id === itemId)?.name ?? ''
  openModelWithProgress(name, itemId, () => openPartInEditor(itemId).then(ok => ({ ok, itemId })))
}

/** The part a menu or tree target stands for: a part, or a part linked into a setup. */
export function partRefOfTarget(t: MenuTarget | undefined): PartRef | null {
  if (t === undefined) return null
  if (t.kind === 'part') return { partId: t.partId, partKind: t.partKind }
  if (t.kind !== 'part-link') return null
  const link = linkOf(useCamStore.getState().project, t.setupId, t.linkId)
  return link === undefined ? null : { partId: link.partId, partKind: link.partKind }
}

/** Double-click on any part row: Edit part, when the row has no open of its own. */
export function editPartOnOpen(t: MenuTarget | undefined): (() => void) | undefined {
  const ref = partRefOfTarget(t)
  return ref !== null && design.canEditPart(ref) ? () => design.editPart(ref) : undefined
}
