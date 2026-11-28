// UI M3 lane D1: the part actions of Design (one kind of part, 2D or 3D). A part made in Design is
// a model item. While it has only sketches it is 2D and its sketches live on one ordinary 2D row
// tagged `partItemId` (src/lib/project/parts.ts says why); "Make 3D" moves the sketch into the
// part's own model history, keeping the part's id, so every setup that links it keeps working.
//
//   newPart(plane)        a new part: model item + its first sketch, open for drawing
//   addSketchToPart(id)   one more sketch on a 2D part
//   editPart(id)          open a part in Design: its sketch (2D) or its model (3D); an imported
//                         drawing or an old sketch becomes a part on its first edit
//   adoptAsPart(...)      that adapter on its own (also used by import and split)
//   makePart3d(id)        the part's sketch becomes the base sketch of its model, same id
//   splitPart(id)         one part per closed outline (a DXF with several parts on it)
//   importAsNewPart()     a new part whose sketch receives a DXF/SVG (the Import card)
//
// Nothing here refuses what it can do. A step that cannot be taken returns null/false and changes
// nothing; the routes it reuses (startNewSketch, openSketchForLayer, promoteSketchLayerToModel)
// say their own one line when they refuse.
import { textFor } from '../../i18n'
import { removeLayerFromSketch, removeOtherSketchLayers, sketchHasLayer } from '../../lib/sketch/layers'
import {
  canSplitRow, islandsOf, nextFreeName, partsOf, profileRowOfPart, retargetOperations, rowsOfPart, sketchPlaneOf, splitRow,
} from '../../lib/project/parts'
import type { ImportedGeometry, ModelItemRecord, PartSketchPlane, Project } from '../../types'
import type { PartView } from '../../types/parts'
import { useCamStore } from '../index'
import { openPartInEditor } from './partEditor'

const state = () => useCamStore.getState()
const partText = () => textFor('ui2-parts.m3d1')

const SOLID_FORMATS: ReadonlySet<ImportedGeometry['format']> = new Set(['stl', 'step', 'iges', 'obj'])
const PROFILE_FORMATS: ReadonlySet<ImportedGeometry['format']> = new Set(['sketch', 'dxf', 'svg'])

/** "Part N", the first N no part, row or layer already uses. */
function nextPartName(project: Pick<Project, 'geometry' | 'modelItems'>): string {
  const used = [
    ...(project.modelItems ?? []).map(m => m.name),
    ...project.geometry.map(g => g.name),
  ]
  const t = partText()
  return nextFreeName(used, n => t('partName', { n }))
}

function itemOf(project: Pick<Project, 'modelItems'>, partId: string): ModelItemRecord | undefined {
  return project.modelItems?.find(m => m.id === partId)
}

/** A brand-new part whose first sketch is left empty is not kept: when its sketch session ends and
 *  the empty sketch (and with it the part's row) is gone, the part goes too. Cancel already
 *  restores the project from before the part. */
function dropPartIfLeftEmpty(partId: string, layerId: string): void {
  const stop = useCamStore.subscribe((s) => {
    if (s.activeSketch && sketchHasLayer(s.activeSketch, layerId)) return
    stop()
    const item = itemOf(s.project, partId)
    if (!item || item.documentState !== 'empty') return
    if (rowsOfPart(s.project, partId).length > 0) return
    useCamStore.setState((cur) => ({
      project: { ...cur.project, modelItems: (cur.project.modelItems ?? []).filter(m => m.id !== partId), ...(cur.project.parts !== undefined ? { parts: cur.project.parts.filter(p => p.id !== partId) } : {}) },
    }))
  })
}

/** Start a sketch on a new row through the store's own "New sketch" (entry snapshot, blank
 *  document, sketch mode) after finishing any open sketch. Returns the new row and layer. */
function startSketchRow(): { row: ImportedGeometry; layerId: string } | null {
  if (state().activeSketch !== null) state().finishSketch()
  state().startNewSketch()
  const layerId = state().activeSketch?.currentLayerId
  const row = layerId === undefined ? undefined : state().project.geometry.find(g => g.layers2d?.some(l => l.id === layerId))
  return row && layerId !== undefined ? { row, layerId } : null
}

/** New part: a model item with its first sketch on `plane`, open for drawing. A 2D part's
 *  profiles lie flat on its own row whatever the plane (it settles flat in Setup); the plane is
 *  where its sketch goes when it gains a body. Returns the part id. */
export function newPart(plane: PartSketchPlane = 'xy'): string | null {
  const name = nextPartName(state().project)
  const started = startSketchRow()
  if (!started) return null
  const id = crypto.randomUUID()
  const record: ModelItemRecord = { id, name, documentState: 'empty', ...(plane !== 'xy' ? { sketchPlane: plane } : {}) }
  // Part of entering the sketch (navigation, like the new row itself): no history step. The
  // first Finish is the undo step that makes the part.
  useCamStore.setState((s) => ({
    project: {
      ...s.project,
      modelItems: [...(s.project.modelItems ?? []), record],
      geometry: s.project.geometry.map(g => g.id === started.row.id ? { ...g, name, partItemId: id } : g),
    },
  }))
  dropPartIfLeftEmpty(id, started.layerId)
  return id
}

/** One more sketch on a part. A 2D part gets a new layer on its own row; a part with no sketch
 *  row yet gets one. A 3D part opens its model, where new sketches are made on its faces and
 *  planes. */
export function addSketchToPart(partId: string): boolean {
  const project = state().project
  const item = itemOf(project, partId)
  if (!item) return false
  const profile = profileRowOfPart(project, partId)
  if (!profile && rowsOfPart(project, partId).length > 0) {
    state().openModelItem(partId)
    return true
  }
  const started = startSketchRow()
  if (!started) return false
  const { row: fresh, layerId } = started
  useCamStore.setState((s) => {
    const layer = fresh.layers2d?.find(l => l.id === layerId)
    const target = profile ? s.project.geometry.find(g => g.id === profile.id) : undefined
    if (!layer) return {}
    const geometry = target
      ? s.project.geometry
        .filter(g => g.id !== fresh.id)
        .map(g => g.id === target.id ? { ...g, layers2d: [...(g.layers2d ?? []), layer] } : g)
      : s.project.geometry.map(g => g.id === fresh.id ? { ...g, name: item.name, partItemId: partId } : g)
    const ownerGeometryId = target?.id ?? fresh.id
    return {
      project: { ...s.project, geometry },
      activeSketch: s.activeSketch ? { ...s.activeSketch, ownerGeometryId } : s.activeSketch,
    }
  })
  return true
}

/** Make a 2D row (an imported DXF/SVG, an old sketch) a part, or one layer of an old shared
 *  sketch row its own part. One undo step. Operations that cut the moved layer follow it.
 *  Returns the part id; a row that is already a part returns its part. */
export function adoptAsPart(geoId: string, layerId?: string): string | null {
  const project = state().project
  const row = project.geometry.find(g => g.id === geoId)
  if (!row || !PROFILE_FORMATS.has(row.format) || row.modelItemId !== undefined || row.workholding === true) return null
  if (row.partItemId !== undefined && itemOf(project, row.partItemId)) return row.partItemId
  const layers = row.layers2d ?? []
  const layer = layerId === undefined ? undefined : layers.find(l => l.id === layerId)
  if (layerId !== undefined && !layer) return null
  const id = crypto.randomUUID()
  const split = layer !== undefined && layers.length > 1 ? layer : undefined
  // E2E audit (11-04): the card it was opened from shows the layer's name, so the part keeps it
  const name = split ? split.name : (layer?.name || row.name || nextPartName(project))
  const record: ModelItemRecord = { id, name, documentState: 'empty' }
  state().pushHistory()
  useCamStore.setState((s) => {
    const modelItems = [...(s.project.modelItems ?? []), record]
    if (!split) {
      return {
        project: {
          ...s.project,
          modelItems,
          geometry: s.project.geometry.map(g => g.id === geoId ? { ...g, partItemId: id } : g),
        },
      }
    }
    // One layer of a shared row: it moves to a row of its own, its loops keeping their ids.
    const current = s.project.geometry.find(g => g.id === geoId)!
    const loops = (current.loops ?? []).filter(lp => lp.layerId === split.id)
    const newRowId = crypto.randomUUID()
    const own: ImportedGeometry = {
      ...current,
      id: newRowId,
      name: split.name,
      loops,
      layers2d: [split],
      sketches: (current.sketches ?? []).flatMap(sk => removeOtherSketchLayers(sk, split.id) ?? []),
      partItemId: id,
    }
    const rest: ImportedGeometry = {
      ...current,
      loops: (current.loops ?? []).filter(lp => lp.layerId !== split.id),
      layers2d: (current.layers2d ?? []).filter(l => l.id !== split.id),
      sketches: (current.sketches ?? []).flatMap(sk => removeLayerFromSketch(sk, split.id) ?? []),
    }
    const moved = new Map(loops.map(lp => [lp.id, newRowId] as const))
    const at = s.project.geometry.findIndex(g => g.id === geoId)
    const geometry = [...s.project.geometry]
    geometry.splice(at, 1, ...((rest.layers2d ?? []).length > 0 ? [rest] : []), own)
    return {
      project: {
        ...s.project,
        modelItems,
        geometry,
        setups: retargetOperations(s.project.setups, geoId, moved),
      },
    }
  })
  return id
}

/** Open a part in the one part editor, flat or with a solid (src/store/slices/partEditor.ts). An imported
 *  drawing or an old sketch becomes a part first (same row, same loops); an imported solid opens
 *  through Edit as model. Accepts a part id or a row of `partsOf`. */
export function editPart(part: string | PartView): boolean {
  const project = state().project
  const view = typeof part === 'string' ? partsOf(project).find(v => v.id === part) : part
  if (!view) return false
  if (view.source === 'model-item') {
    void openPartInEditor(view.id)
    return true
  }
  const geoId = view.geometryIds[0]
  const row = project.geometry.find(g => g.id === geoId)
  if (!row) return false
  if (SOLID_FORMATS.has(row.format)) {
    void state().wrapImportedGeometryAsModelItem(row.id)
    return true
  }
  const partId = adoptAsPart(row.id, view.source === 'sketch-layer' ? view.layerId : undefined)
  if (partId === null) return false
  void openPartInEditor(partId)
  return true
}

/** Make 3D: the part's first sketch becomes the base sketch of the part's own model, on the plane
 *  the part was started on, and the model opens ready to extrude. The part keeps its id; the
 *  operations that cut the sketch are marked outdated by the same move today's "Convert to
 *  model" makes. More sketches on the part stay 2D sketches of it. */
export async function makePart3d(partId: string): Promise<{ ok: boolean; reason?: string }> {
  let id = partId
  let project = state().project
  if (!itemOf(project, id)) {
    // An imported drawing or old sketch: it becomes a part first.
    const view = partsOf(project).find(v => v.id === partId)
    const adopted = view && view.source !== 'model-item'
      ? adoptAsPart(view.geometryIds[0], view.source === 'sketch-layer' ? view.layerId : undefined)
      : null
    if (adopted === null) return { ok: false, reason: 'not-found' }
    id = adopted
    project = state().project
  }
  const profile = profileRowOfPart(project, id)
  const layer = profile?.layers2d?.find(l =>
    (profile.loops ?? []).some(lp => lp.layerId === l.id) || (profile.sketches ?? []).some(sk => sketchHasLayer(sk, l.id)))
  if (!profile || !layer) return { ok: false, reason: 'no-sketch' }
  // A sketch open on this layer is finished first, so what is drawn is what moves.
  const live = state().activeSketch
  if (live && sketchHasLayer(live, layer.id)) state().finishSketch()
  const result = await state().promoteSketchLayerToModel(layer.id, profile.id, {
    intoItemId: id,
    plane: sketchPlaneOf(itemOf(state().project, id)),
  })
  if (!result.ok) return { ok: false, reason: result.reason }
  // An imported drawing's row is kept when its last layer moves out (promote drops only an
  // emptied sketch row); an emptied row of this part goes, so the part reads as its model alone.
  useCamStore.setState((s) => {
    const emptied = s.project.geometry.filter(g => g.partItemId === id && g.modelItemId === undefined && (g.layers2d?.length ?? 0) === 0)
    if (emptied.length === 0) return {}
    const drop = new Set(emptied.map(g => g.id))
    return { project: { ...s.project, geometry: s.project.geometry.filter(g => !drop.has(g.id)) } }
  })
  return { ok: true }
}

/** Can this part be split into one part per closed outline? */
export function canSplitPart(partId: string): boolean {
  const row = splitSourceRow(state().project, partId)
  return row !== undefined && canSplitRow(row)
}

function splitSourceRow(project: Pick<Project, 'geometry' | 'modelItems'>, partId: string): ImportedGeometry | undefined {
  if (itemOf(project, partId)) {
    if (rowsOfPart(project, partId).some(g => g.modelItemId === partId)) return undefined
    return profileRowOfPart(project, partId)
  }
  const row = project.geometry.find(g => g.id === partId)
  return row && row.partItemId === undefined && PROFILE_FORMATS.has(row.format) ? row : undefined
}

/** Split into parts: one part per closed outline (with its holes and the lines drawn on it). The
 *  first outline stays this part; each other one becomes a new part named after it, in the same
 *  place. Operations that cut only one outline follow it. One undo step. Returns the new parts'
 *  ids (empty when there is one outline or fewer). */
export function splitPart(partId: string): string[] {
  const project = state().project
  const row = splitSourceRow(project, partId)
  if (!row || !canSplitRow(row)) return []
  const owner: ModelItemRecord = (row.partItemId !== undefined ? itemOf(project, row.partItemId) : undefined)
    ?? { id: crypto.randomUUID(), name: row.name, documentState: 'empty' }
  const adopting = row.partItemId === undefined
  const ownerId = owner.id
  const pieces = islandsOf(row.loops ?? []).islands.length
  const newRowIds = Array.from({ length: Math.max(0, pieces - 1) }, () => crypto.randomUUID())
  const rows = splitRow(row, newRowIds, n => `${owner.name} ${n}`)
  if (rows.length < 2) return []
  const records: ModelItemRecord[] = rows.slice(1).map(r => ({
    id: crypto.randomUUID(),
    name: r.name,
    documentState: 'empty',
    ...(owner.sketchPlane !== undefined ? { sketchPlane: owner.sketchPlane } : {}),
  }))
  const tagged = rows.map((r, i) => i === 0 ? { ...r, partItemId: ownerId } : { ...r, partItemId: records[i - 1].id })
  const moved = new Map<string, string>()
  for (const r of tagged.slice(1)) for (const lp of r.loops ?? []) moved.set(lp.id, r.id)
  state().pushHistory()
  useCamStore.setState((s) => {
    const at = s.project.geometry.findIndex(g => g.id === row.id)
    const geometry = [...s.project.geometry]
    geometry.splice(at, 1, ...tagged)
    return {
      project: {
        ...s.project,
        modelItems: [...(s.project.modelItems ?? []), ...(adopting ? [owner] : []), ...records],
        geometry,
        setups: retargetOperations(s.project.setups, row.id, moved),
      },
      viewportRefreshTrigger: s.viewportRefreshTrigger + 1,
    }
  })
  return records.map(r => r.id)
}

/** Import as a new part: a new part on XY whose open sketch receives the drawing. The caller
 *  opens the Import card. Returns the part id. */
export function importAsNewPart(): string | null {
  return newPart('xy')
}
