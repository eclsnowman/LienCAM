// WO-3300 (UI M2 W2-7a): the scene runtime's side of the Model port (WO-3310, src/ui2/model/modelPort.ts).
// While mounted, the runtime installs a port whose snapshot is the live model (the same reading
// the hosted port does) plus the tool running now, and whose actions are the runtime's own
// handlers: the ones the old feature tree, Bodies list and rail call. The New UI's Browser, history
// chips and feature card then act on the model instead of drawing it read-only.
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { MessageKey } from '../../../notices/types'
import { EMPTY_SNAPSHOT, readHostedSnapshot, setModelPort, type FeatureRow, type ModelPort, type ModelSnapshot, type RunningFeature } from '../../../ui2/model/modelPort'
import type { IconId } from '../../../commands/types'
import { featureDisplayName } from '../../../lib/operatorLabels'
import { isReferenceImagePayload } from '../../../referenceImage/referenceImage'
import { imageCardAfterSelect } from '../../../referenceImage/selection'
import { useModelSelectionBridge } from '../../../store/modelSelectionBridge'
import { bodyFeatureIds, liveBodyFeatureIds } from '../bodyLineage'
import { nextTreeSketchPickNonce } from './previewTypes'
import { getRunningCard, subscribeRunningCard } from './runningCard'
import { isAxisDatumNode } from '../../../sketch3d'
import { runModelRuntimeTool } from './modelRuntimeTools'
import type { WorkbenchScope } from './scope'
import { currentBodyOwnerForRenderedHit } from './workbenchDiagnostics'
import { featureLabel } from '../bodyLineage'
import { bodyColorFromHex, bodyColorToHex } from './workbenchBasics'
import { isStlModelBodyId } from '../workbench/stlModelBody'
import { MODEL_ROW_ID, modelBodyExportable, openExportWindow } from '../../../lib/exportCenter'
import { useCamStore } from '../../../store'

type PortScope = Pick<WorkbenchScope,
  | 'dag' | 'dialog' | 'dressUpPickMode' | 'sketchLinesRef' | 'selectedId' | 'setSelectedId' | 'setSelectedBodyRowId' | 'setStlSelection' | 'setDialogState'
  | 'handleExtrudeEndTargetTreePick' | 'selectOffsetPlaneSource' | 'bodyHandlesRef' | 'bridgeSessionRef' | 'selectedFacePickRef'
  | 'handleToggleSuppress' | 'handleToggleHidden' | 'handleMoveMarker' | 'editEntryFor' | 'handleToggleBodyVisible'
  | 'handleUndo' | 'handleRedo'
  | 'profilePickMode' | 'cancelProfilePick' | 'sketchMode' | 'cancelBasePlanePick'
  | 'booleanBodyPickRole' | 'cancelBooleanBodyPick' | 'extrudeTargetPickArmed' | 'cancelExtrudeTargetPick'
  | 'extrudeEndTargetPickKind' | 'cancelExtrudeEndTargetPick' | 'nPickArmed' | 'setNPickArmed'
  | 'pushPullMode' | 'handlePushPullCancel' | 'setDressUpPickMode' | 'resizeHolePickMode' | 'handleResizeHoleCancel'
  | 'stlTools' | 'closeStlCreateTool' | 'setMassBodySelectId' | 'pickHighlightSelectionRef'
  | 'runtimeRef' | 'meshesRef' | 'displayMode' | 'setDisplayMode'
  | 'zebra' | 'setZebraDisplay' | 'curvature' | 'setCurvatureDisplay'
  | 'visibilityStoreRef' | 'selectedFaceIdsForUi4' | 'selectedBodyIdsForVisibility' | 'measure'
  | 'handleReorder' | 'handleRenameStep' | 'folders' | 'handleMoveToFolder' | 'handleCreateFolder' | 'handleRenameFolder' | 'handleDeleteFolder' | 'handleToggleFolderSuppress' | 'handleDelete' | 'beginReferenceCalibration'
  | 'bodyCamRowByBodyId' | 'handleShowBodyInCam' | 'appearanceStoreRef' | 'persistBodyColor' | 'disposeFeatureBody'
  | 'refreshBodiesList' | 'stlBody' | 'reattachTargetDatumId' | 'setSketchMode'
  | 'status' | 'geometryInitFailed' | 'workbenchText' | 'documentSeedRef' | 'documentLoadStatus' | 'initialDebugScene' | 'debugSceneLoadStatus'>

/** Where `id` lands in the history to sit just before or after `nextTo` (the index the dag's
 *  reorder takes: a position in the order without `id`), or null when either is not in it. */
export function stepMoveTarget(order: readonly string[], id: string, nextTo: string, side: 'before' | 'after'): number | null {
  if (!order.includes(id)) return null
  const without = order.filter((n) => n !== id)
  const k = without.indexOf(nextTo)
  if (k < 0) return null
  return side === 'before' ? k : k + 1
}

/** The rail's own word for each tool a dialog runs (the old page's tool-in-use names). */
const TOOL_TITLE: Partial<Record<string, string>> = {
  extrude: 'extrude', revolve: 'revolve', sweep: 'sweep', loft: 'loft', boolean: 'boolean', fillet: 'fillet', chamfer: 'chamfer',
  shell: 'shell', draft: 'draft', hole: 'hole', 'resize-hole': 'resizeHole', defeature: 'defeature', 'offset-plane': 'offsetPlane',
  axis: 'axis', 'point-datum': 'point', 'picked-plane': 'plane', 'feature-pattern': 'feature-pattern.wo3247:title',
  'body-copies': 'body-copies.wo3246:title',
}

/** The New UI icon of each feature's tool (its opType), and of each datum's type. */
const OP_ICON: Partial<Record<string, IconId>> = {
  extrude: 'extrude', revolve: 'revolve', sweep: 'sweep', loft: 'loft', hole: 'hole', fillet: 'fillet', chamfer: 'chamfer',
  shell: 'shell', draft: 'draft', pushPull: 'push-pull', boolean: 'boolean', defeature: 'defeature', resizeHole: 'resize-hole',
  form: 'form', relief: 'relief', featurePattern: 'feature-pattern', bodyCopies: 'body-copies',
}
/** The running tool's icon, by its dialog kind. */
const DIALOG_ICON: Partial<Record<string, IconId>> = {
  ...OP_ICON, 'resize-hole': 'resize-hole', 'feature-pattern': 'feature-pattern', 'body-copies': 'body-copies', 'offset-plane': 'plane', 'picked-plane': 'plane', axis: 'axis', 'point-datum': 'point-3d',
}
const DATUM_ICON: Partial<Record<string, IconId>> = { plane: 'plane', axis: 'axis', point: 'point-3d', 'reference-image': 'ref-image' }

/** A row's icon and meta, from its node: a feature's tool icon, a datum's type, and a sketch's plane
 *  by the plane's own name. */
export function decorateFeatureRow(dag: WorkbenchScope['dag'], row: FeatureRow): FeatureRow {
  const payload = dag.getNode(row.id)?.payload
  if (payload === undefined) return row
  const icon = row.kind === 'feature' ? OP_ICON[String(payload.opType)]
    : row.kind === 'datum' ? (isReferenceImagePayload(payload) ? 'ref-image' : DATUM_ICON[String(payload.datumType)])
      : undefined
  const planeId = row.kind === 'sketch' ? payload.planeNodeId : undefined
  const plane = typeof planeId === 'string' ? dag.getNode(planeId) : undefined
  const meta = plane === undefined ? undefined : featureDisplayName(planeId as string, plane.payload)
  return { ...row, ...(icon === undefined ? {} : { icon }), ...(meta === undefined ? {} : { meta }) }
}

/** The feature the runtime is making or editing now (its dialog), or null; with the dialog's fields
 *  when the open dialog publishes them (runningCard). */
export function runningFeatureOf(dialog: WorkbenchScope['dialog']): RunningFeature | null {
  const word = TOOL_TITLE[dialog.kind]
  if (word === undefined || !('mode' in dialog)) return null
  const mode = dialog.mode === 'edit' ? 'edit' : 'create'
  const featureId = 'featureId' in dialog && typeof dialog.featureId === 'string' ? dialog.featureId : undefined
  const icon = DIALOG_ICON[dialog.kind]
  const running: RunningFeature = {
    kind: dialog.kind, mode, featureId,
    // a full key (namespace:key) names its own words; a bare word is the workbench page's
    titleKey: (word.includes(':') ? word : `sketch-and-model-workbench:SolidsWorkbenchPage.${word}`) as MessageKey,
    ...(icon === undefined ? {} : { icon }),
  }
  const card = getRunningCard()
  if (card === null || card.kind !== dialog.kind) return running
  return {
    ...running,
    sections: card.sections,
    ...(card.applyBlocked === undefined ? {} : { applyBlocked: card.applyBlocked }),
    ...(card.prompt === undefined ? {} : { prompt: card.prompt }),
    ...(card.handles === undefined ? {} : { handles: card.handles }),
  }
}

/** The dialog whose card the New UI shows: the open dialog, or Draft's guided pick (neutral face,
 *  then the faces to draft), which runs as a pick mode with no dialog of its own (G13: its card
 *  stands in for the floating Draft dialog). Only kind and mode are read from it. */
export function cardDialogOf(w: Pick<WorkbenchScope, 'dialog' | 'dressUpPickMode'>): WorkbenchScope['dialog'] {
  if (w.dialog.kind === 'none' && w.dressUpPickMode.kind !== 'none' && w.dressUpPickMode.feature === 'draft') {
    return { kind: 'draft', mode: 'create', ownerId: '', faceIds: [] }
  }
  return w.dialog
}

/** The open dialog's card, when it is the running tool's. */
function cardOf(w: PortScope) {
  const card = getRunningCard()
  return card !== null && card.kind === cardDialogOf(w).kind ? card : null
}

/** Select a feature row exactly as the old feature tree's row click does. */
function selectRow(w: PortScope, id: string): void {
  const { dag, dialog } = w
  if (w.handleExtrudeEndTargetTreePick(id)) return
  w.setStlSelection(null)
  // Owner 11-05: selecting a reference image opens its card; anything else closes it
  w.setDialogState((current) => imageCardAfterSelect(w.dag, id, current) as typeof current)
  if (dag.getNode(id)?.kind === 'sketch' && (dialog.kind === 'extrude' || dialog.kind === 'revolve' || dialog.kind === 'sweep' || dialog.kind === 'loft')) {
    w.setDialogState((current) => {
      if (current.kind !== 'extrude' && current.kind !== 'revolve' && current.kind !== 'sweep' && current.kind !== 'loft') return current
      return { ...current, treeSketchPick: { sketchId: id, nonce: nextTreeSketchPickNonce() } }
    })
  }
  // B-08: an axis datum picked in the left list while Revolve runs is the revolve's axis
  if (dialog.kind === 'revolve' && isAxisDatumNode(dag, id)) getRunningCard()?.setField('axis', id)
  if (!bodyFeatureIds(dag).includes(id)) {
    w.setSelectedBodyRowId(null)
    w.setSelectedId(id)
    w.selectOffsetPlaneSource(id)
    return
  }
  const currentBodyIds = liveBodyFeatureIds(dag, (candidateId) => w.bodyHandlesRef.current.has(candidateId))
  const ownerId = currentBodyOwnerForRenderedHit(dag, id, currentBodyIds)
  w.bridgeSessionRef.current?.selection.clearSelection()
  w.selectedFacePickRef.current = null
  w.setSelectedId(id)
  w.setSelectedBodyRowId(ownerId)
}

/** The same exit for Escape and a canvas miss, including tools waiting for their first pick. */
function cancelAction(w: PortScope): boolean {
  if (w.profilePickMode !== null) w.cancelProfilePick()
  else if (w.sketchMode.kind === 'pick-base-plane') w.cancelBasePlanePick()
  else if (w.sketchMode.kind === 'pick-face') w.setSketchMode({ kind: 'none' })
  else if (w.booleanBodyPickRole !== null) w.cancelBooleanBodyPick()
  else if (w.extrudeTargetPickArmed) w.cancelExtrudeTargetPick()
  else if (w.extrudeEndTargetPickKind !== null) w.cancelExtrudeEndTargetPick()
  else if (w.nPickArmed) w.setNPickArmed(false)
  else if (w.pushPullMode.kind !== 'none') void w.handlePushPullCancel()
  else if (w.dressUpPickMode.kind !== 'none') { cardOf(w)?.cancel(); w.setDressUpPickMode({ kind: 'none' }) }
  else if (w.resizeHolePickMode.kind !== 'none') w.handleResizeHoleCancel()
  else if (w.stlTools.session.kind !== 'none') w.stlTools.close()
  else if (w.dialog.kind.startsWith('stl-')) w.closeStlCreateTool()
  else {
    const card = cardOf(w)
    if (card === null) return false
    card.cancel()
  }
  return true
}

/** Frame the camera on every body shown now (the bodies the scene draws), or on the shown sketches when
 *  there is no body (a 2D part); nothing shown, nothing moves. */
function fitVisibleBodies(w: PortScope): void {
  const runtime = w.runtimeRef.current
  if (runtime === null) return
  const box = new THREE.Box3()
  for (const { mesh } of w.meshesRef.current.values()) if (mesh.visible) box.expandByObject(mesh)
  // a 2D part has no body: its sketches are what the view shows, so fit those
  if (box.isEmpty()) for (const line of w.sketchLinesRef.current.values()) if (line.visible) box.expandByObject(line)
  if (!box.isEmpty()) runtime.frameBox(box.min, box.max)
}

/** What hide and isolate can act on now (M3-B2: the Show card offers only what applies). */
function visibilityOf(w: PortScope): NonNullable<ModelSnapshot['display']>['visibility'] {
  const store = w.visibilityStoreRef.current
  const snap = store.snapshot()
  return {
    faces: w.selectedFaceIdsForUi4.length,
    bodies: w.selectedBodyIdsForVisibility.length,
    isolate: store.isolateActive,
    hidden: snap.hiddenBodyIds.size > 0 || snap.hiddenFaceIds.size > 0 || snap.isolate !== null,
  }
}

/** The shipped Visibility panel's Isolate: end an isolate that is on, or isolate the selected bodies
 *  (or the body under the selected faces) with the selected faces. */
function isolateSelection(w: PortScope): void {
  const store = w.visibilityStoreRef.current
  if (store.isolateActive) { store.clearIsolate(); return }
  const faces = w.selectedFaceIdsForUi4
  const bodies = w.selectedBodyIdsForVisibility.length > 0 ? w.selectedBodyIdsForVisibility
    : faces.length > 0 && w.measure.state.hoveredBodyId !== null ? [w.measure.state.hoveredBodyId] : []
  if (bodies.length > 0) store.isolateIds(bodies, faces)
}

/** M3-B6: what a feature row's menu can offer: its folder, a reference image's Calibrate, Export. */
function rowMenuFacts(w: PortScope, row: FeatureRow): FeatureRow {
  const folderId = w.folders.folderOf(row.id)
  const entry = row.genesis ? undefined : w.editEntryFor(row.id)
  const ref = entry !== undefined && 'onEdit' in entry ? entry.referenceImage : undefined
  return {
    ...row,
    ...(folderId === null || folderId === undefined ? {} : { folderId }),
    ...(ref?.onCalibrate !== undefined && !ref.scaleLocked ? { calibrate: true } : {}),
    ...(modelBodyExportable(w.dag, row.id) ? { exportable: true } : {}),
    ...(!row.genesis && w.reattachTargetDatumId(row.id) !== undefined ? { reattach: true } : {}),
  }
}

/** M3-B6: what a body row's menu can offer: Show in CAM when the body has a CAM row, its colour. */
function bodyMenuFacts(w: PortScope, body: ModelSnapshot['bodies'][number]): ModelSnapshot['bodies'][number] {
  const stl = isStlModelBodyId(body.id)
  const rgb = stl ? undefined : w.appearanceStoreRef.current.bodyColor(body.id)
  return {
    ...body,
    ...(w.bodyCamRowByBodyId.has(body.id) ? { inCam: true } : {}),
    ...(rgb === undefined ? {} : { color: bodyColorToHex(rgb) }),
  }
}

/** M3-B6 (audit A11): the model is still opening: the geometry kernel has not reported ready, or an
 *  opened project's (or replayed scene's) first full rebuild has not finished. The same two facts
 *  the status strip reads; a kernel that failed to load is not loading, the strip says it failed. */
function stillOpening(w: PortScope): boolean {
  if (w.geometryInitFailed) return false
  if (w.status !== w.workbenchText('SolidsWorkbenchPage.ready')) return true
  if (w.documentSeedRef.current !== null && w.documentSeedRef.current !== undefined) return w.documentLoadStatus === null
  if (w.initialDebugScene !== undefined) return w.debugSceneLoadStatus === null
  return false
}

/** A port over a mounted runtime: `refresh()` after each render re-reads the model and tells the
 *  screens only when what they show changed; a poll catches model changes made without a render. */
export function createRuntimeModelPort(scope: () => PortScope): ModelPort & { refresh(): void } {
  let last: ModelSnapshot = EMPTY_SNAPSHOT
  let key = JSON.stringify(last)
  const listeners = new Set<() => void>()
  const read = (): boolean => {
    const w = scope()
    const hosted = readHostedSnapshot(window.__solidsWorkbenchHooks, w.selectedId ?? useModelSelectionBridge.getState().selectedBodyId)
    const next: ModelSnapshot = {
      ...hosted,
      features: hosted.features.map((row) => rowMenuFacts(w, decorateFeatureRow(w.dag, row))),
      bodies: hosted.bodies.map((body) => bodyMenuFacts(w, body)),
      folders: w.folders.list().map((f) => ({ id: f.id, name: f.name })),
      running: runningFeatureOf(cardDialogOf(w)),
      display: { mode: w.displayMode, zebra: w.zebra, curvature: w.curvature, visibility: visibilityOf(w) },
      ...(stillOpening(w) ? { loading: true } : {}),
    }
    const nextKey = JSON.stringify(next)
    if (nextKey === key) return false
    last = next
    key = nextKey
    return true
  }
  // Design step 1: what the listeners were last told. A snapshot() read between polls (the part-open
  // bar's check, a render) refreshes `last` but must not swallow the change: the poll still tells it.
  let told = key
  const tell = () => {
    read()
    if (key === told) return
    told = key
    for (const listener of [...listeners]) listener()
  }
  let timer: ReturnType<typeof setInterval> | undefined
  let offCard = () => {}
  return {
    snapshot: () => { read(); return last },
    subscribe(listener) {
      listeners.add(listener)
      if (timer === undefined) { timer = setInterval(tell, 200); offCard = subscribeRunningCard(tell) }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && timer !== undefined) { clearInterval(timer); timer = undefined; offCard() }
      }
    },
    refresh: tell,
    actions: {
      select: (id) => selectRow(scope(), id),
      cancelAction: () => cancelAction(scope()),
      clearSelection: () => {
        const w = scope()
        w.setMassBodySelectId(null)
        w.pickHighlightSelectionRef.current.clearSelection()
        w.setDialogState(current => imageCardAfterSelect(w.dag, null, current) as typeof current)
        w.setSelectedId(null)
        w.setSelectedBodyRowId(null)
        w.setStlSelection(null)
        w.bridgeSessionRef.current?.selection.clearSelection()
        w.selectedFacePickRef.current = null
      },
      // open Extrude, then pick the sketch the way a Steps-row click does while Extrude is open
      extrudeSketch: (id) => {
        runModelRuntimeTool('extrude')
        window.setTimeout(() => selectRow(scope(), id), 0)
      },
      toggleSuppress: (id) => scope().handleToggleSuppress(id),
      toggleHidden: (id) => scope().handleToggleHidden(id),
      moveMarker: (marker) => scope().handleMoveMarker(marker),
      editFeature: (id) => {
        const entry = scope().editEntryFor(id)
        if (entry !== undefined && 'onEdit' in entry) entry.onEdit()
      },
      toggleBodyVisible: (id) => scope().handleToggleBodyVisible(id),
      undo: () => { void scope().handleUndo() },
      redo: () => { void scope().handleRedo() },
      apply: () => cardOf(scope())?.apply(),
      cancel: () => cardOf(scope())?.cancel(),
      setField: (id, value) => cardOf(scope())?.setField(id, value),
      setFieldFormula: (id, text) => cardOf(scope())?.setFieldFormula?.(id, text) ?? null,
      activateField: (id) => cardOf(scope())?.activateField?.(id),
      setCameraView: (view) => scope().runtimeRef.current?.setCameraView(view),
      cameraQuaternion: () => {
        const q = scope().runtimeRef.current?.camera.quaternion
        return q === undefined ? null : [q.x, q.y, q.z, q.w]
      },
      fitView: () => fitVisibleBodies(scope()),
      cameraState: () => scope().runtimeRef.current?.getDebugCameraState() ?? null,
      setCameraState: (camera) => {
        const runtime = scope().runtimeRef.current
        if (runtime === null || runtime === undefined) return
        // a named view keeps the view's lens as it is now (the projection is a view setting of its
        // own); only a view saved in the same lens brings its zoom and frustum back
        const now = runtime.getDebugCameraState()
        runtime.setDebugCameraState(now.projection === camera.projection ? camera : { ...now, position: camera.position, target: camera.target, up: camera.up })
      },
      setDisplay: (change) => {
        const w = scope()
        if (change.mode !== undefined) w.setDisplayMode(change.mode)
        if (change.zebra !== undefined) w.setZebraDisplay(change.zebra)
        if (change.curvature !== undefined) w.setCurvatureDisplay(change.curvature)
      },
      // the shipped Visibility panel's three actions, on the same store and selection
      hideSelectedFaces: () => { const w = scope(); for (const id of w.selectedFaceIdsForUi4) w.visibilityStoreRef.current.setFaceHidden(id, true) },
      isolateSelection: () => isolateSelection(scope()),
      showAll: () => scope().visibilityStoreRef.current.showAll(),
      // M3-B6: the shipped feature tree's and Bodies list's row menus, on the same handlers
      dependentsOf: (id) => { const w = scope(); return w.dag.transitiveConsumersOf(id).map((c) => featureLabel(w.dag, c)) },
      deleteFeature: (id) => scope().handleDelete(id),
      // feature tree audit (11-04): Move up / Move down on a step, through the old tree's reorder
      moveStepCheck: (id, nextTo, side) => {
        const w = scope()
        const target = stepMoveTarget(w.dag.featureOrder(), id, nextTo, side)
        if (target === null) return { kind: 'start' }
        const blocked = w.dag.checkReorder(id, target)
        if (blocked === null) return null
        if (blocked.reason === 'genesis') return { kind: 'start' }
        return { kind: blocked.direction === 'above' ? 'uses' : 'usedBy', name: featureLabel(w.dag, blocked.blockingId) }
      },
      moveStep: (id, nextTo, side) => {
        const w = scope()
        const target = stepMoveTarget(w.dag.featureOrder(), id, nextTo, side)
        if (target !== null && w.dag.checkReorder(id, target) === null) w.handleReorder(id, target)
      },
      // feature tree rename (the owner 11-04): the name a step shows, one undo step, no rebuild
      renameStep: (id, name) => scope().handleRenameStep(id, name),
      moveToFolder: (id, folderId) => scope().handleMoveToFolder(id, folderId),
      createFolder: (name) => {
        const w = scope()
        const before = new Set(w.folders.list().map((f) => f.id))
        w.handleCreateFolder(name)
        return w.folders.list().find((f) => !before.has(f.id))?.id
      },
      // Design redo step 5: the folder menu of the Steps tree and the timeline, on the old tree's handlers
      renameFolder: (folderId, name) => scope().handleRenameFolder(folderId, name),
      deleteFolder: (folderId) => scope().handleDeleteFolder(folderId),
      toggleFolderSuppress: (folderId) => scope().handleToggleFolderSuppress(folderId),
      calibrate: (id) => scope().beginReferenceCalibration(id),
      reattachFace: (id) => {
        const w = scope()
        const target = w.reattachTargetDatumId(id)
        if (target === undefined) return
        selectRow(w, id)
        w.setSketchMode({ kind: 'pick-face', forDatumId: target })
      },
      showBodyInCam: (id) => scope().handleShowBodyInCam(id),
      exportModel: () => openExportWindow(MODEL_ROW_ID),
      setBodyColor: (id, color) => {
        const w = scope()
        if (isStlModelBodyId(id)) {
          if (w.stlBody !== null) useCamStore.getState().updateGeometryColor(w.stlBody.geoId, color)
          return
        }
        const rgb = bodyColorFromHex(color)
        if (rgb === undefined) return
        w.appearanceStoreRef.current.setBodyColor(id, rgb)
        w.persistBodyColor(id, rgb)
      },
      disposeBody: (id) => {
        const w = scope()
        // the STL shown as a body closes in Model; its CAM row and file stay
        if (isStlModelBodyId(id)) { useCamStore.getState().closeStlInModelScreen(); return }
        void (async () => { await w.disposeFeatureBody(id); w.refreshBodiesList() })()
      },
      isolateBody: (id) => {
        const store = scope().visibilityStoreRef.current
        if (store.isolateActive) store.clearIsolate()
        store.isolateIds([id], [])
      },
    },
  }
}

/** Install the runtime's port while mounted (the hosted read-only port comes back on unmount). */
export function useModelPort(w: PortScope): void {
  const scopeRef = useRef(w)
  useLayoutEffect(() => { scopeRef.current = w })
  const port = useMemo(() => createRuntimeModelPort(() => scopeRef.current), [])
  useEffect(() => setModelPort(port), [port])
  useEffect(() => { port.refresh() })
}
