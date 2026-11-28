// WO-3300 (UI M2 W2-7a): dialog apply, Form, Relief, reference images, import and parameters.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { BASE_PLANE_XY_NODE_ID, type Command, CompositeCommand, SetHiddenCommand, paramNodeId, RemoveNodeCommand, paramNameFromNodeId } from '../../../doc'
import { importedStepBodyPayload, importedStepSolidName } from '../../../doc/promoteImportedStepModel'
import { meshTriFaces, FORM_FROM_BODY_TESS } from '../../../form/fromMesh'
import { sketchPaths } from '../../../form/pipe'
import { readStepDisplayAttributes } from '../../../lib/import/stepAttributes'
import type { Diag } from '../../../geom/geom-service'
import type { Sketch as CamSketch } from '../../../lib/sketch/sketcher'
import { cacheStep, removeCachedStep } from '../../../lib/stepCache'
import { fileDataUrl } from '../../../referenceImage/imageData'
import { type ReferenceImagePayload, isReferenceImagePayload, referenceImageInput } from '../../../referenceImage/referenceImage'
import { isDatumPlanePayload } from '../../../sketch3d'
import { pickAcrossBodies } from '../../../viewport3d'
import { featureLabel, liveBodyFeatureIds } from '../bodyLineage'
import type { BooleanOp } from '../dialogs/BooleanDialog'
import { createFeatureCommand } from '../dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../dialogs/EditFeaturePayloadCommand'
import { nextId } from '../dialogs/nextId'
import { useFormSession } from '../form/useFormSession'
import { decodeReferenceImage, referenceImageSize } from '../referenceImage/referenceImageScene'
import { faceFrameOfDisplayedFace } from '../relief/reliefFaceFrame'
import { useReliefSession } from '../relief/useReliefSession'
import { sketchSessionStore } from '../workbench/sketchSessionStore'
import { isStlModelBodyId } from '../workbench/stlModelBody'
import { reliefKernelRequest, stlBytesAsStep, meshAsStep } from './pickModes'
import type { WorkbenchScope24, WorkbenchLate } from './scope'
import { isFinitePlaneFrame } from './workbenchBasics'
import { armPlaneTarget, type PlaneTarget } from './planeTarget'
import { regenDiagnosticsReason, currentBodyOwnerForRenderedHit, diagnosticsReason, directConsumersOf } from './workbenchDiagnostics'
import { useCallback } from 'react'

/** One Undo/Redo history entry (a command's serialized form) in words: "delete Extrude F1",
 *  "switch off Chamfer F2" ... undefined when it cannot be named truthfully. */
export function describeHistoryEntry(
  step: unknown,
  nameOf: (id: string, snapshotPayload?: unknown) => string,
  workbenchText: (key: string, vars?: Record<string, string>) => string,
): string | undefined {
  const describe = (m: unknown) => describeHistoryEntry(m, nameOf, workbenchText)
  if (typeof step !== 'object' || step === null) return undefined
  const s = step as { type?: unknown; id?: unknown; input?: { id?: unknown; payload?: unknown }; removed?: { payload?: unknown }; suppressed?: unknown; hidden?: unknown; commands?: unknown }
  const id = typeof s.id === 'string' ? s.id : undefined
  switch (s.type) {
    case 'insertNode':
    case 'insertAtMarker': {
      const insertedId = typeof s.input?.id === 'string' ? s.input.id : undefined
      if (insertedId === undefined) return undefined
      const param = paramNameFromNodeId(insertedId)
      return param === undefined ? nameOf(insertedId, s.input?.payload) : workbenchText('SolidsWorkbenchPage.stepAddParameter', { value1: param })
    }
    case 'removeNode': {
      if (id === undefined) return undefined
      const param = paramNameFromNodeId(id)
      return param === undefined
        ? workbenchText('SolidsWorkbenchPage.stepDelete', { value1: nameOf(id, s.removed?.payload) })
        : workbenchText('SolidsWorkbenchPage.stepDeleteParameter', { value1: param })
    }
    case 'editFeaturePayload':
    case 'setConsumes':
    case 'editSketchStep':
      return id === undefined ? undefined : workbenchText('SolidsWorkbenchPage.stepEdit', { value1: nameOf(id) })
    // WO-2978 (G2): a Parameters-table edit is now an Undo step; name it by its parameter.
    case 'setParameterExpression':
      return id === undefined ? undefined : workbenchText('SolidsWorkbenchPage.stepEdit', { value1: paramNameFromNodeId(id) ?? id })
    case 'setSuppressed':
      // feature tree audit (11-04): the tree says Switch off / Switch on, so Undo says it too
      return id === undefined ? undefined : workbenchText(s.suppressed === true ? 'SolidsWorkbenchPage.stepSwitchOff' : 'SolidsWorkbenchPage.stepSwitchOn', { value1: nameOf(id) })
    case 'setHidden':
      return id === undefined ? undefined : workbenchText(s.hidden === true ? 'SolidsWorkbenchPage.stepHide' : 'SolidsWorkbenchPage.stepShow', { value1: nameOf(id) })
    case 'renameNode':
      return typeof (s as { name?: unknown }).name === 'string' ? workbenchText('SolidsWorkbenchPage.stepRename', { value1: (s as { name: string }).name }) : undefined
    case 'reorderNode':
      return id === undefined ? undefined : workbenchText('SolidsWorkbenchPage.stepReorder', { value1: nameOf(id) })
    case 'setRollbackMarker':
      return workbenchText('SolidsWorkbenchPage.stepMoveMarker')
    case 'composite': {
      // A feature Apply folds its follow-ups into one entry: the inserted feature names it.
      // Otherwise the members must all say the same thing (one target), or it stays generic.
      const members = Array.isArray(s.commands) ? s.commands : []
      const inserted = members.find((m) => (m as { type?: unknown } | null)?.type === 'insertNode' || (m as { type?: unknown } | null)?.type === 'insertAtMarker')
      if (inserted !== undefined) return describe(inserted)
      // feature tree audit (11-04): a delete with its dependents removes leaf-first, so the last
      // member is the step the user deleted; it names the entry ("Undid delete Extrude F1")
      if (members.length > 0 && members.every((m) => (m as { type?: unknown } | null)?.type === 'removeNode')) return describe(members[members.length - 1])
      const said = new Set(members.map(describe))
      return said.size === 1 ? [...said][0] : undefined
    }
    default:
      return undefined
  }
}

export function useDialogsAndModes(scope: Pick<WorkbenchScope24, 'addConsoleEvent' | 'bodyHandlesRef' | 'bootOwnershipEpochRef' | 'bridgeSessionRef' | 'bumpUi4Repaint' | 'cacheRef' | 'canvasRef' | 'clientRef' | 'computeUi4Ray' | 'curvature' | 'dag' | 'dialog' | 'fullResync' | 'history' | 'importStepInputRef' | 'kernelCancelEpochRef' | 'meshesRef' | 'notify' | 'pickEngineRef' | 'planeFrameOf' | 'refreshBodiesList' | 'renderedPickBodies' | 'runtimeRef' | 'runtimeState' | 'scheduler' | 'selectedBodyRowId' | 'selectedFacePickRef' | 'selectedId' | 'setDagVersion' | 'setDialog' | 'setDialogState' | 'setFeatureVisible' | 'setParamsVersion' | 'setSelectedId' | 'setStlBodyVisible' | 'stlBody' | 'stlBodyRef' | 'stlSelection' | 'touchedFutureRef' | 'touchedPastRef' | 'workbenchPickThresholds' | 'workbenchText' | 'zebra'>, late: WorkbenchLate) {
  const {
    addConsoleEvent, bodyHandlesRef, bootOwnershipEpochRef, bridgeSessionRef, bumpUi4Repaint, cacheRef,
    canvasRef, clientRef, computeUi4Ray, curvature, dag, dialog, fullResync, history, importStepInputRef,
    kernelCancelEpochRef, meshesRef, notify, pickEngineRef, planeFrameOf, refreshBodiesList,
    renderedPickBodies, runtimeRef, runtimeState, scheduler, selectedBodyRowId, selectedFacePickRef,
    selectedId, setDagVersion, setDialog, setDialogState, setFeatureVisible, setParamsVersion, setSelectedId,
    setStlBodyVisible, stlBody, stlBodyRef, stlSelection, touchedFutureRef, touchedPastRef,
    workbenchPickThresholds, workbenchText, zebra
  } = scope
  const handleDialogApplied = useCallback(
    // WO-2823: `alsoInserted` - other new nodes the same step landed (the STL a
    // Boolean took in), regenerated and touched with it.
    (id: string, hideConsumedSketchesOnSuccess = false, alsoInserted: readonly string[] = []) => {
      const appliedCommand: Command | undefined = hideConsumedSketchesOnSuccess
        ? history.lastAppliedCommand()
        : undefined
      setSelectedId(id)
      // execute() clears CommandHistory's own redo tail -- keep the parallel
      // touched-id stack in lockstep (same contract as ParameterTable.setExpression).
      touchedPastRef.current.push([...alsoInserted, id])
      touchedFutureRef.current = []
      // WO UI-13B (Scope item 3, acceptance #3a/#3b): a successful Apply
      // appends a success message; a kernel-refused Apply (the applied
      // feature's own post-regen status is 'failed' or 'degraded') appends
      // its diagnostic instead -- read straight off the scheduler AFTER the
      // SAME fullResync pass every dialog Apply already drives, never a
      // second regen. entityRef is deliberately omitted: the console's
      // ConsoleEventEntityRef union only permits 'op' | 'geometry' | 'setup'
      // (src/store/index.ts) -- none of which name a 3D FeatureDag node id,
      // so click-to-jump (acceptance #3c) cannot be expressed for a workbench
      // feature message; see this WO's report for the rationale in full.
      void fullResync([...alsoInserted, id]).then(() => {
        const label = featureLabel(dag, id)
        const status = scheduler.statusOf(id)
        if (
          hideConsumedSketchesOnSuccess &&
          appliedCommand !== undefined &&
          status === 'ok'
        ) {
          const consumedSketchIds = [...new Set(
            (dag.getNode(id)?.consumes ?? []).filter((consumedId) => {
              const consumed = dag.getNode(consumedId)
              return consumed?.kind === 'sketch' && consumed.hidden !== true
            }),
          )]
          if (consumedSketchIds.length > 0) {
            const hideCommand = new CompositeCommand(
              consumedSketchIds.map((sketchId) => new SetHiddenCommand(sketchId, true)),
              'hideConsumedSketches',
            )
            if (history.coalesceIntoLast(appliedCommand, hideCommand)) {
              // Hidden is display-only: repaint the finished sketch outlines
              // without dirtying or replaying the newly-created feature.
              void fullResync([])
            }
          }
        }
        // The store's persist middleware can throw SYNCHRONOUSLY out of its
        // wrapped set() (e.g. a storage backend that's unavailable/broken --
        // zustand's own graceful-degradation path only covers a MISSING
        // storage, not one whose setItem itself throws) -- a console-log
        // side effect must never turn into an unhandled rejection of this
        // unawaited .then() chain, so this is deliberately try/caught rather
        // than left to propagate.
        try {
          if (status === 'failed' || status === 'degraded') {
            addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.refused', { value1: String(label), value2: String(regenDiagnosticsReason(scheduler.diagnosticsOf(id))) }) })
          } else {
            addConsoleEvent({ severity: 'success', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.applied3', { value1: String(label) }) })
          }
        } catch {
          /* best-effort logging only -- never let it break the Apply flow */
        }
      })
    },
    [fullResync, dag, history, scheduler, addConsoleEvent],
  )

  // Form mode (docs/design/FORM-ENVIRONMENT.md): cage + skin in this scene, the
  // rail's form tools, and ONE history step per Finish Form.
  const form = useFormSession({
    runtime: runtimeState,
    canvasRef,
    dag,
    history,
    onApplied: handleDialogApplied,
    showBody: bumpUi4Repaint,
    selectedBodyMesh: async () => {
      const live = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
      const picked = selectedBodyRowId ?? selectedId
      // WO-2820: the STL open in the Model screen is a body too - picked (its row or a spot on it), or the only
      // body - and From body takes its triangles, split into faces the way the solid it was written from was
      const stl = stlBody === null ? null : stlBodyRef.current?.model ?? null
      if (stlBody !== null && stl !== null && (stlSelection !== null || live.length === 0)) {
        const flatOf = new Int32Array(stl.facetCount).fill(-1)
        stl.features.forEach((f, i) => { if (f.target.family === 'flat') for (const t of f.facets) flatOf[t] = i })
        return { featureId: stlBody.bodyId, mesh: { position: stl.mesh.positions, index: stl.mesh.indices, triFace: meshTriFaces(stl.mesh.positions, stl.mesh.indices, [stl.featureOfFacet, flatOf]) } }
      }
      const id = picked !== null && live.includes(picked) ? picked : live.length === 1 ? live[0] : null
      const handle = id === null ? undefined : bodyHandlesRef.current.get(id)
      return id === null || handle === undefined || clientRef.current === null ? null : { featureId: id, mesh: await clientRef.current.tessellate(handle, FORM_FROM_BODY_TESS) }
    },
    hideBody: (id) => {
      if (isStlModelBodyId(id)) setStlBodyVisible(false)
      else if (dag.getNode(id)?.hidden !== true) late.handleToggleBodyVisible(id)
    },
    zebra,
    curvature,
    selectedSketchPath: () => {
      const node = selectedId === null ? undefined : dag.getNode(selectedId)
      const p = node?.kind === 'sketch' ? node.payload as { sketch?: CamSketch; planeNodeId?: string; name?: string } : undefined
      const frame = planeFrameOf(p?.planeNodeId)
      const path = p?.sketch === undefined || frame === undefined ? undefined : sketchPaths(p.sketch.entities, frame)[0]
      return path === undefined ? null : { name: p?.name ?? String(selectedId), path }
    },
    // WO-2253: Pipe along body edges picked in the view (form mode keeps the picks; the bodyId is the
    // rendered cache id the edge was picked on, and the picks show as the bridge selection)
    bodyEdgeAt: (clientX, clientY) => {
      const pickEngine = pickEngineRef.current
      const ray = computeUi4Ray(clientX, clientY)
      if (pickEngine === null || ray === null) return null
      const bodyIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
        .filter((id) => dag.getNode(id)?.hidden !== true)
        .filter((id) => cacheRef.current.has(id))
        .filter((id) => meshesRef.current.get(id)?.mesh.visible === true)
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, bodyIds, ray, 'edge', workbenchPickThresholds(ray, 'edge'), renderedPickBodies())
      return hit?.kind === 'edge' ? { bodyId: hit.bodyId, edgeId: hit.id, point: [hit.point.x, hit.point.y, hit.point.z] } : null
    },
    bodyEdgePolylines: (picks) => {
      const live = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
      const polylines: Array<Array<[number, number, number]>> = []
      const owners: string[] = []
      for (const pick of picks) {
        const body = cacheRef.current.get(pick.bodyId)
        const e = body === undefined ? -1 : body.edgeIds.indexOf(pick.edgeId)
        if (body === undefined || e < 0) continue
        const pts: Array<[number, number, number]> = []
        for (let k = body.edgeOffsets[e]; k < body.edgeOffsets[e + 1]; k++) pts.push([body.edgePositions[k * 3], body.edgePositions[k * 3 + 1], body.edgePositions[k * 3 + 2]])
        polylines.push(pts)
        const owner = featureLabel(dag, currentBodyOwnerForRenderedHit(dag, pick.bodyId, live) ?? pick.bodyId)
        if (!owners.includes(owner)) owners.push(owner)
      }
      return polylines.length === 0 ? null : { name: workbenchText('SolidsWorkbenchPage.edgeOf', { length: String(polylines.length), value2: String(polylines.length === 1 ? '' : 's'), value3: String(owners.join(' + ')) }), polylines }
    },
    showBodyEdgePicks: (picks) => {
      const selection = bridgeSessionRef.current?.selection
      if (picks.length > 0) selection?.selectMany(picks.map((p) => p.edgeId))
      else selection?.clearSelection()
    },
    log: (message) => notify('info', message),
    selectedPlane: () => {
      const node = selectedId === null ? undefined : dag.getNode(selectedId)
      const frame = node !== undefined && node.kind === 'datum' && isDatumPlanePayload(node.payload) ? node.payload.lastGoodFrame : undefined
      return node === undefined || !isFinitePlaneFrame(frame) ? null : { name: featureLabel(dag, node.id), frame }
    },
    selectedSketch: () => {
      const node = selectedId === null ? undefined : dag.getNode(selectedId)
      const p = node?.kind === 'sketch' ? node.payload as { sketch?: CamSketch; planeNodeId?: string; name?: string } : undefined
      const frame = planeFrameOf(p?.planeNodeId)
      return p?.sketch === undefined || frame === undefined ? null : { name: p.name ?? String(selectedId), entities: p.sketch.entities, frame }
    },
  })
  const openForm = form.open

  // Use the classified dialog state: the open palette is named in debug export's skipped[].
  // Calibration is a stage of the classified image dialog, never an independent
  // tool. A dialog switch unmounts its picker and debug export names its draft.
  const referenceCalibration = dialog.kind === 'reference-image' && dialog.calibrationSerial !== undefined
    ? { id: dialog.featureId, serial: dialog.calibrationSerial } : null
  // The drag preview is this palette's unsaved draft, covered by the classified dialog state.
  const referencePlacementPreview = dialog.kind === 'reference-image' && dialog.scalePreview?.center
    ? { id: dialog.featureId, ...dialog.scalePreview, center: dialog.scalePreview.center }
    : dialog.kind === 'reference-image' && dialog.placementPreview
      ? { id: dialog.featureId, center: dialog.placementPreview } : null
  const cancelReferenceCalibration = useCallback((): void => {
    setDialogState((current) => current.kind === 'reference-image'
      ? { kind: 'reference-image', mode: 'edit', featureId: current.featureId } : current)
  }, [])
  const editReferenceImage = useCallback((id: string, patch: Partial<ReferenceImagePayload>): void => {
    const node = dag.getNode(id)
    if (!node || !isReferenceImagePayload(node.payload)) return
    const current = node.payload
    // All product scale writes funnel through this route, including queued value-box applies.
    if (current.scaleLocked && (patch.widthMm !== undefined || patch.heightMm !== undefined)) return
    if (Object.entries(patch).every(([key, value]) => key === 'center' && patch.center
      ? (current.center?.x ?? 0) === patch.center.x && (current.center?.y ?? 0) === patch.center.y
      : current[key] === value)) return
    history.execute(new EditFeaturePayloadCommand(id, { ...current, ...patch }))
    touchedPastRef.current.push([])
    touchedFutureRef.current = []
    void fullResync([])
  }, [dag, history, fullResync])
  const beginReferenceCalibration = useCallback((id: string): void => {
    const payload = dag.getNode(id)?.payload
    if (!payload || !isReferenceImagePayload(payload) || payload.scaleLocked) return
    setDialog({ kind: 'reference-image', mode: 'edit', featureId: id,
      calibrationSerial: (dialog.kind === 'reference-image' ? dialog.calibrationSerial ?? 0 : 0) + 1 })
  }, [dag, dialog, setDialog])
  const toggleReferenceScaleLock = useCallback((id: string): void => {
    const payload = dag.getNode(id)?.payload
    if (!payload || !isReferenceImagePayload(payload)) return
    cancelReferenceCalibration()
    editReferenceImage(id, { scaleLocked: !payload.scaleLocked })
  }, [dag, editReferenceImage, cancelReferenceCalibration])
  const editingReferenceImageId = dialog.kind === 'reference-image' ? dialog.featureId : null
  /** The picture's support on a plane: a face sketch's private plane gets the image its own
   *  face-plane datum (same stable face ref and body dependency), so Cancel/Delete of that sketch
   *  leaves the picture alone. A picked face brings its datum input along. */
  const imageSupport = (imageId: string, imageName: string, target: PlaneTarget): { supportId: string; commands: Command[] } => {
    if (target.datumInput !== undefined) {
      // the face's plane belongs to the picture: its id and name say so (not "Sketch plane N")
      let supportId = `datum:${imageId}`
      for (let n = 2; dag.has(supportId); n++) supportId = `datum:${imageId}:${n}`
      const payload = { ...target.datumInput.payload, name: workbenchText('SolidsWorkbenchPage.pictureFacePlane', { name: imageName }) }
      // a literal datum node (kind traceable for the import census): the picked face's refs and body
      // dependency, the picture's own id and name
      const face = target.datumInput
      return { supportId, commands: [createFeatureCommand(dag, { id: supportId, kind: 'datum', consumes: [...(face.consumes ?? [])], refs: [...(face.refs ?? [])], payload })] }
    }
    const plane = dag.getNode(target.planeNodeId)!
    if (plane.payload.planeKind !== 'face-plane') return { supportId: target.planeNodeId, commands: [] }
    const supportId = `datum:${imageId}`
    return { supportId, commands: [createFeatureCommand(dag, { id: supportId, kind: 'datum', consumes: [...plane.consumes], refs: [...plane.refs], payload: { ...plane.payload } })] }
  }
  const openImageCard = (id: string): void => setDialog({ kind: 'reference-image', mode: 'edit', featureId: id })
  const placeNewImage = (picture: { file: File; dataUrl: string; widthPx: number; heightPx: number }, target: PlaneTarget): boolean => {
    const runtime = runtimeRef.current
    // The file dialog or the pick may outlive the plane; only insert on a plane that is still there.
    if (runtime === null || !isFinitePlaneFrame(target.frame) || (target.datumInput === undefined && !dag.has(target.planeNodeId))) return false
    let ordinal = 1
    while (dag.has(`reference-image:${ordinal}`)) ordinal++
    const id = `reference-image:${ordinal}`
    const size = referenceImageSize(runtime.camera, target.frame, picture.widthPx / picture.heightPx)
    const { supportId, commands } = imageSupport(id, picture.file.name, target)
    const newSupport = commands.length > 0
    commands.push(createFeatureCommand(dag, referenceImageInput(id, {
      datumType: 'reference-image', name: picture.file.name, planeNodeId: supportId,
      image: { dataUrl: picture.dataUrl, fileName: picture.file.name, widthPx: picture.widthPx, heightPx: picture.heightPx },
      ...size, opacity: 0.5,
    })))
    history.execute(commands.length === 1 ? commands[0] : new CompositeCommand(commands, 'insertReferenceImage'))
    if (newSupport) scheduler.markDirty(supportId)
    handleDialogApplied(id, false, newSupport ? [supportId] : [])
    // Owner 11-05: the card opens straight away, so the size can be typed at once.
    openImageCard(id)
    return true
  }
  const insertReferenceImage = async (file: File): Promise<void> => {
    const session = sketchSessionStore.getState()
    const sketchNode = session.sketchNodeId === null ? undefined : dag.getNode(session.sketchNodeId)
    // In a sketch: its plane, at once. With a plane selected: that plane. Otherwise the pick asks
    // where (a plane or a flat face; XY on the pick bar is the default).
    const known = session.sketchNodeId !== null
      ? sketchNode?.payload.planeNodeId as string | undefined
      : selectedId !== null && planeFrameOf(selectedId) !== undefined ? selectedId : null
    if (known === undefined) return
    const mime = file.type || (/\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const dataUrl = await fileDataUrl(file, bytes, mime)
    const image = await decodeReferenceImage(dataUrl)
    const picture = { file, dataUrl, widthPx: image.naturalWidth, heightPx: image.naturalHeight }
    const placeOn = (planeNodeId: string): void => {
      const frame = planeFrameOf(planeNodeId)
      if (frame !== undefined) placeNewImage(picture, { planeNodeId, frame })
    }
    if (known !== null) { placeOn(known); return }
    // the pick owns the view while it waits: an open card (another picture's) gives way first
    setDialog({ kind: 'none' })
    if (!armPlaneTarget(workbenchText('SolidsWorkbenchPage.clickWhereThePictureGoes'), (target) => placeNewImage(picture, target))) placeOn(BASE_PLANE_XY_NODE_ID)
  }
  /** Move a picture to another plane or flat face, picked the same way; its size and look stay,
   *  and it lands centred on the new plane. One undo step. */
  const moveReferenceImage = (id: string): void => {
    const node = dag.getNode(id)
    if (node === undefined || !isReferenceImagePayload(node.payload)) return
    setDialog({ kind: 'none' })
    const armed = armPlaneTarget(workbenchText('SolidsWorkbenchPage.clickWhereThePictureGoes'), (target) => {
      const current = dag.getNode(id)
      if (current === undefined || !isReferenceImagePayload(current.payload)) return false
      const before = current.payload.planeNodeId
      if (target.datumInput === undefined && target.planeNodeId === before) { openImageCard(id); return true }
      const { supportId, commands } = imageSupport(id, String(current.payload.name), target)
      const newSupport = commands.length > 0
      commands.push(new EditFeaturePayloadCommand(id, { ...current.payload, planeNodeId: supportId, center: { x: 0, y: 0 } }, [supportId]))
      // the picture's own private datum goes with it when nothing else hangs on it
      const orphaned = before.startsWith(`datum:${id}`) && supportId !== before
        && !dag.nodeIds().some((other) => other !== id && dag.getNode(other)?.consumes.includes(before))
      if (orphaned) commands.push(new RemoveNodeCommand(before))
      history.execute(new CompositeCommand(commands, 'moveReferenceImage'))
      if (newSupport) scheduler.markDirty(supportId)
      handleDialogApplied(id, false, newSupport ? [supportId] : [])
      openImageCard(id)
      return true
    })
    if (!armed) openImageCard(id)
  }
  const referenceImageNode = editingReferenceImageId === null ? undefined : dag.getNode(editingReferenceImageId)
  const referenceImagePayload = referenceImageNode !== undefined && isReferenceImagePayload(referenceImageNode.payload) ? referenceImageNode.payload : undefined
  const changeReferenceImage = (patch: Partial<ReferenceImagePayload>): void => {
    if (editingReferenceImageId !== null) editReferenceImage(editingReferenceImageId, patch)
  }

  // Image relief mode (WO-2171, docs/design/IMAGE-RELIEF-PLAN.md section 4): the
  // Form pattern - the rail swaps, the palette docks, ONE history step per Apply.
  const relief = useReliefSession({
    runtime: runtimeState,
    canvasRef,
    dag,
    history,
    onApplied: handleDialogApplied,
    showBody: setFeatureVisible,
    selectedFace: () => {
      const picked = selectedFacePickRef.current
      return picked === null ? null : { ownerId: picked.ownerId, faceId: picked.faceId }
    },
    faceAt: (clientX, clientY) => {
      const canvas = canvasRef.current
      const runtime = runtimeRef.current
      const pickEngine = pickEngineRef.current
      if (canvas === null || runtime === null || pickEngine === null) return null
      const rect = canvas.getBoundingClientRect()
      const ray = runtime.screenToRay(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1))
      const hit = pickAcrossBodies(cacheRef.current, pickEngine, liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)), ray, 'face')
      return hit === null || hit.kind !== 'face' ? null : { ownerId: hit.bodyId, faceId: hit.id }
    },
    faceTarget: async (ownerId, faceId) => {
      const client = clientRef.current
      const reliefOwnerHandle = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id)).includes(ownerId) ? bodyHandlesRef.current.get(ownerId) : undefined
      const cached = cacheRef.current.get(ownerId)
      if (client === null || reliefOwnerHandle === undefined || cached === undefined) return null
      const surfaceType = await client.classifyFace(reliefOwnerHandle, faceId)
      if (surfaceType !== 'plane') return { flat: false, surfaceType }
      const face = faceFrameOfDisplayedFace(cached, faceId)
      return face === null ? null : { flat: true, face, bodyName: featureLabel(dag, ownerId) }
    },
    ownerMesh: (ownerId) => meshesRef.current.get(ownerId)?.mesh,
    tryRelief: async (ownerId, faceId, fields) => {
      const client = clientRef.current
      const reliefTryHandle = bodyHandlesRef.current.get(ownerId)
      if (client === null || reliefTryHandle === undefined) return workbenchText('SolidsWorkbenchPage.theBodyIsNotBuilt', { ownerId: String(ownerId) })
      const check = await client.editFeature(reliefKernelRequest('relief-apply-check', reliefTryHandle, faceId, fields))
      if (check.ok && check.body !== undefined) {
        await client.dispose(check.body).catch(() => undefined)
        return null
      }
      return diagnosticsReason(check.diagnostics)
    },
    log: (severity, message) => addConsoleEvent({ severity, source: 'workbench', message }),
    zebra,
  })
  const openRelief = relief.open

  /**
   * WO INT-6A (deliverable #1): the workbench's OWN "Import STEP" action --
   * lands a vendor STEP file's body as a real 'import' DAG node (see the
   * executor's own branch above), a proper feature-tree citizen from the
   * moment it lands: same insert -> fullResync -> status-check pipeline every
   * create-mode dialog's Apply button drives (handleDialogApplied above), so
   * a kernel-level refusal (bad/empty STEP) reports through the
   * SAME console-strip channel those dialogs already use -- no second error
   * surface. Unlike them this has no dialog: a single file-pick IS the
   * action, the same one-click shape Export STEP already has. WO-2796: a
   * multi-solid STEP lands as one import node per solid (bodyIndex fan-out).
   *
   * Every early-return here (extension check, unreadable file, cache-write
   * failure) is BEFORE any DAG mutation -- a refused pick leaves no node
   * behind for the tree/undo stack to explain, named in the console strip
   * instead of a silent no-op.
   */
  const handleImportStepFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
      const file = e.target.files?.[0]
      e.target.value = '' // allow re-picking the identical filename later
      if (file === undefined) return
      const ext = file.name.split('.').pop()?.toLowerCase()
      if (ext !== 'step' && ext !== 'stp' && ext !== 'stl') {
        addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.importRefusedIsNotAStepStpFile', { name: String(file.name) }) })
        return
      }
      let bytes: ArrayBuffer
      try {
        bytes = await file.arrayBuffer()
        // WO-2823: an STL comes in as the solid its closed mesh bounds - its
        // flat regions as faces, its curved facets as faces of their own
        // (stepFromMesh) - and from here on lands exactly as a STEP does: a
        // body every kernel tool, Boolean first, takes.
        if (ext === 'stl') bytes = stlBytesAsStep(bytes, file.name.replace(/\.[^.]+$/, '') || file.name)
      } catch (err) {
        addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.importRefusedCouldNotRead', { name: String(file.name), value2: String(err instanceof Error ? err.message : String(err)) }) })
        return
      }
      const id = nextId(dag, 'IMP')
      // WO-2796 (audit BO-1): count the file's solids on the kernel BEFORE any
      // DAG mutation, so a multi-solid STEP lands as one import node PER solid
      // (the same per-solid node the CAM side's "Edit as model" fan-out mints,
      // promoteImportedStepModel.ts) instead of a single node the executor
      // refuses. The probe's handles are disposed at once; each node re-imports
      // and keeps only its own bodyIndex. A probe that cannot count (no client
      // yet, a fatal diagnostic, a throw, zero bodies) keeps today's single
      // node, so the executor's own by-name refusal still names the real cause.
      let solidCount = 1
      let probeDiagnostics: Diag[] = []
      const probeClient = clientRef.current
      const cancelEpoch = kernelCancelEpochRef.current
      if (probeClient !== null) {
        try {
          const probe = await probeClient.importStep(bytes.slice(0), id)
          await Promise.all(probe.bodies.map((b) => probeClient.dispose(b.handle).catch(() => undefined)))
          if (!probe.diagnostics.some((d) => d.severity === 'error')) solidCount = Math.max(probe.bodies.length, 1)
          probeDiagnostics = probe.diagnostics
        } catch {
          solidCount = 1
        }
      }
      // WO-2796 fix round 1 (audit): Cancel while the probe waited rejected it.
      // That is the operator stopping this import, not a count failure -- it
      // unwinds here, before any cache write or DAG change, and Cancel's own
      // console line is the only report.
      if (kernelCancelEpochRef.current !== cancelEpoch) return
      // P11-5: name dropped faces only while this import still owns the action.
      for (const d of probeDiagnostics) {
        if (d.severity === 'warning' && typeof d.params?.reason === 'string' && d.params.reason.startsWith('Import dropped')) {
          addConsoleEvent({ severity: 'warning', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.importDroppedFaces', { name: String(file.name), reason: d.params.reason }) })
        }
      }
      // WO INT-6A-R1 (audit major, INT-6A.audit.json findings[1]): the
      // IndexedDB key is a GLOBALLY-UNIQUE id (the same crypto.randomUUID()
      // scheme store/index.ts's importBrepGeometry already uses for the SAME
      // stepCache store), never the document-local DAG node id -- `id` here
      // is reused across documents/tabs (nextId scans from 1 in EVERY fresh
      // DAG) and across undo/redo within one document (a removed node's id
      // becomes free again, dag.ts's own nextId.ts header), so keying on it
      // would let a second document's/second import's IMP1 silently clobber
      // an unrelated document's cached bytes. Stored on the node payload
      // (executor's loadCachedStep call reads it back) so replay never has
      // to re-derive it. WO-2796: one key PER solid -- each node owns its own
      // copy (deleting one solid's node purges only its own bytes), exactly
      // the Edit-as-model fan-out's independent cache lifetimes.
      const cacheKeys: string[] = []
      try {
        for (let i = 0; i < solidCount; i++) {
          const key = crypto.randomUUID()
          await cacheStep(key, bytes)
          cacheKeys.push(key)
        }
      } catch (err) {
        await Promise.all(cacheKeys.map((key) => removeCachedStep(key).catch(() => undefined)))
        addConsoleEvent({
          severity: 'error', source: 'workbench',
          message: workbenchText('SolidsWorkbenchPage.importRefusedCouldNotBeCachedForReTessellation', { name: String(file.name), value2: String(err instanceof Error ? err.message : String(err)) }),
        })
        return
      }
      // CAM-13B (Operator N-28: workbench tree row showed the DAG id "IMP1"
      // instead of the file's embedded name -- CAM-13 fixed the CAM side
      // through this exact reader but never touched this surface). Same
      // shared reader CAM-13 shipped (src/lib/import/stepAttributes.ts,
      // store/index.ts's importBrepGeometry is the mirrored call site),
      // same fallback: an unread/absent embedded name keeps the filename
      // (extension stripped) rather than ever showing featureLabel's raw
      // node-id fallback. Best-effort and bounded (the reader's own 20s
      // deadline) -- a failed/slow attribute read never blocks the import
      // itself, only degrades the label with a named console warning.
      const display = await readStepDisplayAttributes(bytes, id)
      if (!display.name) {
        // CAM-13B-R1 BLOCKER (audit): a fallback to the filename is now ALWAYS named, never
        // silent -- ADR-0003 treats a reasonable-looking silent fallback as a defect regardless of
        // WHY the embedded name is missing. A genuine reader failure/degradation (display.warning
        // set) and a clean read that legitimately found no embedded name (display.warning
        // undefined -- stepAttributes.ts's own contract: isSyntheticName/collapseField treat "file
        // genuinely carries no PRODUCT name" as legitimate, not a failure) are NOT the same
        // situation and get separate, honest text -- never the same message for both.
        try {
          addConsoleEvent({
            severity: 'warning', source: 'workbench',
            message: display.warning
              ? workbenchText('SolidsWorkbenchPage.importedButItsEmbeddedPartNameCouldNotBe', { name: String(file.name), warning: String(display.warning) })
              : workbenchText('SolidsWorkbenchPage.importedItCarriesNoEmbeddedPartNameUsingThe', { name: String(file.name) }),
          })
        } catch {
          // Same "console-log side effect must never become an unhandled rejection" guard as
          // handleDialogApplied's own addConsoleEvent call above (the persist middleware's wrapped
          // set() can throw synchronously) -- a broken storage backend must never turn a
          // best-effort degrade notice into a crashed import.
        }
      }
      const strippedName = file.name.replace(/\.[^.]+$/, '')
      // CAM-13B-R1 MINOR (audit): a filename whose entire stem IS the extension (e.g. ".step")
      // strips to an empty string -- never let that reach featureLabel's raw-id fallback, which
      // would recreate Operator's exact "IMP1" symptom for this one edge; keep the full original
      // filename instead.
      const filenameFallback = strippedName.length > 0 ? strippedName : file.name
      const displayName = display.name ?? filenameFallback
      if (cacheKeys.length === 1) {
        history.execute(createFeatureCommand(dag, { id, kind: 'import', payload: { fileName: file.name, cacheKey: cacheKeys[0], name: displayName } }))
        handleDialogApplied(id)
        return
      }
      // WO-2796: every solid lands in ONE undo step, ids IMP<n> in nextId's own
      // scan order, then the same fullResync -> status-check handleDialogApplied
      // drives -- reported as ONE line saying how many bodies came in, or each
      // refused solid by name.
      const ids: string[] = []
      for (let n = 1; ids.length < cacheKeys.length; n++) if (!dag.has(`IMP${n}`)) ids.push(`IMP${n}`)
      history.execute(new CompositeCommand(
        ids.map((bodyId, i) => createFeatureCommand(dag, {
          id: bodyId,
          kind: 'import',
          payload: importedStepBodyPayload({ fileName: file.name, cacheKey: cacheKeys[i], name: importedStepSolidName(displayName, i), bodyIndex: i }),
        })),
        'importStep',
      ))
      setSelectedId(ids[0])
      touchedPastRef.current.push(ids)
      touchedFutureRef.current = []
      void fullResync(ids).then(() => {
        try {
          const refused = ids.filter((bodyId) => scheduler.statusOf(bodyId) === 'failed' || scheduler.statusOf(bodyId) === 'degraded')
          for (const bodyId of refused) {
            addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.refused', { value1: String(featureLabel(dag, bodyId)), value2: String(regenDiagnosticsReason(scheduler.diagnosticsOf(bodyId))) }) })
          }
          if (refused.length === 0) {
            addConsoleEvent({ severity: 'success', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.importedEverySolidAsItsOwnBody', { fileName: String(file.name), solids: String(ids.length) }) })
          }
        } catch {
          /* best-effort logging only -- same guard as handleDialogApplied */
        }
      })
    },
    [dag, history, handleDialogApplied, addConsoleEvent, fullResync, scheduler],
  )

  const handleImportStepClick = useCallback((): void => {
    importStepInputRef.current?.click()
  }, [])

  /** The open STL as an import node: the solid its mesh bounds as it stands now (its edit journal
   *  applied; the same faces Import gives an STL file). The node names the STL row it came from,
   *  and while it stands the STL's own mesh is put away (stlInModel). The refusal sentence when it
   *  cannot be made. */
  const stlImportNode = async (): Promise<{ importId: string; cacheKey: string; command: Command } | string> => {
    const body = stlBody
    const mesh = stlBodyRef.current?.model.mesh
    if (body === null || mesh === undefined) {
      return workbenchText('BooleanDialog.targetBodyIsUnavailable', { targetFeatureId: String(body?.bodyId ?? '') })
    }
    const name = body.name.replace(/\.[^.]+$/, '') || body.name
    let cacheKey: string
    try {
      const bytes = meshAsStep(mesh, name)
      cacheKey = crypto.randomUUID()
      await cacheStep(cacheKey, bytes)
    } catch (err) {
      return workbenchText('SolidsWorkbenchPage.importRefusedCouldNotRead', { name: String(body.name), value2: String(err instanceof Error ? err.message : String(err)) })
    }
    const importId = nextId(dag, 'IMP')
    return { importId, cacheKey, command: createFeatureCommand(dag, { id: importId, kind: 'import', payload: { fileName: body.name, cacheKey, name, stlGeoId: body.geoId } }) }
  }

  /** WO-2823: a Boolean between the open STL and a modelled body, either way
   *  round. The STL goes in as an import node (stlImportNode) and the Boolean
   *  consumes it like any other body - one undo step for both. The refusal
   *  sentence, or undefined when it landed. */
  const applyStlBodyBoolean = async (pair: { targetFeatureId: string; toolFeatureId: string; boolOp: BooleanOp }): Promise<string | undefined> => {
    const body = stlBody
    const made = await stlImportNode()
    if (typeof made === 'string' || body === null) return typeof made === 'string' ? made : undefined
    const { importId } = made
    const featureId = nextId(dag, 'F')
    const side = (id: string) => (id === body.bodyId ? importId : id)
    const targetFeatureId = side(pair.targetFeatureId)
    const toolFeatureId = side(pair.toolFeatureId)
    try {
      history.execute(new CompositeCommand([
        made.command,
        createFeatureCommand(dag, {
          id: featureId,
          kind: 'feature',
          consumes: [targetFeatureId, toolFeatureId],
          payload: { opType: 'boolean', targetFeatureId, toolFeatureId, boolOp: pair.boolOp, name: workbenchText('BooleanDialog.boolean', { id: featureId }) },
        }),
      ], 'boolean'))
    } catch (err) {
      await removeCachedStep(made.cacheKey).catch(() => undefined)
      return err instanceof Error ? err.message : String(err)
    }
    handleDialogApplied(featureId, false, [importId])
    return undefined
  }

  /** 11-03 review (sketch on the fixture plate's face): Extrude's Add or Remove onto the open STL.
   *  The STL goes into the model as its own step (stlImportNode), so the Extrude previews and
   *  applies against it as against any body. The import's body id, or the refusal sentence. */
  const takeStlIntoModel = async (): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    const made = await stlImportNode()
    if (typeof made === 'string') return { ok: false, error: made }
    try {
      history.execute(made.command)
    } catch (err) {
      await removeCachedStep(made.cacheKey).catch(() => undefined)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    touchedPastRef.current.push([made.importId])
    touchedFutureRef.current = []
    await fullResync([made.importId])
    return { ok: true, id: made.importId }
  }

  /** WO UI-13B (Scope item 1, params table delete): a parameter can only be
   *  removed while nothing directly consumes it -- mirrors handleDelete's own
   *  transitive-consumer guard (FeatureTree.tsx's DeleteConfirm dialog), just
   *  refusing outright instead of cascading (a parameter has no "confirm and
   *  cascade" UI in this WO's scope). Routed through the PAGE's own `history`
   *  (a plain RemoveNodeCommand, same command class feature delete uses) --
   *  deletion doesn't need SetParameterExpressionCommand's consumes-rewiring.
   *  WO-2978 (G2): parameter edits now share this history, so the delete also
   *  pushes its touched entry; without it the stacks fall out of lockstep and
   *  a later Undo of a parameter EDIT would re-dirty nothing, leaving its
   *  dependent features on stale geometry. Returns an error string (nothing
   *  mutated) or undefined on success. */
  const handleParamDelete = useCallback(
    (name: string): string | undefined => {
      const id = paramNodeId(name)
      const consumers = directConsumersOf(dag, id)
      if (consumers.length > 0) {
        return workbenchText('SolidsWorkbenchPage.cannotDeleteReferencedBy', { value1: String(consumers.join(', ')) })
      }
      history.execute(new RemoveNodeCommand(id))
      touchedPastRef.current.push([id])
      touchedFutureRef.current = []
      return undefined
    },
    [dag, history, touchedPastRef, touchedFutureRef],
  )

  const handleParamChanged = useCallback(() => {
    setParamsVersion((v) => v + 1)
    setDagVersion((v) => v + 1)
    // WO UI-17 (BK-93 fold): a paramTable-driven edit regenerates its consumer
    // features through paramTable's OWN scheduler run (table.ts), which never
    // passes through this page's fullResync -- so the bodies panel's volume
    // labels were re-measured on every dialog Apply but NOT on a parameter
    // edit, leaving a stale number under a freshly regenerated body. Narrow
    // display fix: re-run the same refreshBodiesList() fullResync ends with.
    refreshBodiesList()
  }, [refreshBodiesList])

  /** WO-2879 (fix round 1): the operator's name for the history entry being undone/redone, read
   *  from that COMMAND's own type and target -- never from the parallel touched-id stack, which is
   *  not pushed for every command (some page paths still push none, so its top entry can belong to
   *  an earlier step). Call it while the command's target is in the document when it can be: before
   *  undo() for Undo, after redo() for Redo; a removed node is named from the command's own
   *  snapshot. undefined when the entry is not one this can name truthfully. */
  const describeHistoryStep = useCallback((cmd: Command | undefined): string | undefined => {
    const nameOf = (id: string, snapshotPayload?: unknown): string => {
      if (dag.has(id)) return featureLabel(dag, id)
      const name = (snapshotPayload as { name?: unknown } | undefined)?.name
      return typeof name === 'string' && name.length > 0 ? name : id
    }
    const describe = (step: unknown) => describeHistoryEntry(step, nameOf, workbenchText)
    if (cmd === undefined) return undefined
    try {
      return describe(cmd.serialize())
    } catch {
      return undefined
    }
  }, [dag])

  /** WO-2879 (fix round 2): the Undo/Redo console line is an observer of a FINISHED history step,
   *  never part of it. Called after the resync; skipped when the page no longer owns the document
   *  the step ran on (a project loaded or the page unmounted meanwhile); and best-effort -- the
   *  persist middleware can throw synchronously out of set() (see handleDialogApplied), and a
   *  failed write must never block, revert or reject the Undo/Redo it describes. */
  const reportHistoryStep = useCallback((epoch: number, message: string): void => {
    if (bootOwnershipEpochRef.current !== epoch) return
    try {
      addConsoleEvent({ severity: 'info', source: 'workbench', message })
    } catch (err) {
      console.warn('WO-2879: Undo/Redo console line not written', err)
    }
  }, [addConsoleEvent])
  return {
    handleDialogApplied, form, openForm, referenceCalibration, referencePlacementPreview,
    cancelReferenceCalibration, editReferenceImage, beginReferenceCalibration, toggleReferenceScaleLock,
    editingReferenceImageId, insertReferenceImage, moveReferenceImage, referenceImageNode, referenceImagePayload,
    changeReferenceImage, relief, openRelief, handleImportStepFileChange, handleImportStepClick,
    applyStlBodyBoolean, takeStlIntoModel, handleParamDelete, handleParamChanged, describeHistoryStep, reportHistoryStep,
  }
}
