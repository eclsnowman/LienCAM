// WO-3300 (UI M2 W2-7a): Fillet apply.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { Command, CommandHistoryCheckpoint } from '../../../../doc'
import { useCamStore } from '../../../../store'
import { GeometryCache, DISPLAY_TESS_QUALITY, attachHighlightAttributes, syncBodyEdgeOverlayGeometry, disposeBodyPresentation } from '../../../../viewport3d'
import type { PreparedCachedBody } from '../../../../viewport3d/GeometryCache'
import { inheritBodyAppearanceAtPublication } from '../../appearance'
import { featureLabel } from '../../bodyLineage'
import type { ChamferPreviewIntent, ChamferFeaturePayload } from '../../dialogs/ChamferDialog'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import type { FilletPreviewIntent, FilletFeaturePayload } from '../../dialogs/FilletDialog'
import { capturePristineGeometry } from '../../visibility'
import { migrateStoredFaceIds } from '../../workbench/faceIdMigration'
import { type FilletPreviewCandidate, importedFilletIntent, isImportedFilletPayload, importedChamferIntent, isImportedChamferPayload } from '../previewTypes'
import type { WorkbenchScope12 } from '../scope'
import type { MeshPair } from '../workbenchBasics'
import { useCallback } from 'react'

export function useFilletApply(scope: Pick<WorkbenchScope12, 'appearanceStoreRef' | 'bodyHandlesRef' | 'cacheRef' | 'cancelFilletPreviewSession' | 'clientRef' | 'createBodyMeshPair' | 'dag' | 'dialog' | 'disposeFilletPreviewGhost' | 'evictStaleBodyMesh' | 'filletPreviewIntentRef' | 'filletPreviewPageGenerationRef' | 'filletPreviewSessionRef' | 'filletPreviewSourceBodyIdRef' | 'filletPreviewState' | 'followLinkedProjections' | 'fullResync' | 'handleFilletPreviewIntent' | 'history' | 'map' | 'meshesRef' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'refreshBodiesList' | 'reresolveCamModelRefs' | 'restoreFilletPreviewPresentation' | 'runtimeRef' | 'scheduler' | 'setDagVersion' | 'setFeatureVisible' | 'setFilletPreviewState' | 'setSelectedId' | 'syncCamModelBodies' | 'themeColorsRef' | 'touchedFutureRef' | 'touchedPastRef' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>) {
  const {
    appearanceStoreRef, bodyHandlesRef, cacheRef, cancelFilletPreviewSession, clientRef, createBodyMeshPair,
    dag, dialog, disposeFilletPreviewGhost, evictStaleBodyMesh, filletPreviewIntentRef,
    filletPreviewPageGenerationRef, filletPreviewSessionRef, filletPreviewSourceBodyIdRef, filletPreviewState,
    followLinkedProjections, fullResync, handleFilletPreviewIntent, history, map, meshesRef,
    pickHighlightSelectionRef, pristineGeometryRef, refreshBodiesList, reresolveCamModelRefs,
    restoreFilletPreviewPresentation, runtimeRef, scheduler, setDagVersion, setFeatureVisible,
    setFilletPreviewState, setSelectedId, syncCamModelBodies, themeColorsRef, touchedFutureRef, touchedPastRef,
    visibilityStoreRef, visibleRef, workbenchText
  } = scope
  /** Publish the exact Fillet body already accepted by scratch preview. */
  const handleFilletPreviewApply = useCallback(async (intent: FilletPreviewIntent): Promise<string | undefined> => {
    const session = filletPreviewSessionRef.current
    const activeIntent = filletPreviewIntentRef.current
    const client = clientRef.current
    const runtime = runtimeRef.current
    if (session === null || activeIntent === null || client === null || runtime === null) {
      return workbenchText('SolidsWorkbenchPage.filletApplyRefusedTheAcceptedPreviewIsNoLonger')
    }
    const intentStillMatches = (): boolean => {
      const current = filletPreviewIntentRef.current
      return filletPreviewSessionRef.current === session &&
        current !== null &&
        current.featureId === intent.featureId &&
        current.payload.ownerId === intent.payload.ownerId &&
        JSON.stringify(current.payload) === JSON.stringify(intent.payload)
    }
    if (!intentStillMatches() || filletPreviewState.status !== 'ready') {
      return workbenchText('SolidsWorkbenchPage.filletApplyRefusedThePreviewDoesNotMatchThe')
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
      await cancelFilletPreviewSession()
      return workbenchText('SolidsWorkbenchPage.filletApplyRefusedTheModelChangedAfterThePreview')
    }

    let candidate: FilletPreviewCandidate
    try {
      candidate = await session.takeCandidate()
    } catch (error) {
      return workbenchText('SolidsWorkbenchPage.filletApplyRefused', { value1: String(error instanceof Error ? error.message : String(error)) })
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
      filletPreviewSessionRef.current = null
      filletPreviewIntentRef.current = null
      filletPreviewSourceBodyIdRef.current = null
      filletPreviewPageGenerationRef.current += 1
      restoreFilletPreviewPresentation(baseline.snapshot.presentationSourceId)
      setFilletPreviewState({ status: 'idle' })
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
            if (!fingerprintStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theModelChangedBeforeFilletAdoption'))
            if (!intentStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theFilletSettingsChangedBeforeAdoption'))
            if (editing ? !dag.has(candidate.featureId) : dag.has(candidate.featureId)) {
              throw new Error(editing
                ? workbenchText('SolidsWorkbenchPage.featureNoLongerExists', { featureId: String(candidate.featureId) })
                : workbenchText('SolidsWorkbenchPage.featureAlreadyExists', { featureId: String(candidate.featureId) }))
            }
            if (prepared === null || command === null || (priorPair === undefined && stagedPair === null)) {
              throw new Error(workbenchText('SolidsWorkbenchPage.thePreparedFilletPresentationIsIncomplete'))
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
      restoreFilletPreviewPresentation(baseline.snapshot.presentationSourceId)
      filletPreviewSessionRef.current = null
      filletPreviewIntentRef.current = null
      filletPreviewSourceBodyIdRef.current = null
      filletPreviewPageGenerationRef.current += 1
      setFilletPreviewState({ status: 'idle' })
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
          // The geometry publication is already committed; later resync repairs CAM presentation.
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
        restoreFilletPreviewPresentation(baseline.snapshot.presentationSourceId)
        filletPreviewSessionRef.current = null
        filletPreviewIntentRef.current = null
        filletPreviewSourceBodyIdRef.current = null
        filletPreviewPageGenerationRef.current += 1
        setFilletPreviewState({ status: 'idle' })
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
      await client.dispose(candidate.body).catch(() => undefined)
      if (prepared !== null) cacheRef.current.disposePrepared(prepared)
      if (commandPublished && command !== null) {
        try { command.undo(dag) } catch { /* preserve the primary error */ }
        history.restoreCheckpoint(historyCheckpoint)
        commandPublished = false
      }
      const retryIntent = filletPreviewIntentRef.current ?? intent
      restorePresentation()
      handleFilletPreviewIntent(retryIntent)
      return workbenchText('SolidsWorkbenchPage.filletApplyRefusedNoChangesWereApplied', { value1: String(error instanceof Error ? error.message : String(error)) })
    }
  }, [
    cancelFilletPreviewSession,
    createBodyMeshPair,
    dag,
    disposeFilletPreviewGhost,
    evictStaleBodyMesh,
    filletPreviewState.status,
    fullResync,
    handleFilletPreviewIntent,
    history,
    map,
    refreshBodiesList,
    reresolveCamModelRefs,
    followLinkedProjections,
    scheduler,
    setFeatureVisible,
    syncCamModelBodies,
    restoreFilletPreviewPresentation,
  ])

  const decorateFilletDialogIntent = useCallback((intent: FilletPreviewIntent): FilletPreviewIntent => {
    if (dialog.kind !== 'fillet') return intent
    if (dialog.mode === 'imported-edit') {
      return importedFilletIntent(intent, {
        featureKey: dialog.featureKey,
        originalRadius: dialog.currentRadius,
        faceId: dialog.faceId,
      })
    }
    if (dialog.mode === 'edit') {
      const node = dag.getNode(dialog.featureId)
      const saved = node?.payload as unknown as FilletFeaturePayload | undefined
      if (saved !== undefined && isImportedFilletPayload(saved)) {
        return importedFilletIntent(intent, {
          featureKey: saved.importedFeatureKey,
          originalRadius: saved.importedOriginalRadius,
          faceId: saved.importedFaceId,
        })
      }
    }
    return intent
  }, [dag, dialog])

  const handleFilletDialogPreviewIntent = useCallback((intent: FilletPreviewIntent | null): void => {
    handleFilletPreviewIntent(intent === null ? null : decorateFilletDialogIntent(intent))
  }, [decorateFilletDialogIntent, handleFilletPreviewIntent])

  const handleFilletDialogPreviewApply = useCallback(async (intent: FilletPreviewIntent): Promise<string | undefined> => {
    return handleFilletPreviewApply(decorateFilletDialogIntent(intent))
  }, [decorateFilletDialogIntent, handleFilletPreviewApply])

  // WO-2766: the Chamfer dialog's imported-chain edit, exactly as Fillet's.
  const decorateChamferDialogIntent = useCallback((intent: ChamferPreviewIntent): ChamferPreviewIntent => {
    if (dialog.kind !== 'chamfer') return intent
    if (dialog.mode === 'imported-edit') {
      return importedChamferIntent(intent, {
        featureKey: dialog.featureKey,
        originalDistance: dialog.currentDistance,
        faceId: dialog.faceId,
      })
    }
    if (dialog.mode === 'edit') {
      const node = dag.getNode(dialog.featureId)
      const saved = node?.payload as unknown as ChamferFeaturePayload | undefined
      if (saved !== undefined && isImportedChamferPayload(saved)) {
        return importedChamferIntent(intent, {
          featureKey: saved.importedFeatureKey,
          originalDistance: saved.importedOriginalDistance,
          faceId: saved.importedFaceId,
        })
      }
    }
    return intent
  }, [dag, dialog])
  return {
    handleFilletPreviewApply, decorateFilletDialogIntent, handleFilletDialogPreviewIntent,
    handleFilletDialogPreviewApply, decorateChamferDialogIntent,
  }
}
