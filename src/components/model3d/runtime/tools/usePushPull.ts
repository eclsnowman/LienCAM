// WO-3300 (UI M2 W2-7a): Push/pull preview and transaction.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { FeatureDag, applyFeatureDelta, RegenScheduler } from '../../../../doc'
import { RecordingElementMap } from '../../../../doc/documentHolder'
import type { OpResult, BodyHandle } from '../../../../geom/geom-service'
import { useCamStore } from '../../../../store'
import type { Operation } from '../../../../types'
import { disposeBodyPresentation, DISPLAY_TESS_QUALITY, attachHighlightAttributes, syncBodyEdgeOverlayGeometry } from '../../../../viewport3d'
import type { RetainedCachedBody, PreparedCachedBody } from '../../../../viewport3d/GeometryCache'
import { modelBodyDisplayFromCached } from '../../../../viewport3d/modelBodyDisplay'
import { bodyFeatureIds, featureLabel, liveBodyFeatureIds, isWorkbenchBodyOpType, projectBodyLineages } from '../../bodyLineage'
import type { BodyListEntry } from '../../BodyListPanel'
import { EditFeaturePayloadCommand } from '../../dialogs/EditFeaturePayloadCommand'
import { type PristineGeometrySnapshot, capturePristineGeometry } from '../../visibility'
import { migrateStoredFaceIds } from '../../workbench/faceIdMigration'
import { withOneRender } from '../../workbench/withOneRender'
import { selectBodiesToDerive, type DerivedModelBody, referenceStableIds, type BodyResolution } from '../camModelLink'
import type { PushPullMounted, ReplayWorld } from '../previewTypes'
import type { WorkbenchScope20 } from '../scope'
import { previewActivity } from '../../previewActivity'
import type { MeshPair } from '../workbenchBasics'
import { diagnosticsReason } from '../workbenchDiagnostics'
import { useCallback } from 'react'
import * as THREE from 'three'

export function usePushPull(scope: Pick<WorkbenchScope20, 'appearanceStoreRef' | 'bodyHandlesRef' | 'cacheRef' | 'clientRef' | 'createBodyMeshPair' | 'dag' | 'dagVersionRef' | 'followLinkedProjections' | 'history' | 'makeReplayExecutor' | 'map' | 'meshesRef' | 'modelItemId' | 'paintPreviewBodyGuarded' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'pushPullActiveGestureRef' | 'pushPullAdoptionProbeRef' | 'pushPullEndingRef' | 'pushPullGenerationRef' | 'pushPullPreviewHandleRef' | 'pushPullPreviewStateRef' | 'recomputeSketchProfileInDag' | 'reresolveSeqRef' | 'runtimeRef' | 'scheduler' | 'selectedIdRef' | 'setBodies' | 'setDagVersion' | 'setFeatureVisible' | 'setPushPullMode' | 'setPushPullRefusal' | 'setSelectedId' | 'setUi4RepaintTick' | 'themeColorsRef' | 'touchedFutureRef' | 'touchedPastRef' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>) {
  const {
    appearanceStoreRef, bodyHandlesRef, cacheRef, clientRef, createBodyMeshPair, dag, dagVersionRef,
    followLinkedProjections, history, makeReplayExecutor, map, meshesRef, modelItemId, paintPreviewBodyGuarded,
    pickHighlightSelectionRef, pristineGeometryRef, pushPullActiveGestureRef, pushPullAdoptionProbeRef,
    pushPullEndingRef, pushPullGenerationRef, pushPullPreviewHandleRef, pushPullPreviewStateRef,
    recomputeSketchProfileInDag, reresolveSeqRef, runtimeRef, scheduler, selectedIdRef, setBodies,
    setDagVersion, setFeatureVisible, setPushPullMode, setPushPullRefusal, setSelectedId, setUi4RepaintTick,
    themeColorsRef, touchedFutureRef, touchedPastRef, visibilityStoreRef, visibleRef, workbenchText
  } = scope
  /** WO UI-5 (mission #2): the gizmo's onChange seam -- throttled per
   *  pushPullPreviewStateRef's own doc comment (trailing-edge coalescing,
   *  at most one editFeature call in flight). Paints via the EXISTING
   *  progressive-tessellation repaint chain (paintFeatureBody ->
   *  progressiveTessellate -> paintCachedBody, keyed by
   *  `previewFeatureId` -- the SAME key the current visible presentation
   *  mesh lives under, so this swaps that mesh's geometry in place) WITHOUT
   *  ever touching CommandHistory -- no command
   *  is executed until handlePushPullCommit runs -- WO UI-79 F-A: that is
   *  reached only via the shared AnchoredValueEntry's Apply path, never on
   *  release. A refused
   *  preview leaves the mesh at its last known-good state (never a silent
   *  no-op: the refusal reason is surfaced via pushPullRefusal) and simply
   *  stops advancing -- "the drag becomes inert" -- until either a
   *  supported delta comes back in range or the gesture ends. */
  const runPushPullPreview = useCallback(
    async (mounted: PushPullMounted, delta: number): Promise<void> => {
      // WO UI-14A-R3 (UI-14A-R2.audit.json blocker): THE CLEANUP TAIL, path (a).
      // The lock below is FALSE again by the time React's idle render commits
      // and the old gizmo's listeners come off, so an onChange already queued
      // ahead of that cleanup sails past it, captures the post-bump generation
      // (which nothing will ever bump again) and paints stale buffers over the
      // committed body. The generation cannot see this: it only ever answers
      // "did a gesture end while I was awaiting?", and none did. This answers
      // the question it cannot -- "is the gesture I belong to still LIVE?" --
      // synchronously, against a token retired before any queued callback runs.
      // FIRST statement on purpose: a dead gesture must not even record a
      // pendingDelta, or the throttle would replay it on the next live frame.
      if (mounted.gesture !== pushPullActiveGestureRef.current) return
      // WO UI-14A-R2 (UI-14A-R1.audit.json blocker): SINGLE-FLIGHT LIFECYCLE.
      // The gizmo is still mounted (and still emitting onChange) throughout the
      // commit-pending / cancel-pending window, because setPushPullMode({kind:
      // 'none'}) only runs after those paths' awaits. A drag sample that lands
      // in that window belongs to a gesture that is already over: starting a
      // preview for it would capture the post-bump generation, sail through
      // paintPreviewBodyGuarded's wrapper check, and ingest stale buffers into
      // GeometryCache after the gesture end had already restored/committed the
      // true body. Refused outright -- not queued: the gesture it would advance
      // no longer exists.
      if (pushPullEndingRef.current) return
      const state = pushPullPreviewStateRef.current
      if (state.inFlight) {
        state.pendingDelta = delta
        return
      }
      state.inFlight = true
      const generation = pushPullGenerationRef.current
      // P2-18: a drag handle sends its next value once no preview is computing (previewActivity.ts)
      const finished = previewActivity.begin()
      try {
        const client = clientRef.current
        if (client === null) return
        let r: OpResult
        try {
          r = await client.editFeature({ featureId: 'pushpull-preview', body: mounted.baseHandle, featureKey: mounted.faceId, delta, kind: 'faceOffset' })
        } catch (err) {
          // WO UI-5-R1 (finding 1): a stale gesture's own base handle may
          // already be disposed by the cancel/commit that superseded it
          // (disposePriorReplayHandle's regen-time cleanup) -- the kernel
          // call itself can reject, not just resolve with a refusal. Only
          // swallow that for a gesture that is ALREADY known to be stale;
          // a genuine in-gesture failure still propagates unchanged.
          if (pushPullGenerationRef.current !== generation) return
          throw err
        }
        // WO UI-5-R1 (finding 1): the gesture that started this call may
        // have been cancelled or committed while editFeature was in
        // flight -- handlePushPullCancel/handlePushPullCommit already
        // repainted (or moved on) by the time we get here, so a stale
        // result must be disposed unpainted rather than clobbering
        // whatever they left on screen.
        if (pushPullGenerationRef.current !== generation) {
          if (r.ok && r.body !== undefined) await client.dispose(r.body).catch(() => undefined)
          return
        }
        if (r.ok && r.body !== undefined) {
          setPushPullRefusal(null)
          // WO UI-5-R2: paint through the generation-GUARDED path -- every
          // cache/mesh write inside is skipped if a cancel/commit lands
          // while a tessellate await is in flight (the audited residual
          // hole). r.body is NOT published to pushPullPreviewHandleRef until
          // AFTER the paint completes and is re-confirmed current (R1
          // published it BEFORE painting, which let cancel/commit dispose a
          // still-in-flight preview handle out from under its own tessellate
          // -- the "disposed preview handle -> unawaited promise rejects"
          // half of the audit finding). Until published, THIS call owns
          // r.body's disposal on a stale outcome, so cancel/commit never
          // touch an in-flight handle.
          await paintPreviewBodyGuarded(mounted.previewFeatureId, r.body, generation)
          if (pushPullGenerationRef.current !== generation) {
            // Gesture ended during the paint -- we still own r.body (never
            // published). Dispose it; do NOT touch the ref or the mesh the
            // cancel/commit already restored/committed.
            await client.dispose(r.body).catch(() => undefined)
            return
          }
          const prevPreview = pushPullPreviewHandleRef.current
          pushPullPreviewHandleRef.current = r.body
          if (prevPreview !== null) await client.dispose(prevPreview).catch(() => undefined)
        } else {
          setPushPullRefusal(diagnosticsReason(r.diagnostics))
        }
      } finally {
        // WO UI-14A (BK-87 fold-in, UI-5.audit.json minor finding 3): a
        // stale frame's `state` here is only ever an ORPHANED object today
        // -- handlePushPullCancel/handlePushPullCommit REPLACE
        // pushPullPreviewStateRef.current with a fresh object rather than
        // mutating it in place, so this write was already harmless, but
        // that safety depended entirely on an unstated "replace, never
        // mutate" convention on the OTHER end. Generation-gating this write
        // directly (rather than relying on that convention alone) means a
        // future change to the cancel/commit side that starts mutating in
        // place can no longer silently reopen the hole: a stale frame's
        // finally now provably touches nothing.
        finished()
        if (pushPullGenerationRef.current === generation) {
          state.inFlight = false
          const pending = state.pendingDelta
          state.pendingDelta = null
          if (pending !== null) void runPushPullPreview(mounted, pending)
        }
      }
    },
    [paintPreviewBodyGuarded],
  )

  /**
   * UI-82-R4: validate an edit of an existing non-leaf Push/Pull in a fully
   * isolated replay world, then promote its already-computed results through
   * the live scheduler without invoking a kernel operation a second time.
   * Returns a refusal message, or null after successful atomic adoption.
   */
  const transactExistingPushPull = useCallback(
    async (featureId: string, delta: number, presentation: RetainedCachedBody): Promise<string | null> => {
      const client = clientRef.current
      const liveNode = dag.getNode(featureId)
      if (client === null || liveNode === undefined || liveNode.payload.opType !== 'pushPull') {
        return workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedTheEditedFeatureIsNo')
      }

      const runtimeScene: THREE.Object3D[] = []
      runtimeRef.current?.scene.traverse((object) => runtimeScene.push(object))
      const liveBodyIds = bodyFeatureIds(dag)
      const fingerprint = {
        dag: dag.serialize(),
        order: JSON.stringify(dag.featureOrder()),
        rollback: JSON.stringify(dag.getRollbackMarker()),
        history: JSON.stringify(history.serialize()),
        historySize: history.size(),
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
        touchedPast: JSON.stringify(touchedPastRef.current),
        touchedFuture: JSON.stringify(touchedFutureRef.current),
        elementMap: JSON.stringify(map.deltaHistory()),
        scheduler: JSON.stringify({
          statuses: dag.nodeIds().map((id) => [id, scheduler.statusOf(id), scheduler.diagnosticsOf(id)]),
          dirty: scheduler.dirtyIds(),
          transitions: scheduler.transitions(),
        }),
        handles: [...bodyHandlesRef.current.entries()].sort(([a], [b]) => a.localeCompare(b)),
        cache: liveBodyIds.map((id) => [id, cacheRef.current.get(id)] as const),
        meshes: [...meshesRef.current.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([id, pair]) => [id, pair, pair.mesh.geometry, pair.edgeLines.geometry, pair.mesh.visible, pair.edgeLines.visible] as const),
        visible: JSON.stringify([...visibleRef.current.entries()].sort(([a], [b]) => a.localeCompare(b))),
        selectedId: selectedIdRef.current,
        dagVersion: dagVersionRef.current,
        pickHover: pickHighlightSelectionRef.current.hovered,
        pickSelection: JSON.stringify([...pickHighlightSelectionRef.current.selection].sort()),
        activeGesture: pushPullActiveGestureRef.current,
        pushPullEnding: pushPullEndingRef.current,
        camProject: JSON.stringify(useCamStore.getState().project),
        runtimeScene,
      }
      const fingerprintStillMatches = (): boolean => {
        if (
          fingerprint.dag !== dag.serialize() ||
          fingerprint.order !== JSON.stringify(dag.featureOrder()) ||
          fingerprint.rollback !== JSON.stringify(dag.getRollbackMarker()) ||
          fingerprint.history !== JSON.stringify(history.serialize()) ||
          fingerprint.historySize !== history.size() ||
          fingerprint.canUndo !== history.canUndo() ||
          fingerprint.canRedo !== history.canRedo() ||
          fingerprint.touchedPast !== JSON.stringify(touchedPastRef.current) ||
          fingerprint.touchedFuture !== JSON.stringify(touchedFutureRef.current) ||
          fingerprint.elementMap !== JSON.stringify(map.deltaHistory()) ||
          fingerprint.scheduler !== JSON.stringify({
            statuses: dag.nodeIds().map((id) => [id, scheduler.statusOf(id), scheduler.diagnosticsOf(id)]),
            dirty: scheduler.dirtyIds(),
            transitions: scheduler.transitions(),
          }) ||
          fingerprint.visible !== JSON.stringify([...visibleRef.current.entries()].sort(([a], [b]) => a.localeCompare(b))) ||
          fingerprint.selectedId !== selectedIdRef.current ||
          fingerprint.dagVersion !== dagVersionRef.current ||
          fingerprint.pickHover !== pickHighlightSelectionRef.current.hovered ||
          fingerprint.pickSelection !== JSON.stringify([...pickHighlightSelectionRef.current.selection].sort()) ||
          fingerprint.activeGesture !== pushPullActiveGestureRef.current ||
          fingerprint.pushPullEnding !== pushPullEndingRef.current ||
          fingerprint.camProject !== JSON.stringify(useCamStore.getState().project)
        ) return false
        const handles = [...bodyHandlesRef.current.entries()].sort(([a], [b]) => a.localeCompare(b))
        if (handles.length !== fingerprint.handles.length || handles.some(([id, handle], i) => id !== fingerprint.handles[i][0] || handle !== fingerprint.handles[i][1])) return false
        if (fingerprint.cache.some(([id, cached]) => cacheRef.current.get(id) !== cached)) return false
        const meshes = [...meshesRef.current.entries()].sort(([a], [b]) => a.localeCompare(b))
        if (
          meshes.length !== fingerprint.meshes.length ||
          meshes.some(([id, pair], i) => {
            const expected = fingerprint.meshes[i]
            return id !== expected[0] || pair !== expected[1] || pair.mesh.geometry !== expected[2] ||
              pair.edgeLines.geometry !== expected[3] || pair.mesh.visible !== expected[4] || pair.edgeLines.visible !== expected[5]
          })
        ) return false
        const sceneNow: THREE.Object3D[] = []
        runtimeRef.current?.scene.traverse((object) => sceneNow.push(object))
        return sceneNow.length === fingerprint.runtimeScene.length &&
          sceneNow.every((object, i) => object === fingerprint.runtimeScene[i])
      }

      const candidateDag = FeatureDag.restore(dag.serialize())
      candidateDag.restoreRollbackState({ featureOrder: dag.featureOrder(), marker: dag.getRollbackMarker() })
      new EditFeaturePayloadCommand(featureId, { ...liveNode.payload, delta }).do(candidateDag)
      const candidateMap = new RecordingElementMap()
      for (const recordedDelta of map.deltaHistory()) applyFeatureDelta(candidateMap, recordedDelta)
      const candidateScheduler = new RegenScheduler(candidateDag, candidateMap)
      const candidateHandles = new Map<string, BodyHandle>()
      const candidateOwned = new Set<BodyHandle>()
      const candidateVisible = new Map(visibleRef.current)
      const candidateMigrations: Array<NonNullable<OpResult['elementMap']>> = []
      const candidateResults = new Map<string, OpResult>()
      const prepared = new Map<string, PreparedCachedBody>()
      const preparedPristine = new Map<string, PristineGeometrySnapshot>()
      const stagedMeshPairs = new Map<string, MeshPair>()
      let liveDocumentCommitted = false

      const closure = new Set([featureId, ...candidateDag.transitiveConsumersOf(featureId)])
      const closureOrder = candidateDag.topoOrder().filter((id) => closure.has(id))
      const boundary = new Set<string>()
      for (const id of closureOrder) {
        const node = candidateDag.getNode(id)
        for (const upstream of node?.consumes ?? []) if (!closure.has(upstream)) boundary.add(upstream)
      }

      const cleanupCandidate = async (): Promise<void> => {
        for (const pair of stagedMeshPairs.values()) {
          disposeBodyPresentation(pair, {
            disposeMeshGeometry: false,
            disposeMeshMaterial: true,
            // PreparedCachedBody owns both body and classic edge geometry;
            // disposePrepared below releases them after the presentation-only
            // materials (fat overlays still release their owned copy).
            disposeEdgeMaterial: true,
          })
        }
        stagedMeshPairs.clear()
        for (const staged of prepared.values()) cacheRef.current.disposePrepared(staged)
        prepared.clear()
        await Promise.all([...candidateOwned].map((handle) => client.dispose(handle).catch(() => undefined)))
        candidateOwned.clear()
      }

      try {
        const recorded = map.deltaHistory()
        for (const id of boundary) {
          const liveHandle = bodyHandlesRef.current.get(id)
          if (liveHandle === undefined) continue
          const lastDelta = [...recorded].reverse().find((entry) => entry.featureId === id)
          if (lastDelta === undefined) {
            await cleanupCandidate()
            return workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedCandidateBoundaryHasNoRecorded', { id: String(id) })
          }
          const clone = await client.restoreBody(await client.serializeBody(liveHandle), lastDelta)
          candidateHandles.set(id, clone)
          candidateOwned.add(clone)
        }

        const candidateWorld: ReplayWorld = {
          dag: candidateDag,
          map: candidateMap,
          scheduler: candidateScheduler,
          bodyHandles: candidateHandles,
          setFeatureVisible: (id, visible) => { candidateVisible.set(id, visible) },
          disposePriorReplayHandle: async (id) => {
            const prior = candidateHandles.get(id)
            if (prior === undefined) return
            candidateHandles.delete(id)
            candidateOwned.delete(prior)
            await client.dispose(prior).catch(() => undefined)
          },
          disposeHandle: async (handle) => {
            candidateOwned.delete(handle)
            await client.dispose(handle).catch(() => undefined)
          },
          ownHandle: (handle) => { candidateOwned.add(handle) },
          inheritBodyAppearance: () => undefined,
          publishBody: async () => undefined,
          migrateFaceIds: (entry) => { candidateMigrations.push(entry) },
          recomputeSketchProfile: (id) => recomputeSketchProfileInDag(candidateDag, id, false),
        }
        const candidateExecutor = makeReplayExecutor(candidateWorld)
        candidateScheduler.markDirty(featureId)
        const candidatePass = await candidateScheduler.run(async (node) => {
          const result = await candidateExecutor(node)
          candidateResults.set(node.id, result)
          if (result.elementMap !== undefined) candidateMigrations.push(result.elementMap)
          return result
        })
        if (candidatePass.cancelled) {
          await cleanupCandidate()
          return workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedCandidateReplayWasCancelledNo')
        }
        const failedId = closureOrder.find((id) => candidateScheduler.statusOf(id) === 'failed')
        if (failedId !== undefined) {
          const diagnostic = candidateScheduler.diagnosticsOf(failedId).find((entry) => entry.severity === 'error') ??
            candidateScheduler.diagnosticsOf(failedId)[0]
          const reason = diagnostic !== undefined && typeof diagnostic.params?.reason === 'string'
            ? `: ${diagnostic.params.reason}`
            : ''
          const detail = diagnostic === undefined ? 'KERNEL_OP_FAILED' : `${diagnostic.code}${reason}`
          const message = workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedByDownstreamFeatureNoChanges', { failedId: String(failedId), value2: String(featureLabel(candidateDag, failedId)), detail: String(detail) })
          await cleanupCandidate()
          return message
        }

        for (const id of candidatePass.executed) {
          const result = candidateResults.get(id)
          if (result?.ok !== true || result.body === undefined) continue
          const buffers = await client.tessellate(result.body, DISPLAY_TESS_QUALITY)
          const staged = cacheRef.current.prepare(id, buffers)
          attachHighlightAttributes(staged, themeColorsRef.current.body, themeColorsRef.current.edge)
          staged.geometry.computeBoundingBox()
          preparedPristine.set(id, capturePristineGeometry(staged))
          prepared.set(id, staged)
          if (meshesRef.current.get(id) === undefined) {
            stagedMeshPairs.set(id, createBodyMeshPair(id, staged))
          }
        }

        const hasCandidateOrUnaffectedBody = (id: string): boolean =>
          candidateHandles.has(id) || (!closure.has(id) && bodyHandlesRef.current.has(id))
        const candidateLiveIds = liveBodyFeatureIds(candidateDag, hasCandidateOrUnaffectedBody)
          .filter((id) => candidateScheduler.statusOf(id) !== 'failed')
        const candidateLiveSet = new Set(candidateLiveIds)
        for (const id of closureOrder) {
          if (isWorkbenchBodyOpType(candidateDag.getNode(id)?.payload.opType)) {
            candidateVisible.set(id, candidateLiveSet.has(id) && candidateDag.getNode(id)?.hidden !== true)
          }
        }
        const stagedBodies: BodyListEntry[] = []
        for (const { bodyId, lineageId } of projectBodyLineages(candidateDag, bodyFeatureIds(candidateDag), candidateLiveIds)) {
          const handle = candidateHandles.get(bodyId) ?? bodyHandlesRef.current.get(bodyId)
          // An open-shell body (or any other unaffected body sharing the candidate DAG)
          // refuses measure('volume'); that refusal is not this edit's business -- only
          // the body-list volume column loses a number, same fail-soft as the read at
          // the top of this file.
          const volume = handle === undefined ? undefined : await client.measure(handle, 'volume').then((r) => r.value).catch(() => undefined)
          stagedBodies.push({
            bodyId,
            lineageId,
            name: featureLabel(candidateDag, lineageId),
            visible: candidateVisible.get(bodyId) ?? true,
            volume,
          })
        }

        const existingCamBodyIds = new Set(
          useCamStore.getState().project.geometry
            .filter((entry) => entry.format === 'model' && entry.modelBody)
            .map((entry) => entry.modelBody!.ref.bodyId),
        )
        const stagedCamLive = projectBodyLineages(candidateDag, bodyFeatureIds(candidateDag), candidateLiveIds)
          .map(({ bodyId, lineageId }) => ({ bodyId, lineageId, name: featureLabel(candidateDag, lineageId) }))
        const toDerive = new Set(selectBodiesToDerive(candidateLiveIds, candidatePass.executed, existingCamBodyIds))
        const stagedCamDerived: DerivedModelBody[] = []
        for (const { bodyId, lineageId } of stagedCamLive) {
          if (!toDerive.has(bodyId)) continue
          const cached = prepared.get(bodyId) ?? cacheRef.current.get(bodyId)
          if (cached === undefined) continue
          stagedCamDerived.push({
            bodyId,
            lineageId,
            version: cached.version,
            stableIds: [...cached.faceIds, ...cached.edgeIds],
            display: modelBodyDisplayFromCached(cached),
          })
        }

        const idsByBody = new Map<string, Set<string>>()
        const expectedOps = new Map<string, Operation>()
        for (const setup of useCamStore.getState().project.setups) {
          for (const op of setup.operations) {
            if (op.modelReferences === undefined || op.modelReferences.length === 0) continue
            expectedOps.set(op.id, op)
            for (const ref of op.modelReferences) {
              const ids = idsByBody.get(ref.bodyId) ?? new Set<string>()
              // STABLEIDS-GUARD-RERESOLVE: named refusal, not a raw "not iterable" (ADR-0003).
              for (const id of referenceStableIds(ref, workbenchText('SolidsWorkbenchPage.op', { id: String(op.id) }))) ids.add(id)
              idsByBody.set(ref.bodyId, ids)
            }
          }
        }
        const stagedResolutions: BodyResolution[] = []
        for (const [bodyId, ids] of idsByBody) {
          const stableIds = [...ids]
          const handle = candidateHandles.get(bodyId) ?? (!closure.has(bodyId) ? bodyHandlesRef.current.get(bodyId) : undefined)
          if (handle === undefined || !candidateLiveSet.has(bodyId)) {
            stagedResolutions.push({ bodyId, changed: true, resolutions: stableIds.map((id) => ({ id, status: 'lost' })) })
          } else {
            const resolved = await client.resolve(handle, stableIds)
            stagedResolutions.push({
              bodyId,
              changed: closure.has(bodyId),
              resolutions: resolved.map((entry) => ({ id: entry.id, status: entry.status, localIndex: entry.localIndex, type: entry.type })),
            })
          }
        }

        if (!fingerprintStillMatches()) {
          await cleanupCandidate()
          return workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedTheModelChangedWhileThe')
        }
        for (const id of candidatePass.executed) {
          const result = candidateResults.get(id)
          if (result === undefined) {
            await cleanupCandidate()
            return workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedCandidateResultIsMissingNo', { id: String(id) })
          }
          if (result.body !== undefined && prepared.get(id) === undefined) {
            await cleanupCandidate()
            return workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedCandidateDisplayIsMissingNo', { id: String(id) })
          }
        }
        if (stagedMeshPairs.size > 0 && runtimeRef.current === null) {
          await cleanupCandidate()
          return workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedTheViewportIsNoLonger')
        }
        if (!cacheRef.current.isRetained(presentation)) {
          await cleanupCandidate()
          return workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedTheCommittedPresentationChangedBefore')
        }

        const priorHandles = new Map(candidatePass.executed.map((id) => [id, bodyHandlesRef.current.get(id)] as const))
        const priorPresentations = new Map(
          candidatePass.executed.map((id) => {
            const pair = meshesRef.current.get(id)
            return [id, {
              pair,
              meshGeometry: pair?.mesh.geometry,
              edgeGeometry: pair?.edgeLines.geometry,
              hadPristine: pristineGeometryRef.current.has(id),
              pristine: pristineGeometryRef.current.get(id),
            }] as const
          }),
        )
        await scheduler.adoptPrepared(
          candidatePass.executed,
          (id) => candidateResults.get(id) as OpResult,
          () => {
            if (!fingerprintStillMatches()) throw new Error(workbenchText('SolidsWorkbenchPage.theModelChangedBeforeCandidateAdoption'))
            if (!cacheRef.current.isRetained(presentation)) {
              throw new Error(workbenchText('SolidsWorkbenchPage.theCommittedPresentationChangedBeforeCandidateAdoption'))
            }
            pushPullAdoptionProbeRef.current?.()

            const preparedSet = candidatePass.executed.flatMap((id) => {
              const result = candidateResults.get(id) as OpResult
              if (!result.ok || result.body === undefined) return []
              const staged = prepared.get(id)
              if (staged === undefined) throw new Error(workbenchText('SolidsWorkbenchPage.candidateDisplayIsMissing', { id: String(id) }))
              return [staged]
            })
            const cacheTransaction = cacheRef.current.beginPreparedAdoption(preparedSet)
            const publishedNewIds: string[] = []
            try {
              for (const id of candidatePass.executed) {
                const result = candidateResults.get(id) as OpResult
                if (!result.ok || result.body === undefined) continue
                const staged = prepared.get(id) as PreparedCachedBody
                const pristine = preparedPristine.get(id)
                if (pristine === undefined) throw new Error(workbenchText('SolidsWorkbenchPage.candidatePristineDisplayIsMissing', { id: String(id) }))

                bodyHandlesRef.current.set(id, result.body)
                const existing = meshesRef.current.get(id)
                if (existing === undefined) {
                  const stagedPair = stagedMeshPairs.get(id)
                  const runtime = runtimeRef.current
                  if (stagedPair === undefined || runtime === null) {
                    throw new Error(workbenchText('SolidsWorkbenchPage.candidateScenePresentationIsMissing', { id: String(id) }))
                  }
                  meshesRef.current.set(id, stagedPair)
                  publishedNewIds.push(id)
                  runtime.addObject(stagedPair.mesh)
                  runtime.addObject(stagedPair.edgeLines)
                  runtime.registerSectionable(stagedPair.mesh, stagedPair.edgeLines)
                } else {
                  existing.mesh.geometry = staged.geometry
                  syncBodyEdgeOverlayGeometry(existing.edgeLines, staged.edgeGeometry)
                  runtimeRef.current?.syncSectionGeometry(existing.mesh)
                }
                pristineGeometryRef.current.set(id, pristine)
              }

              runtimeRef.current?.requestRender()
              setUi4RepaintTick((tick) => tick + 1)

              history.execute(new EditFeaturePayloadCommand(featureId, { ...liveNode.payload, delta }))
              touchedPastRef.current.push([featureId])
              touchedFutureRef.current = []
              liveDocumentCommitted = true

              cacheTransaction.commit()
              cacheRef.current.releaseRetained(presentation)
              for (const id of candidatePass.executed) {
                const result = candidateResults.get(id) as OpResult
                if (!result.ok || result.body === undefined) continue
                candidateOwned.delete(result.body)
                prepared.delete(id)
                preparedPristine.delete(id)
                stagedMeshPairs.delete(id)
              }
            } catch (err) {
              if (liveDocumentCommitted) throw err

              for (const [id, prior] of priorHandles) {
                if (prior === undefined) bodyHandlesRef.current.delete(id)
                else bodyHandlesRef.current.set(id, prior)
              }
              for (const prior of priorPresentations.values()) {
                if (prior.pair === undefined) continue
                prior.pair.mesh.geometry = prior.meshGeometry as THREE.BufferGeometry
                syncBodyEdgeOverlayGeometry(prior.pair.edgeLines, prior.edgeGeometry as THREE.BufferGeometry)
                runtimeRef.current?.syncSectionGeometry(prior.pair.mesh)
              }
              for (const id of publishedNewIds.reverse()) {
                const pair = meshesRef.current.get(id)
                const runtime = runtimeRef.current
                if (pair !== undefined && runtime !== null) {
                  runtime.removeObject(pair.mesh)
                  runtime.removeObject(pair.edgeLines)
                  runtime.unregisterSectionable(pair.mesh, pair.edgeLines)
                }
                meshesRef.current.delete(id)
              }
              for (const [id, prior] of priorPresentations) {
                if (prior.hadPristine) {
                  pristineGeometryRef.current.set(id, prior.pristine as PristineGeometrySnapshot)
                } else {
                  pristineGeometryRef.current.delete(id)
                }
              }
              cacheTransaction.rollback()
              runtimeRef.current?.requestRender()
              throw err
            }
          },
        )

        const migrated = new Set<string>()
        for (const entry of candidateMigrations) {
          const key = JSON.stringify(entry)
          if (migrated.has(key)) continue
          migrated.add(key)
          migrateStoredFaceIds(entry, {
            selection: pickHighlightSelectionRef.current,
            appearance: appearanceStoreRef.current,
            visibility: visibilityStoreRef.current,
          })
        }
        // WO-2124: one paint for the whole sweep, not two per body.
        withOneRender(runtimeRef.current, () => {
          for (const [id, visible] of candidateVisible) setFeatureVisible(id, visible)
        })
        setBodies(stagedBodies)
        const changed = stagedResolutions.length === 0
          ? []
          : useCamStore.getState().reresolveModelReferences(stagedResolutions, ++reresolveSeqRef.current, expectedOps)
        if (changed.length > 0) {
          useCamStore.getState().addConsoleEvent({
            severity: 'info',
            source: 'workbench',
            message: workbenchText('SolidsWorkbenchPage.modelChangedOperationReFlaggedStaleDegraded', { length: String(changed.length), value2: String(changed.length === 1 ? '' : 's') }),
          })
        }
        // WO INT-17C Stage C1 CLOSURE (gap 2): same item-scoping as the other
        // syncModelBodies call site above.
        useCamStore.getState().syncModelBodies({ live: stagedCamLive, derived: stagedCamDerived, modelItemId })
        setSelectedId(featureId)
        setPushPullMode({ kind: 'none' })
        setPushPullRefusal(null)
        setDagVersion((version) => version + 1)

        for (const [id, prior] of priorHandles) {
          const adopted = bodyHandlesRef.current.get(id)
          if (prior !== undefined && prior !== adopted) await client.dispose(prior).catch(() => undefined)
        }
        await cleanupCandidate()
        // WO-1864: the re-pushed face may be one a linked sketch projected (a NEW Push/Pull reaches
        // the links through its own fullResync). Best-effort like the CAM sync above: the committed
        // body stands either way, and the next resync follows again.
        await followLinkedProjections().catch(() => undefined)
        return null
      } catch (err) {
        await cleanupCandidate()
        if (liveDocumentCommitted) throw err
        return workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedNoChangesWereApplied', { value1: String(err instanceof Error ? err.message : String(err)) })
      }
    },
    [dag, history, map, scheduler, makeReplayExecutor, recomputeSketchProfileInDag, createBodyMeshPair, setFeatureVisible, followLinkedProjections],
  )
  return {
    runPushPullPreview, transactExistingPushPull,
  }
}
