// One part editor (11-02: "Editing a part is editing the part. 2D and 3D should not feel
// different."). Every part opens in the part editor, the one a part with a solid uses. A part is
// flat while its history holds only sketches and gains a solid when a sketch is extruded; that is
// the only difference, and it is derived, never stored.
//
//   openPartInEditor(id)   open part `id` in the part editor. A flat part whose sketches live only
//                          on its 2D row (an imported drawing, a part drawn before this) gets its
//                          history first: one sketch step holding every layer of the row, each line
//                          on the layer it came from, at the part's own origin.
//   writePartSketchesToRow(id)
//                          the part's sketches, baked layer by layer, back onto its 2D row with the
//                          SAME layer ids, so the loops and operations Setup and Toolpath picked stay
//                          linked (WO-3357's Finish rule). Runs when the editor leaves the part.
//
// The row stays what CAM reads; the part's history is what the editor edits. Every part opened
// here has its record (WO-3356 PartDefinition, Project.parts) whose history is this document;
// a write-back is a change to that history, so it bumps the record's revision.
import { buildPromotedSketchModelArchive } from '../../doc/promoteSketchModel'
import { collectDocumentArchive, documentCheckpointStorageKey, stashLoadedDocument } from '../../doc/documentHolder'
import { loadDocumentArchive } from '../../doc/persist/format'
import { stableStringify } from '../../doc/persist/stable-json'
import { createBlankSketch } from '../../lib/sketch/blankSketch'
import { wrapLiftedAsBlock } from '../../lib/sketch/blocks'
import { fitSketchLinesAndArcs } from '../../lib/sketch/import/fitSketch'
import { bakeSketchLayers, bakedLoops, makeSketchLayer, sketchHoldingLayer, sketchLayerAs2D, stampEntityLayers } from '../../lib/sketch/layers'
import { liftLoops } from '../../lib/sketch/lift'
import type { Sketch, SketchConstraint, SketchEntity, SketchLayer } from '../../lib/sketch/types'
import { partRecordOf, profileRowOfPart, sketchPlaneOf, withPartRecord } from '../../lib/project/parts'
import { textFor } from '../../i18n'
import { resolveOwningModelItemId } from '../../lib/cam/modelOrigin'
import type { ImportedGeometry, Layer2D, ModelItemRecord } from '../../types'
import { useCamStore } from '../index'

const state = () => useCamStore.getState()

/** Fit tolerance for a drawing's first open: a polyline traced from arcs becomes arcs again. */
export const FIRST_OPEN_FIT_MM = 0.05
/** A layer still holding more pieces than this after the fit opens as one block (the solver
 *  cannot hold thousands of loose pieces); Explode frees it. */
export const LOOSE_PIECE_LIMIT = 400

/** One layer of a drawing lifted as loose, pickable lines, arcs and circles, arcs fitted. */
function liftLayer(row: ImportedGeometry, layer: Layer2D): { entities: SketchEntity[]; constraints: SketchConstraint[] } {
  const loops = (row.loops ?? []).filter(lp => lp.layerId === layer.id)
  const lifted = liftLoops(loops)
  let entities = lifted.entities
  let constraints: SketchConstraint[] = lifted.constraints
  const plain: Sketch = { ...createBlankSketch(layer.id, undefined, layer.name), entities, constraints }
  const fit = entities.length > 0 ? fitSketchLinesAndArcs(plain, FIRST_OPEN_FIT_MM) : null
  if (fit !== null) {
    const applied = fit.apply()
    if (applied.entities.length < entities.length) { entities = applied.entities; constraints = applied.constraints }
  }
  if (entities.length > LOOSE_PIECE_LIMIT) {
    const wrapped = wrapLiftedAsBlock(entities, constraints, { name: layer.name })
    if (wrapped.ok) { entities = [wrapped.block]; constraints = [wrapped.fix] }
  }
  return { entities: entities.map(e => ({ ...e, layerId: layer.id })), constraints }
}

/** The whole sketch of a 2D row: its stored sketch (WO-3357: one sketch, many layers) with every
 *  layer no stored sketch holds lifted into it. Projections (an STL's sections) are not drawing. */
export function wholeSketchOfRow(row: ImportedGeometry): Sketch | null {
  const editable = (row.layers2d ?? []).filter(l => !l.projectionPlane)
  if (editable.length === 0) return null
  const stored = (row.sketches ?? [])[0]
  const layers: SketchLayer[] = [...(stored?.layers ?? [])]
  const entities: SketchEntity[] = [...(stored?.entities ?? [])]
  const constraints: SketchConstraint[] = [...(stored?.constraints ?? [])]
  for (const l of editable) {
    if (sketchHoldingLayer(row.sketches, l.id)) continue
    const lifted = liftLayer(row, l)
    layers.push(makeSketchLayer(l.id, l.name, { color: l.color, visible: l.visible, locked: l.locked === true }))
    entities.push(...lifted.entities)
    constraints.push(...lifted.constraints)
  }
  const base = stored ?? createBlankSketch(editable[0].id, undefined, editable[0].name)
  return stampEntityLayers({
    ...base,
    layers,
    currentLayerId: layers.some(l => l.id === base.currentLayerId) ? base.currentLayerId : layers[0].id,
    entities,
    constraints,
    solveStatus: null,
  })
}

/** The sketches of a part's history, in history order (a sketch step's payload holds the sketch
 *  verbatim: src/doc/promoteSketchModel.ts). */
export function sketchesOfArchive(bytes: Uint8Array): Sketch[] {
  const doc = loadDocumentArchive(bytes)
  const out: Sketch[] = []
  for (const id of doc.dag.topoOrder()) {
    const node = doc.dag.getNode(id)
    const sketch = node?.kind === 'sketch' ? (node.payload as { sketch?: Sketch }).sketch : undefined
    if (sketch !== undefined && Array.isArray(sketch.layers)) out.push(sketch)
  }
  return out
}

function itemOf(id: string): ModelItemRecord | undefined {
  return (state().project.modelItems ?? []).find(m => m.id === id)
}

/** Store part `id`'s record (when it has none yet), with `revisionStep` added to its revision. */
function stampPartRecord(id: string, revisionStep: 0 | 1): void {
  const project = state().project
  const record = partRecordOf(project, id, textFor('ui2-design.configs')('defaultName'))
  if (revisionStep === 0 && project.parts?.some(p => p.id === id)) return
  const next = { ...record, revision: record.revision + revisionStep }
  useCamStore.setState(s => ({ project: { ...s.project, parts: withPartRecord(s.project.parts, next) } }))
}

/** Open part `id` (a part record) in the part editor. A part with no history yet whose drawing
 *  lives on its 2D row gets its history from that row first. Resolves false when nothing opened. */
export async function openPartInEditor(id: string): Promise<boolean> {
  const item = itemOf(id)
  if (!item) return false
  const row = profileRowOfPart(state().project, id)
  if (item.documentState !== 'authored' && row !== undefined) {
    const sketch = wholeSketchOfRow(row)
    if (sketch !== null && sketch.entities.length > 0) {
      const seed = await buildPromotedSketchModelArchive(sketch, sketchPlaneOf(item))
      const projectId = state().project.id
      useCamStore.setState(s => ({
        project: {
          ...s.project,
          modelItems: (s.project.modelItems ?? []).map(m => m.id === id
            ? { ...m, documentState: 'authored' as const, documentStorageKey: documentCheckpointStorageKey(projectId, id) }
            : m),
          // the row keeps its loops (CAM reads them); its stored sketch is now the history's
          geometry: s.project.geometry.map(g => g.id === row.id ? { ...g, sketches: [sketch] } : g),
        },
      }))
      stashLoadedDocument(seed.bytes, id)
      if (!await state().flushModelItemDocument(id)) return false
    }
  }
  stampPartRecord(id, 0)
  await state().openModelItem(id)
  watchPartForWriteBack(id)
  return true
}

/** Bake part `id`'s sketches onto its 2D row (made when it has none), same layer ids. Writes only
 *  when a sketch differs from what the row holds, so an open-and-close changes nothing. */
export function writePartSketchesToRow(id: string, bytes: Uint8Array | undefined = collectDocumentArchive(id)): boolean {
  const item = itemOf(id)
  if (!item || bytes === undefined) return false
  const sketches = sketchesOfArchive(bytes)
  if (sketches.length === 0) return false
  const project = state().project
  let row = profileRowOfPart(project, id)
  const stored = row?.sketches ?? []
  // Archives sort object keys; key insertion order is not a sketch edit.
  // A false difference here rebakes untouched imported outlines and orphans CAM picks.
  const bare = (sk: Sketch) => stableStringify({ ...sk, ownerGeometryId: undefined })
  const same = stored.length === sketches.length && stored.every((s, i) => bare(s) === bare(sketches[i]))
  if (same) return false
  if (row === undefined) {
    // a part with a body row (3D) never gets a new 2D row on Done: its sketches live in its history
    // and CAM reads its body (11-02 walk: Done on a 3D part with no edits added a second copy).
    // Only a flat part with no row yet (New part, drawn here) gets one.
    if (project.geometry.some(g => g.modelItemId === id || resolveOwningModelItemId(g) === id)) return false
    const fresh: ImportedGeometry = {
      id: crypto.randomUUID(),
      name: item.name,
      filename: '',
      type: 'curves_2d',
      format: 'sketch',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      loaded: true,
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 }, size: { x: 0, y: 0, z: 0 }, center: { x: 0, y: 0, z: 0 } },
      layers2d: [],
      loops: [],
      partItemId: id,
    }
    useCamStore.setState(s => ({ project: { ...s.project, geometry: [...s.project.geometry, fresh] } }))
    row = fresh
  }
  const ownerId = row.id
  const bakes = sketches.flatMap(sk => bakeSketchLayers(sk))
  const prior = new Map((row.layers2d ?? []).map(l => [l.id, l]))
  const sketchLayerIds = new Set(sketches.flatMap(sk => sk.layers.map(l => l.id)))
  const kept = (row.layers2d ?? []).filter(l => !sketchLayerIds.has(l.id))
  const layers: Layer2D[] = [
    ...kept,
    ...bakes.map(b => ({ ...sketchLayerAs2D(b.layer, prior.get(b.layer.id)), sourceType: 'sketch' as const, locked: b.layer.locked || undefined })),
  ]
  const otherLoops = (row.loops ?? []).filter(lp => !sketchLayerIds.has(lp.layerId))
  state().setGeometryLoops(ownerId, [...otherLoops, ...bakedLoops(bakes)], layers)
  const owned = sketches.map(sk => ({ ...sk, ownerGeometryId: ownerId }))
  useCamStore.setState(s => ({
    project: { ...s.project, geometry: s.project.geometry.map(g => g.id === ownerId ? { ...g, sketches: owned } : g) },
  }))
  stampPartRecord(id, 1)
  return true
}

let stopWatch: (() => void) | null = null

/** While part `id` is open in the editor, write its sketches to its row the moment the editor
 *  leaves it (Done, Discard, another part, another tab), while its live document is still held. */
export function watchPartForWriteBack(id: string): void {
  stopWatch?.()
  let open = false
  const stop = useCamStore.subscribe(s => {
    const here = s.workspace === 'part' && s.activeModelItemId === id
    if (here) { open = true; return }
    if (!open) return
    stop()
    if (stopWatch === stop) stopWatch = null
    writePartSketchesToRow(id)
  })
  stopWatch = stop
}

/** Discard: the part goes back as it opened, so nothing is written to its row. */
export function cancelPartWriteBack(): void {
  stopWatch?.()
  stopWatch = null
}
