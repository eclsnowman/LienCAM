// WO-3300 (UI M2 W2-7a): Chamfer apply.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { Command } from '../../../../doc'
import { useCamStore } from '../../../../store'
import { GeometryCache, DISPLAY_TESS_QUALITY, attachHighlightAttributes, syncBodyEdgeOverlayGeometry, disposeBodyPresentation } from '../../../../viewport3d'
import type { PreparedCachedBody } from '../../../../viewport3d/GeometryCache'
import { inheritBodyAppearanceAtPublication } from '../../appearance'
import { featureLabel } from '../../bodyLineage'
import type { ChamferPreviewIntent } from '../../dialogs/ChamferDialog'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import { capturePristineGeometry } from '../../visibility'
import { migrateStoredFaceIds } from '../../workbench/faceIdMigration'
import { type ChamferPreviewCandidate, alreadyAppliedHistoryCommand } from '../previewTypes'
import type { WorkbenchScope13 } from '../scope'
import type { MeshPair } from '../workbenchBasics'
import { useCallback } from 'react'

export function useChamferApply(scope: Pick<WorkbenchScope13, 'appearanceStoreRef' | 'bodyHandlesRef' | 'cacheRef' | 'cancelChamferPreviewSession' | 'chamferAdoptionPendingRef' | 'chamferDownstreamReplayProbeRef' | 'chamferPreviewIntentRef' | 'chamferPreviewPageGenerationRef' | 'chamferPreviewSessionRef' | 'chamferPreviewSourceBodyIdRef' | 'chamferPreviewState' | 'clientRef' | 'createBodyMeshPair' | 'dag' | 'decorateChamferDialogIntent' | 'disposeChamferPreviewGhost' | 'evictStaleBodyMesh' | 'followLinkedProjections' | 'fullResync' | 'handleChamferPreviewIntent' | 'history' | 'map' | 'meshesRef' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'refreshBodiesList' | 'reresolveCamModelRefs' | 'restoreChamferPreviewPresentation' | 'runtimeRef' | 'scheduler' | 'setChamferAdoptionPending' | 'setChamferPreviewState' | 'setDagVersion' | 'setFeatureVisible' | 'setSelectedId' | 'syncCamModelBodies' | 'themeColorsRef' | 'touchedFutureRef' | 'touchedPastRef' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>) {
  const {
    appearanceStoreRef, bodyHandlesRef, cacheRef, cancelChamferPreviewSession, chamferAdoptionPendingRef,
    chamferDownstreamReplayProbeRef, chamferPreviewIntentRef, chamferPreviewPageGenerationRef,
    chamferPreviewSessionRef, chamferPreviewSourceBodyIdRef, chamferPreviewState, clientRef,
    createBodyMeshPair, dag, decorateChamferDialogIntent, disposeChamferPreviewGhost, evictStaleBodyMesh,
    followLinkedProjections, fullResync, handleChamferPreviewIntent, history, map, meshesRef,
    pickHighlightSelectionRef, pristineGeometryRef, refreshBodiesList, reresolveCamModelRefs,
    restoreChamferPreviewPresentation, runtimeRef, scheduler, setChamferAdoptionPending,
    setChamferPreviewState, setDagVersion, setFeatureVisible, setSelectedId, syncCamModelBodies,
    themeColorsRef, touchedFutureRef, touchedPastRef, visibilityStoreRef, visibleRef, workbenchText
  } = scope
  /** Publish the exact Chamfer body already accepted by scratch preview. */
  const handleChamferPreviewApply = useCallback(async (intent: ChamferPreviewIntent): Promise<string | undefined> => {
    const session = chamferPreviewSessionRef.current
    const activeIntent = chamferPreviewIntentRef.current
    const client = clientRef.current
    const runtime = runtimeRef.current
    if (session === null || activeIntent === null || client === null || runtime === null) {
      return workbenchText('SolidsWorkbenchPage.chamferApplyRefusedTheAcceptedPreviewIsNoLonger')
    }
    const intentStillMatches = (): boolean => {
      const current = chamferPreviewIntentRef.current
      return chamferPreviewSessionRef.current === session &&
        current !== null &&
        current.featureId === intent.featureId &&
        current.payload.ownerId === intent.payload.ownerId &&
        JSON.stringify(current.payload) === JSON.stringify(intent.payload)
    }
    if (!intentStillMatches() || chamferPreviewState.status !== 'ready') {
      return workbenchText('SolidsWorkbenchPage.chamferApplyRefusedThePreviewDoesNotMatchThe')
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
      await cancelChamferPreviewSession()
      return workbenchText('SolidsWorkbenchPage.chamferApplyRefusedTheModelChangedAfterThePreview')
    }

    if (chamferAdoptionPendingRef.current) {
      return workbenchText('SolidsWorkbenchPage.chamferApplyRefusedAnAcceptedChamferIsAlreadyBeing')
    }
    chamferAdoptionPendingRef.current = true
    setChamferAdoptionPending(true)
    try {
      let candidate: ChamferPreviewCandidate
      try {
        candidate = await session.takeCandidate()
      } catch (error) {
        await cancelChamferPreviewSession()
        return workbenchText('SolidsWorkbenchPage.chamferApplyRefused', { value1: String(error instanceof Error ? error.message : String(error)) })
      }

      let prepared: PreparedCachedBody | null = null
      let stagedPair: MeshPair | null = null
      let cacheTransaction: ReturnType<GeometryCache['beginPreparedAdoption']> | null = null
      let command: Command | null = null
      let commandApplied = false
      let historyPublished = false
      let scenePublished = false
      let candidatePublished = false
      let inheritedAppearance = false
      const editing = baseline.snapshot.mode === 'edit'
      const priorHandle = bodyHandlesRef.current.get(candidate.featureId)
      const priorPair = meshesRef.current.get(candidate.featureId)
      const priorMeshGeometry = priorPair?.mesh.geometry
      const priorEdgeGeometry = priorPair?.edgeLines.geometry
      const priorPristine = pristineGeometryRef.current.get(candidate.featureId)
      const priorVisible = visibleRef.current.get(candidate.featureId)

      const restorePresentation = (): void => {
        chamferPreviewSessionRef.current = null
        chamferPreviewIntentRef.current = null
        chamferPreviewSourceBodyIdRef.current = null
        chamferPreviewPageGenerationRef.current += 1
        restoreChamferPreviewPresentation(baseline.snapshot.presentationSourceId)
        setChamferPreviewState({ status: 'idle' })
      }

      const publishCompletedHistory = (): void => {
        if (historyPublished || command === null || !commandApplied) return
        history.execute(alreadyAppliedHistoryCommand(command))
        historyPublished = true
        touchedPastRef.current.push([candidate.featureId])
        touchedFutureRef.current = []
      }

      try {
      const buffers = await client.tessellate(candidate.body, DISPLAY_TESS_QUALITY)
      if (!fingerprintStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theModelChangedWhilePreparingTheAcceptedPreview'))
      prepared = cacheRef.current.prepare(candidate.featureId, buffers)
      attachHighlightAttributes(prepared, themeColorsRef.current.body, themeColorsRef.current.edge)
      prepared.geometry.computeBoundingBox()
      const stagedPristine = capturePristineGeometry(prepared)
      stagedPair = priorPair === undefined ? createBodyMeshPair(candidate.featureId, prepared) : null
      command = editing
        ? new EditFeaturePayloadCommand(candidate.featureId, { ...candidate.payload }, [candidate.payload.ownerId], [])
        : createFeatureCommand(dag, {
            id: candidate.featureId,
            kind: 'feature',
            consumes: [candidate.payload.ownerId],
            payload: { ...candidate.payload },
          })

      await scheduler.adoptPreparedWithTransaction(
        [candidate.featureId],
        () => candidate.result,
        {
          publish: () => {
            if (!fingerprintStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theModelChangedBeforeChamferAdoption'))
            if (!intentStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theChamferSettingsChangedBeforeAdoption'))
            if (editing ? !dag.has(candidate.featureId) : dag.has(candidate.featureId)) {
              throw new Error(editing
                ? workbenchText('SolidsWorkbenchPage.featureNoLongerExists', { featureId: String(candidate.featureId) })
                : workbenchText('SolidsWorkbenchPage.featureAlreadyExists', { featureId: String(candidate.featureId) }))
            }
            if (prepared === null || command === null || (priorPair === undefined && stagedPair === null)) {
              throw new Error(workbenchText('SolidsWorkbenchPage.thePreparedChamferPresentationIsIncomplete'))
            }
            command.do(dag)
            commandApplied = true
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
            if (commandApplied && command !== null) {
              command.undo(dag)
              commandApplied = false
            }
            runtime.requestRender()
          },
        },
      )

      if (baseline.snapshot.directDownstreamIds.length === 0) {
        setFeatureVisible(candidate.payload.ownerId, false)
        setFeatureVisible(candidate.featureId, true)
      }
      restoreChamferPreviewPresentation(baseline.snapshot.presentationSourceId)
      chamferPreviewSessionRef.current = null
      chamferPreviewIntentRef.current = null
      chamferPreviewSourceBodyIdRef.current = null
      chamferPreviewPageGenerationRef.current += 1
      setChamferPreviewState({ status: 'idle' })
      setSelectedId(candidate.featureId)
      refreshBodiesList()
      setDagVersion((version) => version + 1)
      runtime.requestRender()
      if (baseline.snapshot.directDownstreamIds.length > 0) {
        // One-shot test seam at the exact fallible boundary the transaction
        // must recover from. Clear before invoking so rollback's restorative
        // fullResync cannot trip the same injected failure again.
        const replayProbe = chamferDownstreamReplayProbeRef.current
        chamferDownstreamReplayProbeRef.current = null
        replayProbe?.()
        await fullResync(baseline.snapshot.directDownstreamIds)
      }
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
        try {
          await reresolveCamModelRefs([candidate.featureId])
          syncCamModelBodies([candidate.featureId])
          await followLinkedProjections()
        } catch {
          // The geometry publication is already committed; later resync repairs CAM presentation.
        }
      }
      // Only now is the adoption a complete user action: the replacement
      // handle is retired and every direct downstream feature has replayed.
      // Until this point all workbench undo/edit routes remain locked and the
      // command is deliberately absent from CommandHistory.
      publishCompletedHistory()
      try {
        useCamStore.getState().addConsoleEvent({ severity: 'success', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.applied3', { value1: String(featureLabel(dag, candidate.featureId)) }) })
      } catch {
        /* best-effort logging only */
      }
      return undefined
    } catch (error) {
      if (candidatePublished && !historyPublished) {
        // The prepared Chamfer crossed the scheduler boundary, but it is not
        // a completed user action until every downstream feature has replayed.
        // Undo the unrecorded command, then drive the ordinary fullResync path
        // from the restored feature id. This repairs any downstream handles a
        // partially completed failed pass may already have replaced, while the
        // CommandHistory stack remains byte-for-byte unchanged.
        const retryIntent = chamferPreviewIntentRef.current ?? intent
        try {
          if (commandApplied && command !== null) {
            command.undo(dag)
            commandApplied = false
          }
          await fullResync([candidate.featureId])
          if (editing && priorHandle !== undefined) {
            await client.dispose(priorHandle).catch(() => undefined)
          }
          restorePresentation()
          setSelectedId(editing ? candidate.featureId : candidate.payload.ownerId)
          refreshBodiesList()
          setDagVersion((version) => version + 1)
          runtime.requestRender()
          // The failed adoption consumed its accepted preview candidate. Drop
          // the lock before asking the normal intent path to build a fresh one
          // for the still-open dialog.
          chamferAdoptionPendingRef.current = false
          setChamferAdoptionPending(false)
          handleChamferPreviewIntent(retryIntent)
          return workbenchText('SolidsWorkbenchPage.chamferApplyRefusedDownstreamReplayFailedNoChangesWere', { value1: String(error instanceof Error ? error.message : String(error)) })
        } catch (recoveryError) {
          restorePresentation()
          refreshBodiesList()
          setDagVersion((version) => version + 1)
          runtime.requestRender()
          return workbenchText('SolidsWorkbenchPage.chamferApplyRefusedDownstreamReplayFailedAndModelRecovery', { value1: String(error instanceof Error ? error.message : String(error)), value2: String(recoveryError instanceof Error ? recoveryError.message : String(recoveryError)) })
        }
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
      await client.dispose(candidate.body).catch(() => undefined)
      if (prepared !== null) cacheRef.current.disposePrepared(prepared)
      if (commandApplied && command !== null) {
        try { command.undo(dag) } catch { /* preserve the primary error */ }
        commandApplied = false
      }
      const retryIntent = chamferPreviewIntentRef.current ?? intent
      restorePresentation()
      // The failed adoption no longer owns a live candidate. Release the
      // workbench guard before rebuilding the retry session so the ordinary
      // intent path can materialize and own its replacement handles.
      chamferAdoptionPendingRef.current = false
      setChamferAdoptionPending(false)
      handleChamferPreviewIntent(retryIntent)
      return workbenchText('SolidsWorkbenchPage.chamferApplyRefusedNoChangesWereApplied', { value1: String(error instanceof Error ? error.message : String(error)) })
      }
    } finally {
      chamferAdoptionPendingRef.current = false
      setChamferAdoptionPending(false)
    }
  }, [
    cancelChamferPreviewSession,
    createBodyMeshPair,
    dag,
    disposeChamferPreviewGhost,
    evictStaleBodyMesh,
    chamferPreviewState.status,
    fullResync,
    handleChamferPreviewIntent,
    history,
    map,
    refreshBodiesList,
    reresolveCamModelRefs,
    followLinkedProjections,
    scheduler,
    setFeatureVisible,
    syncCamModelBodies,
    restoreChamferPreviewPresentation,
  ])

  const handleChamferDialogPreviewIntent = useCallback((intent: ChamferPreviewIntent | null): void => {
    handleChamferPreviewIntent(intent === null ? null : decorateChamferDialogIntent(intent))
  }, [decorateChamferDialogIntent, handleChamferPreviewIntent])

  const handleChamferDialogPreviewApply = useCallback(async (intent: ChamferPreviewIntent): Promise<string | undefined> => {
    return handleChamferPreviewApply(decorateChamferDialogIntent(intent))
  }, [decorateChamferDialogIntent, handleChamferPreviewApply])
  return {
    handleChamferPreviewApply, handleChamferDialogPreviewIntent, handleChamferDialogPreviewApply,
  }
}
