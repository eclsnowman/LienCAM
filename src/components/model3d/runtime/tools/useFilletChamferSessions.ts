// WO-3300 (UI M2 W2-7a): Fillet and Chamfer preview sessions, and the Mirror preview.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { type DagNodeSnapshot, FeatureDag, applyFeatureDelta, RegenScheduler } from '../../../../doc'
import { RecordingElementMap } from '../../../../doc/documentHolder'
import { mirrorReplacePayload, replayBodyTransform, bodyTransformConsumes } from '../../../../doc/features/bodyTransform'
import type { BodyHandle, OpResult } from '../../../../geom/geom-service'
import { bodyTransformRefusalText, featurePatternRefusalText } from '../../../../lib/operatorLabels'
import { replayFeaturePattern, type FeaturePatternPayloadV1 } from '../../../../doc/features/featurePattern'
import { resolveExtrudePatternRecipe } from '../../../../doc/features/extrudePattern'
import { buildExtrudeRequest } from '../../workbench/extrudeParams'
import { resolveDrivenField } from '../../workbench/featureDimension'
import { resolveExtrudeSelection } from '../../workbench/regionSelector'
import type { FeaturePatternPreviewState } from '../../dialogs/FeaturePatternDialog'
import { liveBodyFeatureIds } from '../../bodyLineage'
import { progressiveTessellate } from '../../../../viewport3d'
import { inheritBodyAppearanceAtPublication } from '../../appearance'
import type { ChamferPreviewIntent } from '../../dialogs/ChamferDialog'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import type { FilletPreviewIntent } from '../../dialogs/FilletDialog'
import type { MirrorPreviewState, MirrorSelection } from '../../dialogs/MirrorDialog'
import { FeaturePreviewSession } from '../../featurePreviewSession'
import { migrateStoredFaceIds } from '../../workbench/faceIdMigration'
import { type ReplayWorld, MIRROR_PREVIEW_BODY_ID, FEATURE_PATTERN_PREVIEW_BODY_ID, type FilletPreviewBaseline, type FilletPreviewCandidate, type ChamferPreviewBaseline, type ChamferPreviewCandidate } from '../previewTypes'
import type { WorkbenchScope8 } from '../scope'
import { extrudePlaneDef } from '../workbenchBasics'
import { isIndependentBodyCopy } from '../../../../doc/features/bodyDependencies'
import { directConsumersOf, upperFirst, regenDiagnosticsReason, upstreamFeatureIds } from '../workbenchDiagnostics'
import { useMemo, useState, useRef, useCallback, useEffect } from 'react'
import { announcePreviewRequest } from '../previewStatus'

export function useFilletChamferSessions(scope: Pick<WorkbenchScope8, 'appearanceStoreRef' | 'bodyHandlesRef' | 'bumpUi4Repaint' | 'cacheRef' | 'chamferAdoptionPendingRef' | 'chamferEditPickPresentationRestoreRef' | 'chamferPreviewIntentRef' | 'chamferPreviewPageGenerationRef' | 'chamferPreviewSelectionRestoreRef' | 'chamferPreviewSessionRef' | 'chamferPreviewShownRef' | 'chamferPreviewSourceBodyIdRef' | 'clientRef' | 'dag' | 'dialog' | 'disposePriorReplayHandle' | 'dressUpPickMode' | 'evictStaleBodyMesh' | 'filletEditPickPresentationRestoreRef' | 'filletPreviewIntentRef' | 'filletPreviewPageGenerationRef' | 'filletPreviewSelectionRestoreRef' | 'filletPreviewSessionRef' | 'filletPreviewShownRef' | 'filletPreviewSourceBodyIdRef' | 'history' | 'makeReplayExecutor' | 'map' | 'paintCachedBody' | 'paintChamferPreviewGuarded' | 'paintFeatureBody' | 'paintFilletPreviewGuarded' | 'pickHighlightSelectionRef' | 'recomputeSketchProfile' | 'recomputeSketchProfileInDag' | 'renderedPreviewSourceId' | 'restoreChamferEditPickPresentation' | 'restoreChamferPreviewPresentation' | 'restoreFilletEditPickPresentation' | 'restoreFilletPreviewPresentation' | 'restoreShellEditPickPresentation' | 'restoreShellPreviewPresentation' | 'runtimeRef' | 'scheduler' | 'setChamferPreviewState' | 'setDefeatureSourcePresentationVisible' | 'setFeatureVisible' | 'setFilletPreviewState' | 'setShellPreviewState' | 'shellEditPickPresentationRestoreRef' | 'shellPreviewIntentRef' | 'shellPreviewPageGenerationRef' | 'shellPreviewSelectionRestoreRef' | 'shellPreviewSessionRef' | 'shellPreviewSourceBodyIdRef' | 'skipNextDressUpSelectionClearRef' | 'syncChamferPreviewGhost' | 'syncFilletPreviewGhost' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>) {
  const {
    appearanceStoreRef, bodyHandlesRef, bumpUi4Repaint, cacheRef, chamferAdoptionPendingRef,
    chamferEditPickPresentationRestoreRef, chamferPreviewIntentRef, chamferPreviewPageGenerationRef,
    chamferPreviewSelectionRestoreRef, chamferPreviewSessionRef, chamferPreviewShownRef, chamferPreviewSourceBodyIdRef, clientRef, dag,
    dialog, disposePriorReplayHandle, dressUpPickMode, evictStaleBodyMesh,
    filletEditPickPresentationRestoreRef, filletPreviewIntentRef, filletPreviewPageGenerationRef,
    filletPreviewSelectionRestoreRef, filletPreviewSessionRef, filletPreviewShownRef, filletPreviewSourceBodyIdRef, history,
    makeReplayExecutor, map, paintCachedBody, paintChamferPreviewGuarded, paintFeatureBody,
    paintFilletPreviewGuarded, pickHighlightSelectionRef, recomputeSketchProfile, recomputeSketchProfileInDag,
    renderedPreviewSourceId, restoreChamferEditPickPresentation, restoreChamferPreviewPresentation,
    restoreFilletEditPickPresentation, restoreFilletPreviewPresentation, restoreShellEditPickPresentation,
    restoreShellPreviewPresentation, runtimeRef, scheduler, setChamferPreviewState,
    setDefeatureSourcePresentationVisible, setFeatureVisible, setFilletPreviewState, setShellPreviewState,
    shellEditPickPresentationRestoreRef, shellPreviewIntentRef, shellPreviewPageGenerationRef,
    shellPreviewSelectionRestoreRef, shellPreviewSessionRef, shellPreviewSourceBodyIdRef,
    skipNextDressUpSelectionClearRef, syncChamferPreviewGhost, syncFilletPreviewGhost, visibilityStoreRef,
    visibleRef, workbenchText
  } = scope
  const liveReplayWorld = useMemo<ReplayWorld>(() => ({
    dag,
    map,
    scheduler,
    bodyHandles: bodyHandlesRef.current,
    setFeatureVisible,
    disposePriorReplayHandle,
    disposeHandle: async (handle) => {
      const client = clientRef.current
      if (client !== null) await client.dispose(handle).catch(() => undefined)
    },
    ownHandle: () => undefined,
    // WO-3245: a Mirror's New body copy is its own body - it never borrows the
    // source's colour, so recolouring either one leaves the other alone.
    inheritBodyAppearance: (node) => isIndependentBodyCopy(node.payload) ? undefined : inheritBodyAppearanceAtPublication(appearanceStoreRef.current, dag, node),
    publishBody: (featureId, handle) => paintFeatureBody(featureId, handle),
    migrateFaceIds: (delta) => {
      migrateStoredFaceIds(delta, {
        selection: pickHighlightSelectionRef.current,
        appearance: appearanceStoreRef.current,
        visibility: visibilityStoreRef.current,
      })
    },
    recomputeSketchProfile,
  }), [dag, map, scheduler, setFeatureVisible, disposePriorReplayHandle, paintFeatureBody, recomputeSketchProfile])

  const executor = useMemo(() => makeReplayExecutor(liveReplayWorld), [makeReplayExecutor, liveReplayWorld])

  // WO-3244: the Mirror dialog's preview - the same adapter and kernel op the
  // replay runs, on the source's current handle, painted as a preview body.
  // Nothing reaches history, the source stays shown, and a newer choice (or
  // closing the dialog) retires the older preview and its handle.
  const [mirrorPreview, setMirrorPreview] = useState<MirrorPreviewState>({ kind: 'idle' })
  const mirrorPreviewRef = useRef<{ generation: number; handle: BodyHandle | null }>({ generation: 0, handle: null })
  const handleMirrorSelectionChange = useCallback((selection: MirrorSelection | null): void => {
    const state = mirrorPreviewRef.current
    const generation = ++state.generation
    const isCurrent = (): boolean => mirrorPreviewRef.current.generation === generation
    const client = clientRef.current
    const prior = state.handle
    state.handle = null
    evictStaleBodyMesh(MIRROR_PREVIEW_BODY_ID)
    runtimeRef.current?.requestRender()
    if (prior !== null) void client?.dispose(prior).catch(() => undefined)
    if (selection === null || client === null) {
      setMirrorPreview({ kind: 'idle' })
      return
    }
    setMirrorPreview({ kind: 'building' })
    void (async () => {
      const payload = mirrorReplacePayload({ ...selection, name: '' })
      const result = await replayBodyTransform(
        { id: 'mirror-preview', kind: 'feature', consumes: bodyTransformConsumes(payload), refs: [], payload: { ...payload }, degraded: false, diagnostics: [], lastGoodBoundTo: {} } as unknown as DagNodeSnapshot,
        {
          client,
          lookupLiveBody: (id) => bodyHandlesRef.current.get(id),
          resolvePlane: (id) => extrudePlaneDef(dag, id, scheduler.statusOf(id)),
          refusalText: bodyTransformRefusalText,
        },
      )
      if (!isCurrent()) {
        if (result.body !== undefined) await client.dispose(result.body).catch(() => undefined)
        return
      }
      if (!result.ok || result.body === undefined) {
        const reason = result.diagnostics.find((d) => typeof d.params?.reason === 'string')?.params?.reason
        setMirrorPreview({ kind: 'failed', message: typeof reason === 'string' ? reason : result.diagnostics.map((d) => d.code).join(', ') })
        return
      }
      mirrorPreviewRef.current.handle = result.body
      const stale = new Error('stale mirror preview')
      try {
        await progressiveTessellate(client, cacheRef.current, MIRROR_PREVIEW_BODY_ID, result.body, (_phase, cachedBody) => {
          if (!isCurrent()) throw stale
          paintCachedBody(MIRROR_PREVIEW_BODY_ID, cachedBody)
        })
      } catch (error) {
        if (!isCurrent() || error === stale) return
        setMirrorPreview({ kind: 'failed', message: error instanceof Error ? error.message : String(error) })
        return
      }
      if (isCurrent()) setMirrorPreview({ kind: 'ready' })
    })()
  }, [dag, scheduler, evictStaleBodyMesh, paintCachedBody])

  // WO-3247: the Feature Pattern dialog's preview - the same adapter and
  // kernel ops the replay runs, on the target's current handle with the live
  // element map, painted as a preview body. The live body showing the target
  // is hidden while the preview stands in for it and shown again when the
  // preview retires (Apply's replay then hides it for good). Nothing reaches
  // history; a newer choice (or closing the dialog) retires the older preview
  // and its handle.
  const [featurePatternPreview, setFeaturePatternPreview] = useState<FeaturePatternPreviewState>({ kind: 'idle' })
  const featurePatternPreviewRef = useRef<{ generation: number; handle: BodyHandle | null; hidden: Array<[string, boolean]> }>({ generation: 0, handle: null, hidden: [] })
  const handleFeaturePatternPayloadChange = useCallback((payload: FeaturePatternPayloadV1 | null, featureId?: string): void => {
    const state = featurePatternPreviewRef.current
    const generation = ++state.generation
    const isCurrent = (): boolean => featurePatternPreviewRef.current.generation === generation
    const client = clientRef.current
    const prior = state.handle
    state.handle = null
    evictStaleBodyMesh(FEATURE_PATTERN_PREVIEW_BODY_ID)
    for (const [id, visible] of state.hidden) setFeatureVisible(id, visible)
    state.hidden = []
    runtimeRef.current?.requestRender()
    if (prior !== null) void client?.dispose(prior).catch(() => undefined)
    if (payload === null || client === null) {
      setFeaturePatternPreview({ kind: 'idle' })
      return
    }
    setFeaturePatternPreview({ kind: 'building' })
    void (async () => {
      const result = await replayFeaturePattern(
        { id: featureId ?? 'feature-pattern-preview', payload: { ...payload } },
        {
          dag,
          map,
          client,
          lookupLiveBody: (id) => bodyHandlesRef.current.get(id),
          // WO-3248 (main): the preview of a blind Extrude cut pattern
          resolveExtrudeRecipe: (seed, target) => resolveExtrudePatternRecipe(dag, seed, target, { buildExtrudeRequest, resolveDrivenField, resolveExtrudeSelection }),
          refusalText: featurePatternRefusalText,
          isCancelled: () => !isCurrent(),
        },
      )
      if (!isCurrent()) {
        if (result.body !== undefined) await client.dispose(result.body).catch(() => undefined)
        return
      }
      if (!result.ok || result.body === undefined) {
        const reason = result.diagnostics.find((d) => typeof d.params?.reason === 'string')?.params?.reason
        setFeaturePatternPreview({ kind: 'failed', message: typeof reason === 'string' ? reason : result.diagnostics.map((d) => d.code).join(', ') })
        return
      }
      featurePatternPreviewRef.current.handle = result.body
      const stale = new Error('stale feature pattern preview')
      try {
        await progressiveTessellate(client, cacheRef.current, FEATURE_PATTERN_PREVIEW_BODY_ID, result.body, (_phase, cachedBody) => {
          if (!isCurrent()) throw stale
          paintCachedBody(FEATURE_PATTERN_PREVIEW_BODY_ID, cachedBody)
        })
      } catch (error) {
        if (!isCurrent() || error === stale) return
        setFeaturePatternPreview({ kind: 'failed', message: error instanceof Error ? error.message : String(error) })
        return
      }
      if (!isCurrent()) return
      // The live body that shows the target (the target, or a later body
      // built from it) steps aside for the preview.
      const shown = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
        .filter((id) => id === payload.targetBodyId || upstreamFeatureIds(dag, id).has(payload.targetBodyId))
      featurePatternPreviewRef.current.hidden = shown.map((id) => [id, visibleRef.current.get(id) ?? true])
      for (const id of shown) setFeatureVisible(id, false)
      setFeaturePatternPreview({ kind: 'ready' })
    })()
  }, [dag, map, evictStaleBodyMesh, paintCachedBody, setFeatureVisible])
  const featurePatternEditId = dialog.kind === 'feature-pattern' && dialog.mode === 'edit' ? dialog.featureId : undefined
  const handleFeaturePatternDialogPayload = useCallback(
    (payload: FeaturePatternPayloadV1 | null) => handleFeaturePatternPayloadChange(payload, featurePatternEditId),
    [handleFeaturePatternPayloadChange, featurePatternEditId],
  )

  const cancelFilletPreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = filletPreviewSessionRef.current
    const retiringSourceBodyId = filletPreviewSourceBodyIdRef.current
    filletPreviewSessionRef.current = null
    filletPreviewIntentRef.current = null
    filletPreviewPageGenerationRef.current += 1
    filletPreviewSourceBodyIdRef.current = null
    restoreFilletPreviewPresentation(retiringSourceBodyId)
    if (resetState) setFilletPreviewState({ status: 'idle' })
    if (session !== null) await session.cancel()
  }, [restoreFilletPreviewPresentation])

  const restoreFilletPreviewSelection = useCallback((): void => {
    const snapshot = filletPreviewSelectionRestoreRef.current
    if (snapshot === null) return
    filletPreviewSelectionRestoreRef.current = null
    pickHighlightSelectionRef.current.selectMany(snapshot.selected)
    pickHighlightSelectionRef.current.setHover(snapshot.hovered)
    bumpUi4Repaint()
  }, [bumpUi4Repaint])

  const createFilletPreviewSession = useCallback((firstIntent: FilletPreviewIntent): FeaturePreviewSession<
    FilletPreviewBaseline,
    FilletPreviewIntent,
    BodyHandle,
    FilletPreviewCandidate
  > | null => {
    const client = clientRef.current
    const sourceHandle = bodyHandlesRef.current.get(firstIntent.payload.ownerId)
    if (client === null || sourceHandle === undefined) return null
    const stableSourceHandle = sourceHandle
    const existingFeature = dag.getNode(firstIntent.featureId)
    const mode: FilletPreviewBaseline['mode'] = existingFeature?.payload.opType === 'fillet' ? 'edit' : 'create'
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
    const selectionSnapshot = filletPreviewSelectionRestoreRef.current ?? {
      selected: [...pickHighlightSelectionRef.current.selection],
      hovered: pickHighlightSelectionRef.current.hovered,
    }
    filletPreviewSelectionRestoreRef.current = selectionSnapshot
    const baseline: FilletPreviewBaseline = {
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
    const pageGeneration = ++filletPreviewPageGenerationRef.current
    filletPreviewSourceBodyIdRef.current = baseline.presentationSourceId

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      materializePreFeature: async (captured) => {
        if (
          dag.serialize() !== captured.snapshot.dag ||
          bodyHandlesRef.current.get(captured.snapshot.ownerId) !== stableSourceHandle
        ) throw new Error(workbenchText('SolidsWorkbenchPage.filletPreviewRefusedTheSourceModelChanged'))
        return client.restoreBody(await client.serializeBody(stableSourceHandle), ownerDelta)
      },
      evaluate: async ({ snapshot, intent, preFeature }) => {
        if (intent.featureId !== snapshot.featureId || intent.payload.ownerId !== snapshot.ownerId) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.filletPreviewRefusedFeatureOrSourceIdentityChanged') }
        }
        const candidateDag = FeatureDag.restore(snapshot.dag)
        candidateDag.restoreRollbackState({ featureOrder: snapshot.featureOrder, marker: snapshot.rollbackMarker })
        if (snapshot.mode === 'edit') {
          new EditFeaturePayloadCommand(intent.featureId, { ...intent.payload }, [intent.payload.ownerId], []).do(candidateDag)
          candidateDag.setRollbackMarker({ kind: 'after', nodeId: intent.featureId })
        } else {
          createFeatureCommand(candidateDag, {
            id: intent.featureId,
            kind: 'feature',
            consumes: [intent.payload.ownerId],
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
          // WO-2093: the strip already reads "Fillet ..."; the plain reason alone fits it.
          const reason = pass.cancelled
            ? workbenchText('SolidsWorkbenchPage.filletPreviewWasSuperseded')
            : upperFirst(regenDiagnosticsReason(candidateScheduler.diagnosticsOf(intent.featureId)))
          return { ok: false, reason }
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
          filletPreviewPageGenerationRef.current === pageGeneration && isCurrent()
        if (!isOwnedAndCurrent()) return
        await paintFilletPreviewGuarded(candidate.body, isOwnedAndCurrent)
        if (!isOwnedAndCurrent()) return
        syncFilletPreviewGhost(baseline.presentationSourceId)
        setDefeatureSourcePresentationVisible(baseline.presentationSourceId, false)
      },
      disposeCandidate: (candidate) => client.dispose(candidate.body).catch(() => undefined),
      disposePreFeature: (handle) => client.dispose(handle).catch(() => undefined),
      restoreOriginal: () => {
        if (filletPreviewPageGenerationRef.current === pageGeneration) {
          restoreFilletPreviewPresentation(baseline.presentationSourceId)
        }
      },
    })
  }, [dag, history, makeReplayExecutor, map, paintFilletPreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId, restoreFilletPreviewPresentation, setDefeatureSourcePresentationVisible, syncFilletPreviewGhost])

  const handleFilletPreviewIntent = useCallback((intent: FilletPreviewIntent | null): void => {
    if (intent === null) {
      void cancelFilletPreviewSession()
      return
    }
    let session = filletPreviewSessionRef.current
    const priorIntent = filletPreviewIntentRef.current
    if (
      session !== null &&
      priorIntent !== null &&
      (priorIntent.featureId !== intent.featureId || priorIntent.payload.ownerId !== intent.payload.ownerId)
    ) {
      void cancelFilletPreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createFilletPreviewSession(intent)
      if (session === null) {
        setFilletPreviewState({ status: 'refused', message: workbenchText('SolidsWorkbenchPage.filletPreviewRefusedTheSourceBodyIsUnavailable') })
        return
      }
      filletPreviewSessionRef.current = session
    }
    filletPreviewIntentRef.current = intent
    const activeSession = session
    // P2-31: during a handle drag a preview replacing a ready one re-renders nothing (runtime/previewStatus.ts)
    const settle = announcePreviewRequest(
      { shown: () => filletPreviewShownRef.current, set: setFilletPreviewState },
      () => filletPreviewSessionRef.current === activeSession && filletPreviewIntentRef.current === intent,
    )
    void activeSession.request(intent).then((result) => {
      if (filletPreviewSessionRef.current !== activeSession) return
      settle(result)
    })
  }, [cancelFilletPreviewSession, createFilletPreviewSession])

  const filletPreviewOpen = dialog.kind === 'fillet'
  useEffect(() => {
    if (!filletPreviewOpen) void cancelFilletPreviewSession()
  }, [cancelFilletPreviewSession, filletPreviewOpen])

  useEffect(() => () => {
    const session = filletPreviewSessionRef.current
    filletPreviewSessionRef.current = null
    restoreFilletEditPickPresentation()
    if (session !== null) void session.cancel()
  }, [restoreFilletEditPickPresentation])

  const cancelChamferPreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = chamferPreviewSessionRef.current
    const retiringSourceBodyId = chamferPreviewSourceBodyIdRef.current
    chamferPreviewSessionRef.current = null
    chamferPreviewIntentRef.current = null
    chamferPreviewPageGenerationRef.current += 1
    chamferPreviewSourceBodyIdRef.current = null
    restoreChamferPreviewPresentation(retiringSourceBodyId)
    if (resetState) setChamferPreviewState({ status: 'idle' })
    if (session !== null) await session.cancel()
  }, [restoreChamferPreviewPresentation])

  const restoreChamferPreviewSelection = useCallback((): void => {
    const snapshot = chamferPreviewSelectionRestoreRef.current
    if (snapshot === null) return
    chamferPreviewSelectionRestoreRef.current = null
    pickHighlightSelectionRef.current.selectMany(snapshot.selected)
    pickHighlightSelectionRef.current.setHover(snapshot.hovered)
    bumpUi4Repaint()
  }, [bumpUi4Repaint])

  const finishChamferInteraction = useCallback((): void => {
    if (
      chamferEditPickPresentationRestoreRef.current === null &&
      chamferPreviewSelectionRestoreRef.current === null
    ) return
    if (dressUpPickMode.kind !== 'none') skipNextDressUpSelectionClearRef.current = true
    restoreChamferEditPickPresentation()
    restoreChamferPreviewSelection()
  }, [dressUpPickMode.kind, restoreChamferEditPickPresentation, restoreChamferPreviewSelection])

  const finishFilletInteraction = useCallback((): void => {
    if (
      filletEditPickPresentationRestoreRef.current === null &&
      filletPreviewSelectionRestoreRef.current === null
    ) return
    if (dressUpPickMode.kind !== 'none') skipNextDressUpSelectionClearRef.current = true
    restoreFilletEditPickPresentation()
    restoreFilletPreviewSelection()
  }, [dressUpPickMode.kind, restoreFilletEditPickPresentation, restoreFilletPreviewSelection])

  const createChamferPreviewSession = useCallback((firstIntent: ChamferPreviewIntent): FeaturePreviewSession<
    ChamferPreviewBaseline,
    ChamferPreviewIntent,
    BodyHandle,
    ChamferPreviewCandidate
  > | null => {
    const client = clientRef.current
    const sourceHandle = bodyHandlesRef.current.get(firstIntent.payload.ownerId)
    if (client === null || sourceHandle === undefined) return null
    const stableSourceHandle = sourceHandle
    const existingFeature = dag.getNode(firstIntent.featureId)
    const mode: ChamferPreviewBaseline['mode'] = existingFeature?.payload.opType === 'chamfer' ? 'edit' : 'create'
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
    const selectionSnapshot = chamferPreviewSelectionRestoreRef.current ?? {
      selected: [...pickHighlightSelectionRef.current.selection],
      hovered: pickHighlightSelectionRef.current.hovered,
    }
    chamferPreviewSelectionRestoreRef.current = selectionSnapshot
    const baseline: ChamferPreviewBaseline = {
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
    const pageGeneration = ++chamferPreviewPageGenerationRef.current
    chamferPreviewSourceBodyIdRef.current = baseline.presentationSourceId

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      materializePreFeature: async (captured) => {
        if (
          dag.serialize() !== captured.snapshot.dag ||
          bodyHandlesRef.current.get(captured.snapshot.ownerId) !== stableSourceHandle
        ) throw new Error(workbenchText('SolidsWorkbenchPage.chamferPreviewRefusedTheSourceModelChanged'))
        return client.restoreBody(await client.serializeBody(stableSourceHandle), ownerDelta)
      },
      evaluate: async ({ snapshot, intent, preFeature }) => {
        if (intent.featureId !== snapshot.featureId || intent.payload.ownerId !== snapshot.ownerId) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.chamferPreviewRefusedFeatureOrSourceIdentityChanged') }
        }
        const candidateDag = FeatureDag.restore(snapshot.dag)
        candidateDag.restoreRollbackState({ featureOrder: snapshot.featureOrder, marker: snapshot.rollbackMarker })
        if (snapshot.mode === 'edit') {
          new EditFeaturePayloadCommand(intent.featureId, { ...intent.payload }, [intent.payload.ownerId], []).do(candidateDag)
          candidateDag.setRollbackMarker({ kind: 'after', nodeId: intent.featureId })
        } else {
          createFeatureCommand(candidateDag, {
            id: intent.featureId,
            kind: 'feature',
            consumes: [intent.payload.ownerId],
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
          // WO-2093: the strip already reads "Chamfer ..."; the plain reason alone fits it.
          const reason = pass.cancelled
            ? workbenchText('SolidsWorkbenchPage.chamferPreviewWasSuperseded')
            : upperFirst(regenDiagnosticsReason(candidateScheduler.diagnosticsOf(intent.featureId)))
          return { ok: false, reason }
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
          chamferPreviewPageGenerationRef.current === pageGeneration && isCurrent()
        if (!isOwnedAndCurrent()) return
        await paintChamferPreviewGuarded(candidate.body, isOwnedAndCurrent)
        if (!isOwnedAndCurrent()) return
        syncChamferPreviewGhost(baseline.presentationSourceId)
        setDefeatureSourcePresentationVisible(baseline.presentationSourceId, false)
      },
      disposeCandidate: (candidate) => client.dispose(candidate.body).catch(() => undefined),
      disposePreFeature: (handle) => client.dispose(handle).catch(() => undefined),
      restoreOriginal: () => {
        if (chamferPreviewPageGenerationRef.current === pageGeneration) {
          restoreChamferPreviewPresentation(baseline.presentationSourceId)
        }
      },
    })
  }, [dag, history, makeReplayExecutor, map, paintChamferPreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId, restoreChamferPreviewPresentation, setDefeatureSourcePresentationVisible, syncChamferPreviewGhost])

  const handleChamferPreviewIntent = useCallback((intent: ChamferPreviewIntent | null): void => {
    // Apply owns the transferred candidate until adoption and downstream
    // replay finish. A viewport-driven intent change must not replace/cancel
    // that terminal session and orphan the handle now owned by Apply.
    if (chamferAdoptionPendingRef.current) return
    if (intent === null) {
      void cancelChamferPreviewSession()
      return
    }
    let session = chamferPreviewSessionRef.current
    const priorIntent = chamferPreviewIntentRef.current
    if (
      session !== null &&
      priorIntent !== null &&
      (priorIntent.featureId !== intent.featureId || priorIntent.payload.ownerId !== intent.payload.ownerId)
    ) {
      void cancelChamferPreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createChamferPreviewSession(intent)
      if (session === null) {
        setChamferPreviewState({ status: 'refused', message: workbenchText('SolidsWorkbenchPage.chamferPreviewRefusedTheSourceBodyIsUnavailable') })
        return
      }
      chamferPreviewSessionRef.current = session
    }
    chamferPreviewIntentRef.current = intent
    const activeSession = session
    // P2-31: during a handle drag a preview replacing a ready one re-renders nothing (runtime/previewStatus.ts)
    const settle = announcePreviewRequest(
      { shown: () => chamferPreviewShownRef.current, set: setChamferPreviewState },
      () => chamferPreviewSessionRef.current === activeSession && chamferPreviewIntentRef.current === intent,
    )
    void activeSession.request(intent).then((result) => {
      if (chamferPreviewSessionRef.current !== activeSession) return
      settle(result)
    })
  }, [cancelChamferPreviewSession, createChamferPreviewSession])

  const chamferPreviewOpen = dialog.kind === 'chamfer'
  useEffect(() => {
    if (!chamferPreviewOpen) void cancelChamferPreviewSession()
  }, [cancelChamferPreviewSession, chamferPreviewOpen])

  useEffect(() => () => {
    const session = chamferPreviewSessionRef.current
    chamferPreviewSessionRef.current = null
    restoreChamferEditPickPresentation()
    if (session !== null) void session.cancel()
  }, [restoreChamferEditPickPresentation])

  const cancelShellPreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = shellPreviewSessionRef.current
    const retiringSourceBodyId = shellPreviewSourceBodyIdRef.current
    shellPreviewSessionRef.current = null
    shellPreviewIntentRef.current = null
    shellPreviewPageGenerationRef.current += 1
    shellPreviewSourceBodyIdRef.current = null
    restoreShellPreviewPresentation(retiringSourceBodyId)
    if (resetState) setShellPreviewState({ status: 'idle' })
    if (session !== null) await session.cancel()
  }, [restoreShellPreviewPresentation])

  const restoreShellPreviewSelection = useCallback((): void => {
    const snapshot = shellPreviewSelectionRestoreRef.current
    if (snapshot === null) return
    shellPreviewSelectionRestoreRef.current = null
    pickHighlightSelectionRef.current.selectMany(snapshot.selected)
    pickHighlightSelectionRef.current.setHover(snapshot.hovered)
    bumpUi4Repaint()
  }, [bumpUi4Repaint])

  const finishShellInteraction = useCallback((): void => {
    if (
      shellEditPickPresentationRestoreRef.current === null &&
      shellPreviewSelectionRestoreRef.current === null
    ) return
    if (dressUpPickMode.kind !== 'none') skipNextDressUpSelectionClearRef.current = true
    restoreShellEditPickPresentation()
    restoreShellPreviewSelection()
  }, [dressUpPickMode.kind, restoreShellEditPickPresentation, restoreShellPreviewSelection])
  return {
    liveReplayWorld, executor, mirrorPreview, setMirrorPreview, mirrorPreviewRef, handleMirrorSelectionChange,
    featurePatternPreview, handleFeaturePatternPayloadChange, handleFeaturePatternDialogPayload,
    cancelFilletPreviewSession, restoreFilletPreviewSelection, createFilletPreviewSession,
    handleFilletPreviewIntent, filletPreviewOpen, cancelChamferPreviewSession, restoreChamferPreviewSelection,
    finishChamferInteraction, finishFilletInteraction, createChamferPreviewSession, handleChamferPreviewIntent,
    chamferPreviewOpen, cancelShellPreviewSession, restoreShellPreviewSelection, finishShellInteraction,
  }
}
