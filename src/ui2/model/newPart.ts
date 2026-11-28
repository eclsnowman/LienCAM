// M3-D2: Design's one way in. New part makes a part (a model item) and its first step is picking
// the sketch plane: XY, XZ, YZ or a face, the plane pick the model's own New sketch arms in the
// view. A part is 2D while it has only sketches and 3D once a feature gives it a body; it is the
// same part either way. Import takes any part file (STEP, IGES, STL, OBJ, DXF, SVG ...), the same Import as
// Setup's. Opening a part from the Parts menu goes where that part is edited.
import { planDestination } from './partDestination'
import { useCamStore } from '../../store'
import { getModelRuntimeState, runModelRuntimeTool, subscribeModelRuntime } from '../../components/model3d/runtime/modelRuntimeTools'
import { workbenchText } from '../../components/model3d/runtime/workbenchBasics'
import { pickAndImport } from '../setup/importFile'
import { design, openPart as openPartEditor } from '../context-menu/editPart'
import { adoptAsPart } from '../../store/slices/parts'
import { watchPartForWriteBack } from '../../store/slices/partEditor'
import type { LibraryPart } from './partsLibraryModel'
import { noteNewPart } from './openPart'

/** The model's New sketch tool id (the old rail button's test id without 'workbench-'). */
const NEW_SKETCH_TOOL = 'new-sketch'

let pending: (() => void) | null = null

/** Arm the plane pick in part `id` once its model is open in the view and ready (an arm made while
 *  the geometry kernel still boots is lost: a click on a plane then does nothing). A model that was
 *  already open when New part was pressed is the outgoing one: wait for it to close first. Stops
 *  when the operator leaves the new part before it opens. */
export function armPlanePickWhenOpen(id: string): void {
  pending?.()
  let outgoingGone = !getModelRuntimeState().mounted
  const stillWanted = () => {
    const s = useCamStore.getState()
    return s.workspace === 'part' && s.activeModelItemId === id
  }
  const tryArm = (): boolean => {
    const state = getModelRuntimeState()
    if (!state.mounted) { outgoingGone = true; return false }
    if (!outgoingGone) return false
    if (!stillWanted()) return true
    if (state.status !== workbenchText('SolidsWorkbenchPage.ready')) return false
    return runModelRuntimeTool(NEW_SKETCH_TOOL)
  }
  const stopRuntime = subscribeModelRuntime(() => { if (tryArm()) stop() })
  // leaving the new part (another tab, another part) before it opens cancels the arm
  const stopStore = useCamStore.subscribe(s => { if (s.activeModelItemId !== null && s.activeModelItemId !== id) stop() })
  function stop() { stopRuntime(); stopStore(); if (pending === stop) pending = null }
  pending = stop
  if (tryArm()) stop()
}

/** E2E audit (11-04): a new part is named "Part N" past the other parts, but N only skipped other
 *  parts made in Design, so a project with an imported "Part 1" got a second "Part 1". It now
 *  skips every part's name. */
export function freePartName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name
  const m = /^(.*?)(\d+)$/.exec(name)
  const stem = m ? m[1] : `${name} `
  let n = m ? Number(m[2]) : 1
  while (taken.has(`${stem}${n}`)) n++
  return `${stem}${n}`
}

function giveFreeName(id: string): void {
  const s = useCamStore.getState()
  const item = s.project.modelItems?.find(m => m.id === id)
  if (item === undefined) return
  const taken = new Set([
    ...(s.project.modelItems ?? []).filter(m => m.id !== id).map(m => m.name),
    ...s.project.geometry.map(g => g.name),
    ...s.project.geometry.flatMap(g => (g.format === 'sketch' ? (g.layers2d ?? []).map(l => l.name) : [])),
  ])
  const name = freePartName(item.name, taken)
  if (name !== item.name) s.renameModelItem(id, name)
}

/** New part: a new part opens in Design and asks for its sketch plane first. */
export function newPart(): string {
  const id = useCamStore.getState().addModelItem()
  giveFreeName(id)
  // Design redo step 2: Discard on a part made here removes it
  noteNewPart(id)
  // Review C-21: Done writes what was drawn to the part's 2D row, as it does for a part opened in
  // the editor, so Setup can wrap stock around it (it had no row, so New setup made an empty one)
  watchPartForWriteBack(id)
  armPlanePickWhenOpen(id)
  // a new part joins a stock (the owner 11-04): every New part route starts it with a destination
  planDestination(id, null)
  return id
}

/** Import a part file of any kind, as Setup's Import does. */
export function importPart(): void {
  pickAndImport('part')
}

/** Open `p` in the one part editor: every part, flat or with a solid, opens the same way; an
 *  imported solid through Edit as model. */
export function openPart(p: LibraryPart): void {
  if (p.kind === 'model-item') { openPartEditor(p.id); return }
  if (p.source === 'sketch-layer' && p.layerId !== undefined) {
    // one layer of an older shared sketch row becomes a part of its own, then opens like any part
    const id = adoptAsPart(p.geometryIds[0], p.layerId)
    if (id !== null) openPartEditor(id)
    return
  }
  design.editPart({ partId: p.id, partKind: 'geometry' })
}

/** Can Design open `p` for editing? */
export function canOpenPart(p: LibraryPart): boolean {
  if (p.kind === 'model-item' || p.source === 'sketch-layer') return true
  return design.canEditPart({ partId: p.id, partKind: 'geometry' })
}
