import { committedDialogSetting } from '../../dialogs/committedSettings'
// WO-3300 (UI M2 W2-7a): Defeature entry and the Construct tools (planes, axis, point).
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { Command } from '../../../../doc'
import type { FeatureVerdict } from '../../../../geom/geom-service'
import { isOffsetPlaneDatumPayload, type AxisDefinitionKind, buildAxisDatumNodeInput, isAxisDatumPayload, type AxisDatumPayload, datumAxisLine, flipAxisLine, type PickedPlaneKind, type PointDefinitionKind, buildPickedPlaneDatumNodeInput, isParentPlaneDefinition, type OffsetPlaneDatumPayload, buildPointDatumNodeInput, isPointDatumPayload, type PointDatumPayload, pickedPlaneFrame } from '../../../../sketch3d'
import { featureAnchorFromMesh } from '../../../../viewport3d'
import { featureLabel, bodyFeatureIds, projectBodyLineages, liveBodyFeatureIds } from '../../bodyLineage'
import { buildAxisDatumGlyph, disposeAxisDatumGlyph } from '../../dialogs/axisDatum'
import { type AxisDialogValue, AXIS_TYPE_WORDS } from '../../dialogs/AxisDialog'
import { buildPointDatumGlyph, disposePointDatumGlyph } from '../../dialogs/constructDatum'
import { type ConstructDatumDialogValue, PICKED_PLANE_TYPE_WORDS, POINT_TYPE_WORDS } from '../../dialogs/ConstructDatumDialog'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { disposeDefeatureVerdict, DEFEATURE_CLASSES } from '../../dialogs/DefeatureDialog'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import type { ConstructionPlaneType } from '../../dialogs/OffsetPlaneDialog'
import type { PushPullFeaturePayload } from '../../dialogs/PushPullEditDialog'
import { NODE_ID_BY_BASE_PLANE, BASE_PLANE_LABELS, BASE_PLANE_FRAMES } from '../../workbench/basePlanes'
import { buildReferencePlaneGlyph, disposeGenesisGlyph } from '../../workbench/genesisGlyphs'
import type { DefeaturePreviewBaseline, PushPullGesture, OffsetPlaneSource } from '../previewTypes'
import type { WorkbenchScope26 } from '../scope'
import { isFinitePlaneFrame } from '../workbenchBasics'
import { invalidDefeatureVerdictReason, directConsumersOf, formatPushPullDraftNumber, nextReferencePlaneId, CONSTRUCTION_PLANE_WORD, nextAxisDatumId, regenDiagnosticsReason, nextPointDatumId, pointMeetingPlane, planeParallelThroughPoint } from '../workbenchDiagnostics'
import { useCallback, useEffect } from 'react'
import * as THREE from 'three'
import { buildPickSnapMarker, disposePickSnapMarker } from '../pickPreview'

export function useConstructDatums(scope: Pick<WorkbenchScope26, 'addConsoleEvent' | 'bodyHandlesRef' | 'cacheRef' | 'clientRef' | 'currentLiveBodyIds' | 'dag' | 'dagVersion' | 'defeatureHoverAnnouncedRef' | 'defeatureRecognizeBodyIdRef' | 'defeatureSelectedKeysRef' | 'defeatureVerdictsRef' | 'dialog' | 'fullResync' | 'history' | 'hoveredTreeId' | 'map' | 'materializeDefeaturePreFeature' | 'notify' | 'offsetPlaneFaceProbeGenerationRef' | 'offsetPlaneFaceSourceSequenceRef' | 'pickAxisFromFace' | 'pickVertexHover' | 'pristineGeometryRef' | 'probeOffsetPlaneFaceSource' | 'pushPullActiveGestureRef' | 'pushPullGestureSeqRef' | 'resolveWorkbenchFaceHitAt' | 'runAfterResizeHoleToolSwitch' | 'runtimeState' | 'scheduler' | 'selectedFacePickRef' | 'selectedId' | 'setDefeatureHoverKey' | 'setDefeaturePreviewFeedback' | 'setDefeatureSelectedKeys' | 'setDialog' | 'setDialogState' | 'setPushPullDraftText' | 'setPushPullMode' | 'setPushPullRefusal' | 'setSelectedId' | 'touchedFutureRef' | 'touchedPastRef' | 'workbenchText'>) {
  const {
    addConsoleEvent, bodyHandlesRef, cacheRef, clientRef, currentLiveBodyIds, dag, dagVersion,
    defeatureHoverAnnouncedRef, defeatureRecognizeBodyIdRef, defeatureSelectedKeysRef, defeatureVerdictsRef,
    dialog, fullResync, history, hoveredTreeId, map, materializeDefeaturePreFeature, notify,
    offsetPlaneFaceProbeGenerationRef, offsetPlaneFaceSourceSequenceRef, pickAxisFromFace, pickVertexHover, pristineGeometryRef,
    probeOffsetPlaneFaceSource, pushPullActiveGestureRef, pushPullGestureSeqRef, resolveWorkbenchFaceHitAt,
    runAfterResizeHoleToolSwitch, runtimeState, scheduler, selectedFacePickRef, selectedId,
    setDefeatureHoverKey, setDefeaturePreviewFeedback, setDefeatureSelectedKeys, setDialog, setDialogState,
    setPushPullDraftText, setPushPullMode, setPushPullRefusal, setSelectedId, touchedFutureRef, touchedPastRef,
    workbenchText
  } = scope
  const defeatureOwnerId = selectedId !== null && currentLiveBodyIds.includes(selectedId)
    ? selectedId
    : (currentLiveBodyIds.length === 1 ? currentLiveBodyIds[0] : undefined)
  const defeatureDisabledReason = currentLiveBodyIds.length === 0
    ? workbenchText('SolidsWorkbenchPage.defeatureCreateOrImportALiveBodyFirst')
    : (defeatureOwnerId === undefined ? workbenchText('SolidsWorkbenchPage.defeatureSelectOneLiveBodyFirst') : undefined)

  const handleDefeatureClick = useCallback((): void => {
    if (defeatureOwnerId === undefined) {
      addConsoleEvent({ severity: 'error', source: 'workbench', message: defeatureDisabledReason ?? workbenchText('SolidsWorkbenchPage.defeatureRefusedNoLiveBodyIsAvailable') })
      return
    }
    runAfterResizeHoleToolSwitch(() => {
    void (async () => {
      const client = clientRef.current
      const body = bodyHandlesRef.current.get(defeatureOwnerId)
      if (client === null || body === undefined) {
        addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureRefusedTheSelectedBodyHasNoLiveKernel') })
        return
      }
      addConsoleEvent({ severity: 'info', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.recognizingRemovableFaceGroupsOn', { value1: String(featureLabel(dag, defeatureOwnerId)) }) })
      try {
        const recognized = await client.recognizeFeatures(body)
        if (window.__solidsWorkbenchHooks === undefined) return
        if (bodyHandlesRef.current.get(defeatureOwnerId) !== body || dag.getNode(defeatureOwnerId) === undefined) {
          addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureRefusedTheSelectedBodyChangedWhileRecognitionWas') })
          return
        }
        const verdicts = recognized.map(disposeDefeatureVerdict)
        const duplicate = verdicts.find((verdict, index) => verdicts.findIndex((candidate) => candidate.featureKey === verdict.featureKey) !== index)
        const invalidReason = duplicate !== undefined
          ? workbenchText('SolidsWorkbenchPage.duplicateFeatureKey', { featureKey: String(duplicate.featureKey) })
          : verdicts.map(invalidDefeatureVerdictReason).find((reason) => reason !== undefined)
        if (invalidReason !== undefined) {
          addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureRecognitionRefused', { invalidReason: String(invalidReason) }) })
          return
        }
        addConsoleEvent({
          severity: 'info',
          source: 'workbench',
          message: workbenchText('SolidsWorkbenchPage.recognizedFeatureSDefeatureAcceptsAcross', { length: String(verdicts.length), value2: String(verdicts.filter((verdict) => verdict.removable).length), value3: String(DEFEATURE_CLASSES.join(', ')) }),
        })
        // Direct workflow: creation starts with an empty accept mask. The
        // user's first action is a face pick in the viewport; the recognized
        // list remains a secondary summary/fallback.
        const selected = new Set<string>()
        // Write the ref mirrors SYNCHRONOUSLY here, not only via the
        // [defeatureSelectedKeys]/[dialog] useEffects below -- those only run on
        // the NEXT passive-effect pass. A checkbox/face-click that lands before
        // that pass (a genuine race under load, reproduced by running the full
        // model3d sweep -- not a test-only artifact) reads the refs still
        // holding their PRE-dialog values ([] / new Set()), so the very first
        // toggle silently drops every other selected feature instead of just
        // excluding the clicked one.
        defeatureSelectedKeysRef.current = selected
        defeatureVerdictsRef.current = verdicts
        defeatureRecognizeBodyIdRef.current = defeatureOwnerId
        setDefeatureSelectedKeys(selected)
        setDefeaturePreviewFeedback({ kind: 'idle', message: workbenchText('SolidsWorkbenchPage.selectAFaceToPreviewItsHealedRemoval') })
        setDefeatureHoverKey(null)
        defeatureHoverAnnouncedRef.current = null
        setDialog({ kind: 'defeature', mode: 'create', ownerId: defeatureOwnerId, recognizeBodyId: defeatureOwnerId, verdicts })
        addConsoleEvent({ severity: 'info', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.pickFacesToDeleteOnClickingAnyFaceIn', { value1: String(featureLabel(dag, defeatureOwnerId)) }) })
      } catch (err) {
        if (window.__solidsWorkbenchHooks === undefined) return
        addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureRecognitionFailed', { value1: String(err instanceof Error ? err.message : String(err)) }) })
      }
    })()
    })
  }, [addConsoleEvent, dag, defeatureDisabledReason, defeatureOwnerId, runAfterResizeHoleToolSwitch])

  /** Edit reconstructs the body immediately before the stored Defeature node,
   * then recognizes against that scratch body. The original removed features
   * are therefore visible and preselected while the live authored DAG remains
   * untouched; accepted edits publish through the preview adoption boundary. */
  const handleEditDefeature = useCallback((nodeId: string): void => {
    void (async () => {
      const node = dag.getNode(nodeId)
      if (node === undefined || node.kind !== 'feature' || node.payload.opType !== 'defeature') {
        addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureEditRefusedIsNotALiveDefeatureFeature', { nodeId: String(nodeId) }) })
        return
      }
      const ownerId = node.payload.ownerId as string | undefined
      const storedFeatureKeys = (node.payload.featureKeys as string[] | undefined) ?? []
      if (ownerId === undefined) {
        addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureEditRefusedHasNoStoredOwnerBody', { nodeId: String(nodeId) }) })
        return
      }
      let recognizeTargetId: string
      try {
        const bodyIds = bodyFeatureIds(dag)
        const editedProjection = projectBodyLineages(dag, bodyIds, [nodeId])
        if (editedProjection.length !== 1) {
          addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureEditRefusedDoesNotResolveToExactlyOne', { nodeId: String(nodeId) }) })
          return
        }
        const liveProjections = projectBodyLineages(
          dag,
          bodyIds,
          liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
            .filter((id) => scheduler.statusOf(id) !== 'failed'),
        )
        const presentationTargets = liveProjections.filter(
          (projection) => projection.lineageId === editedProjection[0].lineageId,
        )
        if (presentationTargets.length !== 1) {
          addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureEditRefusedDoesNotHaveExactlyOneLive', { nodeId: String(nodeId) }) })
          return
        }
        recognizeTargetId = presentationTargets[0].bodyId
      } catch (err) {
        addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureEditRefusedLiveBodyLineageCouldNotBe', { nodeId: String(nodeId), value2: String(err instanceof Error ? err.message : String(err)) }) })
        return
      }
      const client = clientRef.current
      const body = bodyHandlesRef.current.get(recognizeTargetId)
      if (client === null || body === undefined) {
        addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureEditRefusedHasNoLiveKernelHandle', { value1: String(featureLabel(dag, nodeId)) }) })
        return
      }
      addConsoleEvent({ severity: 'info', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.recognizingRemovableFaceGroupsOn', { value1: String(featureLabel(dag, nodeId)) }) })
      const recordedDeltas = map.deltaHistory()
      const recognitionBaseline: DefeaturePreviewBaseline = {
        mode: 'edit',
        dag: dag.serialize(),
        featureOrder: dag.featureOrder(),
        rollbackMarker: dag.getRollbackMarker(),
        elementMapDeltas: structuredClone(recordedDeltas),
        ownerId,
        featureId: nodeId,
        presentationSourceId: recognizeTargetId,
        directDownstreamIds: directConsumersOf(dag, nodeId),
      }
      const recognitionFingerprint = JSON.stringify({
        dag: recognitionBaseline.dag,
        featureOrder: recognitionBaseline.featureOrder,
        rollbackMarker: recognitionBaseline.rollbackMarker,
        elementMapDeltas: recordedDeltas,
        history: history.serialize(),
      })
      try {
        const preFeature = await materializeDefeaturePreFeature(recognitionBaseline)
        let recognized: FeatureVerdict[]
        try {
          recognized = await client.recognizeFeatures(preFeature.body)
        } finally {
          await client.dispose(preFeature.body).catch(() => undefined)
        }
        if (window.__solidsWorkbenchHooks === undefined) return
        const currentFingerprint = JSON.stringify({
          dag: dag.serialize(),
          featureOrder: dag.featureOrder(),
          rollbackMarker: dag.getRollbackMarker(),
          elementMapDeltas: map.deltaHistory(),
          history: history.serialize(),
        })
        if (
          bodyHandlesRef.current.get(recognizeTargetId) !== body ||
          dag.getNode(nodeId) === undefined ||
          currentFingerprint !== recognitionFingerprint
        ) {
          addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureEditRefusedTheModelChangedWhileThePre') })
          return
        }
        const verdicts = recognized.map(disposeDefeatureVerdict)
        const duplicate = verdicts.find((verdict, index) => verdicts.findIndex((candidate) => candidate.featureKey === verdict.featureKey) !== index)
        const invalidReason = duplicate !== undefined
          ? workbenchText('SolidsWorkbenchPage.duplicateFeatureKey', { featureKey: String(duplicate.featureKey) })
          : verdicts.map(invalidDefeatureVerdictReason).find((reason) => reason !== undefined)
        if (invalidReason !== undefined) {
          addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureRecognitionRefused', { invalidReason: String(invalidReason) }) })
          return
        }
        const removableEdit = verdicts.filter((verdict) => verdict.removable)
        const storedSet = new Set(storedFeatureKeys)
        const selected = new Set(removableEdit.filter((verdict) => storedSet.has(verdict.featureKey)).map((verdict) => verdict.featureKey))
        // Same synchronous-mirror fix as handleDefeatureClick's create path above.
        defeatureSelectedKeysRef.current = selected
        defeatureVerdictsRef.current = verdicts
        defeatureRecognizeBodyIdRef.current = recognizeTargetId
        setDefeatureSelectedKeys(selected)
        setDefeaturePreviewFeedback(selected.size === 0
          ? { kind: 'idle', message: workbenchText('SolidsWorkbenchPage.selectAFaceToPreviewItsHealedRemoval') }
          : { kind: 'building', message: workbenchText('SolidsWorkbenchPage.buildingHealedPreviewForSelectedFaceGroupS', { size: String(selected.size) }) })
        setDefeatureHoverKey(null)
        defeatureHoverAnnouncedRef.current = null
        setDialog({ kind: 'defeature', mode: 'edit', ownerId, recognizeBodyId: recognizeTargetId, verdicts, featureId: nodeId, initialFeatureKeys: storedFeatureKeys })
        addConsoleEvent({ severity: 'info', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.pickFacesToDeleteOnClickingAnyFaceIn', { value1: String(featureLabel(dag, nodeId)) }) })
      } catch (err) {
        if (window.__solidsWorkbenchHooks === undefined) return
        addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.defeatureRecognitionFailed', { value1: String(err instanceof Error ? err.message : String(err)) }) })
      }
    })()
  }, [addConsoleEvent, dag, history, map, materializeDefeaturePreFeature, scheduler])

  // WO UI-18 (D3): the tree context menu's per-node "Edit..." resolver -- the
  // SAME two branches the rail's Edit... button above (selectedOpType/
  // selectedIsPackageSketch) already routes through, just evaluated for
  // WHICHEVER node the menu was opened on rather than only the current
  // selection, so the menu item works without first clicking the row.
  // WO UI-18-R1 (Finding 1, audit major): the prior version handled only
  // 'feature'/'sketch' and fell through to `undefined` (silent omission) for
  // every other DagNodeKind -- indistinguishable from a genesis row to a
  // caller. DagNodeKind is the exhaustive sketch|datum|feature|body|import|
  // parameter (src/doc/dag.ts), and FeatureTree/the rail's own Edit... button
  // above can reach ANY of them (a real ParameterTable row, a real face-plane
  // datum, a body, an import). Omission is now EARNED explicitly, by genesis
  // id ONLY (isGenesisNodeId -- Origin/base planes, all kind 'datum'), before
  // the switch even runs; every other kind returns a NAMED disabled reason,
  // never falls through. The `never` default is a compile-time exhaustiveness
  // guard (matches BottomConsole.tsx's handleEntityClick / emit.ts's
  // emitLevelPasses convention): a new DagNodeKind added without a case here
  // fails `npm run build`, not a silent runtime fall-through.
  // WO UI-18-R2 (Item 1, audit major): the R1 version still called
  // `dag.getNode(nodeId)` BEFORE `isGenesisNodeId(nodeId)`, so any missing
  // non-genesis id (the DAG re-renders can outlive a stale `selectedId`, e.g.
  // after RemoveNodeCommand -- see the deleteFeature handler above clearing
  // `selectedId` on removal, a guard that only fires when the CALLER routes
  // through it) took the SAME silent-`undefined` path the rework was meant to
  // retire. `isGenesisNodeId` is a pure string-shape check (src/doc/genesis.ts)
  // -- it needs no lookup -- so it now runs FIRST and is the only remaining
  // `undefined` return. A missing non-genesis node is not a valid state for
  // this resolver to reach silently: it throws, matching this SAME function's
  // own `never`-default convention two branches below (and the codebase's
  // wider practice of a thrown, named-message Error for a DAG invariant
  // violation -- DagCycleError/ReorderBlockedError in src/doc/dag.ts,
  // GenesisNodeError in src/doc/genesis.ts) rather than inventing a silent
  // fallback the caller could mistake for "no menu item here".
  const handleEditPushPull = useCallback((nodeId: string): void => {
    const refuse = (reason: string): void => {
      setPushPullRefusal(reason)
      addConsoleEvent({ severity: 'error', source: 'workbench', message: reason })
    }
    const node = dag.getNode(nodeId)
    if (node === undefined || node.kind !== 'feature' || node.payload.opType !== 'pushPull') {
      refuse(workbenchText('SolidsWorkbenchPage.pushPullEditRefusedIsNotALivePush', { nodeId: String(nodeId) }))
      return
    }

    const payload = node.payload as unknown as PushPullFeaturePayload
    const normal = payload.normal
    if (
      typeof payload.ownerId !== 'string' || payload.ownerId.length === 0 ||
      !Number.isFinite(payload.delta) || normal === undefined ||
      !Number.isFinite(normal.x) || !Number.isFinite(normal.y) || !Number.isFinite(normal.z) ||
      Math.hypot(normal.x, normal.y, normal.z) <= 1e-9
    ) {
      refuse(workbenchText('SolidsWorkbenchPage.pushPullEditRefusedHasAnInvalidOwnerDelta', { nodeId: String(nodeId) }))
      return
    }

    const ref = node.refs.find((candidate) => candidate.kind === 'single-face')
    if (ref === undefined) {
      refuse(workbenchText('SolidsWorkbenchPage.pushPullEditRefusedHasNoSingleFaceTarget', { nodeId: String(nodeId) }))
      return
    }
    const resolved = map.resolve(ref.id, ref.kind)
    if (resolved.status === 'lost' || resolved.boundTo.length === 0) {
      refuse(workbenchText('SolidsWorkbenchPage.pushPullEditRefusedTargetFaceIsNoLonger', { id: String(ref.id) }))
      return
    }

    const baseHandle = bodyHandlesRef.current.get(payload.ownerId)
    let previewFeatureId: string
    try {
      const bodyIds = bodyFeatureIds(dag)
      const editedProjection = projectBodyLineages(dag, bodyIds, [nodeId])
      if (editedProjection.length !== 1) {
        refuse(workbenchText('SolidsWorkbenchPage.pushPullEditRefusedDoesNotResolveToExactly', { nodeId: String(nodeId) }))
        return
      }
      const liveProjections = projectBodyLineages(
        dag,
        bodyIds,
        liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
          .filter((id) => scheduler.statusOf(id) !== 'failed'),
      )
      const presentationTargets = liveProjections.filter(
        (projection) => projection.lineageId === editedProjection[0].lineageId,
      )
      if (presentationTargets.length !== 1) {
        refuse(workbenchText('SolidsWorkbenchPage.pushPullEditRefusedDoesNotHaveExactlyOne', { nodeId: String(nodeId) }))
        return
      }
      previewFeatureId = presentationTargets[0].bodyId
    } catch (err) {
      refuse(workbenchText('SolidsWorkbenchPage.pushPullEditRefusedLiveBodyLineageCouldNot', { nodeId: String(nodeId), value2: String(err instanceof Error ? err.message : String(err)) }))
      return
    }
    const restoreHandle = bodyHandlesRef.current.get(previewFeatureId)
    const cached = cacheRef.current.get(nodeId)
    const liveFaceId = resolved.boundTo[0]
    const anchor = cached !== undefined ? featureAnchorFromMesh(cached, [liveFaceId, ref.id]) : undefined
    if (baseHandle === undefined || restoreHandle === undefined || anchor === undefined) {
      refuse(workbenchText('SolidsWorkbenchPage.pushPullEditRefusedDoesNotHaveACurrent', { nodeId: String(nodeId) }))
      return
    }
    const presentation = cacheRef.current.retain(previewFeatureId)
    if (presentation === undefined) {
      refuse(workbenchText('SolidsWorkbenchPage.pushPullEditRefusedHasNoCommittedViewportPresentation', { previewFeatureId: String(previewFeatureId) }))
      return
    }

    pushPullGestureSeqRef.current += 1
    const gesture: PushPullGesture = { id: pushPullGestureSeqRef.current }
    pushPullActiveGestureRef.current = gesture
    setDialog({ kind: 'none' })
    setPushPullRefusal(null)
    setPushPullDraftText(formatPushPullDraftNumber(payload.delta))
    setPushPullMode({
      kind: 'mounted',
      gesture,
      ownerId: payload.ownerId,
      previewFeatureId,
      faceId: liveFaceId,
      frame: { origin: anchor, normal },
      baseHandle,
      restoreHandle,
      presentation,
      pristine: pristineGeometryRef.current.get(previewFeatureId),
      editFeatureId: nodeId,
    })
  }, [addConsoleEvent, dag, map, scheduler])

  const referencePlaneSources = useCallback((): OffsetPlaneSource[] => {
    const base = (Object.keys(NODE_ID_BY_BASE_PLANE) as Array<keyof typeof NODE_ID_BY_BASE_PLANE>).map((kind) => ({
      id: NODE_ID_BY_BASE_PLANE[kind],
      label: workbenchText('SolidsWorkbenchPage.plane3', { value1: String(BASE_PLANE_LABELS[kind]) }),
      frame: BASE_PLANE_FRAMES[kind],
    }))
    const constructed = dag.nodeIds().flatMap((id): OffsetPlaneSource[] => {
      const node = dag.getNode(id)
      if (node === undefined || !isOffsetPlaneDatumPayload(node.payload) || !isFinitePlaneFrame(node.payload.lastGoodFrame)) return []
      return [{ id, label: node.payload.name, frame: node.payload.lastGoodFrame }]
    })
    return [...base, ...constructed]
  }, [dag])

  // (a rail button hands its click event in; anything but a plane kind means an offset plane)
  const openOffsetPlaneCreate = useCallback((kind?: unknown): void => {
    const planeType: ConstructionPlaneType = kind === 'midplane' || kind === 'angle' ? kind : 'offset'
    void (async () => {
      const generation = ++offsetPlaneFaceProbeGenerationRef.current
      offsetPlaneFaceSourceSequenceRef.current = 0
      const sources = referencePlaneSources()
      const selectedFace = selectedFacePickRef.current
      if (selectedFace !== null) {
        const current = resolveWorkbenchFaceHitAt(selectedFace.clientX, selectedFace.clientY)
        if (current !== null && current.ownerId === selectedFace.ownerId && current.faceId === selectedFace.faceId) {
          const rawId = nextReferencePlaneId(dag)
          offsetPlaneFaceSourceSequenceRef.current = 1
          const source = await probeOffsetPlaneFaceSource(current.ownerId, current.faceId, `${rawId}-support`)
          if (offsetPlaneFaceProbeGenerationRef.current !== generation) return
          if (source !== null) sources.unshift(source)
        }
      }
      if (offsetPlaneFaceProbeGenerationRef.current !== generation) return
      const preferred = sources.find((source) => source.id === selectedId) ?? sources[0]
      if (preferred === undefined) {
        notify('error', workbenchText('SolidsWorkbenchPage.offsetPlaneRefusedNoSupportedSourcePlaneIsAvailable'))
        return
      }
      const rawId = nextReferencePlaneId(dag)
      setDialog({
        kind: 'offset-plane', mode: 'create', sources, initialSourceId: preferred.id, initialName: `${CONSTRUCTION_PLANE_WORD[planeType]} ${rawId}`,
        planeType, pickSlot: selectedFace !== null || preferred.id === selectedId ? 'second' : 'first',
      })
    })()
  }, [dag, notify, probeOffsetPlaneFaceSource, referencePlaneSources, resolveWorkbenchFaceHitAt, selectedId, setDialog])

  const openAxisCreate = useCallback((): void => {
    const rawId = nextAxisDatumId(dag)
    const axisType = committedDialogSetting<AxisDefinitionKind>(dag, 'axis', 'axisType', 'cylinder')
    setDialog({ kind: 'axis', mode: 'create', axisType, initialName: workbenchText('SolidsWorkbenchPage.axis2', { rawId: String(rawId) }) })
    // Selection first applies only to a cylinder axis; other types require their own picks.
    if (axisType !== 'cylinder') return
    const selectedFace = selectedFacePickRef.current
    if (selectedFace === null) return
    const current = resolveWorkbenchFaceHitAt(selectedFace.clientX, selectedFace.clientY)
    if (current === null || current.ownerId !== selectedFace.ownerId || current.faceId !== selectedFace.faceId) return
    // the resolver picks among live bodies, so its owner is also the rendered body
    void pickAxisFromFace(current.ownerId, current.ownerId, current.faceId)

  }, [dag, pickAxisFromFace, resolveWorkbenchFaceHitAt, setDialog])

  const setAxisType = useCallback((axisType: AxisDefinitionKind): void => {

    setDialogState((current) => current.kind === 'axis' && current.mode === 'create' && current.axisType !== axisType
      ? { kind: 'axis', mode: 'create', axisType, initialName: current.initialName, ...(current.liveFlip === undefined ? {} : { liveFlip: current.liveFlip }) }
      : current)
  }, [])

  /** The palette's Flip box, for the viewport glyph before Apply. */
  const followAxisDialogValue = useCallback((value: AxisDialogValue): void => {
    setDialogState((current) => current.kind === 'axis' && current.liveFlip !== value.flip ? { ...current, liveFlip: value.flip } : current)
  }, [])

  const applyAxis = useCallback(async (value: AxisDialogValue): Promise<string | undefined> => {
    if (dialog.kind !== 'axis') return workbenchText('SolidsWorkbenchPage.axisIsNoLongerActive')
    let nodeId: string
    let command: Command
    if (dialog.mode === 'create') {
      const pick = dialog.pick
      if (pick === undefined) return workbenchText('SolidsWorkbenchPage.axisPickInTheViewportFirst')
      const built = buildAxisDatumNodeInput({
        id: nextAxisDatumId(dag),
        name: value.name,
        definition: { kind: pick.kind, flip: value.flip },
        faces: pick.faces,
        ownerIds: pick.ownerIds,
        seed: pick.seed,
      })
      nodeId = built.nodeId
      command = createFeatureCommand(dag, built.input)
    } else {
      nodeId = dialog.featureId
      const node = dag.getNode(nodeId)
      if (node === undefined || !isAxisDatumPayload(node.payload)) return workbenchText('SolidsWorkbenchPage.theAxisNoLongerExists')
      const payload: AxisDatumPayload = { ...node.payload, name: value.name, definition: { ...node.payload.definition, flip: value.flip } }
      command = new EditFeaturePayloadCommand(nodeId, payload)
    }
    history.execute(command)
    try {
      await fullResync([nodeId])
      const status = scheduler.statusOf(nodeId)
      if (status === 'failed' || status === 'degraded') {
        const reason = regenDiagnosticsReason(scheduler.diagnosticsOf(nodeId))
        history.undo()
        await fullResync([])
        return workbenchText('SolidsWorkbenchPage.axisReplayRefused', { reason: String(reason) })
      }
    } catch (error) {
      history.undo()
      await fullResync([]).catch(() => undefined)
      return workbenchText('SolidsWorkbenchPage.axisReplayFailed', { value1: String(error instanceof Error ? error.message : String(error)) })
    }
    touchedPastRef.current.push([nodeId])
    touchedFutureRef.current = []
    setSelectedId(nodeId)
    const made = dialog.mode === 'create' && dialog.pick !== undefined ? dialog.pick.said : AXIS_TYPE_WORDS[value.kind].toLowerCase()
    notify('success', workbenchText('SolidsWorkbenchPage.applied', { name: String(value.name), made: String(made), value3: String(value.flip ? workbenchText('SolidsWorkbenchPage.flipped') : '') }))
    return undefined
  }, [dag, dialog, fullResync, history, notify, scheduler])

  // Axis datums are document geometry, like construction planes: one glyph per live axis, rebuilt
  // from its stored line after every replay. The selected (or tree-hovered, or edited) one is
  // emphasised; while the Axis palette is open, the axis its pick would make is previewed.
  useEffect(() => {
    const runtime = runtimeState
    if (runtime === null) return
    const glyphs: THREE.Object3D[] = []
    const editingId = dialog.kind === 'axis' && dialog.mode === 'edit' ? dialog.featureId : null
    for (const id of dag.nodeIds()) {
      const node = dag.getNode(id)
      if (
        node === undefined || node.kind !== 'datum' || node.hidden === true || !isAxisDatumPayload(node.payload) ||
        dag.isEffectivelySuppressed(id) || dag.isRolledBack(id)
      ) continue
      let line = datumAxisLine(node.payload)
      if (line === undefined) continue
      if (id === editingId && dialog.kind === 'axis' && dialog.liveFlip !== undefined && dialog.liveFlip !== node.payload.definition.flip) line = flipAxisLine(line)
      glyphs.push(buildAxisDatumGlyph(id, line, id === selectedId || id === hoveredTreeId || id === editingId ? 'emphasis' : 'ambient'))
    }
    if (dialog.kind === 'axis' && dialog.mode === 'create' && dialog.pick !== undefined) {
      const seed = dialog.pick.seed
      glyphs.push(buildAxisDatumGlyph('axis-preview', dialog.liveFlip === true ? flipAxisLine(seed) : seed, 'preview'))
    }
    for (const glyph of glyphs) runtime.addObject(glyph)
    runtime.requestRender()
    return () => {
      for (const glyph of glyphs) {
        runtime.removeObject(glyph)
        disposeAxisDatumGlyph(glyph)
      }
      runtime.requestRender()
    }
  }, [runtimeState, dag, dagVersion, selectedId, hoveredTreeId, dialog])


  // ---- WO-2223: Construct, second wave -- open, Type, Apply, and the glyphs.
  // LATER-6: through a point, parallel to a plane starts parallel to World XY (the palette's Plane list)
  const parallelStart = (planeType: PickedPlaneKind) => (planeType === 'point-parallel' ? { planeId: NODE_ID_BY_BASE_PLANE.xy } : {})
  const openPickedPlaneCreate = useCallback((entryType: PickedPlaneKind): void => {
    const planeType = entryType
    setDialog({ kind: 'picked-plane', mode: 'create', planeType, initialName: `${planeType === 'tangent' ? workbenchText('SolidsWorkbenchPage.tangentPlane') : workbenchText('SolidsWorkbenchPage.plane')} ${nextReferencePlaneId(dag)}`, ...parallelStart(planeType) })
  }, [dag, setDialog])

  const setPickedPlaneType = useCallback((planeType: PickedPlaneKind): void => {
    setDialogState((current) => current.kind === 'picked-plane' && current.mode === 'create' && current.planeType !== planeType
      ? { kind: 'picked-plane', mode: 'create', planeType, initialName: current.initialName, ...parallelStart(planeType) }
      : current)
  }, [])

  /** LATER-6: the Plane palette's Plane list (through a point, parallel to it): the point picked so
   *  far makes the plane parallel to the one chosen. */
  const choosePickedPlaneParallel = useCallback((planeId: string): void => {
    if (dialog.kind !== 'picked-plane' || dialog.mode !== 'create' || planeId === '') return
    const point = dialog.points?.[0]
    const made = point === undefined ? undefined : planeParallelThroughPoint(dag, point, planeId, undefined)
    if (made !== undefined && !made.ok) notify('warning', made.message)
    setDialogState((current) => current.kind === 'picked-plane' && current.mode === 'create'
      ? { ...current, planeId, planeFace: undefined, pick: made?.ok === true ? made.pick : undefined }
      : current)
  }, [dag, dialog, notify])

  const followPickedPlaneValue = useCallback((value: ConstructDatumDialogValue): void => {
    setDialogState((current) => current.kind === 'picked-plane' && current.liveFlip !== value.flip ? { ...current, liveFlip: value.flip } : current)
  }, [])

  const openPointCreate = useCallback((): void => {
    const pointType = committedDialogSetting<PointDefinitionKind>(dag, 'point-datum', 'datumKind', 'vertex')
    setDialog({ kind: 'point-datum', mode: 'create', pointType, initialName: workbenchText('SolidsWorkbenchPage.point3', { value1: String(nextPointDatumId(dag)) }), planeId: NODE_ID_BY_BASE_PLANE.xy })
  }, [dag, setDialog])

  const setPointType = useCallback((pointType: PointDefinitionKind): void => {
    setDialogState((current) => current.kind === 'point-datum' && current.mode === 'create' && current.pointType !== pointType
      ? { kind: 'point-datum', mode: 'create', pointType, initialName: current.initialName, planeId: current.planeId === '' ? NODE_ID_BY_BASE_PLANE.xy : current.planeId }
      : current)
  }, [])

  /** The Point palette's Plane list: the edge picked so far meets the plane chosen. */
  const choosePointPlane = useCallback((planeId: string): void => {
    if (dialog.kind !== 'point-datum' || dialog.mode !== 'create' || planeId === '') return
    const made = dialog.line === undefined ? undefined : pointMeetingPlane(dag, dialog.line, planeId, undefined)
    if (made !== undefined && !made.ok) notify('warning', made.message)
    setDialogState((current) => current.kind === 'point-datum' && current.mode === 'create'
      ? { ...current, planeId, planeFace: undefined, pick: made?.ok === true ? made.pick : undefined }
      : current)
  }, [dag, dialog, notify])

  /** Run a new datum (or an edit of one) through replay; undo it when it does not come back ok. */
  const commitConstructDatum = useCallback(async (nodeId: string, command: Command, word: string): Promise<string | undefined> => {
    history.execute(command)
    try {
      await fullResync([nodeId])
      const status = scheduler.statusOf(nodeId)
      if (status === 'failed' || status === 'degraded') {
        const reason = regenDiagnosticsReason(scheduler.diagnosticsOf(nodeId))
        history.undo()
        await fullResync([])
        return workbenchText('SolidsWorkbenchPage.replayRefused', { word: String(word), reason: String(reason) })
      }
    } catch (error) {
      history.undo()
      await fullResync([]).catch(() => undefined)
      return workbenchText('SolidsWorkbenchPage.replayFailed', { word: String(word), value2: String(error instanceof Error ? error.message : String(error)) })
    }
    touchedPastRef.current.push([nodeId])
    touchedFutureRef.current = []
    setSelectedId(nodeId)
    return undefined
  }, [fullResync, history, scheduler])

  const applyPickedPlane = useCallback(async (value: ConstructDatumDialogValue): Promise<string | undefined> => {
    if (dialog.kind !== 'picked-plane') return workbenchText('SolidsWorkbenchPage.planeIsNoLongerActive')
    let nodeId: string
    let command: Command
    let made: string
    if (dialog.mode === 'create') {
      const pick = dialog.pick
      if (pick === undefined) return workbenchText('SolidsWorkbenchPage.planePickInTheViewportFirst')
      const built = buildPickedPlaneDatumNodeInput({
        id: nextReferencePlaneId(dag),
        name: value.name,
        definition: { kind: pick.kind, flipNormal: value.flip, ...(pick.lineKinds === undefined ? {} : { lineKinds: pick.lineKinds }), ...(pick.lineKind === undefined ? {} : { lineKind: pick.lineKind }) },
        faces: pick.faces,
        ownerIds: pick.ownerIds,
        seed: pick.seed,
      })
      nodeId = built.nodeId
      command = createFeatureCommand(dag, built.input)
      made = pick.said
    } else {
      nodeId = dialog.featureId
      const node = dag.getNode(nodeId)
      if (node === undefined || !isOffsetPlaneDatumPayload(node.payload) || isParentPlaneDefinition(node.payload.definition)) return workbenchText('SolidsWorkbenchPage.thePlaneNoLongerExists')
      const payload: OffsetPlaneDatumPayload = { ...node.payload, name: value.name, definition: { ...node.payload.definition, flipNormal: value.flip } }
      command = new EditFeaturePayloadCommand(nodeId, payload)
      made = PICKED_PLANE_TYPE_WORDS[node.payload.definition.kind].toLowerCase()
    }
    const refusal = await commitConstructDatum(nodeId, command, workbenchText('SolidsWorkbenchPage.plane'))
    if (refusal !== undefined) return refusal
    notify('success', workbenchText('SolidsWorkbenchPage.applied', { name: String(value.name), made: String(made), value3: String(value.flip ? workbenchText('SolidsWorkbenchPage.flipped') : '') }))
    return undefined
  }, [commitConstructDatum, dag, dialog, notify])

  const applyPointDatum = useCallback(async (value: ConstructDatumDialogValue): Promise<string | undefined> => {
    if (dialog.kind !== 'point-datum') return workbenchText('SolidsWorkbenchPage.pointIsNoLongerActive')
    let nodeId: string
    let command: Command
    let made: string
    if (dialog.mode === 'create') {
      const pick = dialog.pick
      if (pick === undefined) return workbenchText('SolidsWorkbenchPage.pointPickInTheViewportFirst')
      const built = buildPointDatumNodeInput({
        id: nextPointDatumId(dag),
        name: value.name,
        definition: { kind: pick.kind, ...(pick.lineKind === undefined ? {} : { lineKind: pick.lineKind }) },
        faces: pick.faces,
        consumes: pick.consumes,
        seed: pick.seed,
        ...(pick.seedLine === undefined ? {} : { seedLine: pick.seedLine }),
      })
      nodeId = built.nodeId
      command = createFeatureCommand(dag, built.input)
      made = pick.said
    } else {
      nodeId = dialog.featureId
      const node = dag.getNode(nodeId)
      if (node === undefined || !isPointDatumPayload(node.payload)) return workbenchText('SolidsWorkbenchPage.thePointNoLongerExists')
      const payload: PointDatumPayload = { ...node.payload, name: value.name }
      command = new EditFeaturePayloadCommand(nodeId, payload)
      made = POINT_TYPE_WORDS[node.payload.definition.kind].toLowerCase()
    }
    const refusal = await commitConstructDatum(nodeId, command, workbenchText('SolidsWorkbenchPage.point'))
    if (refusal !== undefined) return refusal
    notify('success', workbenchText('SolidsWorkbenchPage.applied2', { name: String(value.name), made: String(made) }))
    return undefined
  }, [commitConstructDatum, dag, dialog, notify])

  // Point datums are document geometry, like axes: one glyph per live point, the selected (or
  // tree-hovered, or edited) one emphasised. While a Plane or Point palette is open, its picks so
  // far (points, the lines edges make) and what they make (the plane's sheet, the point) preview.
  useEffect(() => {
    const runtime = runtimeState
    if (runtime === null) return
    const points: THREE.Object3D[] = []
    const lines: THREE.Object3D[] = []
    const sheets: THREE.Object3D[] = []
    const editingId = dialog.kind === 'point-datum' && dialog.mode === 'edit' ? dialog.featureId : null
    for (const id of dag.nodeIds()) {
      const node = dag.getNode(id)
      if (
        node === undefined || node.kind !== 'datum' || node.hidden === true || !isPointDatumPayload(node.payload) ||
        dag.isEffectivelySuppressed(id) || dag.isRolledBack(id) || node.payload.lastGoodPoint === undefined
      ) continue
      points.push(buildPointDatumGlyph(id, node.payload.lastGoodPoint, id === selectedId || id === hoveredTreeId || id === editingId ? 'emphasis' : 'ambient'))
    }
    if (dialog.kind === 'point-datum' && dialog.mode === 'create') {
      if (dialog.line !== undefined) lines.push(buildAxisDatumGlyph('point-line-preview', dialog.line.line, 'preview'))
      if (dialog.pick !== undefined) points.push(buildPointDatumGlyph('point-preview', dialog.pick.seed, 'preview'))
    }
    if (dialog.kind === 'picked-plane' && dialog.mode === 'create') {
      for (const [i, picked] of (dialog.points ?? []).entries()) points.push(buildPointDatumGlyph(`plane-point-preview-${i}`, picked.point, 'preview'))
      for (const [i, picked] of (dialog.lines ?? []).entries()) lines.push(buildAxisDatumGlyph(`plane-line-preview-${i}`, picked.line, 'preview'))
      const framed = dialog.pick === undefined ? undefined : pickedPlaneFrame(dialog.pick.seed, dialog.liveFlip === true)
      if (framed?.ok === true) sheets.push(buildReferencePlaneGlyph('picked-plane-preview', framed.frame, dialog.initialName, 'emphasis'))
    }
    if (dialog.kind === 'picked-plane' && dialog.mode === 'edit' && dialog.liveFlip !== undefined) {
      const node = dag.getNode(dialog.featureId)
      const payload = node !== undefined && isOffsetPlaneDatumPayload(node.payload) ? node.payload : undefined
      if (payload !== undefined && payload.definition.flipNormal !== dialog.liveFlip && payload.lastGoodPick !== undefined) {
        const framed = pickedPlaneFrame(payload.lastGoodPick, dialog.liveFlip)
        if (framed.ok) sheets.push(buildReferencePlaneGlyph('picked-plane-preview', framed.frame, payload.name, 'emphasis'))
      }
    }
    // Nothing to draw: no paint here or in the cleanup (WO-2124's paint ceiling on every model change).
    if (points.length + lines.length + sheets.length === 0) return
    for (const glyph of [...points, ...lines, ...sheets]) runtime.addObject(glyph)
    runtime.requestRender()
    return () => {
      for (const glyph of points) { runtime.removeObject(glyph); disposePointDatumGlyph(glyph) }
      for (const glyph of lines) { runtime.removeObject(glyph); disposeAxisDatumGlyph(glyph) }
      for (const glyph of sheets) { runtime.removeObject(glyph); disposeGenesisGlyph(glyph) }
      runtime.requestRender()
    }
  }, [runtimeState, dag, dagVersion, selectedId, hoveredTreeId, dialog])

  // Pick preview (owner 11-05): the vertex a click would pick shows a snap marker before the click.
  // The Point palette's Vertex type also shows the ghost of the point that click makes.
  const ghostPointOnVertex = dialog.kind === 'point-datum' && dialog.mode === 'create' && dialog.pointType === 'vertex'
  useEffect(() => {
    const runtime = runtimeState
    if (runtime === null || pickVertexHover === null) return
    const marker = buildPickSnapMarker(pickVertexHover)
    const ghost = ghostPointOnVertex ? buildPointDatumGlyph('pick-hover', pickVertexHover, 'preview') : null
    runtime.addObject(marker)
    if (ghost !== null) runtime.addObject(ghost)
    runtime.requestRender()
    return () => {
      runtime.removeObject(marker)
      disposePickSnapMarker(marker)
      if (ghost !== null) { runtime.removeObject(ghost); disposePointDatumGlyph(ghost) }
      runtime.requestRender()
    }
  }, [runtimeState, pickVertexHover, ghostPointOnVertex])
  return {
    defeatureOwnerId, defeatureDisabledReason, handleDefeatureClick, handleEditDefeature, handleEditPushPull,
    referencePlaneSources, openOffsetPlaneCreate, openAxisCreate, setAxisType, followAxisDialogValue,
    applyAxis, openPickedPlaneCreate, setPickedPlaneType, followPickedPlaneValue, choosePickedPlaneParallel, openPointCreate,
    setPointType, choosePointPlane, commitConstructDatum, applyPickedPlane, applyPointDatum,
  }
}
