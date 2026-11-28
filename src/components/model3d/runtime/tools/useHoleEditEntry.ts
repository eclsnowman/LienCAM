// WO-3300 (UI M2 W2-7a): Hole preview, edit entry and mesh-body create tools.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { FeatureDag, applyFeatureDelta, RegenScheduler, isGenesisNodeId } from '../../../../doc'
import { RecordingElementMap } from '../../../../doc/documentHolder'
import type { BodyHandle, OpResult } from '../../../../geom/geom-service'
import { MOVE_FLAT_FACE_KIND, MOVE_HOLE_KIND, describeMeshEdit } from '../../../../mesh/edit'
import { isReferenceImagePayload } from '../../../../referenceImage/referenceImage'
import { parseBodyTransformPayload } from '../../../../doc/features/bodyTransform'
import { isOffsetPlaneDatumPayload, isParentPlaneDefinition, isAxisDatumPayload, isPointDatumPayload } from '../../../../sketch3d'
import type { ChamferFeaturePayload } from '../../dialogs/ChamferDialog'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import type { DraftFeaturePayload } from '../../dialogs/DraftDialog'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import type { FilletFeaturePayload } from '../../dialogs/FilletDialog'
import type { HolePreviewIntent, HoleFeaturePayload } from '../../dialogs/HoleDialog'
import type { ShellFeaturePayload } from '../../dialogs/ShellDialog'
import { FeaturePreviewSession } from '../../featurePreviewSession'
import type { FeatureTreeEditEntry } from '../../tree'
import { stlEditRowId } from '../../tree/StlEditTree'
import { stlFilletPickLine, stlFacetNormal } from '../../workbench/stlFeatureEdits'
import { type HolePreviewBaseline, type HolePreviewCandidate, stripDerivedRegenState, type ReplayWorld, HOLE_SEED_HIGHLIGHT_SPAN, stlPickedEdges } from '../previewTypes'
import type { WorkbenchScope29, WorkbenchLate } from '../scope'
import { PROFILE_PICK_SELECTED_COLOR } from '../sketchOutlinePaint'
import { regenDiagnosticsReason } from '../workbenchDiagnostics'
import { useCallback, useEffect } from 'react'
import * as THREE from 'three'

export function useHoleEditEntry(scope: Pick<WorkbenchScope29, 'setPickVertexHover' | 'beginChamferEditPick' | 'beginFilletEditPick' | 'beginReferenceCalibration' | 'beginShellEditPick' | 'bodyHandlesRef' | 'bumpUi4Repaint' | 'cancelChamferPreviewSession' | 'cancelFilletPreviewSession' | 'cancelHolePreviewSession' | 'chamferAdoptionPendingRef' | 'chamferPreviewSelectionRestoreRef' | 'clientRef' | 'dag' | 'dialog' | 'finishChamferInteraction' | 'finishFilletInteraction' | 'finishResizeHoleInteraction' | 'handleEditDefeature' | 'handleEditPushPull' | 'handleEditResizeHole' | 'handleEditSketch' | 'history' | 'holeEditSelectionRestoreRef' | 'holePreviewIntentRef' | 'holePreviewPageGenerationRef' | 'holePreviewPendingRef' | 'holePreviewSeed' | 'holePreviewSessionRef' | 'holePreviewSourceIdRef' | 'holeSeedHighlightRef' | 'makeReplayExecutor' | 'map' | 'modelStlMeshEdits' | 'notify' | 'openForm' | 'openRelief' | 'paintHolePreviewGuarded' | 'paintStlEdges' | 'pickHighlightSelectionRef' | 'pickStlBodyAt' | 'recomputeSketchProfileInDag' | 'renderedPreviewSourceId' | 'resizeHoleAdoptionPendingRef' | 'resizeHolePickMode' | 'restoreHolePreviewPresentation' | 'runAfterResizeHoleToolSwitch' | 'runtimeRef' | 'runtimeState' | 'setDefeatureSourcePresentationVisible' | 'setDialog' | 'setDialogState' | 'setDressUpPickMode' | 'setHolePreviewSeed' | 'setHolePreviewState' | 'setPushPullMode' | 'shellAdoptionPendingRef' | 'shellPreviewSelectionRestoreRef' | 'stlBody' | 'stlBodyRef' | 'stlEdgeAt' | 'stlEdgeChainAt' | 'stlEdgeHoverRef' | 'stlSurfaceAt' | 'stlTools' | 'syncHolePreviewFaceOverlay' | 'toggleReferenceScaleLock' | 'workbenchText'>, late: WorkbenchLate) {
  const { setPickVertexHover } = scope
  const {
    beginChamferEditPick, beginFilletEditPick, beginReferenceCalibration, beginShellEditPick, bodyHandlesRef,
    bumpUi4Repaint, cancelChamferPreviewSession, cancelFilletPreviewSession, cancelHolePreviewSession,
    chamferAdoptionPendingRef, chamferPreviewSelectionRestoreRef, clientRef, dag, dialog,
    finishChamferInteraction, finishFilletInteraction, finishResizeHoleInteraction, handleEditDefeature,
    handleEditPushPull, handleEditResizeHole, handleEditSketch, history, holeEditSelectionRestoreRef,
    holePreviewIntentRef, holePreviewPageGenerationRef, holePreviewPendingRef, holePreviewSeed,
    holePreviewSessionRef, holePreviewSourceIdRef, holeSeedHighlightRef, makeReplayExecutor, map,
    modelStlMeshEdits, notify, openForm, openRelief, paintHolePreviewGuarded, paintStlEdges,
    pickHighlightSelectionRef, pickStlBodyAt, recomputeSketchProfileInDag, renderedPreviewSourceId,
    resizeHoleAdoptionPendingRef, resizeHolePickMode, restoreHolePreviewPresentation,
    runAfterResizeHoleToolSwitch, runtimeRef, runtimeState, setDefeatureSourcePresentationVisible, setDialog,
    setDialogState, setDressUpPickMode, setHolePreviewSeed, setHolePreviewState, setPushPullMode,
    shellAdoptionPendingRef, shellPreviewSelectionRestoreRef, stlBody, stlBodyRef, stlEdgeAt, stlEdgeChainAt,
    stlEdgeHoverRef, stlSurfaceAt, stlTools, syncHolePreviewFaceOverlay, toggleReferenceScaleLock,
    workbenchText
  } = scope
  const createHolePreviewSession = useCallback((firstIntent: HolePreviewIntent): FeaturePreviewSession<
    HolePreviewBaseline,
    HolePreviewIntent,
    BodyHandle,
    HolePreviewCandidate
  > | null => {
    if (dialog.kind !== 'hole') return null
    const client = clientRef.current
    if (client === null) return null
    const mode = dialog.mode
    const ownerId = firstIntent.payload.ownerId
    const sourceHandle = bodyHandlesRef.current.get(ownerId)
    if (sourceHandle === undefined) return null
    const stableSourceHandle = sourceHandle
    if (mode === 'edit') {
      const node = dag.getNode(firstIntent.featureId)
      if (node === undefined || node.payload.opType !== 'hole' || node.payload.ownerId !== ownerId) return null
    }
    const recordedDeltas = map.deltaHistory()
    const excludedIds = mode === 'edit'
      ? new Set([firstIntent.featureId, ...dag.transitiveConsumersOf(firstIntent.featureId)])
      : new Set<string>()
    const preFeatureDeltas = recordedDeltas.filter((entry) => !excludedIds.has(entry.featureId))
    const ownerDelta = [...recordedDeltas].reverse().find((entry) => entry.featureId === ownerId) ?? {
      featureId: ownerId,
      modified: {},
      generated: [],
      deleted: [],
    }
    const presentationSourceId = mode === 'edit'
      ? renderedPreviewSourceId(firstIntent.featureId, firstIntent.featureId)
      : ownerId
    const baseline: HolePreviewBaseline = {
      mode,
      dag: dag.serialize(),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: structuredClone(preFeatureDeltas),
      ownerId,
      featureId: firstIntent.featureId,
      presentationSourceId,
    }
    // Authored-state fingerprint: derived regen state is stripped (see
    // stripDerivedRegenState) so regen's async derived writes cannot falsely
    // refuse this session (WO-035's lesson).
    const strippedBaselineDag = stripDerivedRegenState(baseline.dag)
    const fingerprint = JSON.stringify({
      dag: strippedBaselineDag,
      featureOrder: baseline.featureOrder,
      rollbackMarker: baseline.rollbackMarker,
      elementMapDeltas: recordedDeltas,
      history: history.serialize(),
    })
    const pageGeneration = ++holePreviewPageGenerationRef.current
    holePreviewSourceIdRef.current = presentationSourceId

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      // Hole mutates its owner in place, so the scratch world is seeded with
      // the RESTORED owner body carrying the live owner's element-map
      // identity (shell's materializePreFeature shape).
      materializePreFeature: async (captured) => {
        if (
          stripDerivedRegenState(dag.serialize()) !== strippedBaselineDag ||
          bodyHandlesRef.current.get(captured.snapshot.ownerId) !== stableSourceHandle
        ) throw new Error(workbenchText('SolidsWorkbenchPage.holePreviewRefusedTheSourceModelChanged'))
        return client.restoreBody(await client.serializeBody(stableSourceHandle), ownerDelta)
      },
      evaluate: async ({ snapshot, intent, preFeature }) => {
        if (intent.featureId !== snapshot.featureId || intent.payload.ownerId !== snapshot.ownerId) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.holePreviewRefusedFeatureOrSourceIdentityChanged') }
        }
        const candidateDag = FeatureDag.restore(snapshot.dag)
        candidateDag.restoreRollbackState({ featureOrder: snapshot.featureOrder, marker: snapshot.rollbackMarker })
        // Payload mirrors what the dialog's Apply will execute byte-for-byte
        // (the intent IS that payload), so the ghost is exactly the committed
        // result.
        if (snapshot.mode === 'edit') {
          const node = candidateDag.getNode(snapshot.featureId)
          if (node === undefined) {
            return { ok: false, reason: workbenchText('SolidsWorkbenchPage.holePreviewRefusedTheFeatureNoLongerExists') }
          }
          new EditFeaturePayloadCommand(snapshot.featureId, { ...intent.payload }, node.consumes).do(candidateDag)
          candidateDag.setRollbackMarker({ kind: 'after', nodeId: snapshot.featureId })
        } else {
          createFeatureCommand(candidateDag, {
            id: snapshot.featureId,
            kind: 'feature',
            consumes: [snapshot.ownerId],
            payload: { ...intent.payload },
          }).do(candidateDag)
        }

        const candidateMap = new RecordingElementMap()
        for (const delta of snapshot.elementMapDeltas) applyFeatureDelta(candidateMap, delta)
        const candidateScheduler = new RegenScheduler(candidateDag, candidateMap)
        const candidateHandles = new Map<string, BodyHandle>([[snapshot.ownerId, preFeature]])
        const owned = new Set<BodyHandle>()
        const results = new Map<string, OpResult>()
        const candidateWorld: ReplayWorld = {
          dag: candidateDag,
          map: candidateMap,
          scheduler: candidateScheduler,
          bodyHandles: candidateHandles,
          setFeatureVisible: () => undefined,
          disposePriorReplayHandle: async (id) => {
            const prior = candidateHandles.get(id)
            if (prior === undefined || prior === preFeature) return
            candidateHandles.delete(id)
            owned.delete(prior)
            await client.dispose(prior).catch(() => undefined)
          },
          disposeHandle: async (handle) => {
            if (handle === preFeature) return
            owned.delete(handle)
            await client.dispose(handle).catch(() => undefined)
          },
          ownHandle: (handle) => { if (handle !== preFeature) owned.add(handle) },
          inheritBodyAppearance: () => undefined,
          publishBody: async () => undefined,
          migrateFaceIds: () => undefined,
          recomputeSketchProfile: (id) => recomputeSketchProfileInDag(candidateDag, id, false),
        }
        const candidateExecutor = makeReplayExecutor(candidateWorld)
        candidateScheduler.markDirty(snapshot.featureId)
        const pass = await candidateScheduler.run(async (node) => {
          const result = await candidateExecutor(node)
          results.set(node.id, result)
          return result
        })
        const result = results.get(snapshot.featureId)
        if (
          pass.cancelled ||
          candidateScheduler.statusOf(snapshot.featureId) === 'failed' ||
          result?.ok !== true ||
          result.body === undefined
        ) {
          await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
          const reason = pass.cancelled
            ? workbenchText('SolidsWorkbenchPage.holePreviewWasSuperseded')
            : regenDiagnosticsReason(candidateScheduler.diagnosticsOf(snapshot.featureId))
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.holePreviewRefused', { reason: String(reason) }) }
        }
        const candidateBody = result.body
        owned.delete(candidateBody)
        await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
        return {
          ok: true,
          candidate: { featureId: snapshot.featureId, body: candidateBody, result },
        }
      },
      presentCandidate: async ({ candidate, isCurrent }) => {
        const isOwnedAndCurrent = () =>
          holePreviewPageGenerationRef.current === pageGeneration && isCurrent()
        if (!isOwnedAndCurrent()) return
        await paintHolePreviewGuarded(candidate.body, isOwnedAndCurrent)
        if (!isOwnedAndCurrent()) return
        setDefeatureSourcePresentationVisible(baseline.presentationSourceId, false)
        // The edit contract's saved-face highlight paints over the ghost.
        if (baseline.mode === 'edit') syncHolePreviewFaceOverlay(baseline.presentationSourceId)
      },
      disposeCandidate: (candidate) => client.dispose(candidate.body).catch(() => undefined),
      disposePreFeature: (handle) => client.dispose(handle).catch(() => undefined),
      restoreOriginal: () => {
        if (holePreviewPageGenerationRef.current === pageGeneration) {
          restoreHolePreviewPresentation(baseline.presentationSourceId)
        }
      },
    })
  }, [dag, dialog, history, makeReplayExecutor, map, paintHolePreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId, restoreHolePreviewPresentation, setDefeatureSourcePresentationVisible, syncHolePreviewFaceOverlay])

  const handleHolePreviewIntent = useCallback((intent: HolePreviewIntent | null): void => {
    setHolePreviewSeed(intent?.payload.seed ?? null)
    if (intent === null) {
      void cancelHolePreviewSession()
      return
    }
    let session = holePreviewSessionRef.current
    const prior = holePreviewIntentRef.current
    if (
      session !== null && prior !== null &&
      (prior.featureId !== intent.featureId || prior.payload.ownerId !== intent.payload.ownerId)
    ) {
      void cancelHolePreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createHolePreviewSession(intent)
      if (session === null) {
        setHolePreviewState({ status: 'refused', message: workbenchText('SolidsWorkbenchPage.holePreviewRefusedTheSourceBodyIsUnavailable') })
        return
      }
      holePreviewSessionRef.current = session
    }
    holePreviewIntentRef.current = intent
    setHolePreviewState({ status: 'pending' })
    const activeSession = session
    const settlement = activeSession.request(intent)
    holePreviewPendingRef.current = settlement
    void settlement.then((result) => {
      if (holePreviewSessionRef.current !== activeSession) return
      if (result.status === 'ready') setHolePreviewState({ status: 'ready' })
      else if (result.status === 'refused' || result.status === 'error') {
        setHolePreviewState({ status: 'refused', message: result.reason })
      }
    })
  }, [cancelHolePreviewSession, createHolePreviewSession])

  // WO-042 (WO-030's audit lesson, REQUIRED from day one): Apply publishes
  // only what the preview session already accepted -- same guard contract as
  // guardExtrudeApply/guardRevolveApply above.
  const guardHoleApply = useCallback(async (value: HolePreviewIntent): Promise<string | undefined> => {
    const session = holePreviewSessionRef.current
    const accepted = holePreviewIntentRef.current
    const pending = holePreviewPendingRef.current
    const client = clientRef.current
    if (session === null || accepted === null || pending === null || client === null) {
      return workbenchText('SolidsWorkbenchPage.holeApplyRefusedTheAcceptedPreviewIsNoLonger')
    }
    if (JSON.stringify(accepted) !== JSON.stringify(value)) {
      return workbenchText('SolidsWorkbenchPage.holeApplyRefusedThePreviewDoesNotMatchThe')
    }
    // An Apply during evaluation waits for THAT evaluation to settle rather
    // than hard-refusing; only its accepted candidate may commit.
    const settled = await pending
    if (holePreviewSessionRef.current !== session || holePreviewIntentRef.current !== accepted) {
      return workbenchText('SolidsWorkbenchPage.holeApplyRefusedThePreviewChangedWhileApplying')
    }
    if (settled.status !== 'ready') {
      const reason = settled.status === 'refused' || settled.status === 'error'
        ? settled.reason
        : workbenchText('SolidsWorkbenchPage.thePreviewIsNoLongerCurrent')
      return workbenchText('SolidsWorkbenchPage.holeApplyRefused', { reason: String(reason) })
    }
    const fingerprintNow = JSON.stringify({
      dag: stripDerivedRegenState(dag.serialize()),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: map.deltaHistory(),
      history: history.serialize(),
    })
    if (session.baseline.fingerprint !== fingerprintNow) {
      await cancelHolePreviewSession()
      return workbenchText('SolidsWorkbenchPage.holeApplyRefusedTheModelChangedAfterThePreview')
    }
    let candidate: HolePreviewCandidate
    try {
      candidate = await session.takeCandidate()
    } catch (error) {
      return workbenchText('SolidsWorkbenchPage.holeApplyRefused2', { value1: String(error instanceof Error ? error.message : String(error)) })
    }
    // Apply re-executes the ONE history command through the dialog's existing
    // path; the scratch candidate is preview-only (see guardExtrudeApply).
    void client.dispose(candidate.body).catch(() => undefined)
    holePreviewSessionRef.current = null
    holePreviewIntentRef.current = null
    holePreviewPendingRef.current = null
    holePreviewPageGenerationRef.current += 1
    const sourceId = holePreviewSourceIdRef.current
    holePreviewSourceIdRef.current = null
    restoreHolePreviewPresentation(sourceId)
    setHolePreviewState({ status: 'idle' })
    return undefined
  }, [cancelHolePreviewSession, dag, history, map, restoreHolePreviewPresentation])

  const holePreviewOpen = dialog.kind === 'hole'
  useEffect(() => {
    if (holePreviewOpen) return
    void cancelHolePreviewSession()
    setHolePreviewSeed(null)
    // Restore the pre-edit pick-highlight selection captured at edit entry.
    const snapshot = holeEditSelectionRestoreRef.current
    if (snapshot !== null) {
      holeEditSelectionRestoreRef.current = null
      pickHighlightSelectionRef.current.selectMany(snapshot.selected)
      pickHighlightSelectionRef.current.setHover(snapshot.hovered)
      bumpUi4Repaint()
    }
  }, [bumpUi4Repaint, cancelHolePreviewSession, holePreviewOpen])

  useEffect(() => () => {
    const session = holePreviewSessionRef.current
    holePreviewSessionRef.current = null
    if (session !== null) void session.cancel()
  }, [])

  // WO-042: the seed-point highlight -- a visible marker cross at the live
  // intent's seed while the Hole dialog previews (create AND edit; the UI-107
  // edit contract requires the restored saved seed, and the live seed is
  // equally informative while creating). Same imperative add/remove shape as
  // the revolve axis-reference highlight above.
  useEffect(() => {
    if (!holePreviewOpen || holePreviewSeed === null) return
    const runtime = runtimeRef.current
    if (runtime === null) return
    const s = HOLE_SEED_HIGHLIGHT_SPAN
    const { x, y, z } = holePreviewSeed
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(x - s, y, z), new THREE.Vector3(x + s, y, z),
      new THREE.Vector3(x, y - s, z), new THREE.Vector3(x, y + s, z),
      new THREE.Vector3(x, y, z - s), new THREE.Vector3(x, y, z + s),
    ])
    const material = new THREE.LineBasicMaterial({
      color: PROFILE_PICK_SELECTED_COLOR,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
    })
    const marker = new THREE.LineSegments(geometry, material)
    marker.renderOrder = 999
    marker.userData.holeSeedKey = `${x},${y},${z}`
    holeSeedHighlightRef.current = marker
    runtime.addObject(marker)
    runtime.requestRender()
    return () => {
      holeSeedHighlightRef.current = null
      runtime.removeObject(marker)
      geometry.dispose()
      material.dispose()
      runtime.requestRender()
    }
  }, [holePreviewOpen, holePreviewSeed, runtimeState])

  const editEntryFor = useCallback(
    // eslint-disable-next-line react-hooks/preserve-manual-memoization -- advisory: no React Compiler runs in this build; the manual memo is intentional
    (nodeId: string): FeatureTreeEditEntry | undefined => {
      if (chamferAdoptionPendingRef.current) {
        return { reason: workbenchText('SolidsWorkbenchPage.featureEditingIsUnavailableWhileTheAcceptedChamferIs') }
      }
      if (shellAdoptionPendingRef.current) {
        return { reason: workbenchText('SolidsWorkbenchPage.featureEditingIsUnavailableWhileTheAcceptedShellIs') }
      }
      if (resizeHoleAdoptionPendingRef.current) {
        return { reason: workbenchText('SolidsWorkbenchPage.featureEditingIsUnavailableWhileTheAcceptedResizeHole') }
      }
      const toolSwitchEntry = (onEdit: () => void): FeatureTreeEditEntry => ({
        onEdit: () => runAfterResizeHoleToolSwitch(onEdit),
      })
      const meshEdit = modelStlMeshEdits?.find((record) => stlEditRowId(record.id) === nodeId)
      if (meshEdit !== undefined) {
        return meshEdit.kind === MOVE_FLAT_FACE_KIND || meshEdit.kind === MOVE_HOLE_KIND
          ? toolSwitchEntry(() => { void stlTools.reopen(meshEdit.id) })
          : { reason: workbenchText('SolidsWorkbenchPage.meshEditUnavailable', { edit: describeMeshEdit(meshEdit) }) }
      }
      if (isGenesisNodeId(nodeId)) return undefined
      const node = dag.getNode(nodeId)
      if (node === undefined) {
        throw new Error(workbenchText('SolidsWorkbenchPage.editentryforNodeNotFoundInDagStaleOrDeleted', { nodeId: String(nodeId) }))
      }
      switch (node.kind) {
        case 'feature': {
          const opType = node.payload.opType as string | undefined
          if (opType === 'extrude') return toolSwitchEntry(() => setDialog({ kind: 'extrude', mode: 'edit', featureId: nodeId }))
          if (opType === 'revolve') return toolSwitchEntry(() => setDialog({ kind: 'revolve', mode: 'edit', featureId: nodeId }))
          if (opType === 'fillet') return toolSwitchEntry(() => {
            const payload = node.payload as unknown as FilletFeaturePayload
            const selectedEdgeIds = Array.isArray(payload.edges)
              ? payload.edges.filter((id): id is string => typeof id === 'string' && id.length > 0)
              : []
            if (beginFilletEditPick(nodeId, payload)) {
              setDialog({ kind: 'fillet', mode: 'edit', featureId: nodeId, selectedEdgeIds })
              return
            }
            setDialog({ kind: 'fillet', mode: 'edit', featureId: nodeId, selectedEdgeIds })
          })
          if (opType === 'chamfer') return toolSwitchEntry(() => {
            const payload = node.payload as unknown as ChamferFeaturePayload
            const validStoredEdges = Array.isArray(payload.edges)
              ? payload.edges.filter((id): id is string => typeof id === 'string' && id.length > 0)
              : []
            if (beginChamferEditPick(nodeId, payload)) {
              setDialog({ kind: 'chamfer', mode: 'edit', featureId: nodeId, selectedEdgeIds: validStoredEdges })
              return
            }
            chamferPreviewSelectionRestoreRef.current = {
              selected: [...pickHighlightSelectionRef.current.selection],
              hovered: pickHighlightSelectionRef.current.hovered,
            }
            pickHighlightSelectionRef.current.selectMany(validStoredEdges)
            pickHighlightSelectionRef.current.setHover(null)
            bumpUi4Repaint()
            setDialog({ kind: 'chamfer', mode: 'edit', featureId: nodeId, selectedEdgeIds: validStoredEdges })
          })
          if (opType === 'shell') return toolSwitchEntry(() => {
            const payload = node.payload as unknown as ShellFeaturePayload
            const validStoredFaces = Array.isArray(payload.removeFaces)
              ? payload.removeFaces.filter((id): id is string => typeof id === 'string' && id.length > 0)
              : []
            if (beginShellEditPick(nodeId, payload)) {
              setDialog({ kind: 'shell', mode: 'edit', featureId: nodeId, selectedFaceIds: validStoredFaces })
              return
            }
            shellPreviewSelectionRestoreRef.current = {
              selected: [...pickHighlightSelectionRef.current.selection],
              hovered: pickHighlightSelectionRef.current.hovered,
            }
            pickHighlightSelectionRef.current.selectMany(validStoredFaces)
            pickHighlightSelectionRef.current.setHover(null)
            bumpUi4Repaint()
            setDialog({ kind: 'shell', mode: 'edit', featureId: nodeId, selectedFaceIds: validStoredFaces })
          })
          if (opType === 'draft') return toolSwitchEntry(() => {
            const payload = node.payload as unknown as DraftFeaturePayload
            pickHighlightSelectionRef.current.selectMany([
              ...(payload.faceFrameSourceId === undefined ? [] : [payload.faceFrameSourceId]),
              ...payload.faces,
            ])
            pickHighlightSelectionRef.current.setHover(null)
            bumpUi4Repaint()
            setDialog({ kind: 'draft', mode: 'edit', featureId: nodeId })
          })
          if (opType === 'boolean') return toolSwitchEntry(() => setDialog({ kind: 'boolean', mode: 'edit', featureId: nodeId }))
          if (opType === 'hole') return toolSwitchEntry(() => {
            // WO-042: restore and visibly highlight the SAVED face reference
            // (the UI-107 edit contract) -- same snapshot/selectMany shape as
            // the chamfer/shell edit entries above; the selection paints onto
            // the ghost's face overlay (syncHolePreviewFaceOverlay).
            const payload = node.payload as unknown as HoleFeaturePayload
            const savedFaceId = typeof payload.faceId === 'string' && payload.faceId.length > 0 ? [payload.faceId] : []
            holeEditSelectionRestoreRef.current = {
              selected: [...pickHighlightSelectionRef.current.selection],
              hovered: pickHighlightSelectionRef.current.hovered,
            }
            pickHighlightSelectionRef.current.selectMany(savedFaceId)
            pickHighlightSelectionRef.current.setHover(null)
            bumpUi4Repaint()
            setDialog({ kind: 'hole', mode: 'edit', featureId: nodeId })
          })
          // BK-174: sweep/loft reopen the SAME creation dialog in edit mode,
          // prefilled from the stored payload -- same pattern as the seven
          // dialog-backed ops above.
          if (opType === 'sweep') return toolSwitchEntry(() => setDialog({ kind: 'sweep', mode: 'edit', featureId: nodeId }))
          if (opType === 'loft') return toolSwitchEntry(() => setDialog({ kind: 'loft', mode: 'edit', featureId: nodeId }))
          // BK-174: defeature re-recognizes the owner body (same recognition
          // step create mode runs) and reopens DefeatureDialog in edit mode
          // with the stored accept mask preselected -- see
          // handleEditDefeature's own doc comment.
          if (opType === 'defeature') return toolSwitchEntry(() => handleEditDefeature(nodeId))
          // UI-82 D1: reuse the original in-viewport drag arrow + anchored
          // value card. Push/pull has no reachable modal edit route.
          if (opType === 'pushPull') return toolSwitchEntry(() => handleEditPushPull(nodeId))
          // BK-174: resize-hole reuses the SAME in-viewport armed pick +
          // anchored value entry it was created with -- see
          // handleEditResizeHole's own doc comment.
          if (opType === 'resizeHole') return toolSwitchEntry(() => handleEditResizeHole(nodeId))
          // Form: editing reopens form mode on the feature's own cage.
          if (opType === 'form') return toolSwitchEntry(() => openForm(nodeId))
          // Relief: editing reopens relief mode with the picture and every value.
          if (opType === 'relief') return toolSwitchEntry(() => openRelief(nodeId))
          // WO-3246: a copies group, or one of its linear members, reopens the group.
          if (opType === 'bodyCopies') return toolSwitchEntry(() => setDialog({ kind: 'body-copies', mode: 'edit', featureId: nodeId }))
          if (opType === 'bodyTransform' && parseBodyTransformPayload(node.payload)?.transform.kind === 'linearMember') {
            const t = parseBodyTransformPayload(node.payload)!.transform
            if (t.kind === 'linearMember') return toolSwitchEntry(() => setDialog({ kind: 'body-copies', mode: 'edit', featureId: t.groupId }))
          }
          // WO-3244: Mirror reopens its body and plane choice.
          if (opType === 'bodyTransform') return toolSwitchEntry(() => setDialog({ kind: 'mirror', mode: 'edit', featureId: nodeId }))
          if (opType === 'featurePattern') return toolSwitchEntry(() => setDialog({ kind: 'feature-pattern', mode: 'edit', featureId: nodeId }))
          const FEATURE_OP_LABEL: Record<string, string> = {
            boolean: workbenchText('SolidsWorkbenchPage.boolean'), fillet: workbenchText('SolidsWorkbenchPage.fillet'), chamfer: workbenchText('SolidsWorkbenchPage.chamfer'), shell: workbenchText('SolidsWorkbenchPage.shell'),
            draft: workbenchText('SolidsWorkbenchPage.draft'), hole: workbenchText('SolidsWorkbenchPage.hole'), sweep: workbenchText('SolidsWorkbenchPage.sweep'), loft: workbenchText('SolidsWorkbenchPage.loft'), defeature: workbenchText('SolidsWorkbenchPage.defeature'),
            resizeHole: workbenchText('SolidsWorkbenchPage.resizeHole'),
          }
          const label = opType !== undefined ? (FEATURE_OP_LABEL[opType] ?? opType) : workbenchText('SolidsWorkbenchPage.thisFeature')
          return { reason: workbenchText('SolidsWorkbenchPage.hasNoEditDialogYetDeleteAndRecreateTo', { label: String(label) }) }
        }
        case 'sketch': {
          const isPackageSketch = typeof node.payload.sketch === 'object' && node.payload.sketch !== null
          if (isPackageSketch) return toolSwitchEntry(() => handleEditSketch(nodeId))
          // RECT-DIALOG-REMOVAL (Operator Q-69, "create a default rectangle is
          // never used so that can just go"): a non-package 'sketch' node is
          // the shape only the now-deleted SketchRectangleDialog ever minted
          // (mintRectangleSketch.ts still mints this exact shape as test
          // scaffolding for 51 unrelated fixtures -- see that helper's header).
          // Nothing in the live app can create one anymore; a node like this
          // only exists in an old in-repo test/example project. Named refusal
          // BY NAME (ADR-0003), never a silent no-op.
          return { reason: workbenchText('SolidsWorkbenchPage.thisIsALegacyRectangleSketchFromAnOld') }
        }
        // Non-genesis only (genesis 'datum' rows returned above): an
        // auto-created face-plane datum (reattach / sketch-on-face).
        case 'datum': {
          const datumPayload = node.payload
          if (isReferenceImagePayload(datumPayload)) return {
            onEdit: () => setDialog({ kind: 'reference-image', mode: 'edit', featureId: nodeId }),
            referenceImage: { scaleLocked: datumPayload.scaleLocked === true,
              onCalibrate: datumPayload.scaleLocked ? undefined : () => beginReferenceCalibration(nodeId),
              onToggleLock: () => toggleReferenceScaleLock(nodeId) },
          }
          if (isOffsetPlaneDatumPayload(datumPayload)) {
            const definition = datumPayload.definition
            // WO-2223: a plane made from picks edits its name and flip in its own palette
            if (!isParentPlaneDefinition(definition)) return { onEdit: () => setDialog({ kind: 'picked-plane', mode: 'edit', featureId: nodeId }) }
            return { onEdit: () => setDialog({ kind: 'offset-plane', mode: 'edit', featureId: nodeId, planeType: definition.kind }) }
          }
          if (isAxisDatumPayload(datumPayload)) return { onEdit: () => setDialog({ kind: 'axis', mode: 'edit', featureId: nodeId }) }
          if (isPointDatumPayload(datumPayload)) return { onEdit: () => setDialog({ kind: 'point-datum', mode: 'edit', featureId: nodeId }) }
          return { reason: workbenchText('SolidsWorkbenchPage.thisSupportDatumIsManagedByItsConsumingFeature') }
        }
        case 'parameter':
          return { reason: workbenchText('SolidsWorkbenchPage.parametersHaveNoEditDialogYetEditTheValue') }
        case 'body':
          return { reason: workbenchText('SolidsWorkbenchPage.bodiesHaveNoEditDialogYetEditTheFeature') }
        case 'import':
          return { reason: workbenchText('SolidsWorkbenchPage.importedGeometryHasNoEditDialogYetDeleteAnd') }
        case 'meshImport':
          return { reason: workbenchText('SolidsWorkbenchPage.importedMeshGeometryHasNoEditDialogYetUse') }
        default: {
          const _exhaustive: never = node.kind
          throw new Error(workbenchText('SolidsWorkbenchPage.editentryforUnhandledDagNodeKind', { value1: String(String(_exhaustive)) }))
        }
      }
    },
    [modelStlMeshEdits, stlTools.reopen, beginReferenceCalibration, toggleReferenceScaleLock, beginChamferEditPick, beginFilletEditPick, beginShellEditPick, bumpUi4Repaint, dag, handleEditPushPull, openForm, openRelief, handleEditSketch, handleEditDefeature, handleEditResizeHole, runAfterResizeHoleToolSwitch, setDialog],
  )
  late.editEntryFor = editEntryFor

  // WO UI-17 (criterion 2): the right rail's modeling sections -- every command
  // the pre-UI-17 top strip carried, same testids, same handlers/enabled state,
  // grouped in labeled sections with real lucide icons matching the sketch
  // tools' iconographic feel (Operator Q1 answer). The rail component renders them
  // with the .sketch-tool-grid/.sketch-tool-btn presentation.
  // WO UI-23-R1 (audit finding 2): nPickArmed included -- without it, the
  // Measure/Appearance toolbar buttons this drives (disabled={anyPickModeArmed}
  // below) stayed clickable while "N" was armed, letting a click set
  // activeUi4Tool while nPickArmed was still true (two conceptually "active"
  // tools; canvas dispatch always favors nPickArmed, so Measure/Appearance
  // read as selected but did nothing until N was separately cancelled).
  // WO UI-58: resize-hole term added -- without it Measure/Appearance stay
  // clickable while resize-hole is armed (real state corruption, per
  // preflight P9's anyPickModeArmed clause).
  /** WO-1936: an armed Push/Pull, Fillet or Resize Hole whose pick lands on an
   *  STL feature that tool edits takes the STL route: the kernel pick mode
   *  stands down and the tool opens on that feature. False = not an STL pick
   *  for this tool; the tool's own kernel path handles the click. */
  const startStlToolFromPick = (tool: 'push-pull' | 'fillet' | 'chamfer' | 'resize-hole', clientX: number, clientY: number): boolean => {
    const stlPick = pickStlBodyAt(clientX, clientY)
    const feature = stlTools.acceptedFeature(tool, stlPick)
    if (feature === null) return false
    // WO-2117: Hole depth armed (the pick's Depth field) opens the STL hole's
    // depth card, not its diameter card.
    const field = tool === 'resize-hole' && resizeHolePickMode.kind !== 'none' ? resizeHolePickMode.field : undefined
    if (tool === 'push-pull') {
      setPushPullMode({ kind: 'none' })
    } else if (tool === 'resize-hole') {
      finishResizeHoleInteraction()
    } else {
      if (tool === 'chamfer') {
        void cancelChamferPreviewSession()
        finishChamferInteraction()
      } else {
        void cancelFilletPreviewSession()
        finishFilletInteraction()
      }
      setDressUpPickMode({ kind: 'none' })
      setDialog({ kind: 'none' })
    }
    // WO-2762: the hit facet tells Resize Hole which step of a counterbore was picked.
    stlTools.start(field === 'move' ? 'move-hole' : tool, feature, field === 'depth' ? field : undefined, stlPick?.kind === 'feature' ? stlPick.facet : undefined)
    return true
  }
  /** WO-2120: an armed Fillet clicked on the STL where it has no rounded edge
   *  to change says what was clicked and what would edit it - never silence.
   *  False when the click was not on the STL. */
  const explainStlFilletPick = (clientX: number, clientY: number): boolean => {
    const presentation = stlBodyRef.current
    const pick = pickStlBodyAt(clientX, clientY)
    if (presentation === null || pick === null) return false
    const feature = pick.kind === 'feature' ? presentation.model.features[pick.featureIndex] ?? null : null
    notify('info', stlFilletPickLine(presentation.model.features, feature, stlBody?.name ?? presentation.model.name))
    return true
  }
  /** WO-2089: Hole placed on the STL - the click's point on its surface and
   *  that facet's outward normal seed the Hole dialog, as a face click seeds
   *  it on a kernel body. False when the click is not on the STL. A click
   *  while the dialog is open places the hole there instead. */
  const placeStlHoleAt = (clientX: number, clientY: number): boolean => {
    const hit = stlSurfaceAt(clientX, clientY)
    const presentation = stlBodyRef.current
    if (hit === null || presentation === null || stlBody === null) return false
    const round = (n: number) => Math.round(n * 1000) / 1000
    const origin = { x: round(hit.point.x), y: round(hit.point.y), z: round(hit.point.z) }
    const normal = stlFacetNormal(presentation.model.mesh, hit.facet)
    if (dialog.kind === 'stl-hole') {
      setDialogState((current) => current.kind === 'stl-hole' ? { ...current, origin, normal } : current)
    } else {
      setDressUpPickMode({ kind: 'none' })
      stlTools.close()
      setDialog({ kind: 'stl-hole', origin, normal })
    }
    notify('info', workbenchText('SolidsWorkbenchPage.holeOnAtSquareToTheFaceClicked', { name: String(stlBody.name), value2: String(origin.x.toFixed(3)), value3: String(origin.y.toFixed(3)), value4: String(origin.z.toFixed(3)) }))
    return true
  }
  /** Pick preview (owner 11-05): where a Hole click on the STL would place the hole (the same
   *  surface point placeStlHoleAt takes), shown as a snap marker before the click. */
  const hoverStlHoleAt = (clientX: number, clientY: number): void => {
    const hit = stlBodyRef.current === null || stlBody === null ? null : stlSurfaceAt(clientX, clientY)
    const round = (n: number) => Math.round(n * 1000) / 1000
    const next = hit === null ? null : { x: round(hit.point.x), y: round(hit.point.y), z: round(hit.point.z) }
    setPickVertexHover((prev) => (prev === null && next === null) || (prev !== null && next !== null && prev.x === next.x && prev.y === next.y && prev.z === next.z) ? prev : next)
  }
  /** WO-2089: an armed Chamfer whose click lands on a sharp edge of the STL
   *  opens Chamfer on that edge (the kernel pick stands down). */
  const startStlChamferAt = (clientX: number, clientY: number): boolean => {
    const edge = stlEdgeAt(clientX, clientY)
    if (edge === null || stlBody === null) return false
    finishChamferInteraction()
    setDressUpPickMode({ kind: 'none' })
    stlTools.close()
    setDialog({ kind: 'stl-chamfer', edges: [edge] })
    notify('info', workbenchText('SolidsWorkbenchPage.selectedAMmEdgeOn1Selected', { value1: String(edge.lengthMm.toFixed(2)), name: String(stlBody.name) }))
    return true
  }
  /** WO-2089: with Chamfer open on the STL, a click on a sharp edge adds it,
   *  or takes it back off. */
  const toggleStlChamferEdgeAt = (clientX: number, clientY: number): void => {
    if (dialog.kind !== 'stl-chamfer') return
    const edge = stlEdgeAt(clientX, clientY)
    if (edge === null) return
    const removing = dialog.edges.some((e) => e.id === edge.id)
    const edges = removing ? dialog.edges.filter((e) => e.id !== edge.id) : [...dialog.edges, edge]
    setDialogState((current) => current.kind === 'stl-chamfer' ? { ...current, edges } : current)
    notify('info', workbenchText('SolidsWorkbenchPage.aMmEdgeSelected', { value1: String(removing ? workbenchText('SolidsWorkbenchPage.removed') : workbenchText('SolidsWorkbenchPage.added')), value2: String(edge.lengthMm.toFixed(2)), length: String(edges.length) }))
  }
  /** WO-2089: the edge an armed or open Chamfer would pick, lit under the cursor. */
  const hoverStlChamferEdgeAt = (clientX: number, clientY: number): void => {
    const edge = stlEdgeAt(clientX, clientY)
    if ((edge?.id ?? null) === (stlEdgeHoverRef.current?.id ?? null)) return
    stlEdgeHoverRef.current = edge
    paintStlEdges(stlPickedEdges(dialog))
  }
  /** WO-3092: an armed Fillet whose click lands on a sharp edge of the STL
   *  opens Fillet on that edge - the whole run of it, a hole's rim all the way
   *  round (the kernel pick stands down). */
  const startStlFilletAt = (clientX: number, clientY: number): boolean => {
    const edge = stlEdgeChainAt(clientX, clientY)
    if (edge === null || stlBody === null) return false
    void cancelFilletPreviewSession()
    finishFilletInteraction()
    setDressUpPickMode({ kind: 'none' })
    stlTools.close()
    setDialog({ kind: 'stl-fillet', edges: [edge] })
    notify('info', workbenchText('SolidsWorkbenchPage.selectedAMmEdgeOn1Selected', { value1: String(edge.lengthMm.toFixed(2)), name: String(stlBody.name) }))
    return true
  }
  /** WO-3092: with Fillet open on the STL, a click on a sharp edge adds it, or takes it back off. */
  const toggleStlFilletEdgeAt = (clientX: number, clientY: number): void => {
    if (dialog.kind !== 'stl-fillet') return
    const edge = stlEdgeChainAt(clientX, clientY)
    if (edge === null) return
    const removing = dialog.edges.some((e) => e.id === edge.id)
    const edges = removing ? dialog.edges.filter((e) => e.id !== edge.id) : [...dialog.edges, edge]
    setDialogState((current) => current.kind === 'stl-fillet' ? { ...current, edges } : current)
    notify('info', workbenchText('SolidsWorkbenchPage.aMmEdgeSelected', { value1: String(removing ? workbenchText('SolidsWorkbenchPage.removed') : workbenchText('SolidsWorkbenchPage.added')), value2: String(edge.lengthMm.toFixed(2)), length: String(edges.length) }))
  }
  /** WO-3092: the edge run an armed or open Fillet would pick, lit under the cursor. */
  const hoverStlFilletEdgeAt = (clientX: number, clientY: number): void => {
    const edge = stlEdgeChainAt(clientX, clientY)
    if ((edge?.id ?? null) === (stlEdgeHoverRef.current?.id ?? null)) return
    stlEdgeHoverRef.current = edge
    paintStlEdges(stlPickedEdges(dialog))
  }
  const closeStlCreateTool = (): void => {
    stlTools.close()
    setDialog({ kind: 'none' })
  }
  return {
    createHolePreviewSession, handleHolePreviewIntent, guardHoleApply, holePreviewOpen, editEntryFor,
    startStlToolFromPick, explainStlFilletPick, placeStlHoleAt, hoverStlHoleAt, startStlChamferAt, toggleStlChamferEdgeAt,
    hoverStlChamferEdgeAt, startStlFilletAt, toggleStlFilletEdgeAt, hoverStlFilletEdgeAt, closeStlCreateTool,
  }
}
