// WO-3300 (UI M2 W2-7a): navigation prefs, tool-in-use line and Resize hole apply.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { Command, RegenPassResult } from '../../../../doc'
import { rememberResizeHole } from '../../dialogs/committedSettings'
import type { StableId, Vec3, FeatureVerdict } from '../../../../geom/geom-service'
import { readLiveModelBodyFeatures } from '../../../../lib/geometry/partFeatureBinding'
import { useCamStore } from '../../../../store'
import { GeometryCache, DISPLAY_TESS_QUALITY, attachHighlightAttributes, syncBodyEdgeOverlayGeometry, disposeBodyPresentation, featureAnchorFromMesh } from '../../../../viewport3d'
import type { PreparedCachedBody } from '../../../../viewport3d/GeometryCache'
import { inheritBodyAppearanceAtPublication } from '../../appearance'
import { featureLabel, lineageIdOf, bodyFeatureIds } from '../../bodyLineage'
import { createDirectEditFeatureCommand } from '../../dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import { eligibleResizeHoleVerdicts, sameHoleLocation, sameHoleAxis, type ResizeHoleFeaturePayload } from '../../dialogs/ResizeHoleDialog'
import { capturePristineGeometry } from '../../visibility'
import { migrateStoredFaceIds } from '../../workbench/faceIdMigration'
import { sketchSessionStore } from '../../workbench/sketchSessionStore'
import { toolInUseLine, type ResizeHolePreviewIntent, resizedHoleLabel, holeEditShortText, type ResizeHolePreviewCandidate, resizeHoleAppliedText, resizeHoleKernelNote, validateArmedHoleDraft, holeDepthFields } from '../pickModes'
import { alreadyAppliedHistoryCommand } from '../previewTypes'
import type { WorkbenchScope23 } from '../scope'
import type { MeshPair } from '../workbenchBasics'
import { regenDiagnosticsReason } from '../workbenchDiagnostics'
import { useEffect, useCallback, useRef } from 'react'
import { endToolHint } from '../toolHintLines'

export function useResizeHoleApply(scope: Pick<WorkbenchScope23, 'addConsoleEventRef' | 'appearanceStoreRef' | 'beginResizeHoleInteraction' | 'beginResizeHoleSelection' | 'bodyHandlesRef' | 'buildResizeHolePreviewIntent' | 'cacheRef' | 'cameraProjection' | 'cancelResizeHolePreviewSession' | 'clientRef' | 'createBodyMeshPair' | 'dag' | 'dagVersion' | 'dialog' | 'displayUnits' | 'dressUpPickMode' | 'finishResizeHoleInteraction' | 'followLinkedProjections' | 'fullResync' | 'handleResizeHolePreviewIntent' | 'history' | 'map' | 'meshesRef' | 'notify' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'pushPullMode' | 'refreshBodiesList' | 'reresolveCamModelRefs' | 'resizeHoleAdoptionPendingRef' | 'resizeHoleDownstreamReplayProbeRef' | 'resizeHoleEditRequest' | 'resizeHoleEditResolveRef' | 'resizeHoleModeMatchesIntent' | 'resizeHolePickMode' | 'resizeHolePreviewIntentRef' | 'resizeHolePreviewPageGenerationRef' | 'resizeHolePreviewPendingRef' | 'resizeHolePreviewSessionRef' | 'resizeHolePreviewSourceBodyIdRef' | 'resizeHoleVerdictsDagVersionRef' | 'resizeHoleVerdictsRef' | 'resizeHoleVerdictsTick' | 'restoreResizeHolePreviewPresentation' | 'restoreResizeHoleSelection' | 'runtimeRef' | 'scheduler' | 'session' | 'setDagVersion' | 'setFeatureVisible' | 'setResizeHoleEditRequest' | 'setResizeHolePickMode' | 'setSelectedId' | 'sketcherRef' | 'stlTools' | 'syncCamModelBodies' | 'themeColorsRef' | 'touchedFutureRef' | 'touchedPastRef' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>) {
  const {
    addConsoleEventRef, appearanceStoreRef, beginResizeHoleInteraction, beginResizeHoleSelection,
    bodyHandlesRef, buildResizeHolePreviewIntent, cacheRef, cameraProjection, cancelResizeHolePreviewSession,
    clientRef, createBodyMeshPair, dag, dagVersion, dialog, displayUnits, dressUpPickMode,
    finishResizeHoleInteraction, followLinkedProjections, fullResync, handleResizeHolePreviewIntent, history,
    map, meshesRef, notify, pickHighlightSelectionRef, pristineGeometryRef, pushPullMode, refreshBodiesList,
    reresolveCamModelRefs, resizeHoleAdoptionPendingRef, resizeHoleDownstreamReplayProbeRef,
    resizeHoleEditRequest, resizeHoleEditResolveRef, resizeHoleModeMatchesIntent, resizeHolePickMode,
    resizeHolePreviewIntentRef, resizeHolePreviewPageGenerationRef, resizeHolePreviewPendingRef,
    resizeHolePreviewSessionRef, resizeHolePreviewSourceBodyIdRef, resizeHoleVerdictsDagVersionRef,
    resizeHoleVerdictsRef, resizeHoleVerdictsTick, restoreResizeHolePreviewPresentation,
    restoreResizeHoleSelection, runtimeRef, scheduler, session, setDagVersion, setFeatureVisible,
    setResizeHoleEditRequest, setResizeHolePickMode, setSelectedId, sketcherRef, stlTools, syncCamModelBodies,
    themeColorsRef, touchedFutureRef, touchedPastRef, visibilityStoreRef, visibleRef, workbenchText
  } = scope
  // WO SKC-5-R1 (Finding 1, BK-26): route this workbench's OrbitControls
  // through the SAME app-wide nav-preset/invert settings every other
  // viewport uses -- mirrors src/components/viewport/Viewport.tsx's own
  // effect exactly, so a navPreset change in Settings follows here too,
  // including while sketch mode is active (applyNavPreset only touches
  // .mouseButtons/.touches, never sketch mode's own enableRotate flag).
  const navPreset = useCamStore((s) => s.appSettings.navPreset)
  const invertZoom = useCamStore((s) => s.appSettings.invertZoom)
  const invertPan = useCamStore((s) => s.appSettings.invertPan)
  useEffect(() => {
    runtimeRef.current?.applyNavPreset(navPreset, invertZoom, invertPan)
  }, [navPreset, invertZoom, invertPan])

  // WO-1485: a display-units change is presentation-only. The React Measure readout re-renders from
  // the subscription above; repaint the package's canvas dimension labels too, so an open sketch's
  // labels pick up the new unit on the next frame (`getDisplayUnits` is read live by the layer).
  useEffect(() => {
    sketcherRef.current?.updateSketch(sketchSessionStore.getState().sketch, sketchSessionStore.getViewState())
    runtimeRef.current?.requestRender()
  }, [displayUnits])

  // WO UI-23 (C4): applies the persisted projection preference to the runtime
  // -- runs on mount (restoring across remount, same as the navPreset effect
  // above) and on every flyout toggle (the flyout writes the uiPrefs setter;
  // this effect is the ONLY caller of runtime.setCameraProjection).
  useEffect(() => {
    runtimeRef.current?.setCameraProjection(cameraProjection)
  }, [cameraProjection])

  // WO UI-13B (Scope item 3, BottomConsole): the SAME store action App.tsx's
  // own status-transition writer uses (WO UI-11A) -- the workbench route
  // shares the base app's zustand store (useCamStore is already imported
  // above for navPreset/etc.), so this is the ONLY wiring this WO needs to
  // make workbench events land on the SAME console.
  const addConsoleEvent = useCamStore((s) => s.addConsoleEvent)
  // WO SKC-15B: publish it to the ref that the (module-const) sketcher document port's `notice`
  // sink reads. The port is bound once and must not be rebuilt when this action's identity changes.
  useEffect(() => {
    addConsoleEventRef.current = addConsoleEvent
    return () => { addConsoleEventRef.current = null }
  }, [addConsoleEvent])

  // WO-2092: a tool switch puts the new tool's line on the console strip, so
  // the strip never keeps showing the previous tool's text.
  const toolInUse = toolInUseLine(stlTools.session.kind, dialog, resizeHolePickMode, pushPullMode, dressUpPickMode)
  const toolInUseKey = toolInUse?.key ?? null
  const toolInUseText = toolInUse?.line ?? null
  // 11-04: the line ends with its tool (Esc, Cancel, Apply, another tool), so the console pill stops
  // showing it; the console card keeps it as history.
  const toolInUseEventIdRef = useRef<number | null>(null)
  useEffect(() => {
    if (toolInUseEventIdRef.current !== null) endToolHint(toolInUseEventIdRef.current)
    toolInUseEventIdRef.current = null
    if (toolInUseText !== null) {
      addConsoleEvent({ severity: 'info', source: 'workbench', message: toolInUseText })
      const events = useCamStore.getState().consoleEvents
      toolInUseEventIdRef.current = events.length > 0 ? events[events.length - 1].id : null
    }
    // The line belongs to the key; a new key is the only reason to write one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toolInUseKey])
  useEffect(() => () => { if (toolInUseEventIdRef.current !== null) endToolHint(toolInUseEventIdRef.current) }, [])

  /** Publish the exact Resize Hole body already accepted by scratch preview. */
  const handleResizeHolePreviewApply = useCallback(async (intent: ResizeHolePreviewIntent): Promise<string | undefined> => {
    const session = resizeHolePreviewSessionRef.current
    const activeIntent = resizeHolePreviewIntentRef.current
    const pending = resizeHolePreviewPendingRef.current
    const client = clientRef.current
    const runtime = runtimeRef.current
    if (session === null || activeIntent === null || pending === null || client === null || runtime === null) {
      return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedTheAcceptedPreviewIsNo')
    }
    const intentStillMatches = (): boolean => {
      const current = resizeHolePreviewIntentRef.current
      return resizeHolePreviewSessionRef.current === session &&
        current !== null &&
        current.featureId === intent.featureId &&
        JSON.stringify(current.payload) === JSON.stringify(intent.payload)
    }
    if (
      !intentStillMatches() ||
      resizeHolePickMode.kind !== 'armed' ||
      !resizeHoleModeMatchesIntent(resizeHolePickMode, intent)
    ) return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedThePreviewDoesNotMatch')
    const changedHole = resizedHoleLabel(dag, resizeHolePickMode.faceIds)

    // Apply during evaluation waits for the exact current request, matching
    // the shared preview contract used by Extrude and Revolve. The prior
    // ready-only button gate silently discarded a quick Apply click.
    const settled = await pending
    if (!intentStillMatches() || resizeHolePreviewIntentRef.current !== activeIntent) {
      return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedThePreviewChangedWhileApplying')
    }
    if (settled.status !== 'ready') {
      const reason = settled.status === 'refused' || settled.status === 'error'
        ? settled.reason
        : workbenchText('SolidsWorkbenchPage.thePreviewIsNoLongerCurrent')
      return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefused', { reason: String(reason) })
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
      await cancelResizeHolePreviewSession()
      return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedTheModelChangedAfterThe')
    }

    resizeHoleAdoptionPendingRef.current = true
    setResizeHolePickMode((current) => resizeHoleModeMatchesIntent(current, intent)
      ? { ...current, preview: { status: 'applying', message: workbenchText('SolidsWorkbenchPage.applyingTheAcceptedPreview', { value1: String(holeEditShortText(intent.payload)) }) } }
      : current)
    try {
      let candidate: ResizeHolePreviewCandidate
      try {
        candidate = await session.takeCandidate()
      } catch (error) {
        return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefused2', { value1: String(error instanceof Error ? error.message : String(error)) })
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
      const priorOwnerHandle = bodyHandlesRef.current.get(candidate.payload.ownerId)
      const priorPair = meshesRef.current.get(candidate.featureId)
      const priorMeshGeometry = priorPair?.mesh.geometry
      const priorEdgeGeometry = priorPair?.edgeLines.geometry
      const priorPristine = pristineGeometryRef.current.get(candidate.featureId)
      const priorVisible = visibleRef.current.get(candidate.featureId)

      const restorePresentation = (): void => {
        resizeHolePreviewSessionRef.current = null
        resizeHolePreviewIntentRef.current = null
        resizeHolePreviewPendingRef.current = null
        resizeHolePreviewSourceBodyIdRef.current = null
        resizeHolePreviewPageGenerationRef.current += 1
        restoreResizeHolePreviewPresentation(baseline.snapshot.presentationSourceId)
      }

      const retireAcceptedPresentation = (): void => {
        // candidate.body is authored only after downstream replay succeeds.
        // Until then the scratch mesh remains the visible accepted truth.
        restoreResizeHolePreviewPresentation(baseline.snapshot.presentationSourceId)
        resizeHolePreviewSessionRef.current = null
        resizeHolePreviewIntentRef.current = null
        resizeHolePreviewPendingRef.current = null
        resizeHolePreviewSourceBodyIdRef.current = null
        resizeHolePreviewPageGenerationRef.current += 1
      }

      const publishCompletedHistory = (): void => {
        if (historyPublished || command === null || !commandApplied) return
        history.execute(alreadyAppliedHistoryCommand(command))
        historyPublished = true
        touchedPastRef.current.push([candidate.featureId, candidate.payload.ownerId])
        touchedFutureRef.current = []
      }

      const requireSuccessfulReplay = (
        pass: RegenPassResult,
        roots: readonly string[],
        label: string,
      ): void => {
        if (pass.cancelled) throw new Error(workbenchText('SolidsWorkbenchPage.wasCancelled', { label: String(label) }))
        const failed = [...new Set([...roots, ...pass.executed])]
          .filter((id) => dag.has(id) && scheduler.statusOf(id) === 'failed')
        if (failed.length === 0) return
        const details = failed
          .map((id) => `${featureLabel(dag, id)} (${regenDiagnosticsReason(scheduler.diagnosticsOf(id))})`)
          .join(', ')
        throw new Error(workbenchText('SolidsWorkbenchPage.failed', { value1: String(label), value2: String(details) }))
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
              if (!fingerprintStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theModelChangedBeforeResizeHoleAdoption'))
              if (!intentStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theResizeHoleDiameterChangedBeforeAdoption'))
              if (editing ? !dag.has(candidate.featureId) : dag.has(candidate.featureId)) {
                throw new Error(editing
                  ? workbenchText('SolidsWorkbenchPage.featureNoLongerExists', { featureId: String(candidate.featureId) })
                  : workbenchText('SolidsWorkbenchPage.featureAlreadyExists', { featureId: String(candidate.featureId) }))
              }
              if (!editing && (priorOwnerHandle === undefined || bodyHandlesRef.current.get(candidate.payload.ownerId) !== priorOwnerHandle)) {
                throw new Error(workbenchText('SolidsWorkbenchPage.ownerIsNoLongerTheSelectedLiveSourceBody', { ownerId: String(candidate.payload.ownerId) }))
              }
              if (prepared === null || command === null || (priorPair === undefined && stagedPair === null)) {
                throw new Error(workbenchText('SolidsWorkbenchPage.thePreparedResizeHolePresentationIsIncomplete'))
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
              if (!editing && priorOwnerHandle !== undefined) bodyHandlesRef.current.set(candidate.payload.ownerId, priorOwnerHandle)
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

        // Keep the accepted scratch body visible and the authored command
        // unrecorded until every required downstream consumer is healthy.
        if (baseline.snapshot.directDownstreamIds.length > 0) {
          const replayProbe = resizeHoleDownstreamReplayProbeRef.current
          resizeHoleDownstreamReplayProbeRef.current = null
          replayProbe?.()
          const replayPass = await fullResync(baseline.snapshot.directDownstreamIds)
          requireSuccessfulReplay(replayPass, baseline.snapshot.directDownstreamIds, workbenchText('SolidsWorkbenchPage.resizeHoleDownstreamReplay'))
        } else {
          setFeatureVisible(candidate.payload.ownerId, false)
          setFeatureVisible(candidate.featureId, true)
          await reresolveCamModelRefs([candidate.featureId])
          syncCamModelBodies([candidate.featureId])
          await followLinkedProjections()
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
        if (editing && priorHandle !== undefined && priorHandle !== candidate.body) {
          await client.dispose(priorHandle).catch(() => undefined)
        }
        // WO-1416 (BUG-474): a CREATE used to delete+dispose the owner's own
        // live handle here on the reasoning that a superseded owner is never
        // needed again -- false. This resize-hole node's OWN regen executor
        // (opType 'resizeHole' above) calls `lookupLiveBody(p.ownerId)` on
        // EVERY future replay of this node, including a replay triggered by
        // an unrelated LATER downstream commit's own `fullResync([ownerId])`
        // cleanup tail (push-pull's own commit does exactly this). With the
        // owner's handle gone, that replay fails named
        // ("... owner '<id>' has no live body (missing or already
        // consumed)") even though nothing about this node changed. The
        // `editing` branch already gets this right (it never touches
        // priorOwnerHandle); CREATE now matches it -- the owner stays hidden
        // (setFeatureVisible(false) above/in the executor) but its handle
        // stays live and resolvable, exactly like a re-armed edit session
        // already relies on.
        if (candidate.recoveryOwnerBody !== undefined) {
          await client.dispose(candidate.recoveryOwnerBody).catch(() => undefined)
        }
        publishCompletedHistory()
        retireAcceptedPresentation()
        setSelectedId(candidate.featureId)
        refreshBodiesList()
        setDagVersion((version) => version + 1)
        runtime.requestRender()
        notify(
          'success',
          workbenchText('SolidsWorkbenchPage.appliedOn', { value1: String(featureLabel(dag, candidate.featureId)), value2: String(changedHole ?? featureLabel(dag, candidate.payload.ownerId)), value3: String(resizeHoleAppliedText(candidate.payload) + resizeHoleKernelNote(candidate.result)) }),
        )
        return undefined
      } catch (error) {
        if (candidatePublished && !historyPublished) {
          const failureReason = error instanceof Error ? error.message : String(error)
          const retryIntent = resizeHolePreviewIntentRef.current ?? intent
          try {
            if (inheritedAppearance) appearanceStoreRef.current.clearBodyColor(candidate.featureId)
            if (commandApplied && command !== null) {
              command.undo(dag)
              commandApplied = false
            }
            if (editing && candidate.recoveryOwnerBody !== undefined) {
              bodyHandlesRef.current.set(candidate.payload.ownerId, candidate.recoveryOwnerBody)
            }
            const recoveryRoots = editing ? [candidate.featureId] : [candidate.payload.ownerId]
            const recoveryPass = await fullResync(recoveryRoots)
            requireSuccessfulReplay(recoveryPass, recoveryRoots, workbenchText('SolidsWorkbenchPage.resizeHoleOriginalModelRecovery'))
            if (
              candidate.recoveryOwnerBody !== undefined &&
              bodyHandlesRef.current.get(candidate.payload.ownerId) === candidate.recoveryOwnerBody
            ) {
              bodyHandlesRef.current.delete(candidate.payload.ownerId)
              await client.dispose(candidate.recoveryOwnerBody).catch(() => undefined)
            }
            if (editing && priorHandle !== undefined && priorHandle !== candidate.body) {
              await client.dispose(priorHandle).catch(() => undefined)
            }
            restorePresentation()
            setSelectedId(editing ? candidate.featureId : candidate.payload.ownerId)
            refreshBodiesList()
            setDagVersion((version) => version + 1)
            runtime.requestRender()
            setResizeHolePickMode((current) => resizeHoleModeMatchesIntent(current, retryIntent)
              ? { ...current, preview: { status: 'pending', message: workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedRebuildingTheAcceptedPreview', { failureReason: String(failureReason) }) } }
              : current)
            resizeHoleAdoptionPendingRef.current = false
            handleResizeHolePreviewIntent(retryIntent)
            return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedTheOriginalModelWasRestored', { failureReason: String(failureReason) })
          } catch (recoveryError) {
            restorePresentation()
            refreshBodiesList()
            setDagVersion((version) => version + 1)
            runtime.requestRender()
            const recoveryReason = recoveryError instanceof Error ? recoveryError.message : String(recoveryError)
            setResizeHolePickMode((current) => resizeHoleModeMatchesIntent(current, retryIntent)
              ? { ...current, preview: { status: 'refused', message: workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedModelRecoveryAlsoFailed', { failureReason: String(failureReason), recoveryReason: String(recoveryReason) }) } }
              : current)
            return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedModelRecoveryAlsoFailedNo', { failureReason: String(failureReason), recoveryReason: String(recoveryReason) })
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
        await Promise.all([
          client.dispose(candidate.body).catch(() => undefined),
          ...(candidate.recoveryOwnerBody === undefined
            ? []
            : [client.dispose(candidate.recoveryOwnerBody).catch(() => undefined)]),
        ])
        if (prepared !== null) cacheRef.current.disposePrepared(prepared)
        if (commandApplied && command !== null) {
          try { command.undo(dag) } catch { /* preserve the primary error */ }
          commandApplied = false
        }
        const retryIntent = resizeHolePreviewIntentRef.current ?? intent
        restorePresentation()
        setResizeHolePickMode((current) => resizeHoleModeMatchesIntent(current, retryIntent)
          ? { ...current, preview: { status: 'pending', message: workbenchText('SolidsWorkbenchPage.rebuildingPreview', { value1: String(holeEditShortText(retryIntent.payload)) }) } }
          : current)
        handleResizeHolePreviewIntent(retryIntent)
        return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedNoChangesWereApplied', { value1: String(error instanceof Error ? error.message : String(error)) })
      }
    } finally {
      resizeHoleAdoptionPendingRef.current = false
    }
  }, [
    cancelResizeHolePreviewSession,
    createBodyMeshPair,
    dag,
    fullResync,
    handleResizeHolePreviewIntent,
    history,
    map,
    notify,
    refreshBodiesList,
    reresolveCamModelRefs,
    followLinkedProjections,
    resizeHoleModeMatchesIntent,
    resizeHolePickMode,
    scheduler,
    setFeatureVisible,
    syncCamModelBodies,
    restoreResizeHolePreviewPresentation,
  ])

  const handleResizeHoleEntryApply = useCallback(async (draft: string): Promise<string | undefined> => {
    if (resizeHolePickMode.kind !== 'armed') return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefusedNoHoleIsSelected')
    const validation = validateArmedHoleDraft(resizeHolePickMode, draft)
    if (!validation.ok) return workbenchText('SolidsWorkbenchPage.resizeHoleApplyRefused', { reason: String(validation.reason) })
    const intent = buildResizeHolePreviewIntent(resizeHolePickMode, validation.values)
    const refusal = await handleResizeHolePreviewApply(intent)
    if (refusal === undefined) {
      rememberResizeHole(dag, resizeHolePickMode.field, draft, resizeHolePickMode.step)
      restoreResizeHoleSelection(false)
      setResizeHolePickMode({ kind: 'arm', field: resizeHolePickMode.field })
    }
    return refusal
  }, [buildResizeHolePreviewIntent, dag, handleResizeHolePreviewApply, resizeHolePickMode, restoreResizeHoleSelection])

  /** BK-174: consumes a pending handleEditResizeHole request once the
   *  recognize-all-live-bodies effect (near resizeHolePickMode's own state,
   *  above) has warmed the verdict cache for the CURRENT dagVersion.
   *  Resolves the stored featureKey through the SAME lineage-keyed cache
   *  handleResizeHoleListSelect already reads (SR-2: keyed by lineageId, so
   *  the stored `ownerId` -- which may no longer be literally live, since a
   *  resizeHole feature supersedes its owner -- still resolves to the
   *  CURRENT live representative's cached verdicts via lineageIdOf), then
   *  auto-selects it into 'armed' exactly like a viewport click would,
   *  carrying `editFeatureId` so Apply rewrites the SAME node.
   *
   *  WO-2795 (ED-2): a live miss is not yet a refusal. The kernel may rebuild
   *  a resized hole's wall from its other end (an imported d6 at (20,20)
   *  keyed `hole:20:20:10:0:0:1:3` comes back as `hole:20:20:0:0:0:-1:4`),
   *  so the live key can share neither origin nor direction with the stored
   *  one. The node replays on its OWNER's body (the regen executor's
   *  `lookupLiveBody(p.ownerId)`), and that body still carries the stored
   *  key, so the edit is resolved there - the same input Apply will rebuild
   *  from. Only a hole the owner body no longer has (deleted upstream)
   *  refuses, by name, and fully disarms. */
  useEffect(() => {
    if (resizeHoleEditRequest === null) return
    if (resizeHolePickMode.kind !== 'arm') return
    if (resizeHoleVerdictsDagVersionRef.current !== dagVersion) return
    const { featureId, ownerId, featureKey, initialDiameter, baseDiameter, depth, step, move } = resizeHoleEditRequest
    setResizeHoleEditRequest(null)
    const verdicts = resizeHoleVerdictsRef.current.get(lineageIdOf(dag, bodyFeatureIds(dag), ownerId)) ?? []
    const armEditedHole = (faceIds: StableId[], ownerFaces: boolean): void => {
      pickHighlightSelectionRef.current.selectMany(faceIds)
      // WO UI-58-R1's own anchor derivation (handleResizeHoleListSelect): the
      // edited node's OWN mesh cache is tried first (it is the current live
      // representative in the common case of nothing built on top of it since),
      // falling back to the stored ownerId's cache (may be stale/gone once
      // superseded), falling back to the world origin -- never throws. Faces
      // read off the owner body (WO-2795) anchor on the owner's mesh first.
      const cached = ownerFaces
        ? cacheRef.current.get(ownerId) ?? cacheRef.current.get(featureId)
        : cacheRef.current.get(featureId) ?? cacheRef.current.get(ownerId)
      let anchorPoint: Vec3 = { x: 0, y: 0, z: 0 }
      const featureAnchor = cached !== undefined ? featureAnchorFromMesh(cached, faceIds) : undefined
      if (featureAnchor !== undefined) {
        anchorPoint = featureAnchor
      } else if (cached !== undefined) {
        cached.geometry.computeBoundingBox()
        const bb = cached.geometry.boundingBox
        if (bb !== null) anchorPoint = { x: (bb.min.x + bb.max.x) / 2, y: (bb.min.y + bb.max.y) / 2, z: bb.max.z }
      }
      beginResizeHoleSelection({
        ownerId,
        // BK-174: the STORED featureKey (not matched.featureKey) -- the key's
        // trailing segment is the hole's RADIUS (sameHoleLocation's own doc
        // comment, ResizeHoleDialog.tsx), so a freshly re-recognized key
        // describes the CURRENT (already-resized) diameter, not the diameter
        // the OWNER will regenerate at on replay. Persisting the fresh key
        // would make every future regen refuse with "feature ... not found on
        // this body" the instant the owner recomputes from scratch. matched
        // still supplies faceIds for the visual highlight/anchor -- only the
        // PERSISTED identity stays the original.
        featureKey,
        faceIds,
        // BK-174: the STORED base diameter (payload.currentDiameter from
        // BEFORE any resize), not a live re-measurement. handleResizeHoleApply
        // always applies `delta` to the OWNER's OWN fresh regeneration (F2, in
        // this file's own header comment shorthand) -- never to whatever
        // diameter this SAME resizeHole feature last produced -- so a SECOND
        // (edit) delta must be computed against that SAME base every time, or
        // every edit after the first would silently under/over-shoot by the
        // PRIOR delta (proven: an 8->11 edit on a 6mm-base hole regenerated 9mm,
        // not 11mm, until this fix -- delta must be 11-6=5, not 11-8=3). The
        // anchored entry's "Current diameter" reads this SAME value, so it
        // will show the ORIGINAL base (e.g. 6mm) rather than the live rendered
        // diameter (e.g. 8mm) while editing -- a named, deliberate tradeoff:
        // correctness of the regenerated geometry over a live-matching label.
        currentDiameter: baseDiameter,
        anchorPoint,
        editFeatureId: featureId,
        editInitialDiameter: initialDiameter,
        ...(move !== undefined ? { field: 'move' as const, editInitialMove: move } : {}),
        // WO-2762: a counterbore-step node reopens on the counterbore.
        ...(step !== undefined ? { step } : {}),
        // WO-2091: a depth node reopens on its depth, against the owner's stored depth.
        ...(depth !== undefined
          ? { field: 'depth' as const, currentDepth: depth.currentDepth, currentThrough: depth.currentThrough, editInitialDepth: String(depth.newDepth) }
          : {}),
      })
    }
    const refuse = (): void => {
      addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.resizeHoleEditRefusedSHoleIsNoLonger', { value1: String(featureLabel(dag, featureId)) }) })
      finishResizeHoleInteraction()
    }
    // BK-174: sameHoleLocation, not exact featureKey equality -- see its own
    // doc comment (ResizeHoleDialog.tsx). The stored featureKey was minted
    // against the diameter BEFORE whatever resize(s) already applied; a
    // diameter change rewrites the key's trailing radius segment, so only
    // the position+axis prefix can still identify "the same hole".
    const matched = eligibleResizeHoleVerdicts(verdicts).find((v) => sameHoleLocation(v.featureKey, featureKey))
    if (matched !== undefined) {
      armEditedHole(matched.faceIds, false)
      return
    }
    const ownerHandle = bodyHandlesRef.current.get(ownerId)
    const client = clientRef.current
    if (ownerHandle === undefined || client === null) {
      refuse()
      return
    }
    const token = ++resizeHoleEditResolveRef.current
    void (async () => {
      let inputMatch: FeatureVerdict | undefined
      try {
        // WO-3202: the owner's committed body reads through the same shared
        // result as every other Resize Hole consumer.
        inputMatch = eligibleResizeHoleVerdicts([...(await readLiveModelBodyFeatures(session, ownerId)).verdicts]).find((v) => sameHoleLocation(v.featureKey, featureKey))
      } catch {
        inputMatch = undefined
      }
      // Disarmed, re-picked or re-requested while the owner was recognized.
      if (token !== resizeHoleEditResolveRef.current) return
      if (inputMatch === undefined) {
        refuse()
        return
      }
      // Highlight the live hole on the same axis line; the owner's own faces
      // (on its hidden body) when the live body no longer shows one there.
      const live = eligibleResizeHoleVerdicts(verdicts).find((v) => sameHoleAxis(v.featureKey, inputMatch.featureKey))
      armEditedHole(live?.faceIds ?? inputMatch.faceIds, live === undefined)
    })()
    // resizeHoleVerdictsTick: an Edit that arrives while the verdict cache is
    // refreshing (the dag moved while the tool was off - a Suppress, another
    // edit) resolves the moment the refresh lands, instead of never.
  }, [resizeHoleEditRequest, resizeHolePickMode.kind, dagVersion, resizeHoleVerdictsTick, dag, session, addConsoleEvent, beginResizeHoleSelection, finishResizeHoleInteraction])

  /** BK-174: FeatureTree Edit on a resizeHole feature -- reopens the SAME
   *  in-viewport surface it was created with (armed pick mode + anchored
   *  value entry) instead of a dead disabled row. Reading the stored
   *  ownerId/featureKey, it arms resize-hole pick mode (the SAME toolbar
   *  affordance) and records a pending edit request that the recognize-
   *  effect above auto-resolves into 'armed' once the verdict cache is
   *  warm -- see that effect's own doc comment for why. Apply then
   *  rewrites the SAME node instead of inserting a new one. */
  const handleEditResizeHole = useCallback((nodeId: string): void => {
    const node = dag.getNode(nodeId)
    if (node === undefined || node.kind !== 'feature' || node.payload.opType !== 'resizeHole') {
      addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.resizeHoleEditRefusedIsNotALiveResizeHole', { nodeId: String(nodeId) }) })
      return
    }
    const payload = node.payload as unknown as ResizeHoleFeaturePayload
    if (
      typeof payload.ownerId !== 'string' || payload.ownerId.length === 0 ||
      typeof payload.featureKey !== 'string' || payload.featureKey.length === 0 ||
      !Number.isFinite(payload.currentDiameter) || payload.currentDiameter <= 0
    ) {
      addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.resizeHoleEditRefusedHasAnInvalidOwnerFeature', { nodeId: String(nodeId) }) })
      return
    }
    setResizeHoleEditRequest({
      featureId: nodeId,
      ownerId: payload.ownerId,
      featureKey: payload.featureKey,
      initialDiameter: payload.newDiameter,
      // BK-174: the ORIGINAL stored base diameter -- see the resolution
      // effect's own comment (setResizeHolePickMode's 'armed' branch) for
      // why every edit must compute its delta against THIS, never a
      // live re-measurement.
      baseDiameter: payload.currentDiameter,
      ...(payload.holeEdit === 'move' ? { move: (payload.translation as number[]).join(',') } : {}),
      ...(holeDepthFields(payload) !== undefined ? { depth: holeDepthFields(payload) } : {}),
      ...(payload.holeStep === 'counterbore' ? { step: 'counterbore' as const } : {}),
    })
    beginResizeHoleInteraction(payload.holeEdit === 'move' ? 'move' : holeDepthFields(payload) !== undefined ? 'depth' : undefined)
  }, [dag, addConsoleEvent, beginResizeHoleInteraction])
  return {
    navPreset, invertZoom, invertPan, addConsoleEvent, toolInUse, toolInUseKey, toolInUseText,
    handleResizeHolePreviewApply, handleResizeHoleEntryApply, handleEditResizeHole,
  }
}
