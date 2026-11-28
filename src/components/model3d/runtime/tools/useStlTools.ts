// WO-3300 (UI M2 W2-7a): sketch on a face and the mesh (STL) body tools.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { useFormStore } from '../../../../form/formStore'
import type { StableId } from '../../../../geom/geom-service'
import { loadCachedSTL } from '../../../../lib/stlCache'
import { rendererDpr } from '../../../../lib/ui/zoomDpr'
import { setZebra, setMeshCurvature } from '../../../../lib/viewport/lighting/zebra'
import { primeBoringKernel } from '../../../../mesh/edit'
import { buildPickedPlaneDatumNodeInput } from '../../../../sketch3d/datumConstruct'
import { stlFaceSketchPlane } from '../../workbench/stlFaceSketchPlane'
import { markerInsertIndex } from '../../../../doc'
import { buildFacePlaneDatumNodeInput, type DatumPlanePayload, datumPlaneIdFromNodeId, isOffsetPlaneDatumPayload, type PlaneFrame, type Sketch3dExternalRef, worldToLocal, projectFaceBoundaryToSketch } from '../../../../sketch3d'
import { isStlBackedMeshFormat, useCamStore } from '../../../../store'
import type { CachedBody } from '../../../../viewport3d'
import { featureLabel } from '../../bodyLineage'
import { type AxisFaceLookup, axisFromFacePick } from '../../dialogs/axisDatum'
import type { DraftPreviewIntent } from '../../dialogs/DraftDialog'
import { draftFaceNormalPlane } from '../../dialogs/dressUpGeometry'
import type { HolePreviewIntent } from '../../dialogs/HoleDialog'
import type { ShellPreviewIntent } from '../../dialogs/ShellDialog'
import { edgeIdCollisionMessage } from '../../measure/edgeIdCollisions'
import { faceOuterBoundaryLoop } from '../../workbench/faceBoundary'
import { type FaceSketchSeed, projectedBoundaryToCamSeed } from '../../workbench/faceSketchSeed'
import type { FilletShapeFields } from '../../../../geom/filletShape'
import { type StlSharpEdge, stlChamferShape, type StlEdgeChain, stlFilletShape, type StlHoleRequest, stlHoleShape, stlShellShape, stlDraftShape, stlShapeSeed, findStlSharpEdge, findStlEdgeChain, stlCurvedSurfaceOf } from '../../workbench/stlFeatureEdits'
import { type StlModelBodyPresentation, type StlModelPick, buildStlModelBodyModelAsync, createStlModelBodyPresentation, stlModelBodyId, type StlModelFeature, describeStlModelPick } from '../../workbench/stlModelBody'
import { useStlToolSession } from '../../workbench/useStlToolSession'
import { stlShapeOrNull } from '../pickModes'
import { STL_EDGE_PICK_PX, STL_EDGE_PICK_FLOOR_MM, stlPickedEdges } from '../previewTypes'
import type { WorkbenchScope17, WorkbenchLate } from '../scope'
import { faceSketchSizeHintMm, isUnresolvedPlaneStatus, isFinitePlaneFrame, basePlanePickReadout } from '../workbenchBasics'
import { nextFaceSketchId, faceDisplayWords, analyticAxisFaceGeometry } from '../workbenchDiagnostics'
import { planeTargetArmed } from '../planeTarget'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'

export function useStlTools(scope: Pick<WorkbenchScope17, 'ambientGenesisGlyphsRef' | 'beginPackageSketch' | 'handleBasePlanePickHover' | 'lastHoverPlaneConsoleRef' | 'pickHighlightSelectionRef' | 'setBasePlanePickFaceHover' | 'setPickHoverInfo' | 'beginPickedPlaneSketch' | 'bodyHandlesRef' | 'booleanBodyPickRequestRef' | 'bridgeSessionRef' | 'cacheRef' | 'cancelBasePlanePick' | 'canvasRef' | 'clientRef' | 'curvature' | 'curvatureRef' | 'dag' | 'dialog' | 'displayMode' | 'dressUpPickMode' | 'history' | 'map' | 'meshesRef' | 'notify' | 'paramTable' | 'refreshBodiesList' | 'resolveSketchPlanePickAt' | 'resolveWorkbenchFaceHitAt' | 'runtimeRef' | 'runtimeState' | 'scheduler' | 'selectedFacePickRef' | 'setBooleanBodyHoverId' | 'setBooleanBodyPickRole' | 'setDagVersion' | 'setDialogState' | 'setHoveredBasePlaneNodeId' | 'setMassBodySelectId' | 'setPlanePickStatus' | 'setSelectedBodyRowId' | 'setSelectedId' | 'sketchMode' | 'touchedFutureRef' | 'touchedPastRef' | 'workbenchText' | 'zebra' | 'zebraRef'>, late: WorkbenchLate) {
  const {
    ambientGenesisGlyphsRef, beginPackageSketch, handleBasePlanePickHover, lastHoverPlaneConsoleRef,
    pickHighlightSelectionRef, setBasePlanePickFaceHover, setPickHoverInfo, beginPickedPlaneSketch, bodyHandlesRef,
    booleanBodyPickRequestRef, bridgeSessionRef, cacheRef, cancelBasePlanePick, canvasRef, clientRef,
    curvature, curvatureRef, dag, dialog, displayMode, dressUpPickMode, history, map, meshesRef, notify,
    paramTable, refreshBodiesList, resolveSketchPlanePickAt, resolveWorkbenchFaceHitAt, runtimeRef,
    runtimeState, scheduler, selectedFacePickRef, setBooleanBodyHoverId, setBooleanBodyPickRole, setDagVersion,
    setDialogState, setHoveredBasePlaneNodeId, setMassBodySelectId, setPlanePickStatus, setSelectedBodyRowId,
    setSelectedId, sketchMode, touchedFutureRef, touchedPastRef, workbenchText, zebra, zebraRef
  } = scope
  /** The ONE fresh face -> package-sketch resolver used by unified "New sketch" when the nearest
   *  hit is a body face rather than a base plane. Builds the face-plane datum, regens its
   *  lastGoodFrame, and opens THE Sketcher on it. Returns a discriminated outcome for contextual
   *  feedback:
   *   - 'opened'     : a package sketch session is now live on the face.
   *   - 'non-planar' : the picked face has no planar frame -- the caller refuses BY NAME (ADR-0003).
   *   - 'busy'       : a session was already open / the frame was degenerate (notified here inline). */
  const openPackageSketchOnFace = useCallback(
    async (ownerId: string, faceId: string): Promise<'opened' | 'non-planar' | 'busy'> => {
      const body = cacheRef.current.get(ownerId)
      if (body === undefined) return 'non-planar'
      const built = buildFacePlaneDatumNodeInput({ id: nextFaceSketchId(dag), ownerId, faceId })
      const datumId = built.nodeId
      // Probe AT the history bar and above it: a node past the bar is rolled back and never
      // computes, so every flat face read as "not flat" while later steps were rolled back
      // (owner report 11-22). The bar goes back where it was before the probe is removed.
      const barBefore = dag.getRollbackMarker()
      dag.insertNode(built.input, markerInsertIndex(dag.featureOrder(), barBefore))
      let barMoved = false
      if (barBefore.kind !== 'end') {
        dag.setRollbackMarker({ kind: 'after', nodeId: datumId })
        barMoved = true
      }
      const restoreBar = (): void => {
        if (!barMoved) return
        barMoved = false
        dag.setRollbackMarker(barBefore)
      }
      try {
        scheduler.markDirty(datumId)
        await scheduler.run(paramTable.executor)
        const frame = (dag.getNode(datumId)?.payload as DatumPlanePayload | undefined)?.lastGoodFrame
        if (frame === undefined) {
          // The picked face resolved but is not planar (or the datum op failed outright). The
          // datum is only a probe until beginPackageSketch creates a durable sketch consumer, so
          // the finally block removes it instead of leaving hidden DAG baggage behind.
          return 'non-planar'
        }
        const rawSketchId = datumPlaneIdFromNodeId(datumId) ?? datumId
        const radiusMm = faceSketchSizeHintMm(body, faceId, frame)
        // Remove the PROVISIONAL insert now that the frame is known-good -- beginPackageSketch re-inserts
        // the SAME input bundled with the sketch into ONE undo-tracked CompositeCommand.
        restoreBar()
        dag.removeNode(datumId)
        const opened = beginPackageSketch({
          mode: 'create', rawSketchId, planeNodeId: datumId, frame,
          layerId: `face:${faceId}`, sizeHintMm: radiusMm,
          undoable: true, datumInput: built.input,
        })
        if (!opened) {
          notify('warning', workbenchText('SolidsWorkbenchPage.couldNotOpenASketchOnThatFaceA'))
          setDagVersion((v) => v + 1)
          return 'busy'
        }
        refreshBodiesList()
        return 'opened'
      } finally {
        restoreBar()
        if (dag.has(datumId)) {
          const hasRetainedConsumer = dag.nodeIds().some((nodeId) => {
            if (nodeId === datumId) return false
            const node = dag.getNode(nodeId)
            return node !== undefined
              && (node.consumes.includes(datumId)
                || (node.payload as { planeNodeId?: unknown }).planeNodeId === datumId)
          })
          // A completed face sketch owns this datum and protects it here. Only an unowned probe is
          // disposable; this mirrors UI-55 deletion's retained-consumer safety rule.
          if (!hasRetainedConsumer) {
            dag.removeNode(datumId)
            setDagVersion((v) => v + 1)
          }
        }
      }
    },
    [dag, scheduler, paramTable, beginPackageSketch, notify, refreshBodiesList],
  )

  const handleBasePlanePickClick = useCallback((event: { clientX: number; clientY: number }): void => {
    const result = resolveSketchPlanePickAt(event.clientX, event.clientY)
    if (result === null || !ambientGenesisGlyphsRef.current.basePlanePickActive) return
    if (result.kind === 'blocked') {
      // SKETCH-ON-FACE-FIX: the nearest hit is a body face (a body precedes/occludes every pickable
      // base plane). Under the unified pick a face click STARTS A SKETCH ON THAT FACE rather than
      // refusing. Recover the face id and reuse the shared face -> sketch resolver.
      const face = resolveWorkbenchFaceHitAt(event.clientX, event.clientY)
      if (face !== null) {
        const ownerLabel = featureLabel(dag, face.ownerId)
        void (async () => {
          const forTarget = planeTargetArmed()
          const outcome = await openPackageSketchOnFace(face.ownerId, face.faceId)
          if (outcome === 'opened') {
            cancelBasePlanePick()
            if (forTarget) return // the waiting consumer (Insert > Image) took the face and said so
            useCamStore.getState().addConsoleEvent({
              severity: 'success',
              source: 'workbench',
              message: workbenchText('SolidsWorkbenchPage.newSketchStartedOnFaceOf', { faceLabel: faceDisplayWords(map.snapshotOf(face.faceId)), ownerLabel: String(ownerLabel) }),
            })
          } else if (outcome === 'non-planar') {
            // ADR-0003 named refusal, in plain words. Stay armed so the operator can pick a flat face
            // or a base plane next -- never a silent no-op that looks like the click did nothing.
            setHoveredBasePlaneNodeId(null)
            setPlanePickStatus(workbenchText('SolidsWorkbenchPage.thatFaceIsNotFlatPickAFlatFace'))
            notify('warning', workbenchText('SolidsWorkbenchPage.faceOfIsNotFlatSoASketchCannot', { faceLabel: faceDisplayWords(map.snapshotOf(face.faceId)), ownerLabel: String(ownerLabel) }))
          }
          // 'busy' was already surfaced by openPackageSketchOnFace's own notify.
        })()
        return
      }
      // The resolver said a body is nearest but the pick engine could not resolve a face under the
      // point (a genuinely occluded plane / unresolvable body) -- the honest "orbit for a clear pick".
      setHoveredBasePlaneNodeId(null)
      setPlanePickStatus(workbenchText('SolidsWorkbenchPage.aBodyBlocksThatPlaneOrbitForAClear'))
      return
    }
    if (result.kind !== 'plane') {
      setHoveredBasePlaneNodeId(null)
      setPlanePickStatus(
        result.kind === 'ambiguous'
          ? workbenchText('SolidsWorkbenchPage.multiplePlanesUnderCursorOrbitForAClearPick')
          : result.reason === 'no-hit'
            ? null
            : workbenchText('SolidsWorkbenchPage.cannotPickAPlaneFromTheCurrentViewRay'),
      )
      return
    }
    const nodeId = result.nodeId
    const node = dag.getNode(nodeId)
    const offsetPlanePayload = node !== undefined && isOffsetPlaneDatumPayload(node.payload)
      ? node.payload
      : undefined
    if (
      offsetPlanePayload !== undefined &&
      (node?.degraded === true || isUnresolvedPlaneStatus(scheduler.statusOf(nodeId)) || !isFinitePlaneFrame(offsetPlanePayload.lastGoodFrame))
    ) {
      beginPickedPlaneSketch(nodeId)
      return
    }
    // A waiting consumer (Insert > Image) takes the plane, then ends the pick itself.
    if (planeTargetArmed()) {
      beginPickedPlaneSketch(nodeId)
      return
    }
    cancelBasePlanePick()
    beginPickedPlaneSketch(nodeId)
    // Contextual-feedback rule: name the plane the sketch actually started on.
    useCamStore.getState().addConsoleEvent({
      severity: 'success',
      source: 'workbench',
      message: offsetPlanePayload !== undefined
        ? workbenchText('SolidsWorkbenchPage.newSketchStartedOn', { name: String(offsetPlanePayload.name) })
        : workbenchText('SolidsWorkbenchPage.newSketchStartedOnThe', { value1: String(basePlanePickReadout(nodeId)) }),
    })
  }, [resolveSketchPlanePickAt, cancelBasePlanePick, beginPickedPlaneSketch, resolveWorkbenchFaceHitAt, openPackageSketchOnFace, dag, notify, scheduler])

  // SKC-63 selection-first non-regression: selecting a face and then invoking the sole New Sketch
  // action replays the stored screen point through the SAME unified plane-or-face resolver used by
  // a post-command click. Re-resolve and compare before dispatch so changed geometry cannot silently
  // redirect the command to a different face.
  useEffect(() => {
    if (sketchMode.kind !== 'pick-base-plane') return
    const selectedFace = selectedFacePickRef.current
    if (selectedFace === null) return
    selectedFacePickRef.current = null
    const current = resolveWorkbenchFaceHitAt(selectedFace.clientX, selectedFace.clientY)
    if (
      current === null ||
      current.ownerId !== selectedFace.ownerId ||
      current.faceId !== selectedFace.faceId
    ) {
      notify('warning', workbenchText('SolidsWorkbenchPage.theSelectedFaceChangedBeforeNewSketchStartedPick'))
      return
    }
    handleBasePlanePickClick({
      clientX: selectedFace.clientX,
      clientY: selectedFace.clientY,
    })
  }, [sketchMode, resolveWorkbenchFaceHitAt, handleBasePlanePickClick, notify])

  /** Legacy compatibility only: rebuild the old auto-projected outer boundary during reattach. */
  const faceBoundarySeed = useCallback(
    (
      body: CachedBody, faceId: string, frame: PlaneFrame, rawSketchId: string,
    ): { seed: FaceSketchSeed | undefined; externalRefs: Sketch3dExternalRef[] } => {
      const boundary = faceOuterBoundaryLoop(body, faceId, (p) => worldToLocal(frame, p))
      if (!boundary.ok) {
        // GEO-16 Fold 1: a HARMFUL refusal (an edge-id collision on this face's
        // boundary) is surfaced to the user BEFORE the sketch opens without
        // projected geometry -- never a silent empty seed. A benign 'no-clean-
        // loop' (tessellation artifact for an auxiliary nice-to-have) stays
        // silent, as before.
        if (boundary.reason === 'edge-id-collision') {
          notify('warning', edgeIdCollisionMessage(boundary.collisions))
        }
        return { seed: undefined, externalRefs: [] }
      }
      const loop = boundary.loop
      const projected = projectFaceBoundaryToSketch(frame, loop, { sketchId: rawSketchId, sourceFaceId: faceId })
      const converted = projectedBoundaryToCamSeed(projected.entities, projected.constraints)
      if (!converted.ok) {
        notify('warning', workbenchText('SolidsWorkbenchPage.faceBoundaryNotProjected', { code: String(converted.refusal.code), message: String(converted.refusal.message) }))
        return { seed: undefined, externalRefs: [] }
      }
      return { seed: converted.seed, externalRefs: [projected.externalRef] }
    },
    [notify],
  )

  // WO-1935: an imported STL shown here as a mesh-backed body. The store names
  // the row (`modelStlGeoId`, view state only); this page draws it from THE
  // resolver (journal applied) and picks its recognised features whole. The
  // row stays an STL: nothing here writes the DAG, the document or the row's
  // geometry. Subscribed field by field (primitives / the journal array) -
  // never the whole geometry list; see the NAV-BODY-ROW note further down.
  const modelStlGeoId = useCamStore((s) => s.modelStlGeoId)
  const modelStlFormat = useCamStore((s) =>
    s.modelStlGeoId === null ? undefined : s.project.geometry.find((g) => g.id === s.modelStlGeoId)?.format)
  const modelStlName = useCamStore((s) =>
    s.modelStlGeoId === null ? undefined : s.project.geometry.find((g) => g.id === s.modelStlGeoId)?.name)
  const modelStlColor = useCamStore((s) =>
    s.modelStlGeoId === null ? undefined : s.project.geometry.find((g) => g.id === s.modelStlGeoId)?.color)
  const modelStlMeshEdits = useCamStore((s) =>
    s.modelStlGeoId === null ? undefined : s.project.geometry.find((g) => g.id === s.modelStlGeoId)?.meshEdits)
  // WO-3092: existing-feature edits and history rewrites keep record IDs.
  // Key the drawing by persisted contents, even while its editor is closed.
  const modelStlDrawingJournalKey = useMemo(() => JSON.stringify(modelStlMeshEdits ?? []), [modelStlMeshEdits])
  const stlBodyRef = useRef<StlModelBodyPresentation | null>(null)
  /** WO-2120: the STL row whose next redraw follows an applied edit (no reopen line). */
  const stlRedrawAfterApplyRef = useRef<{ geoId: string; done: boolean } | null>(null)
  const [stlBody, setStlBody] = useState<{ geoId: string; bodyId: string; name: string } | null>(null)
  const [stlBodyVisible, setStlBodyVisible] = useState(true)
  /** WO-2820: the body Form - From body started from; the open STL hides while it is that source, as a body does */
  const formSourceBodyId = useFormStore((st) => st.active ? st.sourceBodyId : null)
  // WO-2823: the STL went into the model as a Boolean's input (an import node
  // made from its mesh records the row it came from). Like a consumed tool
  // body it is then not drawn, listed, picked or offered; Undo of that
  // Boolean brings it back. Only an ACTIVE import counts: featureOrder() is
  // the whole timeline, and a rolled-back or suppressed import has no body
  // (fullResync disposed it), so the STL is usable again until the marker
  // moves back past it.
  const stlInModel = stlBody !== null && dag.featureOrder().some((id) =>
    dag.getNode(id)?.payload.stlGeoId === stlBody.geoId && !dag.isEffectivelySuppressed(id) && !dag.isRolledBack(id))
  const stlShown = stlBodyVisible && !stlInModel && formSourceBodyId !== stlBody?.bodyId
  const [stlSelection, setStlSelection] = useState<StlModelPick | null>(null)
  const stlHoverKeyRef = useRef<string | null>(null)
  const stlColorRef = useRef(modelStlColor)
  stlColorRef.current = modelStlColor
  const displayModeRef = useRef(displayMode)
  late.displayModeRef = displayModeRef
  displayModeRef.current = displayMode

  useEffect(() => {
    const runtime = runtimeState
    // review A-13: an OBJ opens on the mesh route as an STL does (its cached bytes are STL)
    if (modelStlGeoId === null || !isStlBackedMeshFormat(modelStlFormat) || runtime === null) return
    const geoId = modelStlGeoId
    const name = modelStlName ?? geoId
    let live = true
    let presentation: StlModelBodyPresentation | null = null
    // WO-3407 (main): blend recognition runs in a cancellable worker; leaving the part aborts it
    const recognitionAbort = new AbortController()
    void (async () => {
      const bytes = await loadCachedSTL(geoId)
      if (!live) return
      if (bytes === null) {
        notify('error', workbenchText('SolidsWorkbenchPage.cannotShowInTheModelScreenItsSTLBytes', { name: String(name) }))
        return
      }
      // WO-1936: a journal holding a bore replays through the boring kernel,
      // which loads asynchronously while replay does not - load it first, the
      // way Setup's feature lists do, or the part is drawn as it was BEFORE
      // the bore. If it will not load, the build still runs and replay says
      // which edit it stopped at.
      if ((modelStlMeshEdits?.length ?? 0) > 0) {
        await primeBoringKernel().catch((err) => {
          notify('error', `"${name}": ${err instanceof Error ? err.message : String(err)}`)
        })
        if (!live) return
      }
      const started = performance.now()
      const model = await buildStlModelBodyModelAsync({ geoId, name, bytes, meshEdits: modelStlMeshEdits }, recognitionAbort.signal)
      if (!live) return
      presentation = createStlModelBodyPresentation(model, {
        color: stlColorRef.current,
        resolution: () => {
          const canvasEl = canvasRef.current
          const dpr = runtime.getPixelRatio?.() ?? rendererDpr()
          return { width: (canvasEl?.clientWidth || 1) * dpr, height: (canvasEl?.clientHeight || 1) * dpr }
        },
      })
      presentation.applyDisplayMode(displayModeRef.current)
      for (const m of [presentation.mesh.material].flat()) setZebra(m, zebraRef.current)
      setMeshCurvature(presentation.mesh, curvatureRef.current)
      runtime.addObject(presentation.root)
      stlBodyRef.current = presentation
      stlHoverKeyRef.current = null
      setStlBodyVisible(true)
      setStlSelection(null)
      setStlBody({ geoId, bodyId: stlModelBodyId(geoId), name })
      const box = presentation.mesh.geometry.boundingBox
      if (box !== null && !box.isEmpty()) runtime.frameBox(box.min, box.max)
      // WO-2120: after an Apply the part is redrawn, not reopened - its
      // "applied" line stays the latest thing the strip says.
      const pending = stlRedrawAfterApplyRef.current
      const redrawAfterApply = pending?.geoId === geoId
      // The redraw of the finished journal is the last one this Apply causes.
      if (redrawAfterApply && pending.done &&
        useCamStore.getState().project.geometry.find((g) => g.id === geoId)?.meshEdits === modelStlMeshEdits) {
        stlRedrawAfterApplyRef.current = null
      }
      if (!redrawAfterApply) {
        notify(
          'info',
          workbenchText('SolidsWorkbenchPage.isOpenAsAMeshKeptAsAnSTL', { name: String(name), length: String(model.features.length) }) +
          workbenchText('SolidsWorkbenchPage.acrossFacetsInMs', { facetCount: String(model.facetCount), value2: String(Math.round(performance.now() - started)) }) +
          workbenchText('SolidsWorkbenchPage.clickAFeatureToSelectItWhole'),
        )
      }
      if (model.stopped !== undefined) {
        notify('warning', workbenchText('SolidsWorkbenchPage.itsEditListStoppedEarlyTheShapeShownIs', { name: String(name) }))
      }
      runtime.requestRender()
    })().catch((err) => {
      if (live) notify('error', `"${name}": ${err instanceof Error ? err.message : String(err)}`)
    })
    return () => {
      live = false
      recognitionAbort.abort()
      if (presentation !== null) {
        runtime.removeObject(presentation.root)
        presentation.dispose()
        runtime.requestRender()
      }
      if (stlBodyRef.current === presentation) stlBodyRef.current = null
      stlHoverKeyRef.current = null
      setStlBody(null)
      setStlSelection(null)
    }
  }, [modelStlGeoId, modelStlFormat, modelStlName, modelStlMeshEdits, runtimeState, notify])

  // WO-1936: the Model tools (Defeature, Resize Hole, Push/Pull, Fillet) edit
  // the STL's features through their own dialogs; this is the state behind
  // those dialogs when what they picked is an STL feature. Every Apply lands
  // in the row's meshEdits journal through the store and is ONE step on this
  // page's CommandHistory (touched set empty: no DAG node changes).
  const stlTools = useStlToolSession({
    settingsScope: dag,
    presentationRef: stlBodyRef,
    geoId: stlBody?.geoId ?? null,
    partName: stlBody?.name ?? '',
    history,
    notify,
    requestRender: () => runtimeRef.current?.requestRender(),
    onStepPushed: () => {
      touchedPastRef.current.push([])
      touchedFutureRef.current = []
    },
    // WO-2120: the redraw an Apply causes is not a reopen - its applied line
    // already said what changed.
    onJournalWrite: (geoId, phase) => {
      stlRedrawAfterApplyRef.current = phase === 'none' ? null : { geoId, done: phase === 'done' }
    },
  })
  const stlToolMarksKey = stlTools.markedFeatureIndexes.join(',')
  const stlToolsSetFilletRadius = stlTools.setFilletRadius
  // FilletDialog reports its radius through onPreviewIntent (null = no valid
  // value); stable, because the dialog re-runs that effect on identity change.
  const handleStlFilletPreviewIntent = useCallback((intent: { payload: { radius: number } } | null): void => {
    stlToolsSetFilletRadius(intent === null ? null : intent.payload.radius)
  }, [stlToolsSetFilletRadius])
  const handleStlChamferSizePreviewIntent = useCallback((intent: { payload: { distance: number } } | null): void => {
    stlToolsSetFilletRadius(intent === null ? null : intent.payload.distance)
  }, [stlToolsSetFilletRadius])
  // WO-2089: Hole and Chamfer on the STL. Their dialogs report their fields
  // through onPreviewIntent; each becomes the boolean-body shape the STL
  // tool session previews and, on Apply, records - one journal entry, one
  // step on this page's history. Stable, for the same reason as above.
  const stlToolsSetBooleanShape = stlTools.setBooleanShape
  const stlToolsApply = stlTools.apply
  const stlChamferEdgesRef = useRef<StlSharpEdge[]>([])
  stlChamferEdgesRef.current = dialog.kind === 'stl-chamfer' ? dialog.edges : []
  const handleStlChamferPreviewIntent = useCallback((intent: { payload: { distance: number } } | null): void => {
    const edges = stlChamferEdgesRef.current
    stlToolsSetBooleanShape(intent === null || edges.length === 0 ? null : stlChamferShape(edges, intent.payload.distance))
  }, [stlToolsSetBooleanShape])
  // WO-3092: Fillet on the STL's sharp edges, the same way: the radius and the
  // picked runs become the boolean-body 'fillet' shape.
  const stlFilletEdgesRef = useRef<StlEdgeChain[]>([])
  stlFilletEdgesRef.current = dialog.kind === 'stl-fillet' ? dialog.edges : []
  const handleStlSharpFilletPreviewIntent = useCallback((intent: { payload: { radius: number } & FilletShapeFields } | null): void => {
    const edges = stlFilletEdgesRef.current
    stlToolsSetBooleanShape(intent === null || edges.length === 0 ? null : stlFilletShape(edges, intent.payload.radius, intent.payload))
  }, [stlToolsSetBooleanShape])
  const handleStlHolePreviewIntent = useCallback((intent: HolePreviewIntent | null): void => {
    const mesh = stlBodyRef.current?.model.mesh
    if (intent === null || mesh === undefined) return stlToolsSetBooleanShape(null)
    const { points, normal, style, depth } = intent.payload
    const request: StlHoleRequest = { points, normal: normal ?? { x: 0, y: 0, z: 1 }, style, depth }
    stlToolsSetBooleanShape(stlHoleShape(mesh, request))
  }, [stlToolsSetBooleanShape])
  // WO-2090: Shell and Draft on the STL, the same way - the dialog's fields
  // and the picked faces become the boolean-body shape the session previews
  // and, on Apply, records.
  const stlShellFacesRef = useRef<StlModelFeature[]>([])
  stlShellFacesRef.current = dialog.kind === 'stl-shell' ? dialog.faces : []
  const handleStlShellPreviewIntent = useCallback((intent: ShellPreviewIntent | null): void => {
    const model = stlBodyRef.current?.model
    const faces = stlShellFacesRef.current
    if (intent === null || model === undefined || faces.length === 0) return stlToolsSetBooleanShape(null)
    stlToolsSetBooleanShape(stlShapeOrNull(() => stlShellShape(model, faces, intent.payload.thickness)))
  }, [stlToolsSetBooleanShape])
  const stlDraftFacesRef = useRef<StlModelFeature[]>([])
  stlDraftFacesRef.current = dialog.kind === 'stl-draft' ? dialog.faces : []
  const handleStlDraftPreviewIntent = useCallback((intent: DraftPreviewIntent | null): void => {
    const model = stlBodyRef.current?.model
    const faces = stlDraftFacesRef.current
    if (intent === null || model === undefined || faces.length === 0) return stlToolsSetBooleanShape(null)
    const { angleDeg, faceFrame, pullFlip, offset } = intent.payload
    const plane = draftFaceNormalPlane(faceFrame, pullFlip, offset)
    if (!plane.ok) return stlToolsSetBooleanShape(null)
    stlToolsSetBooleanShape(stlShapeOrNull(() => stlDraftShape(model, faces, {
      angleDeg,
      pullDirection: plane.pullDir,
      neutralPoint: plane.neutralPlane.origin,
    })))
  }, [stlToolsSetBooleanShape])
  // WO-2090: the faces Shell and Draft have picked on the STL stay marked.
  const stlFaceMarks = (() => {
    const model = stlBody === null ? undefined : stlBodyRef.current?.model
    const picked = dialog.kind === 'stl-shell' ? dialog.faces : dialog.kind === 'stl-draft' ? [dialog.neutral, ...dialog.faces] : []
    return model === undefined ? [] : picked.map((face) => model.features.findIndex((f) => f.id === face.id)).filter((i) => i >= 0)
  })()
  const stlFaceMarksKey = stlFaceMarks.join(',')

  useEffect(() => {
    const presentation = stlBodyRef.current
    if (presentation === null) return
    presentation.applyDisplayMode(displayMode)
    // WO-2147: the Zebra stripes toggle reaches the STL body too.
    for (const m of [presentation.mesh.material].flat()) setZebra(m, zebra)
    setMeshCurvature(presentation.mesh, curvature)
    presentation.setVisible(stlShown)
    // A Model tool open on the STL paints ITS picks; otherwise the plain
    // selection shows.
    if (stlFaceMarks.length > 0) presentation.setMarkedFeatures(stlShown ? stlFaceMarks : [])
    else if (stlTools.session.kind !== 'none') presentation.setMarkedFeatures(stlShown ? stlTools.markedFeatureIndexes : [])
    else presentation.setSelection(stlShown ? stlSelection : null)
    if (modelStlColor !== undefined) presentation.setColor(modelStlColor)
    runtimeRef.current?.requestRender()
  // stlToolMarksKey / stlFaceMarksKey stand for markedFeatureIndexes /
  // stlFaceMarks (fresh arrays per render).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stlBody, displayMode, zebra, curvature, stlShown, stlSelection, modelStlColor, stlTools.session.kind, stlToolMarksKey, stlFaceMarksKey])

  /** WO-1936: the selected STL feature, when it is one `tool` edits - so a
   *  tool pressed with a feature already selected starts on it. */
  const selectedStlFeatureFor = (tool: 'defeature' | 'resize-hole' | 'move-hole' | 'push-pull' | 'fillet' | 'chamfer') =>
    stlTools.acceptedFeature(tool, stlSelection)

  /** The STL body's pick under a canvas point: a whole recognised feature, the
   *  body, or null. A modelled body standing in front of the STL wins. */
  const pickStlBodyAt = useCallback((clientX: number, clientY: number): StlModelPick | null => {
    const presentation = stlBodyRef.current
    const canvas = canvasRef.current
    const runtime = runtimeRef.current
    if (presentation === null || canvas === null || runtime === null) return null
    const rect = canvas.getBoundingClientRect()
    const ray = runtime.screenToRay(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    )
    const pick = presentation.pick(ray)
    if (pick === null) return null
    const inFront = new THREE.Raycaster(
      new THREE.Vector3(ray.origin.x, ray.origin.y, ray.origin.z),
      new THREE.Vector3(ray.direction.x, ray.direction.y, ray.direction.z).normalize(),
    ).intersectObjects(
      [...meshesRef.current.values()].map((pair) => pair.mesh).filter((mesh) => mesh.visible),
      false,
    )[0]
    return inFront !== undefined && inFront.distance < pick.distance ? null : pick
  }, [])

  const handleStlBodyHover = useCallback((clientX: number, clientY: number): void => {
    const presentation = stlBodyRef.current
    if (presentation === null) return
    const pick = pickStlBodyAt(clientX, clientY)
    const key = pick === null ? null : pick.kind === 'feature' ? `feature:${pick.featureIndex}` : 'body'
    if (key === stlHoverKeyRef.current) return
    stlHoverKeyRef.current = key
    presentation.setHover(pick)
    runtimeRef.current?.requestRender()
  }, [pickStlBodyAt])

  /** New sketch on a face of the open mesh part (11-03 review: the fixture plate only offered the
   *  base planes). The mesh part has no B-rep faces, so its flat face under the cursor gives the
   *  plane; a plane sheet nearer the eye than the part still wins. Null: not on the part. */
  const stlSketchFaceAt = useCallback((clientX: number, clientY: number) => {
    const presentation = stlBodyRef.current
    if (sketchMode.kind !== 'pick-base-plane' || presentation === null) return null
    const pick = pickStlBodyAt(clientX, clientY)
    if (pick === null) return null
    const sheet = resolveSketchPlanePickAt(clientX, clientY)
    if (sheet !== null && sheet.kind === 'plane' && sheet.distance < pick.distance) return null
    const face = stlFaceSketchPlane(presentation.model, pick)
    return face === null ? null : { pick, face }
  }, [sketchMode.kind, pickStlBodyAt, resolveSketchPlanePickAt])

  /** The unified New-sketch hover: the mesh part's face when the cursor is on it, else the planes
   *  and modelled faces as before. */
  const handleSketchPlanePickHover = useCallback((event: { clientX: number; clientY: number }): void => {
    const presentation = stlBodyRef.current
    const hit = stlSketchFaceAt(event.clientX, event.clientY)
    const key = hit === null ? null : hit.face.ok ? `sketch-face:${hit.face.featureIndex}:${hit.pick.facet ?? -1}` : 'sketch-curved'
    if (hit === null || key !== stlHoverKeyRef.current) {
      presentation?.setHover(hit !== null && hit.face.ok && hit.face.featureIndex >= 0 ? { kind: 'feature', featureIndex: hit.face.featureIndex, distance: hit.pick.distance } : null)
      if (key !== stlHoverKeyRef.current) runtimeRef.current?.requestRender()
      stlHoverKeyRef.current = key
    }
    if (hit === null) {
      handleBasePlanePickHover(event)
      return
    }
    setHoveredBasePlaneNodeId(null)
    pickHighlightSelectionRef.current.setHover(null)
    setPickHoverInfo(null)
    const ownerLabel = stlBody?.name ?? ''
    if (!hit.face.ok) {
      setBasePlanePickFaceHover(false)
      setPlanePickStatus(workbenchText('SolidsWorkbenchPage.thatFaceIsNotFlatPickAFlatFace'))
      return
    }
    const faceLabel = hit.face.label ?? workbenchText('SolidsWorkbenchPage.stlFlatFaceWord')
    setBasePlanePickFaceHover(true)
    setPlanePickStatus(workbenchText(planeTargetArmed() ? 'SolidsWorkbenchPage.faceOnClickToPlaceIt' : 'SolidsWorkbenchPage.faceOnClickToSketchOnIt', { faceLabel, ownerLabel }))
    if (lastHoverPlaneConsoleRef.current !== key) {
      lastHoverPlaneConsoleRef.current = key
      useCamStore.getState().addConsoleEvent({
        severity: 'info',
        source: 'workbench',
        message: workbenchText(planeTargetArmed() ? 'SolidsWorkbenchPage.armedForSelectionFaceOnClickToPlaceIt' : 'SolidsWorkbenchPage.armedForSelectionFaceOnClickToSketchOn', { faceLabel, ownerLabel }),
      })
    }
  }, [stlSketchFaceAt, handleBasePlanePickHover, stlBody, workbenchText])

  /** The unified New-sketch click: a flat face of the mesh part starts the sketch on it (its plane
   *  becomes a construction plane, in the same undo step as the sketch); a curved one says why it
   *  cannot. Anything else goes to the plane and modelled-face pick as before. */
  const handleSketchPlanePickClick = useCallback((event: { clientX: number; clientY: number }): void => {
    const hit = stlSketchFaceAt(event.clientX, event.clientY)
    if (hit === null || stlBody === null) {
      handleBasePlanePickClick(event)
      return
    }
    const ownerLabel = stlBody.name
    if (!hit.face.ok) {
      setHoveredBasePlaneNodeId(null)
      setPlanePickStatus(workbenchText('SolidsWorkbenchPage.thatFaceIsNotFlatPickAFlatFace'))
      notify('warning', workbenchText('SolidsWorkbenchPage.faceOfIsNotFlatSoASketchCannot', { faceLabel: hit.face.label, ownerLabel }))
      return
    }
    const face = hit.face
    const faceLabel = face.label ?? workbenchText('SolidsWorkbenchPage.stlFlatFaceWord')
    const rawSketchId = nextFaceSketchId(dag)
    const built = buildPickedPlaneDatumNodeInput({
      id: rawSketchId,
      name: workbenchText('SolidsWorkbenchPage.stlFacePlaneName', { ownerLabel }),
      definition: { kind: 'tangent', flipNormal: false },
      faces: [],
      ownerIds: [],
      seed: face.seed,
    })
    const opened = beginPackageSketch({
      mode: 'create', rawSketchId, planeNodeId: built.nodeId, frame: face.frame,
      layerId: `stl-face:${stlBody.geoId}`, sizeHintMm: face.sizeHintMm,
      undoable: true, datumInput: built.input,
    })
    if (!opened) {
      notify('warning', workbenchText('SolidsWorkbenchPage.couldNotOpenASketchOnThatFaceA'))
      return
    }
    stlBodyRef.current?.setHover(null)
    stlHoverKeyRef.current = null
    refreshBodiesList()
    cancelBasePlanePick()
    useCamStore.getState().addConsoleEvent({
      severity: 'success',
      source: 'workbench',
      message: workbenchText('SolidsWorkbenchPage.newSketchStartedOnFaceOf', { faceLabel, ownerLabel }),
    })
  }, [stlSketchFaceAt, stlBody, handleBasePlanePickClick, dag, beginPackageSketch, notify, refreshBodiesList, cancelBasePlanePick, workbenchText])

  /** WO-1961: Boolean's target pick takes the STL body too - the whole part,
   *  never one of its features. True when the click picked it. WO-2823: and
   *  its tool pick, when a modelled body is the target. */
  const handleBooleanStlTargetPick = useCallback((clientX: number, clientY: number): boolean => {
    const request = booleanBodyPickRequestRef.current
    if (request === null || stlBody === null || request.excludedIds.includes(stlBody.bodyId)) return false
    if (pickStlBodyAt(clientX, clientY) === null) return false
    stlBodyRef.current?.setHover(null)
    booleanBodyPickRequestRef.current = null
    setBooleanBodyPickRole(null)
    setBooleanBodyHoverId(null)
    request.onPicked(stlBody.bodyId)
    return true
  }, [stlBody, pickStlBodyAt])

  const handleBooleanStlTargetHover = useCallback((clientX: number, clientY: number): void => {
    const presentation = stlBodyRef.current
    if (presentation === null) return
    const request = booleanBodyPickRequestRef.current
    const pick = request !== null && !request.excludedIds.includes(stlBody?.bodyId ?? '') ? pickStlBodyAt(clientX, clientY) : null
    const key = pick === null ? null : 'body'
    if (key === stlHoverKeyRef.current) return
    stlHoverKeyRef.current = key
    presentation.setHover(pick === null ? null : { kind: 'body', distance: pick.distance })
    runtimeRef.current?.requestRender()
  }, [stlBody, pickStlBodyAt])

  /** WO-1961: the Boolean dialog's STL target, while an STL is open. Its tool
   *  shape starts where Setup's "Add or cut a shape" started it. */
  const stlBooleanSeed = useMemo(() => {
    const mesh = stlBody === null ? undefined : stlBodyRef.current?.model.mesh
    return mesh === undefined ? null : stlShapeSeed(mesh)
  }, [stlBody])

  /** True when the click landed on the STL body (and selected on it). A miss
   *  clears the STL selection and leaves the click to the modelled bodies. */
  const handleStlBodyClick = useCallback((clientX: number, clientY: number): boolean => {
    const presentation = stlBodyRef.current
    if (presentation === null) return false
    const pick = pickStlBodyAt(clientX, clientY)
    if (pick === null) {
      setStlSelection(null)
      return false
    }
    // Selecting on the STL replaces any modelled-body selection, the way a
    // click on another body does.
    bridgeSessionRef.current?.selection.clearSelection()
    selectedFacePickRef.current = null
    setMassBodySelectId(null)
    setSelectedBodyRowId(null)
    setSelectedId(null)
    setStlSelection(pick)
    notify('info', describeStlModelPick(presentation.model, pick))
    return true
  }, [notify, pickStlBodyAt])

  /** WO-2089: the STL's surface under a canvas point - the point in the
   *  part's own coordinates, the displayed facet hit, and how far
   *  `STL_EDGE_PICK_PX` reaches on the part at that depth (never less than
   *  `STL_EDGE_PICK_FLOOR_MM`). Null when the STL is not what the point hits. */
  const stlSurfaceAt = useCallback((clientX: number, clientY: number): { point: THREE.Vector3; facet: number; reachMm: number } | null => {
    const presentation = stlBodyRef.current
    const canvas = canvasRef.current
    const runtime = runtimeRef.current
    if (presentation === null || canvas === null || runtime === null) return null
    if (pickStlBodyAt(clientX, clientY) === null) return null
    const rect = canvas.getBoundingClientRect()
    const rayAt = (x: number, y: number) => runtime.screenToRay(((x - rect.left) / rect.width) * 2 - 1, -(((y - rect.top) / rect.height) * 2 - 1))
    const ray = rayAt(clientX, clientY)
    presentation.root.updateMatrixWorld(true)
    const [hit] = new THREE.Raycaster(
      new THREE.Vector3(ray.origin.x, ray.origin.y, ray.origin.z),
      new THREE.Vector3(ray.direction.x, ray.direction.y, ray.direction.z).normalize(),
    ).intersectObject(presentation.mesh, false)
    if (hit === undefined || hit.faceIndex === undefined || hit.faceIndex === null) return null
    const aside = rayAt(clientX + STL_EDGE_PICK_PX, clientY)
    const reach = new THREE.Vector3(aside.origin.x, aside.origin.y, aside.origin.z)
      .add(new THREE.Vector3(aside.direction.x, aside.direction.y, aside.direction.z).normalize().multiplyScalar(hit.distance))
      .distanceTo(hit.point)
    return {
      point: presentation.mesh.worldToLocal(hit.point.clone()),
      facet: hit.faceIndex,
      reachMm: Math.max(STL_EDGE_PICK_FLOOR_MM, reach),
    }
  }, [pickStlBodyAt])

  /** WO-2089: the straight sharp edge of the STL under a canvas point, whole. */
  const stlEdgeAt = useCallback((clientX: number, clientY: number): StlSharpEdge | null => {
    const hit = stlSurfaceAt(clientX, clientY)
    const presentation = stlBodyRef.current
    if (hit === null || presentation === null) return null
    return findStlSharpEdge(presentation.model.mesh, hit.point, hit.reachMm)
  }, [stlSurfaceAt])

  /** WO-3092: the sharp edge run of the STL under a canvas point, whole - what Fillet picks. */
  const stlEdgeChainAt = useCallback((clientX: number, clientY: number): StlEdgeChain | null => {
    const hit = stlSurfaceAt(clientX, clientY)
    const presentation = stlBodyRef.current
    if (hit === null || presentation === null) return null
    return findStlEdgeChain(presentation.model.mesh, hit.point, hit.reachMm, stlCurvedSurfaceOf(presentation.model))
  }, [stlSurfaceAt])

  /** WO-2089: Chamfer's picked (and hovered) STL edges, drawn over the part.
   *  WO-3092: and Fillet's (a run is drawn segment by segment). */
  const stlEdgeOverlayRef = useRef<THREE.LineSegments | null>(null)
  const stlEdgeHoverRef = useRef<StlSharpEdge | StlEdgeChain | null>(null)
  const paintStlEdges = useCallback((edges: ReadonlyArray<StlSharpEdge | StlEdgeChain>): void => {
    const old = stlEdgeOverlayRef.current
    if (old !== null) {
      old.removeFromParent()
      old.geometry.dispose()
      ;(old.material as THREE.Material).dispose()
      stlEdgeOverlayRef.current = null
    }
    const presentation = stlBodyRef.current
    const hover = stlEdgeHoverRef.current
    const shown = hover !== null && !edges.some((e) => e.id === hover.id) ? [...edges, hover] : edges
    if (presentation !== null && shown.length > 0) {
      const geometry = new THREE.BufferGeometry()
      const lines = (e: StlSharpEdge | StlEdgeChain): number[] => 'points' in e
        ? e.points.slice(0, e.closed ? undefined : -1).flatMap((p, k) => [...p, ...e.points[(k + 1) % e.points.length]])
        : [...e.start, ...e.end]
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(shown.flatMap(lines), 3))
      const overlay = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xff8c00, depthTest: false }))
      overlay.renderOrder = 10
      overlay.userData.stlChamferEdges = shown.map((e) => e.id)
      presentation.root.add(overlay)
      stlEdgeOverlayRef.current = overlay
    }
    runtimeRef.current?.requestRender()
  }, [])
  // The picked edges follow the dialog (and the part, which is rebuilt after
  // every edit); the hover goes when no Chamfer is armed or open.
  const stlChamferArmed = dialog.kind === 'stl-chamfer' || dialog.kind === 'stl-fillet' ||
    (dressUpPickMode.kind !== 'none' && (dressUpPickMode.feature === 'chamfer' || dressUpPickMode.feature === 'fillet'))
  useEffect(() => {
    if (!stlChamferArmed) stlEdgeHoverRef.current = null
    paintStlEdges(stlPickedEdges(dialog))
  }, [dialog, stlChamferArmed, paintStlEdges, stlBody])
  // WO-2089: a Hole or Chamfer preview left behind when another tool takes
  // over is ended with it (the Boolean dialog keeps its own).
  const stlSessionKind = stlTools.session.kind
  const stlToolsClose = stlTools.close
  useEffect(() => {
    if (stlSessionKind === 'boolean' && dialog.kind !== 'boolean' && dialog.kind !== 'stl-hole' && dialog.kind !== 'stl-chamfer' && dialog.kind !== 'stl-fillet' &&
      dialog.kind !== 'stl-shell' && dialog.kind !== 'stl-draft') {
      stlToolsClose()
    }
  }, [dialog.kind, stlSessionKind, stlToolsClose])

  /** Normal canvas clicks resolve the actually rendered body, then drive the
   *  SAME selectedId used by the tree and Mass Properties with that body's
   *  current owner. A miss clears ordinary selection and restores Mass
   *  Properties' existing first-live-body fallback. No parallel selection
   *  state is introduced.
   *
   *  While the reattach-only face pick is armed, this re-points the existing
   *  face-plane datum. Fresh face sketch creation belongs to the unified
   *  base-plane-or-face handler above. A miss (no face under the click) or a
   *  non-planar hit leaves `sketchMode` unchanged so the user can simply try
   *  again -- never a silent no-op that looks like the click did nothing.
   */
  // ---- WO-2222: Construct Axis. The Type chooses the viewport pick filter (face, edge, vertex); a pick
  // makes the axis through computeAxisLine (sketch3d/datumAxis.ts), shown as a preview glyph until Apply.
  const axisFaceLookupFor = useCallback((ownerId: string): AxisFaceLookup => async (faceId) => {
    const client = clientRef.current
    if (client === null) return map.snapshotOf(faceId)
    // read-only face geometry, never a body pick: every handle is searched, the picked body's first
    const handles = [...bodyHandlesRef.current].sort(([a], [b]) => Number(b === ownerId) - Number(a === ownerId)).map(([, handle]) => handle)
    return analyticAxisFaceGeometry(client, handles, map, faceId)

  }, [map])

  /** A face given by owner + face id (a pre-selected face, or a face click) made into an axis pick. */
  const pickAxisFromFace = useCallback(async (renderedBodyId: string, ownerId: string, faceId: StableId): Promise<void> => {
    const body = cacheRef.current.get(renderedBodyId)
    if (body === undefined) return
    const outcome = await axisFromFacePick(body, ownerId, faceId, axisFaceLookupFor(ownerId))
    if (!outcome.ok) {
      notify('warning', outcome.message)
      return
    }
    setDialogState((current) => current.kind === 'axis' && current.mode === 'create' ? { ...current, pick: outcome.pick, firstPoint: undefined } : current)
  }, [axisFaceLookupFor, notify])
  return {
    openPackageSketchOnFace, handleBasePlanePickClick, faceBoundarySeed, modelStlGeoId, modelStlFormat,
    modelStlName, modelStlColor, modelStlMeshEdits, modelStlDrawingJournalKey, stlBodyRef,
    stlRedrawAfterApplyRef, stlBody, setStlBody, stlBodyVisible, setStlBodyVisible, formSourceBodyId,
    stlInModel, stlShown, stlSelection, setStlSelection, stlHoverKeyRef, stlColorRef, displayModeRef, stlTools,
    stlToolMarksKey, stlToolsSetFilletRadius, handleStlFilletPreviewIntent, handleStlChamferSizePreviewIntent,
    stlToolsSetBooleanShape, stlToolsApply, stlChamferEdgesRef, handleStlChamferPreviewIntent,
    stlFilletEdgesRef, handleStlSharpFilletPreviewIntent, handleStlHolePreviewIntent, stlShellFacesRef,
    handleStlShellPreviewIntent, stlDraftFacesRef, handleStlDraftPreviewIntent, stlFaceMarks, stlFaceMarksKey,
    selectedStlFeatureFor, pickStlBodyAt, handleStlBodyHover, handleBooleanStlTargetPick,
    handleBooleanStlTargetHover, stlBooleanSeed, handleStlBodyClick, stlSurfaceAt, stlEdgeAt, stlEdgeChainAt,
    stlEdgeOverlayRef, stlEdgeHoverRef, paintStlEdges, stlChamferArmed, stlSessionKind, stlToolsClose,
    axisFaceLookupFor, pickAxisFromFace, handleSketchPlanePickHover, handleSketchPlanePickClick,
  }
}
