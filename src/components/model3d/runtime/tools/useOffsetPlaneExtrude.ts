// WO-3300 (UI M2 W2-7a): Offset plane and Extrude preview sessions.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { type Command, type DagNodeInput, CompositeCommand, FeatureDag, applyFeatureDelta, RegenScheduler } from '../../../../doc'
import { RecordingElementMap } from '../../../../doc/documentHolder'
import type { BodyHandle, OpResult } from '../../../../geom/geom-service'
import { constructionPlaneParentOrder, buildConstructionPlaneDatumNodeInput, isOffsetPlaneDatumPayload, isParentPlaneDefinition, type OffsetPlaneDatumPayload, type PlaneFrame, isDatumPlanePayload, axisLineOfNode, constructionPlaneFrame } from '../../../../sketch3d'
import { featureLabel, liveBodyFeatureIds } from '../../bodyLineage'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import { type ExtrudePreviewIntent, extrudeOutputPayloadFields, extrudeWallPayloadFields } from '../../dialogs/ExtrudeDialog'
import { nextId } from '../../dialogs/nextId'
import type { OffsetPlaneDialogValue, ConstructionPlaneType } from '../../dialogs/OffsetPlaneDialog'
import { FeaturePreviewSession } from '../../featurePreviewSession'
import { featureExpressionParamConsumes } from '../../workbench/featureDimension'
import { disposeGenesisGlyph, buildReferencePlaneGlyph } from '../../workbench/genesisGlyphs'
import { type OffsetPlaneSource, type OffsetPlanePreviewBaseline, type OffsetPlanePreviewCandidate, OFFSET_PLANE_PREVIEW_GHOST_ID, EXTRUDE_PREVIEW_BODY_ID, type ExtrudePreviewBaseline, type ExtrudePreviewBodies, type ExtrudePreviewCandidate, stripDerivedRegenState, type ReplayWorld } from '../previewTypes'
import type { WorkbenchScope27 } from '../scope'
import { isFinitePlaneFrame, extrudePlaneDef } from '../workbenchBasics'
import { CONSTRUCTION_PLANE_WORD, constructionPlaneOf, nextReferencePlaneId, constructionPlaneConsumes, regenDiagnosticsReason } from '../workbenchDiagnostics'
import { useCallback, useEffect } from 'react'
import { announcePreviewRequest } from '../previewStatus'

export function useOffsetPlaneExtrude(scope: Pick<WorkbenchScope27, 'bodyHandlesRef' | 'clientRef' | 'dag' | 'dialog' | 'evictStaleBodyMesh' | 'extrudePreviewIntentRef' | 'extrudePreviewPageGenerationRef' | 'extrudePreviewPendingRef' | 'extrudePreviewSessionRef' | 'extrudePreviewShownRef' | 'extrudePreviewSourceIdRef' | 'fullResync' | 'history' | 'makeReplayExecutor' | 'map' | 'notify' | 'offsetPlanePreviewGhostRef' | 'offsetPlanePreviewIntentRef' | 'offsetPlanePreviewPageGenerationRef' | 'offsetPlanePreviewSessionRef' | 'offsetPlanePreviewState' | 'paintExtrudePreviewGuarded' | 'recomputeSketchProfileInDag' | 'renderedPreviewSourceId' | 'runtimeRef' | 'scheduler' | 'setDefeatureSourcePresentationVisible' | 'setExtrudePreviewState' | 'setOffsetPlanePreviewHiddenPlaneId' | 'setOffsetPlanePreviewReference' | 'setOffsetPlanePreviewState' | 'setSelectedId' | 'touchedFutureRef' | 'touchedPastRef' | 'workbenchText'>) {
  const {
    bodyHandlesRef, clientRef, dag, dialog, evictStaleBodyMesh, extrudePreviewIntentRef,
    extrudePreviewPageGenerationRef, extrudePreviewPendingRef, extrudePreviewSessionRef, extrudePreviewShownRef,
    extrudePreviewSourceIdRef, fullResync, history, makeReplayExecutor, map, notify,
    offsetPlanePreviewGhostRef, offsetPlanePreviewIntentRef, offsetPlanePreviewPageGenerationRef,
    offsetPlanePreviewSessionRef, offsetPlanePreviewState, paintExtrudePreviewGuarded,
    recomputeSketchProfileInDag, renderedPreviewSourceId, runtimeRef, scheduler,
    setDefeatureSourcePresentationVisible, setExtrudePreviewState, setOffsetPlanePreviewHiddenPlaneId,
    setOffsetPlanePreviewReference, setOffsetPlanePreviewState, setSelectedId, touchedFutureRef,
    touchedPastRef, workbenchText
  } = scope
  // WO-034: applyOffsetPlane moved below cancelOffsetPlanePreviewSession --

  // Apply's commit-time guards need the session teardown in scope.

  // ---- WO-030: Offset plane preview session (see OffsetPlanePreviewBaseline).
  const removeOffsetPlanePreviewGhost = useCallback((): void => {
    const ghost = offsetPlanePreviewGhostRef.current
    if (ghost === null) return
    offsetPlanePreviewGhostRef.current = null
    runtimeRef.current?.removeObject(ghost)
    disposeGenesisGlyph(ghost)
    runtimeRef.current?.requestRender()
  }, [])

  const cancelOffsetPlanePreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = offsetPlanePreviewSessionRef.current
    offsetPlanePreviewSessionRef.current = null
    offsetPlanePreviewIntentRef.current = null
    offsetPlanePreviewPageGenerationRef.current += 1
    removeOffsetPlanePreviewGhost()
    setOffsetPlanePreviewHiddenPlaneId(null)
    setOffsetPlanePreviewReference(null)
    if (resetState) setOffsetPlanePreviewState({ status: 'idle' })
    if (session !== null) await session.cancel()
  }, [removeOffsetPlanePreviewGhost])

  const applyOffsetPlane = useCallback(async (value: OffsetPlaneDialogValue): Promise<string | undefined> => {
    if (dialog.kind !== 'offset-plane') return workbenchText('SolidsWorkbenchPage.offsetPlaneIsNoLongerActive')
    // WO-034 (WO-030 audit, finding 1): Apply publishes only what the preview
    // session already accepted -- the same commit-time guards the delivered
    // fillet/chamfer/shell adapters apply. The applied value must BE the
    // accepted ready intent, and the authored model must still match the
    // session's baseline fingerprint. A document mutation with no intervening
    // preview request leaves the session 'ready' against a stale baseline;
    // without the fingerprint check that stale state would commit.
    const session = offsetPlanePreviewSessionRef.current
    const acceptedIntent = offsetPlanePreviewIntentRef.current
    if (session === null || acceptedIntent === null || offsetPlanePreviewState.status !== 'ready') {
      return workbenchText('SolidsWorkbenchPage.offsetPlaneApplyRefusedTheAcceptedPreviewIsNo')
    }
    if (
      acceptedIntent.sourceId !== value.sourceId ||
      acceptedIntent.name !== value.name ||
      acceptedIntent.distance !== value.distance ||
      acceptedIntent.flipNormal !== value.flipNormal ||
      acceptedIntent.planeType !== value.planeType ||
      acceptedIntent.secondSourceId !== value.secondSourceId ||
      acceptedIntent.angleDeg !== value.angleDeg ||
      acceptedIntent.hinge !== value.hinge ||
      acceptedIntent.hingeAxisId !== value.hingeAxisId
    ) {
      return workbenchText('SolidsWorkbenchPage.offsetPlaneApplyRefusedThePreviewDoesNotMatch')
    }
    const { snapshot } = session.baseline
    const fingerprintNow = JSON.stringify({ dag: dag.serialize(), sourceId: snapshot.sourceId, featureId: snapshot.featureId })
    if (session.baseline.fingerprint !== fingerprintNow) {
      await cancelOffsetPlanePreviewSession()
      return workbenchText('SolidsWorkbenchPage.offsetPlaneApplyRefusedTheModelChangedAfterThe')
    }
    let nodeId: string
    let command: Command
    let touchedIds: string[]
    const planeWord = CONSTRUCTION_PLANE_WORD[value.planeType ?? 'offset']
    const { definition, parentIds, axisId } = constructionPlaneOf(value)
    if (dialog.mode === 'create') {
      const parents = constructionPlaneParentOrder(definition, parentIds).map((id) => dialog.sources.find((candidate) => candidate.id === id))
      if (parents.some((source) => source === undefined)) return workbenchText('SolidsWorkbenchPage.theSelectedSourcePlaneIsNoLongerAvailable')
      // the frame itself was checked by the accepted preview (same parents, same math, model unchanged)
      const sources = parents as OffsetPlaneSource[]
      const rawId = nextReferencePlaneId(dag)
      const built = buildConstructionPlaneDatumNodeInput({ id: rawId, parentPlaneNodeIds: axisId === undefined ? parentIds : [...parentIds, axisId], definition, name: value.name })
      nodeId = built.nodeId
      // a picked face's support plane goes in first, once even when both midplane picks are it
      const supported = sources.filter((source, i): source is OffsetPlaneSource & { supportInput: DagNodeInput } =>
        source.supportInput !== undefined && sources.findIndex((other) => other.id === source.id) === i)
      command = supported.length === 0
        ? createFeatureCommand(dag, built.input)
        : new CompositeCommand([
            ...supported.map((source) => createFeatureCommand(dag, source.supportInput)),
            createFeatureCommand(dag, built.input),
          ], 'offsetPlane')
      touchedIds = [...supported.map((source) => source.supportInput.id), nodeId]
    } else {
      nodeId = dialog.featureId
      const node = dag.getNode(nodeId)
      if (node === undefined || !isOffsetPlaneDatumPayload(node.payload) || !isParentPlaneDefinition(node.payload.definition)) return workbenchText('SolidsWorkbenchPage.theOffsetPlaneNoLongerExists')
      // the new frame was checked by the accepted preview against these same parents; the axis it
      // turns about may have changed (WO-2222), so the consumes are rewritten with it
      const payload: OffsetPlaneDatumPayload = { ...node.payload, name: value.name, definition }
      const { planeIds } = constructionPlaneConsumes(dag, node.consumes)
      command = new EditFeaturePayloadCommand(nodeId, payload, axisId === undefined ? planeIds : [...planeIds, axisId])
      touchedIds = [nodeId]
    }

    history.execute(command)
    try {
      await fullResync([nodeId])
      const status = scheduler.statusOf(nodeId)
      if (status === 'failed' || status === 'degraded') {
        const reason = regenDiagnosticsReason(scheduler.diagnosticsOf(nodeId))
        history.undo()
        await fullResync([])
        return workbenchText('SolidsWorkbenchPage.replayRefused2', { planeWord: String(planeWord), reason: String(reason) })
      }
    } catch (error) {
      history.undo()
      await fullResync([]).catch(() => undefined)
      return workbenchText('SolidsWorkbenchPage.replayFailed2', { planeWord: String(planeWord), value2: String(error instanceof Error ? error.message : String(error)) })
    }
    touchedPastRef.current.push(touchedIds)
    touchedFutureRef.current = []
    setSelectedId(nodeId)
    notify('success', value.planeType === 'midplane'
      ? workbenchText('SolidsWorkbenchPage.appliedHalfwayBetweenAnd', { name: String(value.name), value2: String(featureLabel(dag, parentIds[0])), value3: String(featureLabel(dag, parentIds[1])) })
      : value.planeType === 'angle'
        ? workbenchText('SolidsWorkbenchPage.appliedAtDegAbout', { name: String(value.name), angleDeg: String(value.angleDeg), value3: String(axisId !== undefined ? featureLabel(dag, axisId) : workbenchText('SolidsWorkbenchPage.sAxis', { value1: String(featureLabel(dag, parentIds[0])), value2: String(value.hinge === 'y' ? 'Y' : 'X') })) })
        : workbenchText('SolidsWorkbenchPage.appliedAtMm', { name: String(value.name), value2: String(value.distance >= 0 ? '+' : ''), distance: String(value.distance) }))
    return undefined
  }, [cancelOffsetPlanePreviewSession, dag, dialog, fullResync, history, notify, offsetPlanePreviewState, scheduler])

  const createOffsetPlanePreviewSession = useCallback((firstIntent: OffsetPlaneDialogValue): FeaturePreviewSession<
    OffsetPlanePreviewBaseline,
    OffsetPlaneDialogValue,
    readonly PlaneFrame[],
    OffsetPlanePreviewCandidate
  > | null => {
    if (dialog.kind !== 'offset-plane') return null
    let source: { id: string; frame: PlaneFrame; label: string }
    let second: { id: string; frame: PlaneFrame } | undefined
    let featureId: string | null = null
    let priorFrame: PlaneFrame | undefined
    let planeType: ConstructionPlaneType
    if (dialog.mode === 'create') {
      const match = dialog.sources.find((candidate) => candidate.id === firstIntent.sourceId)
      if (match === undefined) return null
      source = { id: match.id, frame: match.frame, label: match.label }
      planeType = firstIntent.planeType ?? 'offset'
      if (firstIntent.planeType === 'midplane') {
        const other = dialog.sources.find((candidate) => candidate.id === firstIntent.secondSourceId)
        if (other === undefined) return null
        second = { id: other.id, frame: other.frame }
      }
    } else {
      featureId = dialog.featureId
      const node = dag.getNode(featureId)
      if (node === undefined || !isOffsetPlaneDatumPayload(node.payload)) return null
      const frameOf = (id: string | undefined): PlaneFrame | undefined => {
        const parent = id === undefined ? undefined : dag.getNode(id)
        return parent !== undefined && isDatumPlanePayload(parent.payload) ? parent.payload.lastGoodFrame : undefined
      }
      const { planeIds } = constructionPlaneConsumes(dag, node.consumes)
      const parentId = planeIds[0]
      const frame = frameOf(parentId)
      const definition = node.payload.definition
      if (parentId === undefined || !isFinitePlaneFrame(frame) || !isParentPlaneDefinition(definition)) return null
      source = { id: parentId, frame, label: featureLabel(dag, parentId) }
      planeType = definition.kind
      if (definition.kind === 'midplane') {
        const secondFrame = frameOf(planeIds[1])
        if (planeIds[1] === undefined || !isFinitePlaneFrame(secondFrame)) return null
        second = { id: planeIds[1], frame: secondFrame }
      }
      priorFrame = node.payload.lastGoodFrame
    }
    // The session deep-freezes its baseline. Frames are cloned so the freeze
    // can never reach shared BASE_PLANE_FRAMES constants or live dag payloads.
    const baseline: OffsetPlanePreviewBaseline = {
      mode: dialog.mode,
      planeType,
      dag: dag.serialize(),
      sourceId: source.id,
      sourceFrame: structuredClone(source.frame),
      sourceLabel: source.label,
      ...(second === undefined ? {} : { secondSourceId: second.id, secondFrame: structuredClone(second.frame) }),
      featureId,
      ...(priorFrame === undefined ? {} : { priorFrame: structuredClone(priorFrame) }),
    }
    const fingerprint = JSON.stringify({ dag: baseline.dag, sourceId: source.id, featureId })
    const pageGeneration = ++offsetPlanePreviewPageGenerationRef.current
    setOffsetPlanePreviewReference({ id: source.id, frame: structuredClone(source.frame), label: source.label })

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      // A datum has no pre-feature BODY; the materialized state is the resolved
      // source frame, refused if the authored model drifted since capture.
      materializePreFeature: async (captured) => {
        if (dag.serialize() !== captured.snapshot.dag) {
          throw new Error(workbenchText('SolidsWorkbenchPage.previewRefusedTheSourceModelChanged', { value1: String(CONSTRUCTION_PLANE_WORD[captured.snapshot.planeType]) }))
        }
        const { sourceId, sourceFrame, secondSourceId, secondFrame } = captured.snapshot
        if (secondSourceId === undefined || secondFrame === undefined) return [sourceFrame]
        // the regen executor's parent order (constructionPlaneParentOrder), so the ghost is the plane Apply makes
        return constructionPlaneParentOrder({ kind: 'midplane', flipNormal: false }, [sourceId, secondSourceId])[0] === sourceId
          ? [sourceFrame, secondFrame]
          : [secondFrame, sourceFrame]
      },
      evaluate: async ({ snapshot, intent, preFeature }) => {
        const planeWord = CONSTRUCTION_PLANE_WORD[snapshot.planeType]
        if (intent.sourceId !== snapshot.sourceId) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.previewRefusedTheSourcePlaneChanged', { planeWord: String(planeWord) }) }
        }
        if (dag.serialize() !== snapshot.dag) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.previewRefusedTheModelChangedWhilePreviewing', { planeWord: String(planeWord) }) }
        }
        // a new second plane restarts the session (handleOffsetPlanePreviewIntent), so the snapshot's is the intent's
        // WO-2222: an axis hinge is read from the model this preview was captured against (checked above)
        const { definition: previewDefinition, axisId: previewAxisId } = constructionPlaneOf(intent)
        const hingeAxis = previewAxisId === undefined ? undefined : axisLineOfNode(dag, previewAxisId)
        if (previewAxisId !== undefined && hingeAxis === undefined) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.previewRefusedHasNoResolvedLine', { planeWord: String(planeWord), value2: String(featureLabel(dag, previewAxisId)) }) }
        }
        const checked = constructionPlaneFrame(previewDefinition, preFeature, snapshot.priorFrame, hingeAxis)
        if (!checked.ok) return { ok: false, reason: workbenchText('SolidsWorkbenchPage.previewRefused', { planeWord: String(planeWord), reason: String(checked.reason) }) }
        return { ok: true, candidate: { frame: checked.frame, name: intent.name } }
      },
      presentCandidate: ({ candidate, isCurrent }) => {
        if (offsetPlanePreviewPageGenerationRef.current !== pageGeneration || !isCurrent()) return
        const runtime = runtimeRef.current
        if (runtime === null) return
        removeOffsetPlanePreviewGhost()
        const ghost = buildReferencePlaneGlyph(
          OFFSET_PLANE_PREVIEW_GHOST_ID,
          candidate.frame,
          candidate.name.length > 0 ? candidate.name : workbenchText('SolidsWorkbenchPage.constructionPlane'),
          'emphasis',
        )
        // The ghost is session-owned feedback, never a pick target: a ray
        // through it must keep resolving to real document geometry.
        ghost.traverse((object) => { object.raycast = () => {} })
        offsetPlanePreviewGhostRef.current = ghost
        runtime.addObject(ghost)
        runtime.requestRender()
        if (baseline.featureId !== null) setOffsetPlanePreviewHiddenPlaneId(baseline.featureId)
      },
      // The candidate is pure value data (a frame); the ghost object is page-
      // owned and removed by restoreOriginal/cancel, so nothing to dispose.
      disposeCandidate: () => undefined,
      restoreOriginal: () => {
        if (offsetPlanePreviewPageGenerationRef.current !== pageGeneration) return
        removeOffsetPlanePreviewGhost()
        setOffsetPlanePreviewHiddenPlaneId(null)
      },
    })
  }, [dag, dialog, removeOffsetPlanePreviewGhost])

  const handleOffsetPlanePreviewIntent = useCallback((value: OffsetPlaneDialogValue | null): void => {
    if (value === null) {
      void cancelOffsetPlanePreviewSession()
      return
    }
    let session = offsetPlanePreviewSessionRef.current
    const priorIntent = offsetPlanePreviewIntentRef.current
    if (session !== null && priorIntent !== null && (priorIntent.sourceId !== value.sourceId || priorIntent.secondSourceId !== value.secondSourceId)) {
      void cancelOffsetPlanePreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createOffsetPlanePreviewSession(value)
      if (session === null) {
        const planeWord = CONSTRUCTION_PLANE_WORD[value.planeType ?? 'offset']
        setOffsetPlanePreviewState({ status: 'refused', message: workbenchText('SolidsWorkbenchPage.previewRefusedTheSourcePlaneIsUnavailable', { planeWord: String(planeWord) }) })
        return
      }
      offsetPlanePreviewSessionRef.current = session
    }
    offsetPlanePreviewIntentRef.current = value
    setOffsetPlanePreviewState({ status: 'pending' })
    const activeSession = session
    void activeSession.request(value).then((result) => {
      if (offsetPlanePreviewSessionRef.current !== activeSession) return
      if (result.status === 'ready') setOffsetPlanePreviewState({ status: 'ready' })
      else if (result.status === 'refused' || result.status === 'error') {
        setOffsetPlanePreviewState({ status: 'refused', message: result.reason })
      }
    })
  }, [cancelOffsetPlanePreviewSession, createOffsetPlanePreviewSession])

  const offsetPlanePreviewOpen = dialog.kind === 'offset-plane'
  useEffect(() => {
    if (!offsetPlanePreviewOpen) void cancelOffsetPlanePreviewSession()
  }, [cancelOffsetPlanePreviewSession, offsetPlanePreviewOpen])

  useEffect(() => () => {
    const session = offsetPlanePreviewSessionRef.current
    offsetPlanePreviewSessionRef.current = null
    if (session !== null) void session.cancel()
  }, [])

  // ---- WO-035: Extrude preview session (see ExtrudePreviewBaseline).
  const restoreExtrudePreviewPresentation = useCallback((sourceBodyId: string | null): void => {
    evictStaleBodyMesh(EXTRUDE_PREVIEW_BODY_ID)
    if (sourceBodyId !== null) setDefeatureSourcePresentationVisible(sourceBodyId, true)
  }, [evictStaleBodyMesh, setDefeatureSourcePresentationVisible])

  const cancelExtrudePreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = extrudePreviewSessionRef.current
    extrudePreviewSessionRef.current = null
    extrudePreviewIntentRef.current = null
    extrudePreviewPendingRef.current = null
    extrudePreviewPageGenerationRef.current += 1
    const sourceId = extrudePreviewSourceIdRef.current
    extrudePreviewSourceIdRef.current = null
    restoreExtrudePreviewPresentation(sourceId)
    if (resetState) setExtrudePreviewState({ status: 'idle' })
    if (session !== null) await session.cancel()
  }, [restoreExtrudePreviewPresentation])

  const createExtrudePreviewSession = useCallback((firstIntent: ExtrudePreviewIntent): FeaturePreviewSession<
    ExtrudePreviewBaseline,
    ExtrudePreviewIntent,
    ExtrudePreviewBodies,
    ExtrudePreviewCandidate
  > | null => {
    if (dialog.kind !== 'extrude') return null
    const client = clientRef.current
    if (client === null) return null
    const mode = firstIntent.mode
    let featureId: string
    if (mode === 'edit') {
      if (firstIntent.featureId === undefined) return null
      const node = dag.getNode(firstIntent.featureId)
      if (node === undefined || node.payload.opType !== 'extrude') return null
      featureId = firstIntent.featureId
    } else {
      // The id the next Apply will mint against this same (fingerprinted) dag.
      featureId = nextId(dag, 'F')
    }
    const targetFeatureId = firstIntent.boolMode === 'newBody' ? null : firstIntent.targetFeatureId ?? null
    if (firstIntent.boolMode !== 'newBody' && targetFeatureId === null) return null
    const stableTargetHandle = targetFeatureId === null ? undefined : bodyHandlesRef.current.get(targetFeatureId)
    if (targetFeatureId !== null && stableTargetHandle === undefined) return null
    const recordedDeltas = map.deltaHistory()
    const excludedIds = mode === 'edit'
      ? new Set([featureId, ...dag.transitiveConsumersOf(featureId)])
      : new Set<string>()
    const explicitEndBodyId = firstIntent.endTarget !== undefined && 'bodyFeatureId' in firstIntent.endTarget
      ? firstIntent.endTarget.bodyFeatureId
      : undefined
    const automaticEndBodies = firstIntent.endCondition === 'upToNext' || firstIntent.endCondition === 'throughAll'
      ? liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
      : []
    const supportBodyIds = [...new Set([
      ...(targetFeatureId === null ? [] : [targetFeatureId]),
      ...(explicitEndBodyId === undefined ? [] : [explicitEndBodyId]),
      ...automaticEndBodies,
    ])].filter((id) => !excludedIds.has(id))
    const stableSupportHandles = new Map<string, BodyHandle>()
    for (const id of supportBodyIds) {
      const handle = bodyHandlesRef.current.get(id)
      if (handle === undefined) return null
      stableSupportHandles.set(id, handle)
    }
    const preFeatureDeltas = recordedDeltas.filter((entry) => !excludedIds.has(entry.featureId))
    const supportDeltas = new Map(supportBodyIds.map((id) => [
      id,
      [...recordedDeltas].reverse().find((entry) => entry.featureId === id) ?? {
        featureId: id,
        modified: {},
        generated: [],
        deleted: [],
      },
    ]))
    const presentationSourceId = mode === 'edit'
      ? renderedPreviewSourceId(featureId, featureId)
      : targetFeatureId
    const baseline: ExtrudePreviewBaseline = {
      mode,
      dag: dag.serialize(),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: structuredClone(preFeatureDeltas),
      featureId,
      targetFeatureId,
      supportBodyIds,
      presentationSourceId,
    }
    // Authored-state fingerprint: derived regen state is stripped (see
    // stripDerivedRegenState) so regen's async derived writes cannot falsely
    // refuse this session.
    const strippedBaselineDag = stripDerivedRegenState(baseline.dag)
    const fingerprint = JSON.stringify({
      dag: strippedBaselineDag,
      featureOrder: baseline.featureOrder,
      rollbackMarker: baseline.rollbackMarker,
      elementMapDeltas: recordedDeltas,
      history: history.serialize(),
    })
    const pageGeneration = ++extrudePreviewPageGenerationRef.current
    extrudePreviewSourceIdRef.current = presentationSourceId

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      // newBody has NO pre-feature body; add/remove/intersect restore the
      // TARGET body from its live handle (retained even when consumed, same
      // undo-retention the dress-ups rely on for their owner).
      materializePreFeature: async (captured) => {
        if (stripDerivedRegenState(dag.serialize()) !== strippedBaselineDag) {
          throw new Error(workbenchText('SolidsWorkbenchPage.extrudePreviewRefusedTheSourceModelChanged'))
        }
        const restored = new Map<string, BodyHandle>()
        for (const id of captured.snapshot.supportBodyIds) {
          const stableHandle = stableSupportHandles.get(id)
          const delta = supportDeltas.get(id)
          if (stableHandle === undefined || delta === undefined || bodyHandlesRef.current.get(id) !== stableHandle) {
            await Promise.all([...restored.values()].map((handle) => client.dispose(handle).catch(() => undefined)))
            throw new Error(workbenchText('SolidsWorkbenchPage.extrudePreviewRefusedSupportBodyChanged', { id: String(id) }))
          }
          restored.set(id, await client.restoreBody(await client.serializeBody(stableHandle), delta))
        }
        return restored
      },
      evaluate: async ({ snapshot, intent, preFeature }) => {
        if (
          intent.mode !== snapshot.mode ||
          (snapshot.mode === 'edit' && intent.featureId !== snapshot.featureId) ||
          (intent.boolMode === 'newBody' ? null : intent.targetFeatureId ?? null) !== snapshot.targetFeatureId
        ) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.extrudePreviewRefusedFeatureOrTargetIdentityChanged') }
        }
        const candidateDag = FeatureDag.restore(snapshot.dag)
        candidateDag.restoreRollbackState({ featureOrder: snapshot.featureOrder, marker: snapshot.rollbackMarker })
        const paramConsumes = featureExpressionParamConsumes(intent.expressions)
        const targetConsumes = snapshot.targetFeatureId === null ? [] : [snapshot.targetFeatureId]
        const endTargetConsumes = intent.endTarget !== undefined && 'planeFeatureId' in intent.endTarget
          ? [intent.endTarget.planeFeatureId]
          : []
        const consumes = [...new Set([intent.sketchId, ...targetConsumes, ...endTargetConsumes, ...paramConsumes])]
        // Payload mirrors what the dialog's Apply will execute, so the ghost is
        // exactly the committed result.
        const intentFields = {
          sketchId: intent.sketchId,
          ...(intent.profileSelector !== undefined ? { profileSelector: intent.profileSelector } : {}),
          distance: intent.distance,
          direction: intent.direction,
          endCondition: intent.endCondition,
          ...(intent.terminalOffset === undefined ? {} : { terminalOffset: intent.terminalOffset }),
          ...(intent.endTarget === undefined ? {} : { endTarget: intent.endTarget }),
          boolMode: intent.boolMode,
          ...(snapshot.targetFeatureId === null ? {} : { targetFeatureId: snapshot.targetFeatureId }),
          ...(intent.expressions === undefined ? {} : { expressions: intent.expressions }),
        }
        // WO-3234: the wall keys come from the dialog's own helper so the ghost
        // is built from exactly the payload Apply writes (thin thickness/side
        // included; an edited explicit solid stays explicit).
        if (snapshot.mode === 'edit') {
          const node = candidateDag.getNode(snapshot.featureId)
          if (node === undefined) {
            return { ok: false, reason: workbenchText('SolidsWorkbenchPage.extrudePreviewRefusedTheFeatureNoLongerExists') }
          }
          const {
            expressions: _priorExpressions,
            targetFeatureId: _priorTargetFeatureId,
            profileSelector: _priorProfileSelector,
            endCondition: _priorEndCondition,
            terminalOffset: _priorTerminalOffset,
            endTarget: _priorEndTarget,
            resolvedEndTargets: _priorResolvedEndTargets,
            wallMode: priorWallMode,
            wallThickness: _priorWallThickness,
            wallSide: _priorWallSide,
            output: priorOutput,
            ...restPayload
          } = node.payload
          new EditFeaturePayloadCommand(
            snapshot.featureId,
            // WO-3239: the output key comes from the dialog's helper too, so a
            // Surface ghost is the sheet Apply commits.
            { ...restPayload, ...intentFields, ...extrudeWallPayloadFields(intent, priorWallMode), ...extrudeOutputPayloadFields(intent, priorOutput) },
            consumes,
            [],
          ).do(candidateDag)
          candidateDag.setRollbackMarker({ kind: 'after', nodeId: snapshot.featureId })
        } else {
          createFeatureCommand(candidateDag, {
            id: snapshot.featureId,
            kind: 'feature',
            consumes,
            payload: { opType: 'extrude', ...intentFields, ...extrudeWallPayloadFields(intent), ...extrudeOutputPayloadFields(intent), name: workbenchText('SolidsWorkbenchPage.extrude2', { featureId: String(snapshot.featureId) }) },
          }).do(candidateDag)
        }

        // A package sketch's profile/regions are derived by regen and may not
        // have landed in the snapshot yet (async recompute after Finish). The
        // live pass would re-derive them before the extrude runs; the scratch
        // replay must do the same or a fresh on-face sketch refuses forever.
        const sketchNode = candidateDag.getNode(intent.sketchId)
        if (
          sketchNode?.kind === 'sketch' &&
          typeof sketchNode.payload.sketch === 'object' && sketchNode.payload.sketch !== null &&
          sketchNode.payload.regions === undefined
        ) {
          await recomputeSketchProfileInDag(candidateDag, intent.sketchId, false)
        }

        const candidateMap = new RecordingElementMap()
        for (const delta of snapshot.elementMapDeltas) applyFeatureDelta(candidateMap, delta)
        const candidateScheduler = new RegenScheduler(candidateDag, candidateMap)
        const candidateHandles = new Map<string, BodyHandle>(preFeature)
        const supportHandles = new Set(preFeature.values())
        const owned = new Set<BodyHandle>()
        const results = new Map<string, OpResult>()
        const candidateWorld: ReplayWorld = {
          dag: candidateDag,
          map: candidateMap,
          scheduler: candidateScheduler,
          lookupExtrudePlaneTarget: (id) => extrudePlaneDef(dag, id, scheduler.statusOf(id)),
          bodyHandles: candidateHandles,
          setFeatureVisible: () => undefined,
          disposePriorReplayHandle: async (id) => {
            const prior = candidateHandles.get(id)
            if (prior === undefined || supportHandles.has(prior)) return
            candidateHandles.delete(id)
            owned.delete(prior)
            await client.dispose(prior).catch(() => undefined)
          },
          disposeHandle: async (handle) => {
            if (supportHandles.has(handle)) return
            owned.delete(handle)
            await client.dispose(handle).catch(() => undefined)
          },
          ownHandle: (handle) => { if (!supportHandles.has(handle)) owned.add(handle) },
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
            ? workbenchText('SolidsWorkbenchPage.extrudePreviewWasSuperseded')
            : regenDiagnosticsReason(candidateScheduler.diagnosticsOf(snapshot.featureId))
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.extrudePreviewRefused', { reason: String(reason) }) }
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
          extrudePreviewPageGenerationRef.current === pageGeneration && isCurrent()
        if (!isOwnedAndCurrent()) return
        await paintExtrudePreviewGuarded(candidate.body, isOwnedAndCurrent)
        if (!isOwnedAndCurrent()) return
        if (presentationSourceId !== null) setDefeatureSourcePresentationVisible(presentationSourceId, false)
      },
      disposeCandidate: (candidate) => client.dispose(candidate.body).catch(() => undefined),
      disposePreFeature: (handles) => Promise.all([...handles.values()].map((handle) => client.dispose(handle).catch(() => undefined))).then(() => undefined),
      restoreOriginal: () => {
        if (extrudePreviewPageGenerationRef.current === pageGeneration) {
          restoreExtrudePreviewPresentation(presentationSourceId)
        }
      },
    })
  }, [dag, dialog, history, makeReplayExecutor, map, paintExtrudePreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId, restoreExtrudePreviewPresentation, scheduler, setDefeatureSourcePresentationVisible])

  const handleExtrudePreviewIntent = useCallback((intent: ExtrudePreviewIntent | null): void => {
    if (intent === null) {
      void cancelExtrudePreviewSession()
      return
    }
    let session = extrudePreviewSessionRef.current
    const prior = extrudePreviewIntentRef.current
    const targetKeyOf = (value: ExtrudePreviewIntent): string => JSON.stringify({
      booleanTarget: value.boolMode === 'newBody' ? null : value.targetFeatureId ?? null,
      endCondition: value.endCondition,
      endTarget: value.endTarget ?? null,
    })
    if (
      session !== null && prior !== null &&
      (prior.mode !== intent.mode || prior.featureId !== intent.featureId || targetKeyOf(prior) !== targetKeyOf(intent))
    ) {
      void cancelExtrudePreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createExtrudePreviewSession(intent)
      if (session === null) {
        setExtrudePreviewState({ status: 'refused', message: workbenchText('SolidsWorkbenchPage.extrudePreviewRefusedTheProfileOrTargetBodyIs') })
        return
      }
      extrudePreviewSessionRef.current = session
    }
    extrudePreviewIntentRef.current = intent
    const activeSession = session
    // P2-31: during a handle drag a preview replacing a ready one re-renders nothing (runtime/previewStatus.ts)
    const settle = announcePreviewRequest(
      { shown: () => extrudePreviewShownRef.current, set: setExtrudePreviewState },
      () => extrudePreviewSessionRef.current === activeSession && extrudePreviewIntentRef.current === intent,
    )
    const settlement = activeSession.request(intent)
    extrudePreviewPendingRef.current = settlement
    void settlement.then((result) => {
      if (extrudePreviewSessionRef.current !== activeSession) return
      settle(result)
    })
  }, [cancelExtrudePreviewSession, createExtrudePreviewSession])
  return {
    removeOffsetPlanePreviewGhost, cancelOffsetPlanePreviewSession, applyOffsetPlane,
    createOffsetPlanePreviewSession, handleOffsetPlanePreviewIntent, offsetPlanePreviewOpen,
    restoreExtrudePreviewPresentation, cancelExtrudePreviewSession, createExtrudePreviewSession,
    handleExtrudePreviewIntent,
  }
}
