// W2 (workflow plan decision 5): Make a copy to edit. A part is a link: editing it changes it in
// every setup that uses it. This makes a new part from it (its own name, "Bracket (copy)") and opens
// the copy in Design; the original and every setup that links it stay as they are. The copy is in
// no setup yet, so Design offers "Add to Setup A" for it.
// A part made in Design copies its whole model document (sketches, features, bodies); an imported
// file is copied the way Setup's Duplicate copies it.
import { useCamStore } from '../../store'
import { duplicatePart } from '../../store/slices/setup'
import { hydrateDocumentCheckpoint, storeDocumentCheckpointBytes, documentCheckpointStorageKey } from '../../doc/documentHolder'
import { textFor } from '../../i18n'
import type { ModelItemRecord } from '../../types'
import { design, editRouteOf, type PartRef } from '../context-menu/editPart'

/** Can `ref` be copied into a part of its own and opened in Design? */
export function canCopyToEdit(ref: PartRef): boolean {
  const route = editRouteOf(ref)
  if (route === null) return false
  if (route.kind === 'model') return true
  const g = useCamStore.getState().project.geometry.find(row => row.id === ref.partId)
  return g !== undefined && g.format !== 'model' && g.format !== 'sketch'
}

/** Copy `ref` into a new part and open the copy in Design. Returns the copy's id (a model item id
 *  or a geometry row id), or null when nothing was copied. */
export async function copyToEdit(ref: PartRef): Promise<string | null> {
  const route = editRouteOf(ref)
  if (route === null) return null
  if (route.kind === 'model') return copyModelItem(route.itemId)
  const before = new Set(useCamStore.getState().project.geometry.map(g => g.id))
  const g = useCamStore.getState().project.geometry.find(row => row.id === ref.partId)
  if (g === undefined || !canCopyToEdit(ref)) return null
  const copied = duplicatePart(g)
  // the copy's row is added before its file is cached; open it once the cache is written
  const copy = useCamStore.getState().project.geometry.find(row => !before.has(row.id))
  await copied
  if (copy === undefined) return null
  design.editPart({ partId: copy.id, partKind: 'geometry' })
  return copy.id
}

/** A part made in Design: a new model item with the same model document and placement. */
async function copyModelItem(sourceId: string, open = true): Promise<string | null> {
  const s = useCamStore.getState()
  // the source's latest edits go to disk first, so the copy has them
  if (!await s.flushModelItemDocument(sourceId)) return null
  const now = useCamStore.getState()
  const projectId = now.project.id
  const source = now.project.modelItems?.find(m => m.id === sourceId)
  if (source === undefined) return null
  const id = crypto.randomUUID()
  let revision: number | undefined
  if (source.documentState === 'authored' && source.documentStorageKey !== undefined) {
    const held = await hydrateDocumentCheckpoint(projectId, sourceId, source.documentStorageKey, source.documentRevision)
    revision = (await storeDocumentCheckpointBytes(projectId, id, held.bytes)).revision
  }
  if (useCamStore.getState().project.id !== projectId) return null
  const record: ModelItemRecord = {
    id,
    name: textFor('ui2-design.m3b6')('copyName', { name: source.name }),
    folderId: source.folderId ?? null,
    ...(revision === undefined
      ? { documentState: 'empty' as const }
      : { documentState: 'authored' as const, documentStorageKey: documentCheckpointStorageKey(projectId, id), documentRevision: revision }),
  }
  useCamStore.getState().pushHistory()
  useCamStore.setState(st => ({
    project: {
      ...st.project,
      modelItems: [...(st.project.modelItems ?? []), record],
      modelItemPlacements: [
        ...(st.project.modelItemPlacements ?? []),
        ...(st.project.modelItemPlacements ?? []).filter(p => p.modelItemId === sourceId).map(p => ({ ...p, modelItemId: id })),
      ],
      updatedAt: new Date().toISOString(),
    },
  }))
  if (open) await useCamStore.getState().openModelItem(id)
  return id
}

/** Review B-15: Duplicate on a Design home card. The same copy as Make a copy to edit, left closed:
 *  the copy shows as a new card and nothing opens. Returns the copy's id, or null. */
export async function duplicateClosed(ref: PartRef): Promise<string | null> {
  const route = editRouteOf(ref)
  if (route === null) return null
  if (route.kind === 'model') return copyModelItem(route.itemId, false)
  const g = useCamStore.getState().project.geometry.find(row => row.id === ref.partId)
  if (g === undefined || !canCopyToEdit(ref)) return null
  const before = new Set(useCamStore.getState().project.geometry.map(row => row.id))
  await duplicatePart(g)
  return useCamStore.getState().project.geometry.find(row => !before.has(row.id))?.id ?? null
}
