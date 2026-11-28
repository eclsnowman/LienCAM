// WO-3300 (UI M2 W2-7a): Draft apply and sketch session bindings.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { formatParamDiag, type Command, type CommandHistoryCheckpoint } from '../../../../doc'
import { Sketcher, sketcherTools } from '../../../../lib/sketch/sketcher'
import type { Sketch3dNodePayload, PlaneFrame } from '../../../../sketch3d'
import { useCamStore } from '../../../../store'
import { GeometryCache, DISPLAY_TESS_QUALITY, attachHighlightAttributes, syncBodyEdgeOverlayGeometry, disposeBodyPresentation } from '../../../../viewport3d'
import type { PreparedCachedBody } from '../../../../viewport3d/GeometryCache'
import { inheritBodyAppearanceAtPublication } from '../../appearance'
import { featureLabel, bodyFeatureIds, liveBodyFeatureIds } from '../../bodyLineage'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import type { DraftPreviewIntent } from '../../dialogs/DraftDialog'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import { capturePristineGeometry } from '../../visibility'
import { BASE_PLANE_FRAMES } from '../../workbench/basePlanes'
import { migrateStoredFaceIds } from '../../workbench/faceIdMigration'
import { resolveProjectGeometry } from '../../workbench/projectGeometry'
import { sketchSessionStore } from '../../workbench/sketchSessionStore'
import type { DraftPreviewCandidate } from '../previewTypes'
import type { WorkbenchScope15, WorkbenchLate } from '../scope'
import { type MeshPair, type PackageSketchEntrySnapshot, DEFAULT_SKETCH_SIZE_HINT_MM } from '../workbenchBasics'
import { nextFaceSketchId } from '../workbenchDiagnostics'
import type { GcsWrapper } from '@salusoft89/planegcs'
import { useCallback, useRef } from 'react'
import * as THREE from 'three'

export function useDraftApply(scope: Pick<WorkbenchScope15, 'appearanceStoreRef' | 'bodyHandlesRef' | 'cacheRef' | 'cancelDraftPreviewSession' | 'canvasRef' | 'clientRef' | 'createBodyMeshPair' | 'dag' | 'disposeDraftPreviewGhost' | 'draftPreviewIntentRef' | 'draftPreviewPageGenerationRef' | 'draftPreviewSessionRef' | 'draftPreviewSourceBodyIdRef' | 'draftPreviewState' | 'evictStaleBodyMesh' | 'followLinkedProjections' | 'fullResync' | 'gridSpacingRef' | 'handleDraftPreviewIntent' | 'history' | 'map' | 'meshesRef' | 'notify' | 'paramTable' | 'pickEngineRef' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'refreshBodiesList' | 'renderedPickBodies' | 'reresolveCamModelRefs' | 'restoreDraftPreviewPresentation' | 'runtimeRef' | 'scheduler' | 'setDagVersion' | 'setDraftPreviewState' | 'setFeatureVisible' | 'setSelectedId' | 'solverAvailabilityRef' | 'syncCamModelBodies' | 'themeColorsRef' | 'touchedFutureRef' | 'touchedPastRef' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>, late: WorkbenchLate) {
  const {
    appearanceStoreRef, bodyHandlesRef, cacheRef, cancelDraftPreviewSession, canvasRef, clientRef,
    createBodyMeshPair, dag, disposeDraftPreviewGhost, draftPreviewIntentRef, draftPreviewPageGenerationRef,
    draftPreviewSessionRef, draftPreviewSourceBodyIdRef, draftPreviewState, evictStaleBodyMesh,
    followLinkedProjections, fullResync, gridSpacingRef, handleDraftPreviewIntent, history, map, meshesRef,
    notify, pickEngineRef, pickHighlightSelectionRef, pristineGeometryRef, refreshBodiesList,
    renderedPickBodies, reresolveCamModelRefs, restoreDraftPreviewPresentation, runtimeRef, scheduler,
    setDagVersion, setDraftPreviewState, setFeatureVisible, setSelectedId, solverAvailabilityRef,
    paramTable, syncCamModelBodies, themeColorsRef, touchedFutureRef, touchedPastRef, visibilityStoreRef, visibleRef,
    workbenchText
  } = scope
  /**
   * UI-107 Stage 2: publish the exact Draft body already accepted by the
   * scratch preview. No executor is re-entered here. The node/history entry,
   * prepared cache entry, scene pair, body handle, scheduler result, and
   * ElementMap delta cross one serialized adoption boundary; any pre-adoption
   * failure restores the original document and presentation exactly.
   */
  const handleDraftPreviewApply = useCallback(async (intent: DraftPreviewIntent): Promise<string | undefined> => {
    const session = draftPreviewSessionRef.current
    const activeIntent = draftPreviewIntentRef.current
    const client = clientRef.current
    const runtime = runtimeRef.current
    if (session === null || activeIntent === null || client === null || runtime === null) {
      return workbenchText('SolidsWorkbenchPage.draftApplyRefusedTheAcceptedPreviewIsNoLonger')
    }
    const intentStillMatches = (): boolean => {
      const current = draftPreviewIntentRef.current
      return draftPreviewSessionRef.current === session &&
        current !== null &&
        current.featureId === intent.featureId &&
        current.payload.ownerId === intent.payload.ownerId &&
        JSON.stringify(current.payload) === JSON.stringify(intent.payload)
    }
    if (!intentStillMatches() || draftPreviewState.status !== 'ready') {
      return workbenchText('SolidsWorkbenchPage.draftApplyRefusedThePreviewDoesNotMatchThe')
    }

    const baseline = session.baseline
    const fingerprintStillMatches = (): boolean => baseline.fingerprint === JSON.stringify({
      dag: dag.serialize(),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: map.deltaHistory(),
      history: history.serialize(),
    })
    if (!fingerprintStillMatches()) {
      await cancelDraftPreviewSession()
      return workbenchText('SolidsWorkbenchPage.draftApplyRefusedTheModelChangedAfterThePreview')
    }

    let candidate: DraftPreviewCandidate
    try {
      candidate = await session.takeCandidate()
    } catch (error) {
      return workbenchText('SolidsWorkbenchPage.draftApplyRefused', { value1: String(error instanceof Error ? error.message : String(error)) })
    }

    let prepared: PreparedCachedBody | null = null
    let stagedPair: MeshPair | null = null
    let cacheTransaction: ReturnType<GeometryCache['beginPreparedAdoption']> | null = null
    let command: Command | null = null
    let commandPublished = false
    let scenePublished = false
    let candidatePublished = false
    let inheritedAppearance = false
    let uiHistoryRecorded = false
    const editing = baseline.snapshot.mode === 'edit'
    const historyCheckpoint: CommandHistoryCheckpoint = history.checkpoint()
    const priorHandle = bodyHandlesRef.current.get(candidate.featureId)
    const priorPair = meshesRef.current.get(candidate.featureId)
    const priorMeshGeometry = priorPair?.mesh.geometry
    const priorEdgeGeometry = priorPair?.edgeLines.geometry
    const priorPristine = pristineGeometryRef.current.get(candidate.featureId)
    const priorVisible = visibleRef.current.get(candidate.featureId)

    const restorePresentation = (): void => {
      draftPreviewSessionRef.current = null
      draftPreviewIntentRef.current = null
      draftPreviewSourceBodyIdRef.current = null
      draftPreviewPageGenerationRef.current += 1
      restoreDraftPreviewPresentation(baseline.snapshot.presentationSourceId)
      setDraftPreviewState({ status: 'idle' })
    }

    try {
      const buffers = await client.tessellate(candidate.body, DISPLAY_TESS_QUALITY)
      if (!fingerprintStillMatches()) {
        throw new Error(workbenchText('SolidsWorkbenchPage.theModelChangedWhilePreparingTheAcceptedPreview'))
      }
      prepared = cacheRef.current.prepare(candidate.featureId, buffers)
      attachHighlightAttributes(prepared, themeColorsRef.current.body, themeColorsRef.current.edge)
      prepared.geometry.computeBoundingBox()
      const stagedPristine = capturePristineGeometry(prepared)
      stagedPair = priorPair === undefined ? createBodyMeshPair(candidate.featureId, prepared) : null
      const stableFaceIds = [...new Set([
        ...(candidate.payload.faceFrameSourceId === undefined ? [] : [candidate.payload.faceFrameSourceId]),
        ...candidate.payload.faces,
      ])]
      command = editing
        ? new EditFeaturePayloadCommand(candidate.featureId, { ...candidate.payload }, [candidate.payload.ownerId])
        : createFeatureCommand(dag, {
            id: candidate.featureId,
            kind: 'feature',
            consumes: [candidate.payload.ownerId],
            refs: stableFaceIds.map((id) => ({ id, kind: 'single-face' as const })),
            payload: { ...candidate.payload },
          })

      await scheduler.adoptPreparedWithTransaction(
        [candidate.featureId],
        () => candidate.result,
        {
          publish: () => {
            if (!fingerprintStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theModelChangedBeforeDraftAdoption'))
            if (!intentStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theDraftSettingsChangedBeforeAdoption'))
            if (editing ? !dag.has(candidate.featureId) : dag.has(candidate.featureId)) {
              throw new Error(editing
                ? workbenchText('SolidsWorkbenchPage.featureNoLongerExists', { featureId: String(candidate.featureId) })
                : workbenchText('SolidsWorkbenchPage.featureAlreadyExists', { featureId: String(candidate.featureId) }))
            }
            if (prepared === null || command === null || (priorPair === undefined && stagedPair === null)) {
              throw new Error(workbenchText('SolidsWorkbenchPage.thePreparedDraftPresentationIsIncomplete'))
            }
            history.execute(command)
            commandPublished = true
            cacheTransaction = cacheRef.current.beginPreparedAdoption([prepared])
            bodyHandlesRef.current.set(candidate.featureId, candidate.body)
            pristineGeometryRef.current.set(candidate.featureId, stagedPristine)
            if (priorPair === undefined) {
              const nextPair = stagedPair as MeshPair
              meshesRef.current.set(candidate.featureId, nextPair)
              scenePublished = true
              runtime.addObject(nextPair.mesh)
              runtime.addObject(nextPair.edgeLines)
              runtime.registerSectionable(nextPair.mesh, nextPair.edgeLines)
            } else {
              priorPair.mesh.geometry = prepared.geometry
              syncBodyEdgeOverlayGeometry(priorPair.edgeLines, prepared.edgeGeometry)
              runtime.syncSectionGeometry(priorPair.mesh)
            }
          },
          commit: () => {
            // Every operation here is deliberately non-throwing. Scheduler
            // adoption and the ElementMap lineage are already committed.
            cacheTransaction?.commit()
            candidatePublished = true
          },
          rollback: () => {
            if (stagedPair !== null) {
              if (scenePublished) {
                runtime.removeObject(stagedPair.mesh)
                runtime.removeObject(stagedPair.edgeLines)
                runtime.unregisterSectionable(stagedPair.mesh, stagedPair.edgeLines)
              }
              disposeBodyPresentation(stagedPair, {
                disposeMeshGeometry: false,
                disposeMeshMaterial: true,
                disposeEdgeMaterial: true,
              })
              scenePublished = false
              stagedPair = null
            }
            if (priorPair === undefined) {
              meshesRef.current.delete(candidate.featureId)
            } else if (priorMeshGeometry !== undefined && priorEdgeGeometry !== undefined) {
              priorPair.mesh.geometry = priorMeshGeometry
              syncBodyEdgeOverlayGeometry(priorPair.edgeLines, priorEdgeGeometry)
              runtime.syncSectionGeometry(priorPair.mesh)
            }
            if (priorHandle === undefined) bodyHandlesRef.current.delete(candidate.featureId)
            else bodyHandlesRef.current.set(candidate.featureId, priorHandle)
            if (priorPristine === undefined) pristineGeometryRef.current.delete(candidate.featureId)
            else pristineGeometryRef.current.set(candidate.featureId, priorPristine)
            if (priorVisible === undefined) visibleRef.current.delete(candidate.featureId)
            else visibleRef.current.set(candidate.featureId, priorVisible)
            if (cacheTransaction !== null) cacheTransaction.rollback()
            else if (prepared !== null) cacheRef.current.disposePrepared(prepared)
            cacheTransaction = null
            prepared = null
            if (commandPublished && command !== null) {
              command.undo(dag)
              history.restoreCheckpoint(historyCheckpoint)
              commandPublished = false
            }
            runtime.requestRender()
          },
        },
      )

      if (editing && priorHandle !== undefined && priorHandle !== candidate.body) {
        await client.dispose(priorHandle).catch(() => undefined)
      }

      const liveNode = dag.getNode(candidate.featureId)
      if (liveNode !== undefined) {
        inheritedAppearance = inheritBodyAppearanceAtPublication(appearanceStoreRef.current, dag, liveNode) !== undefined
      }
      if (candidate.result.elementMap !== undefined) {
        migrateStoredFaceIds(candidate.result.elementMap, {
          selection: pickHighlightSelectionRef.current,
          appearance: appearanceStoreRef.current,
          visibility: visibilityStoreRef.current,
        })
      }
      if (baseline.snapshot.directDownstreamIds.length === 0) {
        setFeatureVisible(candidate.payload.ownerId, false)
        setFeatureVisible(candidate.featureId, true)
      }
      restoreDraftPreviewPresentation(baseline.snapshot.presentationSourceId)
      draftPreviewSessionRef.current = null
      draftPreviewIntentRef.current = null
      draftPreviewSourceBodyIdRef.current = null
      draftPreviewPageGenerationRef.current += 1
      setDraftPreviewState({ status: 'idle' })
      setSelectedId(candidate.featureId)
      touchedPastRef.current.push([candidate.featureId])
      touchedFutureRef.current = []
      uiHistoryRecorded = true
      refreshBodiesList()
      setDagVersion((version) => version + 1)
      runtime.requestRender()

      if (baseline.snapshot.directDownstreamIds.length > 0) {
        await fullResync(baseline.snapshot.directDownstreamIds)
      }
      if (baseline.snapshot.directDownstreamIds.length === 0) {
        try {
          await reresolveCamModelRefs([candidate.featureId])
          syncCamModelBodies([candidate.featureId])
          await followLinkedProjections()
        } catch {
          // Geometry publication succeeded. CAM synchronization is best-effort
          // here and will reconcile again on the next ordinary resync.
        }
      }
      try {
        useCamStore.getState().addConsoleEvent({ severity: 'success', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.applied3', { value1: String(featureLabel(dag, candidate.featureId)) }) })
      } catch {
        /* best-effort logging only */
      }
      return undefined
    } catch (error) {
      if (candidatePublished) {
        // The scheduler and ElementMap are already committed. Never describe
        // a later cosmetic/synchronization fault as a refused Draft or try to
        // roll back only part of an adopted document.
        restoreDraftPreviewPresentation(baseline.snapshot.presentationSourceId)
        draftPreviewSessionRef.current = null
        draftPreviewIntentRef.current = null
        draftPreviewSourceBodyIdRef.current = null
        draftPreviewPageGenerationRef.current += 1
        setDraftPreviewState({ status: 'idle' })
        if (baseline.snapshot.directDownstreamIds.length === 0) {
          setFeatureVisible(candidate.payload.ownerId, false)
          setFeatureVisible(candidate.featureId, true)
        }
        setSelectedId(candidate.featureId)
        if (!uiHistoryRecorded) {
          touchedPastRef.current.push([candidate.featureId])
          touchedFutureRef.current = []
        }
        refreshBodiesList()
        setDagVersion((version) => version + 1)
        runtime.requestRender()
        try {
          useCamStore.getState().addConsoleEvent({
            severity: 'warning',
            source: 'workbench',
            message: workbenchText('SolidsWorkbenchPage.draftAppliedAFollowUpPresentationUpdateNeedsReconciliation', { value1: String(error instanceof Error ? error.message : String(error)) }),
          })
        } catch {
          /* best-effort logging only */
        }
        return undefined
      }
      if (inheritedAppearance) appearanceStoreRef.current.clearBodyColor(candidate.featureId)
      if (stagedPair !== null) {
        if (scenePublished) {
          runtime.removeObject(stagedPair.mesh)
          runtime.removeObject(stagedPair.edgeLines)
          runtime.unregisterSectionable(stagedPair.mesh, stagedPair.edgeLines)
        }
        disposeBodyPresentation(stagedPair, {
          disposeMeshGeometry: false,
          disposeMeshMaterial: true,
          disposeEdgeMaterial: true,
        })
        stagedPair = null
      }
      if (!candidatePublished) await client.dispose(candidate.body).catch(() => undefined)
      if (prepared !== null) cacheRef.current.disposePrepared(prepared)
      if (commandPublished && command !== null) {
        // Defensive recovery for an unexpected caller-side failure outside
        // the scheduler transaction's rollback callback. A transaction that
        // already rolled back clears commandPublished, preventing a second
        // undo of the same edit command.
        try { command?.undo(dag) } catch { /* preserve the primary error */ }
        history.restoreCheckpoint(historyCheckpoint)
        commandPublished = false
      }
      const retryIntent = draftPreviewIntentRef.current ?? intent
      restorePresentation()
      // takeCandidate() intentionally makes the old session terminal. Rebuild
      // the latest intent immediately (including a newer viewport selection)
      // so a transient preparation/adoption failure leaves a visible,
      // retryable preview instead of a dead or stale card.
      handleDraftPreviewIntent(retryIntent)
      return workbenchText('SolidsWorkbenchPage.draftApplyRefusedNoChangesWereApplied', { value1: String(error instanceof Error ? error.message : String(error)) })
    }
  }, [
    cancelDraftPreviewSession,
    createBodyMeshPair,
    dag,
    disposeDraftPreviewGhost,
    draftPreviewState.status,
    evictStaleBodyMesh,
    fullResync,
    history,
    handleDraftPreviewIntent,
    map,
    refreshBodiesList,
    reresolveCamModelRefs,
    followLinkedProjections,
    scheduler,
    setFeatureVisible,
    syncCamModelBodies,
    restoreDraftPreviewPresentation,
  ])

  /** WO SKC-5: which datum a degraded selection's "Reattach" affordance
   *  should re-point -- the selected node itself if it IS a datum, or its
   *  sketch's `planeNodeId` if the selection is a plane-bound sketch3d
   *  node. undefined for anything else (no reattach affordance shown). */
  const reattachTargetDatumId = useCallback(
    (id: string | null): string | undefined => {
      if (id === null) return undefined
      // A degraded datum can read that way two DIFFERENT ways: its OWN ref
      // resolved 'lost' (node.degraded, set by FeatureDag.regenerate) -- the
      // "face genuinely gone" case -- OR its owning feature node was removed
      // from the dag entirely (scheduler.ts's firstMissingUpstream/
      // UPSTREAM_REMOVED isolation, WO DOC-4-R1.1), which the scheduler's
      // OWN status tracks but never touches node.degraded (the ref itself is
      // still technically resolvable against a stale ElementMap that was
      // never told the owning feature disappeared). Checking BOTH is what
      // makes "undo the extrude that owns my picked face" -- a completely
      // ordinary way to lose a face through this page's existing UI -- show
      // the SAME honest badge/affordance as a genuine geometric deletion.
      const isDegraded = (nodeId: string): boolean => (dag.getNode(nodeId)?.degraded ?? false) || scheduler.statusOf(nodeId) === 'degraded'
      const node = dag.getNode(id)
      if (node === undefined) return undefined
      if (node.kind === 'datum' && isDegraded(id)) return id
      // P2-15 (owner 11-22, #1860): a Hole whose face an earlier step removed is repaired the same way
      // -- Reattach, then pick the face it should sit on (useCanvasClick's hole branch).
      if (node.kind === 'feature' && node.payload.opType === 'hole' && scheduler.statusOf(id) === 'failed') {
        const diags = scheduler.diagnosticsOf(id)
        if (diags.length > 0 && diags.every((d) => d.code === 'REFERENCE_UNRESOLVED')) return id
      }
      if (node.kind === 'sketch') {
        const payload = node.payload as Partial<Sketch3dNodePayload>
        if (payload.planeNodeId !== undefined && isDegraded(payload.planeNodeId)) return payload.planeNodeId
      }
      return undefined
    },
    [dag, scheduler],
  )

  // ==== WO SKC-15C: THE MOUNT -- the ONE sketch session this page can open =======================
  //
  // Everything the user FEELS during a sketch -- the tool state machine, snapping/inference, hover
  // and preview painting, the dimension flow, camera arbitration, undo granularity, marquee select,
  // the context menu, and all eight overlays -- lives inside `src/lib/sketch/sketcher/**`. This page
  // owns four things and no more: the canvas, the camera handles, the plane frame, and the commit
  // sink. The commit sink is `workbenchSketchDocumentPort` (26 members, DAG-backed); the overlays
  // read `workbenchOverlaysPort` (23 members). Neither is built per render.
  //
  // SKC-15B mounted this for FREE SKETCH only, alongside the old inline draw machine. SKC-15C routes
  // sketch-on-face and sketch RE-ENTRY through the same `beginPackageSketch` and deletes the inline
  // machine. Three entries, one session, one draw machine.

  /** The live `Sketcher` and the scene group whose matrix IS the sketch plane. Non-null exactly
   *  while `sketchMode.kind === 'package'`. */
  const sketcherRef = useRef<Sketcher | null>(null)
  /** Exact document bytes at session entry. Reopen cancellation restores this
   * snapshot; a fresh entry instead removes its one creation command. */
  const packageSketchEntrySnapshotRef = useRef<PackageSketchEntrySnapshot | null>(null)
  const sketchFrameRef = useRef<PlaneFrame>(BASE_PLANE_FRAMES.xy)
  /** Radius (mm) the normal-to-plane framing sizes itself off. A base plane has no geometry to
   *  measure, so it keeps the 40mm default; a face sketch and a re-entry size off the real
   *  boundary/entities, exactly as the pre-severing entry paths did. */
  const sketchSizeHintRef = useRef<number>(DEFAULT_SKETCH_SIZE_HINT_MM)
  const overlayRootRef = useRef<THREE.Group | null>(null)
  /** The synchronous planegcs wrapper, booted once. Null until it resolves; every read of it in the
   *  port is guarded BY NAME (an unsolved sketch is committed as drawn, and says so). */
  const gcsWrapperRef = useRef<GcsWrapper | null>(null)
  late.gcsWrapperRef = gcsWrapperRef

  /** Next free raw sketch id for a plane-hosted sketch (shares `nextFaceSketchId`'s namespace so a
   *  face sketch and a plane sketch can never collide on `sketch3d:SKn`). */
  const nextPlaneSketchId = useCallback((): string => nextFaceSketchId(dag), [dag])

  /**
   * Publish the page's long-lived objects to the session store, ONCE. This is the same one-write-path
   * shape `camOverlaysPort.setCamOverlaySurface` uses; it is not reactive state and nothing
   * re-renders when it lands. `wrapper` is read through the getter each call, so the async boot below
   * needs no re-bind.
   */
  const bindSketchSessionDeps = useCallback((): void => {
    sketchSessionStore.bindDeps({
      dag, history, scheduler,
      getGridSpacing: () => gridSpacingRef.current,
      // WO-1485: the live CAM-wide display-units preference, read straight off the shared store
      // (`camOverlaysPort.ts`'s own pattern), so the sketch Measure follows Settings > Display units.
      // Presentation only; stored geometry stays mm.
      getDisplayUnits: () => useCamStore.getState().appSettings.displayUnits,
      get wrapper() { return gcsWrapperRef.current },
      // WO-120: and WHY it is null when it is. Same getter shape, same reason
      // (the async boot needs no re-bind) -- and this is the seam that lets
      // `solved()` / `applyWithVerdict()` stop guessing that a null wrapper is
      // always "still coming".
      get solverStatus() { return solverAvailabilityRef.current },
      notice: (message, severity) => { notify(severity, message) },
      resolveProjectSource: (context) => {
        const runtime = runtimeRef.current
        const canvas = canvasRef.current
        const picker = pickEngineRef.current
        if (runtime === null || canvas === null || picker === null) {
          return {
            ok: false,
            reason: "workbench-project-runtime-unavailable",
            message: workbenchText('SolidsWorkbenchPage.projectTheWorkbenchViewportIsNotReady'),
          }
        }
        const rect = canvas.getBoundingClientRect()
        if (
          !Number.isFinite(context.clientX)
          || !Number.isFinite(context.clientY)
          || !Number.isFinite(context.local.x)
          || !Number.isFinite(context.local.y)
          || !Number.isFinite(context.tolerance)
          || context.tolerance <= 0
          || !Number.isFinite(rect.left)
          || !Number.isFinite(rect.top)
          || !Number.isFinite(rect.width)
          || !Number.isFinite(rect.height)
          || rect.width <= 0
          || rect.height <= 0
        ) {
          return {
            ok: false,
            reason: "workbench-project-pointer-invalid",
            message: workbenchText('SolidsWorkbenchPage.projectThePointerOrViewportBoundsAreInvalid'),
          }
        }
        const ndcX = ((context.clientX - rect.left) / rect.width) * 2 - 1
        const ndcY = -(((context.clientY - rect.top) / rect.height) * 2 - 1)
        const bodyIds = bodyFeatureIds(dag)
        const liveBodyIds = new Set(liveBodyFeatureIds(dag, (id) => cacheRef.current.has(id)))
        const visibility = visibilityStoreRef.current.snapshot()
        return resolveProjectGeometry({
          frame: sketchFrameRef.current,
          cache: cacheRef.current,
          picker: {
            pick: (bodyId, pickRay, filter, thresholds) => (
              picker.pick(bodyId, pickRay, filter, thresholds, renderedPickBodies())
            ),
            pickVertex: (bodyId, pickRay, thresholds) => (
              picker.pick(bodyId, pickRay, 'vertex', thresholds)
            ),
          },
          ray: runtime.screenToRay(ndcX, ndcY),
          visibility: {
            bodyIds,
            liveBodyIds,
            treeVisible: new Map(bodyIds.map((id) => [id, visibleRef.current.get(id) ?? true])),
            hiddenBodyIds: visibility.hiddenBodyIds,
            hiddenFaceIds: visibility.hiddenFaceIds,
            isolate: visibility.isolate,
          },
          thresholds: {
            edge: context.tolerance, vertex: context.tolerance,
            edgeProjection: (runtime.camera as THREE.OrthographicCamera).isOrthographicCamera ? 'orthographic' : 'perspective',
          },
          expectedSource: context.expectedSource,
          // WO-1865: while a Pierce waits for its edge, only model edges are picked (an edge seen
          // end-on included).
          pierce: sketcherTools.piercePending() !== null,
        })
      },
      onDocumentChanged: (nodeId) => {
        // ONE owner of the regen call. The port never touches the scheduler itself.
        scheduler.markDirty(nodeId)
        // WO SKC-17 (BK-123(2)): pass the session's view state (glyph visibility + selection) so the
        // package's layer keeps rendering the CURRENT glyph-toggle/selection state on every document
        // write, not just the sketch's own geometry. See sketchSessionStore.getViewState()'s comment.
        sketcherRef.current?.updateSketch(sketchSessionStore.getState().sketch, sketchSessionStore.getViewState())
        runtimeRef.current?.requestRender()
      },
      // WO SKC-15C-R1 (B2): a package undo step just entered `history`. Record it in the SAME parallel
      // touched-id stack every dialog/suppress/reorder command uses (handleToggleSuppress et al.), and
      // clear the redo tail -- a fresh edit invalidates any redoable future, exactly as those paths do.
      // This is what keeps `history` and `touchedPastRef` in lockstep so one Undo resyncs the live doc.
      onHistoryStep: (nodeId) => {
        touchedPastRef.current.push([nodeId])
        touchedFutureRef.current = []
      },
      defineParameter: (name, source) => {
        if (paramTable.has(name)) return workbenchText('sketchParameters.nameTaken', { name })
        const prepared = paramTable.prepareExpression(name, source)
        if (!prepared.ok) return formatParamDiag(prepared.diag) ?? ''
        history.execute(prepared.command)
        touchedPastRef.current.push(prepared.touched)
        touchedFutureRef.current = []
        scheduler.markDirty(prepared.nodeId)
        void scheduler.run(paramTable.executor)
        return null
      },
    })
  }, [dag, history, paramTable, scheduler])
  return {
    handleDraftPreviewApply, reattachTargetDatumId, sketcherRef, packageSketchEntrySnapshotRef, sketchFrameRef,
    sketchSizeHintRef, overlayRootRef, gcsWrapperRef, nextPlaneSketchId, bindSketchSessionDeps,
  }
}
