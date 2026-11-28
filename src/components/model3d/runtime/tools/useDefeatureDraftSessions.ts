// WO-3300 (UI M2 W2-7a): Defeature and Draft preview sessions.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { FeatureDag, applyFeatureDelta, RegenScheduler } from '../../../../doc'
import { RecordingElementMap } from '../../../../doc/documentHolder'
import type { BodyHandle, OpResult, DefeatureReport } from '../../../../geom/geom-service'
import { useCamStore } from '../../../../store'
import { derivedModelBodies, liveModelBodies } from '../../modelBodySyncInput'
import { createDirectEditFeatureCommand, createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { type DefeaturePreviewIntent, defeatureRemovalName } from '../../dialogs/DefeatureDialog'
import type { DraftPreviewIntent } from '../../dialogs/DraftDialog'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import { nextId } from '../../dialogs/nextId'
import { FeaturePreviewSession } from '../../featurePreviewSession'
import { selectBodiesToDerive } from '../camModelLink'
import { type DefeaturePreviewBaseline, type DefeaturePreviewPreFeature, type DefeaturePreviewCandidate, type ReplayWorld, DEFEATURE_PREVIEW_SOURCE_BODY_ID, DEFEATURE_PREVIEW_BODY_ID, type DraftPreviewBaseline, type DraftPreviewCandidate } from '../previewTypes'
import type { WorkbenchScope10 } from '../scope'
import { directConsumersOf, regenDiagnosticsReason } from '../workbenchDiagnostics'
import { useCallback, useEffect } from 'react'

export function useDefeatureDraftSessions(scope: Pick<WorkbenchScope10, 'bodyHandlesRef' | 'cacheRef' | 'clientRef' | 'dag' | 'defeaturePreviewIntentRef' | 'defeaturePreviewPageGenerationRef' | 'defeaturePreviewSelectionSourceBodyIdRef' | 'defeaturePreviewSessionRef' | 'defeaturePreviewSourceBodyIdRef' | 'defeatureSelectedKeys' | 'dialog' | 'draftPreviewIntentRef' | 'draftPreviewPageGenerationRef' | 'draftPreviewSessionRef' | 'draftPreviewSourceBodyIdRef' | 'dressUpPickMode' | 'executor' | 'executorRef' | 'history' | 'makeReplayExecutor' | 'map' | 'materializeDefeaturePreFeature' | 'modelItemId' | 'paintDefeaturePreviewGuarded' | 'paintDraftPreviewGuarded' | 'recomputeSketchProfileInDag' | 'renderedPreviewSourceId' | 'restoreDefeaturePreviewPresentation' | 'restoreDraftPreviewPresentation' | 'scheduler' | 'setDefeaturePreviewFeedback' | 'setDefeatureSourcePresentationVisible' | 'setDraftPreviewState' | 'syncDefeaturePreviewGhost' | 'syncDraftPreviewGhost' | 'workbenchText'>) {
  const {
    bodyHandlesRef, cacheRef, clientRef, dag, defeaturePreviewIntentRef, defeaturePreviewPageGenerationRef,
    defeaturePreviewSelectionSourceBodyIdRef, defeaturePreviewSessionRef, defeaturePreviewSourceBodyIdRef,
    defeatureSelectedKeys, dialog, draftPreviewIntentRef, draftPreviewPageGenerationRef,
    draftPreviewSessionRef, draftPreviewSourceBodyIdRef, dressUpPickMode, executor, executorRef, history,
    makeReplayExecutor, map, materializeDefeaturePreFeature, modelItemId, paintDefeaturePreviewGuarded,
    paintDraftPreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId,
    restoreDefeaturePreviewPresentation, restoreDraftPreviewPresentation, scheduler,
    setDefeaturePreviewFeedback, setDefeatureSourcePresentationVisible, setDraftPreviewState,
    syncDefeaturePreviewGhost, syncDraftPreviewGhost, workbenchText
  } = scope
  const cancelDefeaturePreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = defeaturePreviewSessionRef.current
    const retiringSourceBodyId = defeaturePreviewSourceBodyIdRef.current
    defeaturePreviewSessionRef.current = null
    defeaturePreviewIntentRef.current = null
    defeaturePreviewPageGenerationRef.current += 1
    defeaturePreviewSourceBodyIdRef.current = null
    defeaturePreviewSelectionSourceBodyIdRef.current = null
    restoreDefeaturePreviewPresentation(retiringSourceBodyId)
    if (resetState) setDefeaturePreviewFeedback({ kind: 'idle', message: workbenchText('SolidsWorkbenchPage.selectAFaceToPreviewItsHealedRemoval') })
    if (session !== null) await session.cancel()
  }, [restoreDefeaturePreviewPresentation])

  const createDefeaturePreviewSession = useCallback((firstIntent: DefeaturePreviewIntent): FeaturePreviewSession<
    DefeaturePreviewBaseline,
    DefeaturePreviewIntent,
    DefeaturePreviewPreFeature,
    DefeaturePreviewCandidate
  > | null => {
    const client = clientRef.current
    if (client === null) return null
    const existingFeature = dag.getNode(firstIntent.featureId)
    const mode: DefeaturePreviewBaseline['mode'] = existingFeature?.payload.opType === 'defeature' ? 'edit' : 'create'
    if (
      mode === 'edit' &&
      (existingFeature === undefined || existingFeature.payload.ownerId !== firstIntent.payload.ownerId)
    ) return null
    const sourceHandle = bodyHandlesRef.current.get(firstIntent.payload.ownerId)
    if (mode === 'create' && sourceHandle === undefined) return null
    const stableSourceHandle = sourceHandle
    const recordedDeltas = map.deltaHistory()
    const ownerDelta = [...recordedDeltas].reverse().find((entry) => entry.featureId === firstIntent.payload.ownerId) ?? {
      featureId: firstIntent.payload.ownerId,
      modified: {},
      generated: [],
      deleted: [],
    }
    const presentationSourceId = mode === 'edit'
      ? renderedPreviewSourceId(firstIntent.featureId, firstIntent.featureId)
      : firstIntent.payload.ownerId
    const baseline: DefeaturePreviewBaseline = {
      mode,
      dag: dag.serialize(),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: structuredClone(recordedDeltas),
      ownerId: firstIntent.payload.ownerId,
      featureId: firstIntent.featureId,
      presentationSourceId,
      directDownstreamIds: mode === 'edit' ? directConsumersOf(dag, firstIntent.featureId) : [],
    }
    const fingerprint = JSON.stringify({
      dag: baseline.dag,
      featureOrder: baseline.featureOrder,
      rollbackMarker: baseline.rollbackMarker,
      elementMapDeltas: recordedDeltas,
      history: history.serialize(),
    })
    const pageGeneration = ++defeaturePreviewPageGenerationRef.current
    defeaturePreviewSourceBodyIdRef.current = baseline.presentationSourceId

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      materializePreFeature: async (captured) => {
        if (dag.serialize() !== captured.snapshot.dag) {
          throw new Error(workbenchText('SolidsWorkbenchPage.defeaturePreviewRefusedTheSourceModelChanged'))
        }
        if (captured.snapshot.mode === 'edit') {
          return materializeDefeaturePreFeature(captured.snapshot)
        }
        if (
          stableSourceHandle === undefined ||
          bodyHandlesRef.current.get(captured.snapshot.ownerId) !== stableSourceHandle
        ) throw new Error(workbenchText('SolidsWorkbenchPage.defeaturePreviewRefusedTheSourceBodyChanged'))
        const body = await client.restoreBody(await client.serializeBody(stableSourceHandle), ownerDelta)
        return { body, elementMapDeltas: captured.snapshot.elementMapDeltas }
      },
      evaluate: async ({ snapshot, intent, preFeature }) => {
        if (intent.featureId !== snapshot.featureId || intent.payload.ownerId !== snapshot.ownerId) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.defeaturePreviewRefusedFeatureOrSourceIdentityChanged') }
        }
        const candidateDag = FeatureDag.restore(snapshot.dag)
        candidateDag.restoreRollbackState({ featureOrder: snapshot.featureOrder, marker: snapshot.rollbackMarker })
        if (snapshot.mode === 'edit') {
          new EditFeaturePayloadCommand(intent.featureId, { ...intent.payload }, [intent.payload.ownerId]).do(candidateDag)
          candidateDag.setRollbackMarker({ kind: 'after', nodeId: intent.featureId })
        } else {
          createDirectEditFeatureCommand(candidateDag, {
            id: intent.featureId,
            kind: 'feature',
            consumes: [intent.payload.ownerId],
            payload: { ...intent.payload },
          }).do(candidateDag)
        }

        const candidateMap = new RecordingElementMap()
        for (const delta of preFeature.elementMapDeltas) applyFeatureDelta(candidateMap, delta)
        const candidateScheduler = new RegenScheduler(candidateDag, candidateMap)
        const candidateHandles = new Map<string, BodyHandle>([[snapshot.ownerId, preFeature.body]])
        const owned = new Set<BodyHandle>()
        const results = new Map<string, OpResult & { report?: DefeatureReport }>()
        const candidateWorld: ReplayWorld = {
          dag: candidateDag,
          map: candidateMap,
          scheduler: candidateScheduler,
          bodyHandles: candidateHandles,
          setFeatureVisible: () => undefined,
          disposePriorReplayHandle: async (id) => {
            const prior = candidateHandles.get(id)
            if (prior === undefined || prior === preFeature.body) return
            candidateHandles.delete(id)
            owned.delete(prior)
            await client.dispose(prior).catch(() => undefined)
          },
          disposeHandle: async (handle) => {
            if (handle === preFeature.body) return
            owned.delete(handle)
            await client.dispose(handle).catch(() => undefined)
          },
          ownHandle: (handle) => { if (handle !== preFeature.body) owned.add(handle) },
          inheritBodyAppearance: () => undefined,
          publishBody: async () => undefined,
          migrateFaceIds: () => undefined,
          recomputeSketchProfile: (id) => recomputeSketchProfileInDag(candidateDag, id, false),
        }
        const candidateExecutor = makeReplayExecutor(candidateWorld)
        candidateScheduler.markDirty(intent.featureId)
        const pass = await candidateScheduler.run(async (node) => {
          const result = await candidateExecutor(node) as OpResult & { report?: DefeatureReport }
          results.set(node.id, result)
          return result
        })
        const result = results.get(intent.featureId)
        const report = result?.report
        const reportFailure = report === undefined ||
          report.healed !== intent.payload.featureKeys.length ||
          report.failed !== 0 ||
          report.refused !== 0 ||
          (report.notFound?.length ?? 0) !== 0
        if (
          pass.cancelled ||
          candidateScheduler.statusOf(intent.featureId) === 'failed' ||
          result?.ok !== true ||
          result.body === undefined ||
          reportFailure
        ) {
          await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
          const itemFailure = report?.items.find((item) => !item.healed)?.reason
          const notFound = report?.notFound?.[0]
          const reason = pass.cancelled
            ? workbenchText('SolidsWorkbenchPage.previewWasSuperseded')
            : itemFailure
              ?? (notFound === undefined ? undefined : workbenchText('SolidsWorkbenchPage.recognizedFeatureNoLongerExists', { notFound: String(notFound) }))
              ?? regenDiagnosticsReason(candidateScheduler.diagnosticsOf(intent.featureId))
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.defeaturePreviewRefused', { reason: String(reason) }) }
        }
        const candidateBody = result.body
        owned.delete(candidateBody)
        await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
        return {
          ok: true,
          candidate: {
            featureId: intent.featureId,
            payload: intent.payload,
            body: candidateBody,
            sourceBody: preFeature.body,
            result,
          },
        }
      },
      presentCandidate: async ({ candidate, isCurrent }) => {
        const isOwnedAndCurrent = () =>
          defeaturePreviewPageGenerationRef.current === pageGeneration && isCurrent()
        if (!isOwnedAndCurrent()) return
        const selectionSourceId = baseline.mode === 'edit'
          ? DEFEATURE_PREVIEW_SOURCE_BODY_ID
          : baseline.presentationSourceId
        if (baseline.mode === 'edit') {
          await paintDefeaturePreviewGuarded(DEFEATURE_PREVIEW_SOURCE_BODY_ID, candidate.sourceBody, isOwnedAndCurrent)
          if (!isOwnedAndCurrent()) return
        }
        await paintDefeaturePreviewGuarded(DEFEATURE_PREVIEW_BODY_ID, candidate.body, isOwnedAndCurrent)
        if (!isOwnedAndCurrent()) return
        defeaturePreviewSelectionSourceBodyIdRef.current = selectionSourceId
        syncDefeaturePreviewGhost(selectionSourceId)
        if (baseline.mode === 'edit') setDefeatureSourcePresentationVisible(DEFEATURE_PREVIEW_SOURCE_BODY_ID, false)
        setDefeatureSourcePresentationVisible(baseline.presentationSourceId, false)
      },
      disposeCandidate: (candidate) => client.dispose(candidate.body).catch(() => undefined),
      disposePreFeature: (preFeature) => client.dispose(preFeature.body).catch(() => undefined),
      restoreOriginal: () => {
        if (defeaturePreviewPageGenerationRef.current === pageGeneration) {
          restoreDefeaturePreviewPresentation(baseline.presentationSourceId)
        }
      },
    })
  }, [dag, history, makeReplayExecutor, map, materializeDefeaturePreFeature, paintDefeaturePreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId, restoreDefeaturePreviewPresentation, setDefeatureSourcePresentationVisible, syncDefeaturePreviewGhost])

  const handleDefeaturePreviewIntent = useCallback((intent: DefeaturePreviewIntent | null): void => {
    if (intent === null) {
      void cancelDefeaturePreviewSession()
      return
    }
    let session = defeaturePreviewSessionRef.current
    const priorIntent = defeaturePreviewIntentRef.current
    if (
      session !== null &&
      priorIntent !== null &&
      (priorIntent.featureId !== intent.featureId || priorIntent.payload.ownerId !== intent.payload.ownerId)
    ) {
      void cancelDefeaturePreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createDefeaturePreviewSession(intent)
      if (session === null) {
        setDefeaturePreviewFeedback({ kind: 'failed', message: workbenchText('SolidsWorkbenchPage.previewUnavailableTheSourceBodyIsNoLongerLive') })
        return
      }
      defeaturePreviewSessionRef.current = session
    }
    defeaturePreviewIntentRef.current = intent
    setDefeaturePreviewFeedback({
      kind: 'building',
      message: workbenchText('SolidsWorkbenchPage.buildingHealedPreviewForSelectedFaceGroupS2', { length: String(intent.payload.featureKeys.length) }),
    })
    const activeSession = session
    void activeSession.request(intent).then((result) => {
      if (defeaturePreviewSessionRef.current !== activeSession) return
      if (result.status === 'ready') {
        setDefeaturePreviewFeedback({
          kind: 'ready',
          message: workbenchText('SolidsWorkbenchPage.healedPreviewReadyForFeatureS', { length: String(intent.payload.featureKeys.length) }),
        })
      } else if (result.status === 'refused' || result.status === 'error') {
        setDefeaturePreviewFeedback({ kind: 'failed', message: result.reason })
      }
    })
  }, [cancelDefeaturePreviewSession, createDefeaturePreviewSession])

  const defeaturePreviewOpen = dialog.kind === 'defeature'
  useEffect(() => {
    if (!defeaturePreviewOpen) void cancelDefeaturePreviewSession()
  }, [cancelDefeaturePreviewSession, defeaturePreviewOpen])

  useEffect(() => {
    if (dialog.kind !== 'defeature') return
    const selectedVerdicts = dialog.verdicts.filter(
      (verdict) => verdict.removable && defeatureSelectedKeys.has(verdict.featureKey),
    )
    if (selectedVerdicts.length === 0) {
      handleDefeaturePreviewIntent(null)
      return
    }
    const featureId = dialog.mode === 'edit' ? dialog.featureId : nextId(dag, 'F')
    handleDefeaturePreviewIntent({
      featureId,
      payload: {
        opType: 'defeature',
        ownerId: dialog.ownerId,
        featureKeys: selectedVerdicts.map((verdict) => verdict.featureKey),
        name: defeatureRemovalName(selectedVerdicts),
      },
    })
  }, [dag, defeatureSelectedKeys, dialog, handleDefeaturePreviewIntent])

  useEffect(() => () => {
    const session = defeaturePreviewSessionRef.current
    defeaturePreviewSessionRef.current = null
    if (session !== null) void session.cancel()
  }, [])

  const cancelDraftPreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = draftPreviewSessionRef.current
    const retiringSourceBodyId = draftPreviewSourceBodyIdRef.current
    draftPreviewSessionRef.current = null
    draftPreviewIntentRef.current = null
    draftPreviewPageGenerationRef.current += 1
    draftPreviewSourceBodyIdRef.current = null
    // Presentation is restored in the synchronous prefix, before native body
    // disposal can yield and a replacement session can claim the preview id.
    restoreDraftPreviewPresentation(retiringSourceBodyId)
    if (resetState) setDraftPreviewState({ status: 'idle' })
    if (session !== null) await session.cancel()
  }, [restoreDraftPreviewPresentation])

  const createDraftPreviewSession = useCallback((firstIntent: DraftPreviewIntent): FeaturePreviewSession<
    DraftPreviewBaseline,
    DraftPreviewIntent,
    BodyHandle,
    DraftPreviewCandidate
  > | null => {
    const client = clientRef.current
    const sourceHandle = bodyHandlesRef.current.get(firstIntent.payload.ownerId)
    if (client === null || sourceHandle === undefined) return null
    const stableSourceHandle = sourceHandle
    const existingFeature = dag.getNode(firstIntent.featureId)
    const mode: DraftPreviewBaseline['mode'] = existingFeature?.payload.opType === 'draft' ? 'edit' : 'create'
    if (
      mode === 'edit' &&
      (existingFeature === undefined || existingFeature.payload.ownerId !== firstIntent.payload.ownerId)
    ) return null
    const recordedDeltas = map.deltaHistory()
    const previewExcludedIds = mode === 'edit'
      ? new Set([firstIntent.featureId, ...dag.transitiveConsumersOf(firstIntent.featureId)])
      : new Set<string>()
    const preFeatureDeltas = recordedDeltas.filter((entry) => !previewExcludedIds.has(entry.featureId))
    // A valid authored body can predate ElementMap recording (or come from a
    // compatibility adapter that does not emit a delta). That must not make
    // the body unavailable for preview. Preserve the real lineage whenever it
    // exists; otherwise restore the serialized body with an explicit no-op
    // delta instead of refusing an otherwise replayable edit.
    const ownerDelta = [...recordedDeltas].reverse().find((entry) => entry.featureId === firstIntent.payload.ownerId) ?? {
      featureId: firstIntent.payload.ownerId,
      modified: {},
      generated: [],
      deleted: [],
    }
    const baseline: DraftPreviewBaseline = {
      mode,
      dag: dag.serialize(),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: structuredClone(preFeatureDeltas),
      ownerId: firstIntent.payload.ownerId,
      featureId: firstIntent.featureId,
      presentationSourceId: mode === 'edit'
        ? renderedPreviewSourceId(firstIntent.featureId, firstIntent.featureId)
        : firstIntent.payload.ownerId,
      directDownstreamIds: mode === 'edit' ? directConsumersOf(dag, firstIntent.featureId) : [],
    }
    const fingerprint = JSON.stringify({
      dag: baseline.dag,
      featureOrder: baseline.featureOrder,
      rollbackMarker: baseline.rollbackMarker,
      elementMapDeltas: recordedDeltas,
      history: history.serialize(),
    })
    const pageGeneration = ++draftPreviewPageGenerationRef.current
    draftPreviewSourceBodyIdRef.current = baseline.presentationSourceId

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      materializePreFeature: async (captured) => {
        if (
          dag.serialize() !== captured.snapshot.dag ||
          bodyHandlesRef.current.get(captured.snapshot.ownerId) !== stableSourceHandle
        ) throw new Error(workbenchText('SolidsWorkbenchPage.draftPreviewRefusedTheSourceModelChanged'))
        return client.restoreBody(await client.serializeBody(stableSourceHandle), ownerDelta)
      },
      evaluate: async ({ snapshot, intent, preFeature }) => {
        if (intent.featureId !== snapshot.featureId || intent.payload.ownerId !== snapshot.ownerId) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.draftPreviewRefusedFeatureOrSourceIdentityChanged') }
        }
        const candidateDag = FeatureDag.restore(snapshot.dag)
        candidateDag.restoreRollbackState({ featureOrder: snapshot.featureOrder, marker: snapshot.rollbackMarker })
        const stableFaceIds = [...new Set([
          ...(intent.payload.faceFrameSourceId === undefined ? [] : [intent.payload.faceFrameSourceId]),
          ...intent.payload.faces,
        ])]
        if (snapshot.mode === 'edit') {
          new EditFeaturePayloadCommand(intent.featureId, { ...intent.payload }, [intent.payload.ownerId]).do(candidateDag)
          // Editing is evaluated at the feature's own timeline position. The
          // edited feature runs, while its downstream consumers are rolled
          // back instead of obscuring the candidate or turning their own
          // failures into a refusal of this feature's preview.
          candidateDag.setRollbackMarker({ kind: 'after', nodeId: intent.featureId })
        } else {
          createFeatureCommand(candidateDag, {
            id: intent.featureId,
            kind: 'feature',
            consumes: [intent.payload.ownerId],
            refs: stableFaceIds.map((id) => ({ id, kind: 'single-face' as const })),
            payload: { ...intent.payload },
          }).do(candidateDag)
        }

        const candidateMap = new RecordingElementMap()
        for (const delta of snapshot.elementMapDeltas) applyFeatureDelta(candidateMap, delta)
        const candidateScheduler = new RegenScheduler(candidateDag, candidateMap)
        const candidateHandles = new Map<string, BodyHandle>([[snapshot.ownerId, preFeature]])
        // 11-03: a Draft on a wall an earlier Chamfer bevelled may draft the body before that
        // Chamfer (draftUnderChamfer); the candidate reads it, never owns or disposes it
        const ownerPayload = candidateDag.getNode(snapshot.ownerId)?.payload
        if (ownerPayload?.opType === 'chamfer' && typeof ownerPayload.ownerId === 'string') {
          const before = bodyHandlesRef.current.get(ownerPayload.ownerId)
          if (before !== undefined) candidateHandles.set(ownerPayload.ownerId, before)
        }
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
        candidateScheduler.markDirty(intent.featureId)
        const pass = await candidateScheduler.run(async (node) => {
          const result = await candidateExecutor(node)
          results.set(node.id, result)
          return result
        })
        const result = results.get(intent.featureId)
        if (
          pass.cancelled ||
          candidateScheduler.statusOf(intent.featureId) === 'failed' ||
          result?.ok !== true ||
          result.body === undefined
        ) {
          await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
          const reason = pass.cancelled
            ? workbenchText('SolidsWorkbenchPage.draftPreviewWasSuperseded')
            : regenDiagnosticsReason(candidateScheduler.diagnosticsOf(intent.featureId))
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.draftPreviewRefused', { reason: String(reason) }) }
        }
        const candidateBody = result.body
        owned.delete(candidateBody)
        await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
        return {
          ok: true,
          candidate: {
            featureId: intent.featureId,
            payload: intent.payload,
            body: candidateBody,
            result,
          },
        }
      },
      presentCandidate: async ({ candidate, isCurrent }) => {
        const isOwnedAndCurrent = () =>
          draftPreviewPageGenerationRef.current === pageGeneration && isCurrent()
        if (!isOwnedAndCurrent()) return
        await paintDraftPreviewGuarded(candidate.body, isOwnedAndCurrent)
        if (!isOwnedAndCurrent()) return
        syncDraftPreviewGhost(baseline.presentationSourceId)
        setDefeatureSourcePresentationVisible(baseline.presentationSourceId, false)
      },
      disposeCandidate: (candidate) => client.dispose(candidate.body).catch(() => undefined),
      disposePreFeature: (handle) => client.dispose(handle).catch(() => undefined),
      restoreOriginal: () => {
        if (draftPreviewPageGenerationRef.current === pageGeneration) {
          restoreDraftPreviewPresentation(baseline.presentationSourceId)
        }
      },
    })
  }, [dag, history, makeReplayExecutor, map, paintDraftPreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId, restoreDraftPreviewPresentation, setDefeatureSourcePresentationVisible, syncDraftPreviewGhost])

  const handleDraftPreviewIntent = useCallback((intent: DraftPreviewIntent | null): void => {
    if (intent === null) {
      void cancelDraftPreviewSession()
      return
    }
    let session = draftPreviewSessionRef.current
    const priorIntent = draftPreviewIntentRef.current
    if (
      session !== null &&
      priorIntent !== null &&
      (priorIntent.featureId !== intent.featureId || priorIntent.payload.ownerId !== intent.payload.ownerId)
    ) {
      void cancelDraftPreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createDraftPreviewSession(intent)
      if (session === null) {
        setDraftPreviewState({ status: 'refused', message: workbenchText('SolidsWorkbenchPage.draftPreviewRefusedTheSourceBodyIsUnavailable') })
        return
      }
      draftPreviewSessionRef.current = session
    }
    draftPreviewIntentRef.current = intent
    setDraftPreviewState({ status: 'pending' })
    const activeSession = session
    void activeSession.request(intent).then((result) => {
      if (draftPreviewSessionRef.current !== activeSession) return
      if (result.status === 'ready') setDraftPreviewState({ status: 'ready' })
      else if (result.status === 'refused' || result.status === 'error') {
        setDraftPreviewState({ status: 'refused', message: result.reason })
      }
    })
  }, [cancelDraftPreviewSession, createDraftPreviewSession])

  const draftPreviewOpen =
    (dressUpPickMode.kind !== 'none' && dressUpPickMode.feature === 'draft') ||
    dialog.kind === 'draft'
  useEffect(() => {
    if (!draftPreviewOpen) void cancelDraftPreviewSession()
  }, [cancelDraftPreviewSession, draftPreviewOpen])

  useEffect(() => () => {
    const session = draftPreviewSessionRef.current
    draftPreviewSessionRef.current = null
    if (session !== null) void session.cancel()
  }, [])

  // WO UI-13B: keep executorRef current for paramTable's kernelOp indirection
  // (see the ModelSession block's executorRef comment above -- it is constructed once,
  // before `executor` exists on the first render, so it can only reach the
  // LATEST executor through this ref).
  useEffect(() => {
    executorRef.current = executor
  }, [executor])

  /**
   * WO INT-4A-R1 (R1.3): `roots` are the ONLY node ids marked dirty --
   * RegenScheduler.markDirty expands each to its own downstream closure
   * (regen/scheduler.ts), so an edit to feature A never re-executes an
   * unrelated feature B (the over-regeneration guard this rework's audit
   * finding calls out). Callers that don't know a specific changed node
   * (there are none in this WO's own call sites, but this keeps the
   * contract honest) can pass no roots -- disposal/outline bookkeeping still
   * runs, nothing new re-executes.
   */
  // CAM-1: THE re-resolution hook trigger (docs/3d-modeling-plan.md §3.8). This
  // is the single production seam that fires when the model regenerates: it owns
  // the GeomClient + bodyHandles, so it does the async resolve() calls here and
  // hands PLAIN outcomes to the store's reresolveModelReferences (the one
  // invalidation authority, beside outdateOpsReferencingGeo). The store holds no
  // BodyHandle, keeping it free of any geom-service dependency. `executedIds` are
  // the feature bodies that regenerated this pass (drives the "all-exact but body
  // changed -> stale" arm); bodyHandlesRef is keyed by feature id == the
  // ModelReference bodyId contract CAM-2 populates.
  // INT-17A Stage 1 (B4a): surface every live Model body as a CAM geometry entry
  // and keep it fresh on every regen. Runs ALONGSIDE reresolveCamModelRefs at the
  // fullResync call site (NOT inside it - that function early-returns when no op
  // carries modelReferences, which is every op in Stage 1). Receives the same
  // pass.executed. Only bodies that changed this pass (executed) OR have no CAM
  // entry yet are re-derived from the tessellation cache the Model tab already
  // built - so a single-body edit re-derives exactly one body regardless of total
  // body count (the perf invariant, G3). The FULL live body set still drives
  // exhaustive add/delete/rename reconciliation. Undo/redo route through the same
  // fullResync pass (recon Q4), so this fires there too.
  const syncCamModelBodies = useCallback((executedIds: string[]): void => {
    // B-05 slice 3b: the one body pipeline every syncModelBodies maker calls (modelBodySyncInput)
    const live = liveModelBodies(dag, (id) => bodyHandlesRef.current.has(id), (id) => scheduler.statusOf(id) === 'failed')
    const existingBodyIds = new Set(
      useCamStore.getState().project.geometry
        .filter((g) => g.format === 'model' && g.modelBody)
        .map((g) => g.modelBody!.ref.bodyId),
    )
    // Re-derive ONLY the changed bodies (+ any not yet surfaced) - the perf
    // invariant. An unchanged body with an existing entry keeps its persisted
    // display (the reconcile leaves it byte-identical). A body with no
    // tessellation is skipped, so the reconcile marks it missing (loud).
    const toDerive = new Set(
      selectBodiesToDerive(live.map((b) => b.bodyId), executedIds, existingBodyIds),
    )
    const derived = derivedModelBodies(live, (bodyId) => cacheRef.current.get(bodyId), { toDerive })
    // WO INT-17C Stage C1 CLOSURE (gap 2): scope this sync to the item this
    // mount is editing, so a live regen never reconciles against another
    // Model Item's already-synced rows (see reconcileModelBodies's own
    // header for the cross-item deletion hazard this closes).
    useCamStore.getState().syncModelBodies({ live, derived, modelItemId })
  }, [dag, scheduler, modelItemId])
  return {
    cancelDefeaturePreviewSession, createDefeaturePreviewSession, handleDefeaturePreviewIntent,
    defeaturePreviewOpen, cancelDraftPreviewSession, createDraftPreviewSession, handleDraftPreviewIntent,
    draftPreviewOpen, syncCamModelBodies,
  }
}
