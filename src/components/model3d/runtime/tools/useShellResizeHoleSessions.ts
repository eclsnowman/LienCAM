// WO-3300 (UI M2 W2-7a): Shell and Resize hole preview sessions.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { FeatureDag, applyFeatureDelta, RegenScheduler } from '../../../../doc'
import { committedDialogSetting, resizeHoleDefault } from '../../dialogs/committedSettings'
import { RecordingElementMap } from '../../../../doc/documentHolder'
import type { BodyHandle, OpResult } from '../../../../geom/geom-service'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import { nextId } from '../../dialogs/nextId'
import type { ShellPreviewIntent } from '../../dialogs/ShellDialog'
import { FeaturePreviewSession } from '../../featurePreviewSession'
import { type ResizeHolePreviewIntent, type ResizeHolePreviewBaseline, type ResizeHolePreviewCandidate, resizeHoleKernelRequest, type ResizeHolePickMode, validateArmedHoleDraft, holeDepthFields, holeEditValueText, type HoleEditValues, holeEditShortText } from '../pickModes'
import type { ShellPreviewBaseline, ShellPreviewCandidate, ReplayWorld, DefeaturePreviewBaseline, DefeaturePreviewPreFeature } from '../previewTypes'
import type { WorkbenchScope9 } from '../scope'
import { directConsumersOf, shellRefusalReason, regenDiagnosticsReason, resizeHoleRefusalReason } from '../workbenchDiagnostics'
import { useCallback, useEffect } from 'react'

export function useShellResizeHoleSessions(scope: Pick<WorkbenchScope9, 'bodyHandlesRef' | 'bumpUi4Repaint' | 'cancelShellPreviewSession' | 'clientRef' | 'dag' | 'dialog' | 'history' | 'makeReplayExecutor' | 'map' | 'paintResizeHolePreviewGuarded' | 'paintShellPreviewGuarded' | 'pickHighlightSelectionRef' | 'recomputeSketchProfileInDag' | 'renderedPreviewSourceId' | 'resizeHoleAdoptionPendingRef' | 'resizeHoleEditResolveRef' | 'resizeHolePickMode' | 'resizeHolePreviewIntentRef' | 'resizeHolePreviewPageGenerationRef' | 'resizeHolePreviewPendingRef' | 'resizeHolePreviewPresentedRef' | 'resizeHolePreviewSessionRef' | 'resizeHolePreviewSourceBodyIdRef' | 'resizeHoleSelectionRestoreRef' | 'restoreResizeHolePreviewPresentation' | 'restoreShellEditPickPresentation' | 'restoreShellPreviewPresentation' | 'setDefeatureSourcePresentationVisible' | 'setResizeHoleEditRequest' | 'setResizeHolePickMode' | 'setShellPreviewState' | 'shellAdoptionPendingRef' | 'shellPreviewIntentRef' | 'shellPreviewPageGenerationRef' | 'shellPreviewPresentedRef' | 'shellPreviewSelectionRestoreRef' | 'shellPreviewSessionRef' | 'shellPreviewSourceBodyIdRef' | 'skipNextDressUpSelectionClearRef' | 'syncResizeHolePreviewGhost' | 'syncShellPreviewGhost' | 'workbenchText'>) {
  const {
    bodyHandlesRef, bumpUi4Repaint, cancelShellPreviewSession, clientRef, dag, dialog, history,
    makeReplayExecutor, map, paintResizeHolePreviewGuarded, paintShellPreviewGuarded,
    pickHighlightSelectionRef, recomputeSketchProfileInDag, renderedPreviewSourceId,
    resizeHoleAdoptionPendingRef, resizeHoleEditResolveRef, resizeHolePickMode, resizeHolePreviewIntentRef,
    resizeHolePreviewPageGenerationRef, resizeHolePreviewPendingRef, resizeHolePreviewPresentedRef,
    resizeHolePreviewSessionRef, resizeHolePreviewSourceBodyIdRef, resizeHoleSelectionRestoreRef,
    restoreResizeHolePreviewPresentation, restoreShellEditPickPresentation, restoreShellPreviewPresentation,
    setDefeatureSourcePresentationVisible, setResizeHoleEditRequest, setResizeHolePickMode,
    setShellPreviewState, shellAdoptionPendingRef, shellPreviewIntentRef, shellPreviewPageGenerationRef,
    shellPreviewPresentedRef, shellPreviewSelectionRestoreRef, shellPreviewSessionRef,
    shellPreviewSourceBodyIdRef, skipNextDressUpSelectionClearRef, syncResizeHolePreviewGhost,
    syncShellPreviewGhost, workbenchText
  } = scope
  const createShellPreviewSession = useCallback((firstIntent: ShellPreviewIntent): FeaturePreviewSession<
    ShellPreviewBaseline,
    ShellPreviewIntent,
    BodyHandle,
    ShellPreviewCandidate
  > | null => {
    const client = clientRef.current
    const sourceHandle = bodyHandlesRef.current.get(firstIntent.payload.ownerId)
    if (client === null || sourceHandle === undefined) return null
    const stableSourceHandle = sourceHandle
    const existingFeature = dag.getNode(firstIntent.featureId)
    const mode: ShellPreviewBaseline['mode'] = existingFeature?.payload.opType === 'shell' ? 'edit' : 'create'
    if (
      mode === 'edit' &&
      (existingFeature === undefined || existingFeature.payload.ownerId !== firstIntent.payload.ownerId)
    ) return null
    const recordedDeltas = map.deltaHistory()
    const excludedIds = mode === 'edit'
      ? new Set([firstIntent.featureId, ...dag.transitiveConsumersOf(firstIntent.featureId)])
      : new Set<string>()
    const preFeatureDeltas = recordedDeltas.filter((entry) => !excludedIds.has(entry.featureId))
    const ownerDelta = [...recordedDeltas].reverse().find((entry) => entry.featureId === firstIntent.payload.ownerId) ?? {
      featureId: firstIntent.payload.ownerId,
      modified: {},
      generated: [],
      deleted: [],
    }
    const presentationSourceId = mode === 'edit'
      ? renderedPreviewSourceId(firstIntent.featureId, firstIntent.featureId)
      : firstIntent.payload.ownerId
    const selectionSnapshot = shellPreviewSelectionRestoreRef.current ?? {
      selected: [...pickHighlightSelectionRef.current.selection],
      hovered: pickHighlightSelectionRef.current.hovered,
    }
    shellPreviewSelectionRestoreRef.current = selectionSnapshot
    const baseline: ShellPreviewBaseline = {
      mode,
      dag: dag.serialize(),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: structuredClone(preFeatureDeltas),
      ownerId: firstIntent.payload.ownerId,
      featureId: firstIntent.featureId,
      presentationSourceId,
      directDownstreamIds: mode === 'edit' ? directConsumersOf(dag, firstIntent.featureId) : [],
      selection: selectionSnapshot,
    }
    const fingerprint = JSON.stringify({
      dag: baseline.dag,
      featureOrder: baseline.featureOrder,
      rollbackMarker: baseline.rollbackMarker,
      elementMapDeltas: recordedDeltas,
      history: history.serialize(),
    })
    const pageGeneration = ++shellPreviewPageGenerationRef.current
    shellPreviewSourceBodyIdRef.current = baseline.presentationSourceId

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      materializePreFeature: async (captured) => {
        if (
          dag.serialize() !== captured.snapshot.dag ||
          bodyHandlesRef.current.get(captured.snapshot.ownerId) !== stableSourceHandle
        ) throw new Error(workbenchText('SolidsWorkbenchPage.shellPreviewRefusedTheSourceModelChanged'))
        return client.restoreBody(await client.serializeBody(stableSourceHandle), ownerDelta)
      },
      evaluate: async ({ snapshot, intent, preFeature }) => {
        if (intent.featureId !== snapshot.featureId || intent.payload.ownerId !== snapshot.ownerId) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.shellPreviewRefusedFeatureOrSourceIdentityChanged') }
        }
        const candidateDag = FeatureDag.restore(snapshot.dag)
        candidateDag.restoreRollbackState({ featureOrder: snapshot.featureOrder, marker: snapshot.rollbackMarker })
        const refs = intent.payload.removeFaces.map((id) => ({ id, kind: 'face-set' as const }))
        if (snapshot.mode === 'edit') {
          new EditFeaturePayloadCommand(intent.featureId, { ...intent.payload }, [intent.payload.ownerId], refs).do(candidateDag)
          candidateDag.setRollbackMarker({ kind: 'after', nodeId: intent.featureId })
        } else {
          createFeatureCommand(candidateDag, {
            id: intent.featureId,
            kind: 'feature',
            consumes: [intent.payload.ownerId],
            refs,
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
            ? workbenchText('SolidsWorkbenchPage.shellPreviewWasSuperseded')
            : shellRefusalReason(candidateScheduler.diagnosticsOf(intent.featureId))
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.shellPreviewRefused', { reason: String(reason) }) }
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
          shellPreviewPageGenerationRef.current === pageGeneration && isCurrent()
        if (!isOwnedAndCurrent()) return
        await paintShellPreviewGuarded(candidate.body, isOwnedAndCurrent)
        if (!isOwnedAndCurrent()) return
        shellPreviewPresentedRef.current = true
        syncShellPreviewGhost(baseline.presentationSourceId)
        setDefeatureSourcePresentationVisible(baseline.presentationSourceId, false)
      },
      disposeCandidate: (candidate) => client.dispose(candidate.body).catch(() => undefined),
      disposePreFeature: (handle) => client.dispose(handle).catch(() => undefined),
      restoreOriginal: () => {
        if (shellPreviewPageGenerationRef.current === pageGeneration) {
          restoreShellPreviewPresentation(baseline.presentationSourceId)
        }
      },
    })
  }, [dag, history, makeReplayExecutor, map, paintShellPreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId, restoreShellPreviewPresentation, setDefeatureSourcePresentationVisible, syncShellPreviewGhost])

  const handleShellPreviewIntent = useCallback((intent: ShellPreviewIntent | null): void => {
    if (shellAdoptionPendingRef.current) return
    if (intent === null) {
      void cancelShellPreviewSession()
      return
    }
    let session = shellPreviewSessionRef.current
    const priorIntent = shellPreviewIntentRef.current
    if (
      session !== null &&
      priorIntent !== null &&
      (priorIntent.featureId !== intent.featureId || priorIntent.payload.ownerId !== intent.payload.ownerId)
    ) {
      void cancelShellPreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createShellPreviewSession(intent)
      if (session === null) {
        setShellPreviewState({ status: 'refused', message: workbenchText('SolidsWorkbenchPage.shellPreviewRefusedTheSourceBodyIsUnavailable') })
        return
      }
      shellPreviewSessionRef.current = session
    }
    shellPreviewIntentRef.current = intent
    setShellPreviewState({ status: 'pending' })
    const activeSession = session
    void activeSession.request(intent).then((result) => {
      if (shellPreviewSessionRef.current !== activeSession) return
      if (result.status === 'ready') setShellPreviewState({ status: 'ready' })
      else if (result.status === 'refused' || result.status === 'error') {
        setShellPreviewState({ status: 'refused', message: result.reason })
      }
    })
  }, [cancelShellPreviewSession, createShellPreviewSession])

  const shellPreviewOpen = dialog.kind === 'shell'
  useEffect(() => {
    if (!shellPreviewOpen) void cancelShellPreviewSession()
  }, [cancelShellPreviewSession, shellPreviewOpen])

  useEffect(() => () => {
    const session = shellPreviewSessionRef.current
    shellPreviewSessionRef.current = null
    restoreShellEditPickPresentation()
    if (session !== null) void session.cancel()
  }, [restoreShellEditPickPresentation])

  const materializeDefeaturePreFeature = useCallback(async (
    baseline: Readonly<DefeaturePreviewBaseline>,
  ): Promise<DefeaturePreviewPreFeature> => {
    const client = clientRef.current
    if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.defeaturePreviewRefusedGeometryServiceIsUnavailable'))
    const candidateDag = FeatureDag.restore(baseline.dag)
    candidateDag.restoreRollbackState({
      featureOrder: baseline.featureOrder,
      marker: { kind: 'after', nodeId: baseline.ownerId },
    })
    const candidateMap = new RecordingElementMap()
    const candidateScheduler = new RegenScheduler(candidateDag, candidateMap)
    const candidateHandles = new Map<string, BodyHandle>()
    const owned = new Set<BodyHandle>()
    const candidateWorld: ReplayWorld = {
      dag: candidateDag,
      map: candidateMap,
      scheduler: candidateScheduler,
      bodyHandles: candidateHandles,
      setFeatureVisible: () => undefined,
      disposePriorReplayHandle: async (id) => {
        const prior = candidateHandles.get(id)
        if (prior === undefined) return
        candidateHandles.delete(id)
        owned.delete(prior)
        await client.dispose(prior).catch(() => undefined)
      },
      disposeHandle: async (handle) => {
        owned.delete(handle)
        await client.dispose(handle).catch(() => undefined)
      },
      ownHandle: (handle) => { owned.add(handle) },
      inheritBodyAppearance: () => undefined,
      publishBody: async () => undefined,
      migrateFaceIds: () => undefined,
      recomputeSketchProfile: (id) => recomputeSketchProfileInDag(candidateDag, id, false),
    }
    const candidateExecutor = makeReplayExecutor(candidateWorld)
    for (const id of baseline.featureOrder) candidateScheduler.markDirty(id)
    const pass = await candidateScheduler.run(candidateExecutor)
    const body = candidateHandles.get(baseline.ownerId)
    if (
      pass.cancelled ||
      candidateScheduler.statusOf(baseline.ownerId) === 'failed' ||
      body === undefined
    ) {
      await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
      const reason = pass.cancelled
        ? workbenchText('SolidsWorkbenchPage.reconstructionWasSuperseded')
        : regenDiagnosticsReason(candidateScheduler.diagnosticsOf(baseline.ownerId))
      throw new Error(workbenchText('SolidsWorkbenchPage.defeaturePreviewRefusedThePreFeatureBodyCouldNot', { reason: String(reason) }))
    }
    owned.delete(body)
    await Promise.all([...owned].map((handle) => client.dispose(handle).catch(() => undefined)))
    return { body, elementMapDeltas: candidateMap.deltaHistory() }
  }, [makeReplayExecutor, recomputeSketchProfileInDag])

  const cancelResizeHolePreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = resizeHolePreviewSessionRef.current
    const retiringSourceBodyId = resizeHolePreviewSourceBodyIdRef.current
    resizeHolePreviewSessionRef.current = null
    resizeHolePreviewIntentRef.current = null
    resizeHolePreviewPendingRef.current = null
    resizeHolePreviewPageGenerationRef.current += 1
    resizeHolePreviewSourceBodyIdRef.current = null
    restoreResizeHolePreviewPresentation(retiringSourceBodyId)
    if (resetState) {
      setResizeHolePickMode((current) => current.kind === 'armed'
        ? { ...current, preview: { status: 'idle', message: workbenchText('SolidsWorkbenchPage.previewIdleEnterADifferentDiameter') } }
        : current)
    }
    if (session !== null) await session.cancel()
  }, [restoreResizeHolePreviewPresentation])

  const createResizeHolePreviewSession = useCallback((firstIntent: ResizeHolePreviewIntent): FeaturePreviewSession<
    ResizeHolePreviewBaseline,
    ResizeHolePreviewIntent,
    DefeaturePreviewPreFeature,
    ResizeHolePreviewCandidate
  > | null => {
    const client = clientRef.current
    if (client === null) return null
    const existingFeature = dag.getNode(firstIntent.featureId)
    const mode: ResizeHolePreviewBaseline['mode'] = existingFeature?.payload.opType === 'resizeHole' ? 'edit' : 'create'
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
    const baseline: ResizeHolePreviewBaseline = {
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
    const pageGeneration = ++resizeHolePreviewPageGenerationRef.current
    resizeHolePreviewSourceBodyIdRef.current = baseline.presentationSourceId

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      materializePreFeature: async (captured) => {
        if (dag.serialize() !== captured.snapshot.dag) {
          throw new Error(workbenchText('SolidsWorkbenchPage.resizeHolePreviewRefusedTheSourceModelChanged'))
        }
        if (captured.snapshot.mode === 'edit') {
          try {
            return await materializeDefeaturePreFeature(captured.snapshot)
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error)
            throw new Error(workbenchText('SolidsWorkbenchPage.resizeHolePreviewRefusedTheTruePreFeatureBody', { reason: String(reason) }))
          }
        }
        if (
          stableSourceHandle === undefined ||
          bodyHandlesRef.current.get(captured.snapshot.ownerId) !== stableSourceHandle
        ) throw new Error(workbenchText('SolidsWorkbenchPage.resizeHolePreviewRefusedTheSelectedLiveOwnerChanged'))
        return {
          body: await client.restoreBody(await client.serializeBody(stableSourceHandle), ownerDelta),
          elementMapDeltas: captured.snapshot.elementMapDeltas,
        }
      },
      evaluate: async ({ snapshot, intent, preFeature }) => {
        if (intent.featureId !== snapshot.featureId || intent.payload.ownerId !== snapshot.ownerId) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.resizeHolePreviewRefusedFeatureOrSourceIdentityChanged') }
        }
        const result = await client.editFeature(resizeHoleKernelRequest(intent.featureId, preFeature.body, intent.payload))
        if (!result.ok || result.body === undefined) {
          console.error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageResizeHolePreviewRefused'), result.diagnostics)
          // a move is refused as a move, not as a resize ("Can't resize this hole: Move Hole target ...")
          const why = String(resizeHoleRefusalReason(result.diagnostics))
          return { ok: false, reason: intent.payload.holeEdit === 'move'
            ? workbenchText('MoveHoleEntry.refused', { value1: why })
            : workbenchText('SolidsWorkbenchPage.canTResizeThisHole', { value1: why }) }
        }
        let recoveryOwnerBody: BodyHandle | undefined
        if (snapshot.mode === 'edit') {
          try {
            const recoveryOwnerDelta = [...preFeature.elementMapDeltas].reverse()
              .find((entry) => entry.featureId === snapshot.ownerId) ?? {
                featureId: snapshot.ownerId,
                modified: {},
                generated: [],
                deleted: [],
              }
            recoveryOwnerBody = await client.restoreBody(
              await client.serializeBody(preFeature.body),
              recoveryOwnerDelta,
            )
          } catch (error) {
            await client.dispose(result.body).catch(() => undefined)
            throw error
          }
        }
        return {
          ok: true,
          candidate: {
            featureId: intent.featureId,
            payload: intent.payload,
            body: result.body,
            ...(recoveryOwnerBody === undefined ? {} : { recoveryOwnerBody }),
            result,
          },
        }
      },
      presentCandidate: async ({ candidate, isCurrent }) => {
        const isOwnedAndCurrent = () =>
          resizeHolePreviewPageGenerationRef.current === pageGeneration && isCurrent()
        if (!isOwnedAndCurrent()) return
        await paintResizeHolePreviewGuarded(candidate.body, isOwnedAndCurrent)
        if (!isOwnedAndCurrent()) return
        resizeHolePreviewPresentedRef.current = true
        syncResizeHolePreviewGhost(baseline.presentationSourceId)
        setDefeatureSourcePresentationVisible(baseline.presentationSourceId, false)
      },
      disposeCandidate: (candidate) => Promise.all([
        client.dispose(candidate.body).catch(() => undefined),
        ...(candidate.recoveryOwnerBody === undefined
          ? []
          : [client.dispose(candidate.recoveryOwnerBody).catch(() => undefined)]),
      ]).then(() => undefined),
      disposePreFeature: (preFeature) => client.dispose(preFeature.body).catch(() => undefined),
      restoreOriginal: () => {
        if (resizeHolePreviewPageGenerationRef.current === pageGeneration) {
          restoreResizeHolePreviewPresentation(baseline.presentationSourceId)
        }
      },
    })
  }, [dag, history, map, materializeDefeaturePreFeature, paintResizeHolePreviewGuarded, renderedPreviewSourceId, restoreResizeHolePreviewPresentation, setDefeatureSourcePresentationVisible, syncResizeHolePreviewGhost])

  const resizeHoleModeMatchesIntent = useCallback((
    current: ResizeHolePickMode,
    intent: ResizeHolePreviewIntent,
  ): current is Extract<ResizeHolePickMode, { kind: 'armed' }> => {
    if (
      current.kind !== 'armed' ||
      current.ownerId !== intent.payload.ownerId ||
      current.featureKey !== intent.payload.featureKey ||
      (current.step === 'counterbore') !== (intent.payload.holeStep === 'counterbore') ||
      (current.editFeatureId ?? intent.featureId) !== intent.featureId
    ) return false
    const validation = validateArmedHoleDraft(current, current.draft)
    return validation.ok &&
      validation.values.newDiameter === intent.payload.newDiameter &&
      validation.values.delta === intent.payload.delta &&
      JSON.stringify(validation.values.depth) === JSON.stringify(holeDepthFields(intent.payload)) &&
      JSON.stringify(validation.values.move?.translation) === JSON.stringify(intent.payload.holeEdit === 'move' ? intent.payload.translation : undefined)
  }, [])

  const handleResizeHolePreviewIntent = useCallback((intent: ResizeHolePreviewIntent): void => {
    let session = resizeHolePreviewSessionRef.current
    const priorIntent = resizeHolePreviewIntentRef.current
    if (
      session !== null &&
      priorIntent !== null &&
      (priorIntent.featureId !== intent.featureId || priorIntent.payload.ownerId !== intent.payload.ownerId)
    ) {
      void cancelResizeHolePreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createResizeHolePreviewSession(intent)
      if (session === null) {
        setResizeHolePickMode((current) => resizeHoleModeMatchesIntent(current, intent)
          ? { ...current, preview: { status: 'refused', message: workbenchText('SolidsWorkbenchPage.resizeHolePreviewRefusedTheSourceBodyIsUnavailable') } }
          : current)
        return
      }
      resizeHolePreviewSessionRef.current = session
    }
    resizeHolePreviewIntentRef.current = intent
    const activeSession = session
    const settlement = activeSession.request(intent)
    resizeHolePreviewPendingRef.current = settlement
    void settlement.then((result) => {
      if (resizeHolePreviewSessionRef.current !== activeSession) return
      if (result.status === 'ready') {
        setResizeHolePickMode((current) => resizeHoleModeMatchesIntent(current, intent)
          ? { ...current, preview: { status: 'ready', message: workbenchText('SolidsWorkbenchPage.previewReady', { value1: String(holeEditValueText(intent.payload)) }) } }
          : current)
      } else if (result.status === 'refused' || result.status === 'error') {
        if (result.status === 'error') {
          resizeHolePreviewSessionRef.current = null
          resizeHolePreviewIntentRef.current = null
          resizeHolePreviewPendingRef.current = null
          resizeHolePreviewSourceBodyIdRef.current = null
        }
        setResizeHolePickMode((current) => resizeHoleModeMatchesIntent(current, intent)
          ? { ...current, preview: { status: 'refused', message: result.reason } }
          : current)
      }
    })
  }, [cancelResizeHolePreviewSession, createResizeHolePreviewSession, resizeHoleModeMatchesIntent])

  const buildResizeHolePreviewIntent = useCallback((
    armed: Extract<ResizeHolePickMode, { kind: 'armed' }>,
    values: HoleEditValues,
  ): ResizeHolePreviewIntent => {
    const featureId = armed.editFeatureId ?? nextId(dag, 'F')
    const { newDiameter, delta, depth, move } = values
    return {
      featureId,
      payload: {
        opType: 'resizeHole',
        ownerId: armed.ownerId,
        featureKey: armed.featureKey,
        currentDiameter: armed.currentDiameter,
        newDiameter,
        delta,
        ...(depth ?? {}),
        ...(move ?? {}),
        ...(armed.step === 'counterbore' ? { holeStep: 'counterbore' as const } : {}),
        name: move !== undefined ? workbenchText('MoveHoleEntry.applied', { translation: move.translation.join(', ') }) : armed.step === 'counterbore'
          ? depth === undefined
            ? workbenchText('SolidsWorkbenchPage.resizeCounterboreToMm', { newDiameter: String(newDiameter) })
            : workbenchText('SolidsWorkbenchPage.counterboreDepthMm', { newDepth: String(depth.newDepth) })
          : depth === undefined
            ? workbenchText('SolidsWorkbenchPage.resizeHoleToMm', { newDiameter: String(newDiameter) })
            : depth.newDepth === 'through' ? workbenchText('SolidsWorkbenchPage.holeDepthThrough') : workbenchText('SolidsWorkbenchPage.holeDepthMm', { newDepth: String(depth.newDepth) }),
      },
    }
  }, [dag])

  const restoreResizeHoleSelection = useCallback((retireSnapshot: boolean): void => {
    const snapshot = resizeHoleSelectionRestoreRef.current
    if (snapshot === null) return
    pickHighlightSelectionRef.current.selectMany(snapshot.selected)
    pickHighlightSelectionRef.current.setHover(snapshot.hovered)
    if (retireSnapshot) resizeHoleSelectionRestoreRef.current = null
    bumpUi4Repaint()
  }, [bumpUi4Repaint])

  const beginResizeHoleInteraction = useCallback((field?: 'depth' | 'move'): void => {
    resizeHoleEditResolveRef.current++
    if (resizeHoleSelectionRestoreRef.current === null) {
      resizeHoleSelectionRestoreRef.current = {
        selected: [...pickHighlightSelectionRef.current.selection],
        hovered: pickHighlightSelectionRef.current.hovered,
      }
    }
    pickHighlightSelectionRef.current.clearSelection()
    pickHighlightSelectionRef.current.setHover(null)
    bumpUi4Repaint()
    setResizeHolePickMode({ kind: 'arm', field: field ?? committedDialogSetting<'depth' | undefined>(dag, 'resize-hole', 'field', undefined) })
  }, [bumpUi4Repaint, dag])

  const finishResizeHoleInteraction = useCallback((): void => {
    if (resizeHoleAdoptionPendingRef.current) return
    resizeHoleEditResolveRef.current++
    void cancelResizeHolePreviewSession(false)
    setResizeHoleEditRequest(null)
    skipNextDressUpSelectionClearRef.current = true
    restoreResizeHoleSelection(true)
    setResizeHolePickMode({ kind: 'none' })
  }, [cancelResizeHolePreviewSession, restoreResizeHoleSelection])

  /** Tool/dialog ownership changes retire Resize Hole synchronously first.
   *  cancelResizeHolePreviewSession clears its refs, generation, scratch
   *  presentation, and source visibility before its first await; selection
   *  restoration and disarm then happen in this same event turn. */
  const runAfterResizeHoleToolSwitch = useCallback((next: () => void): void => {
    if (resizeHoleAdoptionPendingRef.current) return
    if (resizeHolePickMode.kind !== 'none') finishResizeHoleInteraction()
    next()
  }, [finishResizeHoleInteraction, resizeHolePickMode.kind])

  const cancelResizeHoleSelection = useCallback((): void => {
    if (resizeHoleAdoptionPendingRef.current) return
    void cancelResizeHolePreviewSession(false)
    restoreResizeHoleSelection(false)
    setResizeHolePickMode((current) => ({ kind: 'arm', field: current.kind === 'none' ? undefined : current.field }))
  }, [cancelResizeHolePreviewSession, restoreResizeHoleSelection])

  const beginResizeHoleSelection = useCallback((selection: Omit<Extract<ResizeHolePickMode, { kind: 'armed' }>, 'kind' | 'draft' | 'preview'>): void => {
    if (resizeHoleAdoptionPendingRef.current) return
    resizeHoleEditResolveRef.current++
    void cancelResizeHolePreviewSession(false)
    const currentDraft = selection.field === 'move' ? selection.editInitialMove ?? '0,0,0' : selection.field === 'depth' && selection.currentDepth !== undefined
      ? selection.editInitialDepth ?? (selection.currentThrough === true ? 'through' : String(selection.currentDepth))
      : String(selection.editInitialDiameter ?? selection.currentDiameter)
    const draft = selection.editFeatureId !== undefined
      ? currentDraft : resizeHoleDefault(dag, selection.field, currentDraft, selection.step)
    const seeded: Extract<ResizeHolePickMode, { kind: 'armed' }> = {
      kind: 'armed',
      ...selection,
      draft,
      preview: { status: 'idle', message: '' },
    }
    const validation = validateArmedHoleDraft(seeded, draft)
    const intent = validation.ok ? buildResizeHolePreviewIntent(seeded, validation.values) : undefined
    const armed: Extract<ResizeHolePickMode, { kind: 'armed' }> = {
      ...seeded,
      preview: intent !== undefined
        ? { status: 'pending', message: workbenchText('SolidsWorkbenchPage.buildingPreview', { value1: String(holeEditShortText(intent.payload)) }) }
        : { status: 'idle', message: workbenchText('SolidsWorkbenchPage.previewIdle', { value1: String(validation.ok ? '' : validation.reason) }) },
    }
    setResizeHolePickMode(armed)
    if (intent !== undefined) handleResizeHolePreviewIntent(intent)
  }, [buildResizeHolePreviewIntent, cancelResizeHolePreviewSession, dag, handleResizeHolePreviewIntent])

  const handleResizeHoleDraftChange = useCallback((draft: string): void => {
    if (resizeHolePickMode.kind !== 'armed' || resizeHoleAdoptionPendingRef.current) return
    const armed = { ...resizeHolePickMode, draft }
    const validation = validateArmedHoleDraft(armed, draft)
    if (!validation.ok) {
      void cancelResizeHolePreviewSession(false)
      setResizeHolePickMode({
        ...armed,
        preview: { status: 'refused', message: workbenchText('SolidsWorkbenchPage.resizeHolePreviewUnavailable', { reason: String(validation.reason) }) },
      })
      return
    }
    const intent = buildResizeHolePreviewIntent(armed, validation.values)
    setResizeHolePickMode({
      ...armed,
      preview: { status: 'pending', message: workbenchText('SolidsWorkbenchPage.buildingPreview', { value1: String(holeEditShortText(intent.payload)) }) },
    })
    handleResizeHolePreviewIntent(intent)
  }, [buildResizeHolePreviewIntent, cancelResizeHolePreviewSession, handleResizeHolePreviewIntent, resizeHolePickMode])

  /** WO-2091: the Resize hole hint's Depth/Diameter switch. Armed on a hole,
   *  it re-seeds the entry on the SAME hole for the other field. */
  const handleResizeHoleFieldToggle = useCallback((): void => {
    if (resizeHoleAdoptionPendingRef.current) return
    const current = resizeHolePickMode
    if (current.kind === 'none') return
    const field = current.field === 'depth' ? undefined : 'depth' as const
    if (current.kind === 'arm') {
      setResizeHolePickMode({ kind: 'arm', field })
      return
    }
    const { ownerId, featureKey, faceIds, currentDiameter, anchorPoint, currentDepth, currentThrough, editFeatureId, step } = current
    beginResizeHoleSelection({
      ownerId, featureKey, faceIds, currentDiameter, anchorPoint,
      ...(currentDepth !== undefined ? { currentDepth, currentThrough } : {}),
      ...(step !== undefined ? { step } : {}),
      ...(field === 'depth' ? { field } : {}),
      ...(editFeatureId !== undefined ? { editFeatureId } : {}),
    })
  }, [beginResizeHoleSelection, resizeHolePickMode])

  const resizeHolePreviewOpen = resizeHolePickMode.kind === 'armed'
  useEffect(() => {
    if (!resizeHolePreviewOpen) void cancelResizeHolePreviewSession(false)
  }, [cancelResizeHolePreviewSession, resizeHolePreviewOpen])

  useEffect(() => () => {
    const session = resizeHolePreviewSessionRef.current
    resizeHolePreviewSessionRef.current = null
    if (session !== null) void session.cancel()
  }, [])
  return {
    createShellPreviewSession, handleShellPreviewIntent, shellPreviewOpen, materializeDefeaturePreFeature,
    cancelResizeHolePreviewSession, createResizeHolePreviewSession, resizeHoleModeMatchesIntent,
    handleResizeHolePreviewIntent, buildResizeHolePreviewIntent, restoreResizeHoleSelection,
    beginResizeHoleInteraction, finishResizeHoleInteraction, runAfterResizeHoleToolSwitch,
    cancelResizeHoleSelection, beginResizeHoleSelection, handleResizeHoleDraftChange,
    handleResizeHoleFieldToggle, resizeHolePreviewOpen,
  }
}
