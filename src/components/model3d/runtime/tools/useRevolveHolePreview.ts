// WO-3300 (UI M2 W2-7a): Revolve preview and the Hole preview overlay.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { FeatureDag, applyFeatureDelta, RegenScheduler } from '../../../../doc'
import { RecordingElementMap } from '../../../../doc/documentHolder'
import type { BodyHandle, OpResult } from '../../../../geom/geom-service'
import { rendererDpr } from '../../../../lib/ui/zoomDpr'
import { disposeInteractionOverlay, createCachedBodyInteractionOverlay } from '../../../../viewport3d'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import type { ExtrudePreviewIntent, ExtrudeApplyAcceptance } from '../../dialogs/ExtrudeDialog'
import { nextId } from '../../dialogs/nextId'
import { revolveAxisFieldsOf, type RevolvePreviewIntent } from '../../dialogs/RevolveDialog'
import { revolveAxisConsumes, revolveAxisLine } from '../../../../sketch3d'
import { FeaturePreviewSession } from '../../featurePreviewSession'
import { featureExpressionParamConsumes } from '../../workbench/featureDimension'
import { stripDerivedRegenState, type ExtrudePreviewCandidate, REVOLVE_PREVIEW_BODY_ID, type RevolvePreviewBaseline, type RevolvePreviewCandidate, type ReplayWorld, REVOLVE_AXIS_HIGHLIGHT_SPAN, HOLE_PREVIEW_BODY_ID } from '../previewTypes'
import type { WorkbenchScope28 } from '../scope'
import { PROFILE_PICK_SELECTED_COLOR } from '../sketchOutlinePaint'
import { regenDiagnosticsReason } from '../workbenchDiagnostics'
import { useCallback, useEffect } from 'react'
import * as THREE from 'three'

export function useRevolveHolePreview(scope: Pick<WorkbenchScope28, 'cacheRef' | 'cancelExtrudePreviewSession' | 'canvasRef' | 'clientRef' | 'dag' | 'dialog' | 'evictStaleBodyMesh' | 'extrudePreviewIntentRef' | 'extrudePreviewPageGenerationRef' | 'extrudePreviewPendingRef' | 'extrudePreviewSessionRef' | 'extrudePreviewSourceIdRef' | 'history' | 'holePreviewFaceOverlayRef' | 'holePreviewIntentRef' | 'holePreviewPageGenerationRef' | 'holePreviewPendingRef' | 'holePreviewSessionRef' | 'holePreviewSourceIdRef' | 'makeReplayExecutor' | 'map' | 'meshesRef' | 'paintRevolvePreviewGuarded' | 'pickHighlightSelectionRef' | 'recomputeSketchProfileInDag' | 'renderedPreviewSourceId' | 'restoreExtrudePreviewPresentation' | 'revolveAxisHighlightRef' | 'revolvePreviewIntentRef' | 'revolvePreviewPageGenerationRef' | 'revolvePreviewPendingRef' | 'revolvePreviewSessionRef' | 'revolvePreviewSourceIdRef' | 'runtimeRef' | 'runtimeState' | 'setDefeatureSourcePresentationVisible' | 'setExtrudePreviewState' | 'setHolePreviewState' | 'setRevolvePreviewState' | 'themeColorsRef' | 'workbenchText'>) {
  const {
    cacheRef, cancelExtrudePreviewSession, canvasRef, clientRef, dag, dialog, evictStaleBodyMesh,
    extrudePreviewIntentRef, extrudePreviewPageGenerationRef, extrudePreviewPendingRef,
    extrudePreviewSessionRef, extrudePreviewSourceIdRef, history, holePreviewFaceOverlayRef,
    holePreviewIntentRef, holePreviewPageGenerationRef, holePreviewPendingRef, holePreviewSessionRef,
    holePreviewSourceIdRef, makeReplayExecutor, map, meshesRef, paintRevolvePreviewGuarded,
    pickHighlightSelectionRef, recomputeSketchProfileInDag, renderedPreviewSourceId,
    restoreExtrudePreviewPresentation, revolveAxisHighlightRef, revolvePreviewIntentRef,
    revolvePreviewPageGenerationRef, revolvePreviewPendingRef, revolvePreviewSessionRef,
    revolvePreviewSourceIdRef, runtimeRef, runtimeState, setDefeatureSourcePresentationVisible,
    setExtrudePreviewState, setHolePreviewState, setRevolvePreviewState, themeColorsRef, workbenchText
  } = scope
  // B-08: the axis highlight runs along the axis the dialog has now (world X, Y or Z, a sketch line
  // or an axis datum), not always world Z
  const placeRevolveAxisHighlight = (line: THREE.Line | null, intent: RevolvePreviewIntent | null): void => {
    if (line === null || intent === null) return
    const resolved = revolveAxisLine(dag, revolveAxisFieldsOf(intent.axis))
    if (!resolved.ok) return
    const { origin, dir } = resolved.axis
    const at = (k: number) => new THREE.Vector3(origin.x + dir.x * k, origin.y + dir.y * k, origin.z + dir.z * k)
    line.geometry.setFromPoints([at(-REVOLVE_AXIS_HIGHLIGHT_SPAN), at(REVOLVE_AXIS_HIGHLIGHT_SPAN)])
    line.geometry.computeBoundingSphere()
    line.userData.revolveAxisKey = intent.axis.kind === 'world-z' ? 'world-z' : JSON.stringify(intent.axis)
    runtimeRef.current?.requestRender()
  }
  // WO-035 (WO-030 audit lesson, REQUIRED from day one): Apply publishes only
  // what the preview session already accepted. The applied dialog value must
  // BE the accepted ready intent, and the authored model must still match the
  // session's baseline fingerprint -- a document mutation with no intervening
  // preview request leaves the session 'ready' against a stale baseline, and
  // without this check that stale state would commit.
  const guardExtrudeApply = useCallback(async (value: ExtrudePreviewIntent): Promise<string | ExtrudeApplyAcceptance | undefined> => {
    const session = extrudePreviewSessionRef.current
    const accepted = extrudePreviewIntentRef.current
    const pending = extrudePreviewPendingRef.current
    const client = clientRef.current
    if (session === null || accepted === null || pending === null || client === null) {
      return workbenchText('SolidsWorkbenchPage.extrudeApplyRefusedTheAcceptedPreviewIsNoLonger')
    }
    if (JSON.stringify(accepted) !== JSON.stringify(value)) {
      return workbenchText('SolidsWorkbenchPage.extrudeApplyRefusedThePreviewDoesNotMatchThe')
    }
    // An Apply during evaluation waits for THAT evaluation to settle rather
    // than hard-refusing; only its accepted candidate may commit.
    const settled = await pending
    if (extrudePreviewSessionRef.current !== session || extrudePreviewIntentRef.current !== accepted) {
      return workbenchText('SolidsWorkbenchPage.extrudeApplyRefusedThePreviewChangedWhileApplying')
    }
    if (settled.status !== 'ready') {
      const reason = settled.status === 'refused' || settled.status === 'error'
        ? settled.reason
        : workbenchText('SolidsWorkbenchPage.thePreviewIsNoLongerCurrent')
      return workbenchText('SolidsWorkbenchPage.extrudeApplyRefused', { reason: String(reason) })
    }
    const fingerprintNow = JSON.stringify({
      dag: stripDerivedRegenState(dag.serialize()),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: map.deltaHistory(),
      history: history.serialize(),
    })
    if (session.baseline.fingerprint !== fingerprintNow) {
      await cancelExtrudePreviewSession()
      return workbenchText('SolidsWorkbenchPage.extrudeApplyRefusedTheModelChangedAfterThePreview')
    }
    let candidate: ExtrudePreviewCandidate
    try {
      candidate = await session.takeCandidate()
    } catch (error) {
      return workbenchText('SolidsWorkbenchPage.extrudeApplyRefused2', { value1: String(error instanceof Error ? error.message : String(error)) })
    }
    const resolvedEndTargets = value.endCondition === 'upToNext' || value.endCondition === 'throughAll'
      ? candidate.result.resolvedExtrudeEnd?.targets
      : undefined
    // Apply re-executes the ONE history command through the dialog's existing
    // path; the scratch candidate is preview-only. Taking it first makes the
    // session's own cancel/restore a no-op, then the presentation is torn down
    // here so a failed execute still leaves the original visible and unchanged.
    void client.dispose(candidate.body).catch(() => undefined)
    extrudePreviewSessionRef.current = null
    extrudePreviewIntentRef.current = null
    extrudePreviewPendingRef.current = null
    extrudePreviewPageGenerationRef.current += 1
    const sourceId = extrudePreviewSourceIdRef.current
    extrudePreviewSourceIdRef.current = null
    restoreExtrudePreviewPresentation(sourceId)
    setExtrudePreviewState({ status: 'idle' })
    return resolvedEndTargets === undefined
      ? undefined
      : { resolvedEndTargets: structuredClone(resolvedEndTargets) }
  }, [cancelExtrudePreviewSession, dag, history, map, restoreExtrudePreviewPresentation])

  const extrudePreviewOpen = dialog.kind === 'extrude'
  useEffect(() => {
    if (!extrudePreviewOpen) void cancelExtrudePreviewSession()
  }, [cancelExtrudePreviewSession, extrudePreviewOpen])

  useEffect(() => () => {
    const session = extrudePreviewSessionRef.current
    extrudePreviewSessionRef.current = null
    if (session !== null) void session.cancel()
  }, [])

  // ---- WO-039: Revolve preview session (see RevolvePreviewBaseline).
  const restoreRevolvePreviewPresentation = useCallback((sourceBodyId: string | null): void => {
    evictStaleBodyMesh(REVOLVE_PREVIEW_BODY_ID)
    if (sourceBodyId !== null) setDefeatureSourcePresentationVisible(sourceBodyId, true)
  }, [evictStaleBodyMesh, setDefeatureSourcePresentationVisible])

  const cancelRevolvePreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = revolvePreviewSessionRef.current
    revolvePreviewSessionRef.current = null
    revolvePreviewIntentRef.current = null
    revolvePreviewPendingRef.current = null
    revolvePreviewPageGenerationRef.current += 1
    const sourceId = revolvePreviewSourceIdRef.current
    revolvePreviewSourceIdRef.current = null
    restoreRevolvePreviewPresentation(sourceId)
    if (resetState) setRevolvePreviewState({ status: 'idle' })
    if (session !== null) await session.cancel()
  }, [restoreRevolvePreviewPresentation])

  const createRevolvePreviewSession = useCallback((firstIntent: RevolvePreviewIntent): FeaturePreviewSession<
    RevolvePreviewBaseline,
    RevolvePreviewIntent,
    null,
    RevolvePreviewCandidate
  > | null => {
    if (dialog.kind !== 'revolve') return null
    const client = clientRef.current
    if (client === null) return null
    const mode = firstIntent.mode
    let featureId: string
    if (mode === 'edit') {
      if (firstIntent.featureId === undefined) return null
      const node = dag.getNode(firstIntent.featureId)
      if (node === undefined || node.payload.opType !== 'revolve') return null
      featureId = firstIntent.featureId
    } else {
      // The id the next Apply will mint against this same (fingerprinted) dag.
      featureId = nextId(dag, 'F')
    }
    const recordedDeltas = map.deltaHistory()
    const excludedIds = mode === 'edit'
      ? new Set([featureId, ...dag.transitiveConsumersOf(featureId)])
      : new Set<string>()
    const preFeatureDeltas = recordedDeltas.filter((entry) => !excludedIds.has(entry.featureId))
    const presentationSourceId = mode === 'edit'
      ? renderedPreviewSourceId(featureId, featureId)
      : null
    const baseline: RevolvePreviewBaseline = {
      mode,
      dag: dag.serialize(),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: structuredClone(preFeatureDeltas),
      featureId,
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
    const pageGeneration = ++revolvePreviewPageGenerationRef.current
    revolvePreviewSourceIdRef.current = presentationSourceId

    return new FeaturePreviewSession({
      captureBaseline: () => ({ snapshot: baseline, fingerprint }),
      // Revolve authors newBody only: there is never a pre-feature body.
      materializePreFeature: async () => {
        if (stripDerivedRegenState(dag.serialize()) !== strippedBaselineDag) {
          throw new Error(workbenchText('SolidsWorkbenchPage.revolvePreviewRefusedTheSourceModelChanged'))
        }
        return null
      },
      evaluate: async ({ snapshot, intent }) => {
        if (
          intent.mode !== snapshot.mode ||
          (snapshot.mode === 'edit' && intent.featureId !== snapshot.featureId)
        ) {
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.revolvePreviewRefusedFeatureIdentityChanged') }
        }
        const candidateDag = FeatureDag.restore(snapshot.dag)
        candidateDag.restoreRollbackState({ featureOrder: snapshot.featureOrder, marker: snapshot.rollbackMarker })
        const paramConsumes = featureExpressionParamConsumes(intent.expressions)
        // Payload mirrors what the dialog's Apply will execute (world Z is
        // the absent axis; an axis datum is named and consumed -- WO-2222),
        // so the ghost is exactly the committed result.
        const axisFields = revolveAxisFieldsOf(intent.axis)
        const intentFields = {
          sketchId: intent.sketchId,
          ...(intent.profileSelector !== undefined ? { profileSelector: intent.profileSelector } : {}),
          angleDeg: intent.angleDeg,
          ...(intent.expressions === undefined ? {} : { expressions: intent.expressions }),
          ...axisFields,
        }
        const axisConsumes = revolveAxisConsumes(axisFields)
        if (snapshot.mode === 'edit') {
          const node = candidateDag.getNode(snapshot.featureId)
          if (node === undefined) {
            return { ok: false, reason: workbenchText('SolidsWorkbenchPage.revolvePreviewRefusedTheFeatureNoLongerExists') }
          }
          const {
            expressions: _priorExpressions,
            profileSelector: _priorProfileSelector,
            axisDatumId: priorAxisDatumId,
            axisRef: _priorAxisRef,
            ...restPayload
          } = node.payload
          const priorSketchId = node.payload.sketchId
          const nonProfileConsumes = node.consumes.filter((c) => c !== priorSketchId && c !== priorAxisDatumId && !c.startsWith('param:'))
          new EditFeaturePayloadCommand(
            snapshot.featureId,
            { ...restPayload, ...intentFields },
            [...new Set([intent.sketchId, ...nonProfileConsumes, ...axisConsumes, ...paramConsumes])],
            [],
          ).do(candidateDag)
          candidateDag.setRollbackMarker({ kind: 'after', nodeId: snapshot.featureId })
        } else {
          createFeatureCommand(candidateDag, {
            id: snapshot.featureId,
            kind: 'feature',
            consumes: [intent.sketchId, ...axisConsumes, ...paramConsumes],
            payload: { opType: 'revolve', ...intentFields, name: workbenchText('SolidsWorkbenchPage.revolve2', { featureId: String(snapshot.featureId) }) },

          }).do(candidateDag)
        }

        // A package sketch's profile/regions are derived by regen and may not
        // have landed in the snapshot yet (async recompute after Finish); the
        // scratch replay re-derives exactly as the live pass would (WO-035).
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
        const candidateHandles = new Map<string, BodyHandle>()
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
            ? workbenchText('SolidsWorkbenchPage.revolvePreviewWasSuperseded')
            : regenDiagnosticsReason(candidateScheduler.diagnosticsOf(snapshot.featureId))
          return { ok: false, reason: workbenchText('SolidsWorkbenchPage.revolvePreviewRefused', { reason: String(reason) }) }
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
          revolvePreviewPageGenerationRef.current === pageGeneration && isCurrent()
        if (!isOwnedAndCurrent()) return
        await paintRevolvePreviewGuarded(candidate.body, isOwnedAndCurrent)
        if (!isOwnedAndCurrent()) return
        if (presentationSourceId !== null) setDefeatureSourcePresentationVisible(presentationSourceId, false)
      },
      disposeCandidate: (candidate) => client.dispose(candidate.body).catch(() => undefined),
      restoreOriginal: () => {
        if (revolvePreviewPageGenerationRef.current === pageGeneration) {
          restoreRevolvePreviewPresentation(presentationSourceId)
        }
      },
    })
  }, [dag, dialog, history, makeReplayExecutor, map, paintRevolvePreviewGuarded, recomputeSketchProfileInDag, renderedPreviewSourceId, restoreRevolvePreviewPresentation, setDefeatureSourcePresentationVisible])

  const handleRevolvePreviewIntent = useCallback((intent: RevolvePreviewIntent | null): void => {
    if (intent === null) {
      void cancelRevolvePreviewSession()
      return
    }
    let session = revolvePreviewSessionRef.current
    const prior = revolvePreviewIntentRef.current
    if (
      session !== null && prior !== null &&
      (prior.mode !== intent.mode || prior.featureId !== intent.featureId)
    ) {
      void cancelRevolvePreviewSession(false)
      session = null
    }
    if (session === null) {
      session = createRevolvePreviewSession(intent)
      if (session === null) {
        setRevolvePreviewState({ status: 'refused', message: workbenchText('SolidsWorkbenchPage.revolvePreviewRefusedTheProfileIsUnavailable') })
        return
      }
      revolvePreviewSessionRef.current = session
    }
    revolvePreviewIntentRef.current = intent
    placeRevolveAxisHighlight(revolveAxisHighlightRef.current, intent)
    setRevolvePreviewState({ status: 'pending' })
    const activeSession = session
    const settlement = activeSession.request(intent)
    revolvePreviewPendingRef.current = settlement
    void settlement.then((result) => {
      if (revolvePreviewSessionRef.current !== activeSession) return
      if (result.status === 'ready') setRevolvePreviewState({ status: 'ready' })
      else if (result.status === 'refused' || result.status === 'error') {
        setRevolvePreviewState({ status: 'refused', message: result.reason })
      }
    })
  }, [cancelRevolvePreviewSession, createRevolvePreviewSession])

  // WO-039 (WO-030 audit lesson, REQUIRED from day one): Apply publishes only
  // what the preview session already accepted -- same guard contract as
  // guardExtrudeApply above.
  const guardRevolveApply = useCallback(async (value: RevolvePreviewIntent): Promise<string | undefined> => {
    const session = revolvePreviewSessionRef.current
    const accepted = revolvePreviewIntentRef.current
    const pending = revolvePreviewPendingRef.current
    const client = clientRef.current
    if (session === null || accepted === null || pending === null || client === null) {
      return workbenchText('SolidsWorkbenchPage.revolveApplyRefusedTheAcceptedPreviewIsNoLonger')
    }
    if (JSON.stringify(accepted) !== JSON.stringify(value)) {
      return workbenchText('SolidsWorkbenchPage.revolveApplyRefusedThePreviewDoesNotMatchThe')
    }
    // An Apply during evaluation waits for THAT evaluation to settle rather
    // than hard-refusing; only its accepted candidate may commit.
    const settled = await pending
    if (revolvePreviewSessionRef.current !== session || revolvePreviewIntentRef.current !== accepted) {
      return workbenchText('SolidsWorkbenchPage.revolveApplyRefusedThePreviewChangedWhileApplying')
    }
    if (settled.status !== 'ready') {
      const reason = settled.status === 'refused' || settled.status === 'error'
        ? settled.reason
        : workbenchText('SolidsWorkbenchPage.thePreviewIsNoLongerCurrent')
      return workbenchText('SolidsWorkbenchPage.revolveApplyRefused', { reason: String(reason) })
    }
    const fingerprintNow = JSON.stringify({
      dag: stripDerivedRegenState(dag.serialize()),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      elementMapDeltas: map.deltaHistory(),
      history: history.serialize(),
    })
    if (session.baseline.fingerprint !== fingerprintNow) {
      await cancelRevolvePreviewSession()
      return workbenchText('SolidsWorkbenchPage.revolveApplyRefusedTheModelChangedAfterThePreview')
    }
    let candidate: RevolvePreviewCandidate
    try {
      candidate = await session.takeCandidate()
    } catch (error) {
      return workbenchText('SolidsWorkbenchPage.revolveApplyRefused2', { value1: String(error instanceof Error ? error.message : String(error)) })
    }
    // Apply re-executes the ONE history command through the dialog's existing
    // path; the scratch candidate is preview-only (see guardExtrudeApply).
    void client.dispose(candidate.body).catch(() => undefined)
    revolvePreviewSessionRef.current = null
    revolvePreviewIntentRef.current = null
    revolvePreviewPendingRef.current = null
    revolvePreviewPageGenerationRef.current += 1
    const sourceId = revolvePreviewSourceIdRef.current
    revolvePreviewSourceIdRef.current = null
    restoreRevolvePreviewPresentation(sourceId)
    setRevolvePreviewState({ status: 'idle' })
    return undefined
  }, [cancelRevolvePreviewSession, dag, history, map, restoreRevolvePreviewPresentation])

  const revolvePreviewOpen = dialog.kind === 'revolve'
  useEffect(() => {
    if (!revolvePreviewOpen) void cancelRevolvePreviewSession()
  }, [cancelRevolvePreviewSession, revolvePreviewOpen])

  useEffect(() => () => {
    const session = revolvePreviewSessionRef.current
    revolvePreviewSessionRef.current = null
    if (session !== null) void session.cancel()
  }, [])

  // WO-039: the axis-reference highlight -- a visible world-Z line through the
  // origin while the Revolve dialog is open (create AND edit; the UI-107 edit
  // contract requires it for the restored saved references, and the fixed axis
  // is equally informative while creating). Same imperative add/remove shape
  // as the profile-pick outlines above.
  useEffect(() => {
    if (!revolvePreviewOpen) return
    const runtime = runtimeRef.current
    if (runtime === null) return
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, -REVOLVE_AXIS_HIGHLIGHT_SPAN),
      new THREE.Vector3(0, 0, REVOLVE_AXIS_HIGHLIGHT_SPAN),
    ])
    const material = new THREE.LineBasicMaterial({
      color: PROFILE_PICK_SELECTED_COLOR,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
    })
    const line = new THREE.Line(geometry, material)
    line.renderOrder = 999
    line.userData.revolveAxisKey = 'world-z'
    placeRevolveAxisHighlight(line, revolvePreviewIntentRef.current)
    revolveAxisHighlightRef.current = line
    runtime.addObject(line)
    runtime.requestRender()
    return () => {
      revolveAxisHighlightRef.current = null
      runtime.removeObject(line)
      geometry.dispose()
      material.dispose()
      runtime.requestRender()
    }
  }, [revolvePreviewOpen, runtimeState])

  // ---- WO-042: Hole preview session (see HolePreviewBaseline).
  const disposeHolePreviewFaceOverlay = useCallback((): void => {
    const overlay = holePreviewFaceOverlayRef.current
    if (overlay === null) return
    runtimeRef.current?.removeObject(overlay)
    disposeInteractionOverlay(overlay)
    holePreviewFaceOverlayRef.current = null
    runtimeRef.current?.requestRender()
  }, [])

  /** The saved-FACE highlight over the edit ghost: an interaction overlay
   *  built from the presentation source's cached body and the pick-highlight
   *  selection (which holds the saved face, selected at edit entry) -- the
   *  exact mechanism shell's edit ghost uses (syncShellPreviewGhost). */
  const syncHolePreviewFaceOverlay = useCallback((sourceBodyId: string): void => {
    disposeHolePreviewFaceOverlay()
    const runtime = runtimeRef.current
    const canvas = canvasRef.current
    const cached = cacheRef.current.get(sourceBodyId)
    const sourcePair = meshesRef.current.get(sourceBodyId)
    if (runtime === null || canvas === null || cached === undefined || sourcePair === undefined) return
    const dpr = runtime.getPixelRatio?.() ?? rendererDpr()
    const overlay = createCachedBodyInteractionOverlay({
      body: cached,
      selection: pickHighlightSelectionRef.current,
      resolution: {
        width: Math.max(1, Math.round(canvas.clientWidth * dpr)),
        height: Math.max(1, Math.round(canvas.clientHeight * dpr)),
      },
      clippingPlanes: (sourcePair.mesh.material as THREE.Material).clippingPlanes,
      colors: themeColorsRef.current.interaction,
    })
    if (overlay === null) return
    // The exact saved reference this overlay is highlighting, for
    // evidence/test probes (mirrors the revolve axis line's userData key).
    // Separator: U+241F (symbol-for-unit-separator) -- printable, never part
    // of a kernel face key, and NOT a raw control byte (WO-046: a literal NUL
    // here made rg classify this whole file as binary).
    overlay.userData.holeSavedFaceKey = [...pickHighlightSelectionRef.current.selection].sort().join('\u241f')
    overlay.traverse((child) => {
      child.renderOrder = 40
      const material = (child as THREE.Mesh).material
      const materials = material === undefined ? [] : (Array.isArray(material) ? material : [material])
      for (const candidate of materials) {
        candidate.depthTest = false
        candidate.depthWrite = false
        candidate.needsUpdate = true
      }
    })
    runtime.addObject(overlay)
    holePreviewFaceOverlayRef.current = overlay
    runtime.requestRender()
  }, [disposeHolePreviewFaceOverlay])

  const restoreHolePreviewPresentation = useCallback((sourceBodyId: string | null): void => {
    evictStaleBodyMesh(HOLE_PREVIEW_BODY_ID)
    disposeHolePreviewFaceOverlay()
    if (sourceBodyId !== null) setDefeatureSourcePresentationVisible(sourceBodyId, true)
  }, [disposeHolePreviewFaceOverlay, evictStaleBodyMesh, setDefeatureSourcePresentationVisible])

  const cancelHolePreviewSession = useCallback(async (resetState = true): Promise<void> => {
    const session = holePreviewSessionRef.current
    holePreviewSessionRef.current = null
    holePreviewIntentRef.current = null
    holePreviewPendingRef.current = null
    holePreviewPageGenerationRef.current += 1
    const sourceId = holePreviewSourceIdRef.current
    holePreviewSourceIdRef.current = null
    restoreHolePreviewPresentation(sourceId)
    if (resetState) setHolePreviewState({ status: 'idle' })
    if (session !== null) await session.cancel()
  }, [restoreHolePreviewPresentation])
  return {
    guardExtrudeApply, extrudePreviewOpen, restoreRevolvePreviewPresentation, cancelRevolvePreviewSession,
    createRevolvePreviewSession, handleRevolvePreviewIntent, guardRevolveApply, revolvePreviewOpen,
    disposeHolePreviewFaceOverlay, syncHolePreviewFaceOverlay, restoreHolePreviewPresentation,
    cancelHolePreviewSession,
  }
}
