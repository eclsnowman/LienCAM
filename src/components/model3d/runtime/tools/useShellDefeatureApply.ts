// WO-3300 (UI M2 W2-7a): Shell and Defeature apply.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { Command, CommandHistoryCheckpoint } from '../../../../doc'
import { useCamStore } from '../../../../store'
import { GeometryCache, DISPLAY_TESS_QUALITY, attachHighlightAttributes, syncBodyEdgeOverlayGeometry, disposeBodyPresentation } from '../../../../viewport3d'
import type { PreparedCachedBody } from '../../../../viewport3d/GeometryCache'
import { inheritBodyAppearanceAtPublication } from '../../appearance'
import { featureLabel } from '../../bodyLineage'
import { createFeatureCommand, createDirectEditFeatureCommand } from '../../dialogs/createFeatureCommand'
import type { DefeaturePreviewIntent } from '../../dialogs/DefeatureDialog'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import type { ShellPreviewIntent } from '../../dialogs/ShellDialog'
import { capturePristineGeometry } from '../../visibility'
import { migrateStoredFaceIds } from '../../workbench/faceIdMigration'
import { type ShellPreviewCandidate, SHELL_PREVIEW_BODY_ID, alreadyAppliedHistoryCommand, type DefeaturePreviewCandidate } from '../previewTypes'
import type { WorkbenchScope14 } from '../scope'
import type { MeshPair } from '../workbenchBasics'
import { useCallback } from 'react'

export function useShellDefeatureApply(scope: Pick<WorkbenchScope14, 'appearanceStoreRef' | 'bodyHandlesRef' | 'cacheRef' | 'cancelDefeaturePreviewSession' | 'cancelShellPreviewSession' | 'clientRef' | 'createBodyMeshPair' | 'dag' | 'defeatureAdoptionPendingRef' | 'defeaturePreviewFeedback' | 'defeaturePreviewIntentRef' | 'defeaturePreviewPageGenerationRef' | 'defeaturePreviewSelectionSourceBodyIdRef' | 'defeaturePreviewSessionRef' | 'defeaturePreviewSourceBodyIdRef' | 'disposeShellPreviewGhost' | 'evictStaleBodyMesh' | 'followLinkedProjections' | 'fullResync' | 'handleDefeaturePreviewIntent' | 'handleShellPreviewIntent' | 'history' | 'map' | 'meshesRef' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'refreshBodiesList' | 'reresolveCamModelRefs' | 'restoreDefeaturePreviewPresentation' | 'restoreShellEditPickPresentation' | 'restoreShellPreviewPresentation' | 'runtimeRef' | 'scheduler' | 'setDagVersion' | 'setDefeaturePreviewFeedback' | 'setFeatureVisible' | 'setSelectedId' | 'setShellAdoptionPending' | 'setShellPreviewState' | 'shellAdoptionPendingRef' | 'shellDownstreamReplayProbeRef' | 'shellPreviewIntentRef' | 'shellPreviewPageGenerationRef' | 'shellPreviewPresentedRef' | 'shellPreviewSessionRef' | 'shellPreviewSourceBodyIdRef' | 'shellPreviewState' | 'syncCamModelBodies' | 'themeColorsRef' | 'touchedFutureRef' | 'touchedPastRef' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>) {
  const {
    appearanceStoreRef, bodyHandlesRef, cacheRef, cancelDefeaturePreviewSession, cancelShellPreviewSession,
    clientRef, createBodyMeshPair, dag, defeatureAdoptionPendingRef, defeaturePreviewFeedback,
    defeaturePreviewIntentRef, defeaturePreviewPageGenerationRef, defeaturePreviewSelectionSourceBodyIdRef,
    defeaturePreviewSessionRef, defeaturePreviewSourceBodyIdRef, disposeShellPreviewGhost, evictStaleBodyMesh,
    followLinkedProjections, fullResync, handleDefeaturePreviewIntent, handleShellPreviewIntent, history, map,
    meshesRef, pickHighlightSelectionRef, pristineGeometryRef, refreshBodiesList, reresolveCamModelRefs,
    restoreDefeaturePreviewPresentation, restoreShellEditPickPresentation, restoreShellPreviewPresentation,
    runtimeRef, scheduler, setDagVersion, setDefeaturePreviewFeedback, setFeatureVisible, setSelectedId,
    setShellAdoptionPending, setShellPreviewState, shellAdoptionPendingRef, shellDownstreamReplayProbeRef,
    shellPreviewIntentRef, shellPreviewPageGenerationRef, shellPreviewPresentedRef, shellPreviewSessionRef,
    shellPreviewSourceBodyIdRef, shellPreviewState, syncCamModelBodies, themeColorsRef, touchedFutureRef,
    touchedPastRef, visibilityStoreRef, visibleRef, workbenchText
  } = scope
  /** Publish the exact Shell body already accepted by scratch preview. */
  const handleShellPreviewApply = useCallback(async (intent: ShellPreviewIntent): Promise<string | undefined> => {
    const session = shellPreviewSessionRef.current
    const activeIntent = shellPreviewIntentRef.current
    const client = clientRef.current
    const runtime = runtimeRef.current
    if (session === null || activeIntent === null || client === null || runtime === null) {
      return workbenchText('SolidsWorkbenchPage.shellApplyRefusedTheAcceptedPreviewIsNoLonger')
    }
    const intentStillMatches = (): boolean => {
      const current = shellPreviewIntentRef.current
      return shellPreviewSessionRef.current === session &&
        current !== null &&
        current.featureId === intent.featureId &&
        current.payload.ownerId === intent.payload.ownerId &&
        JSON.stringify(current.payload) === JSON.stringify(intent.payload)
    }
    if (!intentStillMatches() || shellPreviewState.status !== 'ready') {
      return workbenchText('SolidsWorkbenchPage.shellApplyRefusedThePreviewDoesNotMatchThe')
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
      await cancelShellPreviewSession()
      return workbenchText('SolidsWorkbenchPage.shellApplyRefusedTheModelChangedAfterThePreview')
    }

    if (shellAdoptionPendingRef.current) {
      return workbenchText('SolidsWorkbenchPage.shellApplyRefusedAnAcceptedShellIsAlreadyBeing')
    }
    shellAdoptionPendingRef.current = true
    setShellAdoptionPending(true)
    setShellPreviewState({ status: 'applying' })
    try {
      let candidate: ShellPreviewCandidate
      try {
        candidate = await session.takeCandidate()
      } catch (error) {
        await cancelShellPreviewSession()
        return workbenchText('SolidsWorkbenchPage.shellApplyRefused', { value1: String(error instanceof Error ? error.message : String(error)) })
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
        shellPreviewSessionRef.current = null
        shellPreviewIntentRef.current = null
        shellPreviewSourceBodyIdRef.current = null
        shellPreviewPageGenerationRef.current += 1
        restoreShellPreviewPresentation(baseline.snapshot.presentationSourceId)
        setShellPreviewState({ status: 'idle' })
      }

      const retireAcceptedPresentation = (): void => {
        // Adoption owns candidate.body now, so this is presentation teardown
        // only. Keep the accepted preview painted through every downstream
        // replay and through history publication; then remove only the
        // transient mesh/ghost and restore the exact pre-edit visibility.
        shellPreviewPresentedRef.current = false
        evictStaleBodyMesh(SHELL_PREVIEW_BODY_ID)
        disposeShellPreviewGhost()
        restoreShellEditPickPresentation()
        shellPreviewSessionRef.current = null
        shellPreviewIntentRef.current = null
        shellPreviewSourceBodyIdRef.current = null
        shellPreviewPageGenerationRef.current += 1
        setShellPreviewState({ status: 'idle' })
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
        const refs = candidate.payload.removeFaces.map((id) => ({ id, kind: 'face-set' as const }))
        command = editing
          ? new EditFeaturePayloadCommand(candidate.featureId, { ...candidate.payload }, [candidate.payload.ownerId], refs)
          : createFeatureCommand(dag, {
              id: candidate.featureId,
              kind: 'feature',
              consumes: [candidate.payload.ownerId],
              refs,
              payload: { ...candidate.payload },
            })

        await scheduler.adoptPreparedWithTransaction(
          [candidate.featureId],
          () => candidate.result,
          {
            publish: () => {
              if (!fingerprintStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theModelChangedBeforeShellAdoption'))
              if (!intentStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theShellSettingsChangedBeforeAdoption'))
              if (editing ? !dag.has(candidate.featureId) : dag.has(candidate.featureId)) {
                throw new Error(editing
                  ? workbenchText('SolidsWorkbenchPage.featureNoLongerExists', { featureId: String(candidate.featureId) })
                  : workbenchText('SolidsWorkbenchPage.featureAlreadyExists', { featureId: String(candidate.featureId) }))
              }
              if (prepared === null || command === null || (priorPair === undefined && stagedPair === null)) {
                throw new Error(workbenchText('SolidsWorkbenchPage.thePreparedShellPresentationIsIncomplete'))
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
        setSelectedId(candidate.featureId)
        refreshBodiesList()
        setDagVersion((version) => version + 1)
        runtime.requestRender()
        if (baseline.snapshot.directDownstreamIds.length > 0) {
          const replayProbe = shellDownstreamReplayProbeRef.current
          shellDownstreamReplayProbeRef.current = null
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
        publishCompletedHistory()
        retireAcceptedPresentation()
        try {
          for (const diagnostic of candidate.result.diagnostics) {
            const reason = diagnostic.params?.reason
            if (diagnostic.severity === 'info' && typeof reason === 'string' && reason !== '') {
              useCamStore.getState().addConsoleEvent({ severity: 'info', source: 'workbench', message: reason })
            }
          }
          useCamStore.getState().addConsoleEvent({ severity: 'success', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.applied3', { value1: String(featureLabel(dag, candidate.featureId)) }) })
        } catch {
          /* best-effort logging only */
        }
        return undefined
      } catch (error) {
        if (candidatePublished && !historyPublished) {
          const retryIntent = shellPreviewIntentRef.current ?? intent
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
            shellAdoptionPendingRef.current = false
            setShellAdoptionPending(false)
            handleShellPreviewIntent(retryIntent)
            return workbenchText('SolidsWorkbenchPage.shellApplyRefusedDownstreamReplayFailedNoChangesWere', { value1: String(error instanceof Error ? error.message : String(error)) })
          } catch (recoveryError) {
            restorePresentation()
            refreshBodiesList()
            setDagVersion((version) => version + 1)
            runtime.requestRender()
            return workbenchText('SolidsWorkbenchPage.shellApplyRefusedDownstreamReplayFailedAndModelRecovery', { value1: String(error instanceof Error ? error.message : String(error)), value2: String(recoveryError instanceof Error ? recoveryError.message : String(recoveryError)) })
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
        const retryIntent = shellPreviewIntentRef.current ?? intent
        restorePresentation()
        shellAdoptionPendingRef.current = false
        setShellAdoptionPending(false)
        handleShellPreviewIntent(retryIntent)
        return workbenchText('SolidsWorkbenchPage.shellApplyRefusedNoChangesWereApplied', { value1: String(error instanceof Error ? error.message : String(error)) })
      }
    } finally {
      shellAdoptionPendingRef.current = false
      setShellAdoptionPending(false)
    }
  }, [
    cancelShellPreviewSession,
    createBodyMeshPair,
    dag,
    disposeShellPreviewGhost,
    evictStaleBodyMesh,
    shellPreviewState.status,
    fullResync,
    handleShellPreviewIntent,
    history,
    map,
    refreshBodiesList,
    reresolveCamModelRefs,
    followLinkedProjections,
    scheduler,
    setFeatureVisible,
    syncCamModelBodies,
    restoreShellPreviewPresentation,
    restoreShellEditPickPresentation,
  ])


  /** Publish the exact healed Defeature body accepted by scratch preview. */
  const handleDefeaturePreviewApply = useCallback(async (intent: DefeaturePreviewIntent): Promise<string | undefined> => {
    const session = defeaturePreviewSessionRef.current
    const activeIntent = defeaturePreviewIntentRef.current
    const client = clientRef.current
    const runtime = runtimeRef.current
    if (session === null || activeIntent === null || client === null || runtime === null) {
      return workbenchText('SolidsWorkbenchPage.defeatureApplyRefusedTheAcceptedPreviewIsNoLonger')
    }
    const intentStillMatches = (): boolean => {
      const current = defeaturePreviewIntentRef.current
      return defeaturePreviewSessionRef.current === session &&
        current !== null &&
        current.featureId === intent.featureId &&
        current.payload.ownerId === intent.payload.ownerId &&
        JSON.stringify(current.payload) === JSON.stringify(intent.payload)
    }
    if (!intentStillMatches() || defeaturePreviewFeedback.kind !== 'ready') {
      return workbenchText('SolidsWorkbenchPage.defeatureApplyRefusedThePreviewDoesNotMatchThe')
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
      await cancelDefeaturePreviewSession()
      return workbenchText('SolidsWorkbenchPage.defeatureApplyRefusedTheModelChangedAfterThePreview')
    }

    defeatureAdoptionPendingRef.current = true
    try {
      let candidate: DefeaturePreviewCandidate
      try {
        candidate = await session.takeCandidate()
      } catch (error) {
        return workbenchText('SolidsWorkbenchPage.defeatureApplyRefused', { value1: String(error instanceof Error ? error.message : String(error)) })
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
      const priorOwnerHandle = bodyHandlesRef.current.get(candidate.payload.ownerId)
      const priorPair = meshesRef.current.get(candidate.featureId)
      const priorMeshGeometry = priorPair?.mesh.geometry
      const priorEdgeGeometry = priorPair?.edgeLines.geometry
      const priorPristine = pristineGeometryRef.current.get(candidate.featureId)
      const priorVisible = visibleRef.current.get(candidate.featureId)

      const restorePresentation = (): void => {
        defeaturePreviewSessionRef.current = null
        defeaturePreviewIntentRef.current = null
        defeaturePreviewSourceBodyIdRef.current = null
        defeaturePreviewSelectionSourceBodyIdRef.current = null
        defeaturePreviewPageGenerationRef.current += 1
        restoreDefeaturePreviewPresentation(baseline.snapshot.presentationSourceId)
        setDefeaturePreviewFeedback({ kind: 'idle', message: workbenchText('SolidsWorkbenchPage.selectAFaceToPreviewItsHealedRemoval') })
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
          ? new EditFeaturePayloadCommand(candidate.featureId, { ...candidate.payload }, [candidate.payload.ownerId])
          : createDirectEditFeatureCommand(dag, {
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
              if (!fingerprintStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theModelChangedBeforeDefeatureAdoption'))
              if (!intentStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theDefeatureFaceSelectionChangedBeforeAdoption'))
              if (editing ? !dag.has(candidate.featureId) : dag.has(candidate.featureId)) {
                throw new Error(editing
                  ? workbenchText('SolidsWorkbenchPage.featureNoLongerExists', { featureId: String(candidate.featureId) })
                  : workbenchText('SolidsWorkbenchPage.featureAlreadyExists', { featureId: String(candidate.featureId) }))
              }
              if (!editing && (priorOwnerHandle === undefined || bodyHandlesRef.current.get(candidate.payload.ownerId) !== priorOwnerHandle)) {
                throw new Error(workbenchText('SolidsWorkbenchPage.ownerIsNoLongerTheLiveSourceBody', { ownerId: String(candidate.payload.ownerId) }))
              }
              if (prepared === null || command === null || (priorPair === undefined && stagedPair === null)) {
                throw new Error(workbenchText('SolidsWorkbenchPage.thePreparedDefeaturePresentationIsIncomplete'))
              }
              history.execute(command)
              commandPublished = true
              cacheTransaction = cacheRef.current.beginPreparedAdoption([prepared])
              bodyHandlesRef.current.set(candidate.featureId, candidate.body)
              if (!editing) bodyHandlesRef.current.delete(candidate.payload.ownerId)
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
              if (!editing && priorOwnerHandle !== undefined) {
                bodyHandlesRef.current.set(candidate.payload.ownerId, priorOwnerHandle)
              }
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
        if (!editing && priorOwnerHandle !== undefined && priorOwnerHandle !== candidate.body) {
          await client.dispose(priorOwnerHandle).catch(() => undefined)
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
        restorePresentation()
        setSelectedId(candidate.featureId)
        touchedPastRef.current.push([candidate.featureId, candidate.payload.ownerId])
        touchedFutureRef.current = []
        uiHistoryRecorded = true
        refreshBodiesList()
        setDagVersion((version) => version + 1)
        runtime.requestRender()
        if (baseline.snapshot.directDownstreamIds.length > 0) {
          await fullResync(baseline.snapshot.directDownstreamIds)
        } else {
          try {
            await reresolveCamModelRefs([candidate.featureId])
            syncCamModelBodies([candidate.featureId])
            await followLinkedProjections()
          } catch {
            // Geometry publication succeeded; ordinary resync will reconcile CAM.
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
          restorePresentation()
          if (baseline.snapshot.directDownstreamIds.length === 0) {
            setFeatureVisible(candidate.payload.ownerId, false)
            setFeatureVisible(candidate.featureId, true)
          }
          setSelectedId(candidate.featureId)
          if (!uiHistoryRecorded) {
            touchedPastRef.current.push([candidate.featureId, candidate.payload.ownerId])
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
        const retryIntent = defeaturePreviewIntentRef.current ?? intent
        restorePresentation()
        handleDefeaturePreviewIntent(retryIntent)
        return workbenchText('SolidsWorkbenchPage.defeatureApplyRefusedNoChangesWereApplied', { value1: String(error instanceof Error ? error.message : String(error)) })
      }
    } finally {
      defeatureAdoptionPendingRef.current = false
    }
  }, [
    cancelDefeaturePreviewSession,
    createBodyMeshPair,
    dag,
    defeaturePreviewFeedback.kind,
    fullResync,
    handleDefeaturePreviewIntent,
    history,
    map,
    refreshBodiesList,
    reresolveCamModelRefs,
    followLinkedProjections,
    scheduler,
    setFeatureVisible,
    syncCamModelBodies,
    restoreDefeaturePreviewPresentation,
  ])
  return {
    handleShellPreviewApply, handleDefeaturePreviewApply,
  }
}
