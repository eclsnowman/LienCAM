// WO-3300 (UI M2 W2-7a): mounting the scene runtime on the canvas (the scene, camera and pointer wiring).
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { GENESIS_NODE_IDS } from '../../../doc'
import { createGeomService, type GeomClient } from '../../../geom'
import { createGcsWrapper } from '../../../lib/planegcs/planegcsLoader'
import { removeCachedStep } from '../../../lib/stepCache'
import { useUiPrefs } from '../../../store/uiPrefs'
import { GeomBridgeSession, computeEdgeVertexOffsets, pickAcrossBodies, disposeInteractionOverlay } from '../../../viewport3d'
import { liveBodyFeatureIds, bodyFeatureIds } from '../bodyLineage'
import { isDatumPlanePayload, type DatumPlanePayload } from '../../../sketch3d/datumPlane'
import { presolveParameterEdit } from '../workbench/sketchParameters'
import { sketchSessionStore } from '../workbench/sketchSessionStore'
import { workbenchSketchDocumentPort } from '../workbench/workbenchSketchDocumentPort'
import { GEOMETRY_INIT_TIMEOUT_MS, GEOMETRY_INIT_MAX_ATTEMPTS, GEOMETRY_INIT_BACKOFF_MS, GEOMETRY_STATUS_TICK_AFTER_MS, abandonableGeomClient, sleep, withDeadline, geomClientCloseErrors, type AbandonableGeomClient } from './geometryBoot'
import type { Geo23MatrixProbe } from './pickModes'
import type { WorkbenchScope22, WorkbenchLate } from './scope'
import { warmBodyShaders } from './bodyShaderWarmup'
import { prepareSpareKernel, spareAsClient, takeSpareKernel } from './spareKernel'
import type { SolidsWorkbenchHooks } from './workbenchHooks'
import { useEffect } from 'react'
import * as THREE from 'three'

export function useSceneMount(scope: Pick<WorkbenchScope22, 'GEOMETRY_INIT_EXHAUSTED_STATUS' | 'appearanceStoreRef' | 'bodyHandlesRef' | 'bodyInteractionPresentationsRef' | 'bootOwnershipEpochRef' | 'bridgeSessionRef' | 'buildDebugSceneExportRef' | 'bumpUi4Repaint' | 'cacheRef' | 'canvasRef' | 'chamferDownstreamReplayProbeRef' | 'clientRef' | 'createClient' | 'createSceneRuntime' | 'createSolveService' | 'dag' | 'dagVersionRef' | 'documentSeedRef' | 'export3mf' | 'exportMeshSize' | 'exportStep' | 'exportStl' | 'fullResync' | 'gcsWrapperRef' | 'geometryBootPolicy' | 'getExportBodiesRef' | 'history' | 'initialDebugScene' | 'kernelRestartRef' | 'map' | 'meshesRef' | 'modelItemId' | 'notify' | 'paramTable' | 'pendingImportCacheEvictionRef' | 'pickEngineRef' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'pushPullActiveGestureRef' | 'pushPullAdoptionProbeRef' | 'pushPullEndingRef' | 'pushPullGenerationRef' | 'pushPullModeRef' | 'pushPullPreviewHandleRef' | 'pushPullPreviewStateRef' | 'recomputeSketchProfile' | 'renderedPickBodies' | 'resizeHoleDownstreamReplayProbeRef' | 'resizeHoleFeatureSelectionRef' | 'runtimeRef' | 'scheduler' | 'selectedIdRef' | 'setBridgeSession' | 'setCameraProjectionPref' | 'setDebugSceneLoadStatus' | 'setDocumentLoadStatus' | 'setGeometryInitFailed' | 'setRuntimeState' | 'setSolverAvailability' | 'setSolverElapsedS' | 'setStatus' | 'shellDownstreamReplayProbeRef' | 'sketchLinesRef' | 'solveServiceRef' | 'stlBodyRef' | 'touchedFutureRef' | 'touchedPastRef' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>, late: WorkbenchLate) {
  const {
    GEOMETRY_INIT_EXHAUSTED_STATUS, appearanceStoreRef, bodyHandlesRef, bodyInteractionPresentationsRef,
    bootOwnershipEpochRef, bridgeSessionRef, buildDebugSceneExportRef, bumpUi4Repaint, cacheRef, canvasRef,
    chamferDownstreamReplayProbeRef, clientRef, createClient, createSceneRuntime, createSolveService, dag,
    dagVersionRef, documentSeedRef, export3mf, exportMeshSize, exportStep, exportStl, fullResync, gcsWrapperRef,
    geometryBootPolicy, getExportBodiesRef, history, initialDebugScene, kernelRestartRef, map, meshesRef,
    modelItemId, notify, paramTable, pendingImportCacheEvictionRef, pickEngineRef, pickHighlightSelectionRef,
    pristineGeometryRef, pushPullActiveGestureRef, pushPullAdoptionProbeRef, pushPullEndingRef,
    pushPullGenerationRef, pushPullModeRef, pushPullPreviewHandleRef, pushPullPreviewStateRef,
    recomputeSketchProfile, renderedPickBodies, resizeHoleDownstreamReplayProbeRef,
    resizeHoleFeatureSelectionRef, runtimeRef, scheduler, selectedIdRef, setBridgeSession,
    setCameraProjectionPref, setDebugSceneLoadStatus, setDocumentLoadStatus, setGeometryInitFailed,
    setRuntimeState, setSolverAvailability, setSolverElapsedS, setStatus, shellDownstreamReplayProbeRef,
    sketchLinesRef, solveServiceRef, stlBodyRef, touchedFutureRef, touchedPastRef, visibilityStoreRef,
    visibleRef, workbenchText
  } = scope
  // B-04 slice 2: a parameter edit pre-solves every sketch whose dimensions name a parameter that
  // moves, and is refused by name before it applies when one of them cannot be solved.
  useEffect(() => {
    paramTable.setEditGuard((name, ast) => presolveParameterEdit(dag, name, ast, gcsWrapperRef.current, (id) => {
      const planeNodeId = dag.getNode(id)?.payload.planeNodeId
      const plane = typeof planeNodeId === 'string' ? dag.getNode(planeNodeId) : undefined
      return plane !== undefined && isDatumPlanePayload(plane.payload) ? (plane.payload as DatumPlanePayload).lastGoodFrame : undefined
    }))
    return () => paramTable.setEditGuard(null)
  }, [dag, paramTable, gcsWrapperRef])
  useEffect(() => {
    let cancelled = false
    const canvas = canvasRef.current
    if (canvas === null) return
    // WO-091: the boot policy for this mount. Production uses the module
    // constants (see GEOMETRY_INIT_TIMEOUT_MS's header for why each number is
    // what it is); a test overrides them so the REAL loop runs in milliseconds.
    const timeoutMs = geometryBootPolicy?.timeoutMs ?? GEOMETRY_INIT_TIMEOUT_MS
    const maxAttempts = geometryBootPolicy?.maxAttempts ?? GEOMETRY_INIT_MAX_ATTEMPTS
    const backoffMs = geometryBootPolicy?.backoffMs ?? GEOMETRY_INIT_BACKOFF_MS
    const statusTickAfterMs = geometryBootPolicy?.statusTickAfterMs ?? GEOMETRY_STATUS_TICK_AFTER_MS
    const statusTickEveryMs = geometryBootPolicy?.statusTickEveryMs ?? 1_000
    const ownershipEpoch = ++bootOwnershipEpochRef.current
    const runtime = createSceneRuntime(canvas)
    runtimeRef.current = runtime
    setRuntimeState(runtime)
    // Part-open speed, plan step 1: link the body shaders now, while the kernel boots below, so the
    // first body draw no longer waits for them (bodyShaderWarmup.ts).
    void warmBodyShaders(runtime)
    // WO-091: `let`, not `const`. Automatic kernel recovery REPLACES this
    // client -- the documented failure kills the worker's module import, so the
    // worker thread never runs and re-init()ing the same client would re-await
    // a corpse (the same shape of bug as the planegcs memo). Only a fresh
    // Worker is a genuine attempt. The scene runtime is deliberately NOT
    // rebuilt: it is a separate subsystem (WebGL, no wasm) that did not fail,
    // and tearing down a live WebGLRenderer to recover a worker would risk a
    // second renderer over a disposed one on the same canvas for no reason.
    // WO-2121: the worker-backed client is wrapped so the operation it is
    // running can be cancelled (handleKernelCancel). A same-thread client
    // (tests inject one) cannot be abandoned mid-call, so it is used as is.
    const abandonable = createClient === createGeomService
    // Part-open step 2: the first client is the spare kernel booted while the last part was open,
    // when there is one (spareKernel.ts). Only the real worker has spares; an injected client never.
    let spareForFirst = abandonable ? takeSpareKernel() : null
    const makeClient = (gateUntilInit: boolean): GeomClient => {
      const fromSpare = spareForFirst
      spareForFirst = null
      const made = fromSpare !== null ? spareAsClient(fromSpare) : createClient()
      return abandonable ? abandonableGeomClient(made, {
        gateUntilInit,
        cancelModeling: () => late.handleKernelCancel(),
      }) : made
    }
    // WO-2705: previews may open during cold boot, before init completes.
    let client = makeClient(true)
    clientRef.current = client
    const ownsBoot = (): boolean =>
      !cancelled &&
      bootOwnershipEpochRef.current === ownershipEpoch &&
      runtimeRef.current === runtime &&
      clientRef.current === client
    // WO UI-13B: the UI-4 bridge session -- constructed around the SAME
    // client the page's own toolbar/dialog flows already use. Deliberately
    // NOT calling bridge.init() (it would call client.init() a second time on
    // an already-booting client) -- every GeomBridgeSession method below
    // that touches the kernel just delegates straight to `client`, which is
    // already initialized by this effect's own boot() a few lines down.
    let bridge = new GeomBridgeSession(client, renderedPickBodies)
    bridgeSessionRef.current = bridge
    setBridgeSession(bridge)

    /**
     * WO-108 BLOCKER 2: kill a worker without asking its permission.
     *
     * terminate() is a Worker-level kill: it does not need the worker thread to
     * be alive enough to answer, which is the entire point. disposeAll() is an
     * RPC -- a message the worker must actually receive and handle -- so a
     * worker wedged mid-import (the failure mode this whole lineage is about)
     * never answers it and the promise never settles.
     *
     * Extracted from replaceClient() because WO-091 only tore a client down on
     * the way INTO a later attempt. The two paths with no later attempt --
     * exhaustion after attempt 3, and unmount -- therefore leaked the worker
     * for as long as the tab stayed open.
     */
    const alreadyTerminated = new WeakSet<GeomClient>()
    const terminateClient = (dead: GeomClient): void => {
      // Once only. Exhaustion terminates the last client where it stands, and
      // the unmount cleanup terminates whatever `client` currently is -- which
      // on that path is the same object. A second releaseProxy() on a released
      // Comlink proxy throws, and this must never be the thing that breaks a
      // teardown.
      if (alreadyTerminated.has(dead)) return
      alreadyTerminated.add(dead)
      try {
        void dead.terminate().catch(() => undefined)
      } catch { /* a client too broken to terminate is already gone */ }
    }

    /**
     * WO-091: swap in a freshly-built client after a failed kernel attempt.
     * Safe precisely because it can only run BEFORE init() ever succeeded --
     * no body has been made, nothing has been tessellated, so the bridge's
     * cache and every downstream ref are still empty. The old client's worker
     * is terminated so a wedged thread is not left running for the tab's life.
     */
    const replaceClient = (retireOld = true): void => {
      // Cancel retires its old client after queuing the replacement rebuild.
      if (retireOld) terminateClient(client)
      bridge.cache.disposeAll()
      client = makeClient(true)
      clientRef.current = client
      bridge = new GeomBridgeSession(client, renderedPickBodies)
      bridgeSessionRef.current = bridge
      setBridgeSession(bridge)
      if (window.__solidsWorkbenchHooks !== undefined) window.__solidsWorkbenchHooks.client = client
    }

    window.__solidsWorkbenchHooks = {
      getDepthClipProbe: () => runtimeRef.current?.getDepthClipProbe() ?? null,
      dag,
      history,
      scheduler,
      map,
      client,
      modelItemId,
      getResizeHoleFeatureSelection: () => resizeHoleFeatureSelectionRef.current,
      getBodyHandle: (featureId) => bodyHandlesRef.current.get(featureId),
      getBodyPresentationVisible: (featureId) => meshesRef.current.get(featureId)?.mesh.visible,
      getExportBodies: () => getExportBodiesRef.current(),
      exportStep,
      exportStl,
      export3mf,
      exportMeshSize,
      getBodyTopPoint: (featureId) => {
        const cached = cacheRef.current.get(featureId)
        if (cached === undefined) return undefined
        cached.geometry.computeBoundingBox()
        const bb = cached.geometry.boundingBox
        if (bb === null) return undefined
        return { x: (bb.min.x + bb.max.x) / 2, y: (bb.min.y + bb.max.y) / 2, z: bb.max.z }
      },
      projectToCanvas: (point) => runtimeRef.current?.projectToCanvas(point) ?? null,
      getStlBody: () => {
        const presentation = stlBodyRef.current
        if (presentation === null) return null
        const selected = presentation.mesh.children.find((c) => c.userData.interactionVariant === 'selected')
        return {
          geoId: presentation.model.geoId,
          featureCount: presentation.model.features.length,
          blendTargets: presentation.model.features.filter((f) => f.target.family === 'blend').map((f) => f.target),
          triangleEdgesVisible: presentation.triangleEdges.visible,
          outlineEdgesVisible: presentation.outlineEdges.visible,
          selectedFeatureId: (selected?.userData.stlModelFeatureId as string | undefined) ?? null,
          selectedFacetCount: presentation.highlightedFacetCount('selected'),
          hoveredFacetCount: presentation.highlightedFacetCount('hovered'),
          previewFacetCount: presentation.previewFacetCount(),
        }
      },
      getBodyGeometryHash: (featureId) => {
        const pair = meshesRef.current.get(featureId)
        if (pair === undefined) return undefined
        const attr = pair.mesh.geometry.getAttribute('position')
        if (attr === undefined) return undefined
        const a = attr.array as ArrayLike<number>
        // FNV-1a over the raw position floats (bit-reinterpreted) -- any
        // change to the buffer's CONTENT (a stale preview swapping in
        // different geometry) yields a different hash; identical content
        // (a deterministic re-tessellation of the same body) yields the same.
        const view = new DataView(new ArrayBuffer(4))
        let hash = 0x811c9dc5
        for (let i = 0; i < a.length; i++) {
          view.setFloat32(0, a[i])
          const bits = view.getUint32(0)
          for (let b = 0; b < 4; b++) {
            hash ^= (bits >>> (b * 8)) & 0xff
            hash = Math.imul(hash, 0x01000193)
          }
        }
        return `${(hash >>> 0).toString(16)}:${a.length}`
      },
      appearanceStore: appearanceStoreRef.current,
      visibilityStore: visibilityStoreRef.current,
      paramTable,
      hasBridgeBody: (featureId) => bridgeSessionRef.current?.cache.has(featureId) ?? false,
      recomputeSketchProfile: (nodeId) => recomputeSketchProfile(nodeId),
      getPickHighlightState: (id) => pickHighlightSelectionRef.current.highlightFor(id),
      setPickHighlightState: (selected, hovered) => {
        pickHighlightSelectionRef.current.selectMany(selected)
        pickHighlightSelectionRef.current.setHover(hovered)
        bumpUi4Repaint()
      },
      fullResync: (roots) => fullResync(roots),
      hasSketchOutline: (sketchId) => sketchLinesRef.current.has(sketchId),
      bridgeSession: bridge,
      getBodyFaceIds: (featureId) => {
        const cached = cacheRef.current.get(featureId)
        return cached === undefined ? undefined : [...cached.faceIds]
      },
      getBodyEdgeIds: (featureId) => {
        const cached = cacheRef.current.get(featureId)
        return cached === undefined ? undefined : [...cached.edgeIds]
      },
      buildDebugSceneExport: () => buildDebugSceneExportRef.current(),
      getBodyFaceColorSample: (featureId, faceId) => {
        const cached = cacheRef.current.get(featureId)
        if (cached === undefined) return undefined
        const colorAttr = cached.geometry.getAttribute('color')
        const index = cached.geometry.getIndex()
        if (colorAttr === undefined || index === null) return undefined
        for (let t = 0; t < cached.triFace.length; t++) {
          if (cached.faceIds[cached.triFace[t]] === faceId) {
            const vi = index.getX(t * 3)
            return [colorAttr.getX(vi), colorAttr.getY(vi), colorAttr.getZ(vi)]
          }
        }
        return undefined
      },
      getBodyEdgeColorSample: (featureId, edgeId) => {
        const cached = cacheRef.current.get(featureId)
        const pair = meshesRef.current.get(featureId)
        if (cached === undefined || pair === undefined) return undefined
        const edgeIndex = cached.edgeIds.indexOf(edgeId)
        if (edgeIndex === -1) return undefined
        const offsets = computeEdgeVertexOffsets(cached)
        const start = offsets[edgeIndex]
        const end = offsets[edgeIndex + 1]
        if (end <= start) return undefined
        // Topology-only wireframe: pair.edgeLines.geometry is a LineSegmentsGeometry
        // (InstancedBufferGeometry) -- offsets[e] is always an even "vertex
        // slot" (computeEdgeVertexOffsets's own invariant: every edge's
        // segmentCount*2 contribution starts from an even running total), so
        // it always lands on a segment's START, letting us read
        // instanceColorStart directly at segmentIndex = start/2.
        const instanceColorStart = pair.edgeLines.geometry.getAttribute('instanceColorStart')
        if (instanceColorStart !== undefined) {
          const segmentIndex = start / 2
          return [instanceColorStart.getX(segmentIndex), instanceColorStart.getY(segmentIndex), instanceColorStart.getZ(segmentIndex)]
        }
        // Shaded/translucent: pair.edgeLines.geometry IS cachedBody.edgeGeometry,
        // a plain (non-instanced) 'color' BufferAttribute at the same offset.
        const colorAttr = pair.edgeLines.geometry.getAttribute('color')
        if (colorAttr === undefined) return undefined
        return [colorAttr.getX(start), colorAttr.getY(start), colorAttr.getZ(start)]
      },
      getBodyMaterialSnapshot: (featureId) => {
        const pair = meshesRef.current.get(featureId)
        if (pair === undefined || !(pair.mesh.material instanceof THREE.MeshStandardMaterial)) return undefined
        const material = pair.mesh.material
        return {
          color: material.color.getHex(),
          vertexColors: material.vertexColors,
          opacity: material.opacity,
          transparent: material.transparent,
        }
      },
      getBodyInteractionSnapshot: (featureId) => {
        const presentation = bodyInteractionPresentationsRef.current.get(featureId)
        if (presentation === undefined) return []
        const result: ReturnType<SolidsWorkbenchHooks['getBodyInteractionSnapshot']> = []
        presentation.object.traverse((object) => {
          if (object === presentation.object) return
          const material = (object as THREE.Mesh).material
          const first = Array.isArray(material) ? material[0] : material
          if (first === undefined) return
          const linewidth = (first as unknown as { linewidth?: number }).linewidth
          const shader = first as THREE.ShaderMaterial
          const interactionColor = shader.uniforms?.interactionColor?.value
          const materialColor = (first as THREE.Material & { color?: THREE.Color }).color
          const color = interactionColor instanceof THREE.Color
            ? interactionColor.getHex()
            : materialColor instanceof THREE.Color
              ? materialColor.getHex()
              : null
          const interactionResolution = shader.uniforms?.interactionResolution?.value
          const lineResolution = (first as unknown as { resolution?: THREE.Vector2 }).resolution
          const resolution = interactionResolution instanceof THREE.Vector2
            ? interactionResolution
            : lineResolution instanceof THREE.Vector2
              ? lineResolution
              : null
          const variant = object.userData.interactionVariant
          result.push({
            kind: String(object.userData.interactionKind ?? ''),
            ...(variant === 'hovered' || variant === 'selected' ? { variant } : {}),
            color,
            depthTest: first.depthTest,
            ...(linewidth === undefined ? {} : { linewidth }),
            ...(resolution === null ? {} : { resolution: [resolution.x, resolution.y] as const }),
            clippingPlaneCount: first.clippingPlanes?.length ?? 0,
          })
        })
        return result
      },
      getSketchSelectedIds: () => [...sketchSessionStore.getState().selectedIds],
      setSketchSelectedIds: (ids) => { workbenchSketchDocumentPort.setSelection(ids) },
      editEntryFor: (nodeId) => late.editEntryFor(nodeId),
      pickAt: (ndcX, ndcY) => {
        const pickEngine = pickEngineRef.current
        const runtime = runtimeRef.current
        if (pickEngine === null || runtime === null) return null
        const ray = runtime.screenToRay(ndcX, ndcY)
        return pickAcrossBodies(cacheRef.current, pickEngine, liveBodyFeatureIds(dag, (id) => cacheRef.current.has(id)), ray, 'face')
      },
      hasSceneMesh: (featureId) => {
        const runtime = runtimeRef.current
        if (runtime === null) return false
        // WO INT-6A-R3 (INT-6A-R2 audit major): authoritative runtime-scene-membership check --
        // traverses the LIVE scene graph looking for the featureId tag paintCachedBody stamps onto
        // mesh.userData/edgeLines.userData, never meshesRef (a regression that removes the map
        // entry but leaves the object attached to the scene must still fail this check).
        let stillInScene = false
        runtime.scene.traverse((obj) => {
          if (!stillInScene && obj.userData.workbenchFeatureId === featureId) stillInScene = true
        })
        return stillInScene
      },
      getPushPullTransactionState: () => ({
        touchedPast: touchedPastRef.current.map((ids) => [...ids]),
        touchedFuture: touchedFutureRef.current.map((ids) => [...ids]),
        selectedId: selectedIdRef.current,
        effectiveExportIds: bodyFeatureIds(dag)
          .filter((id) => dag.getNode(id)?.hidden !== true)
          .filter((id) => visibleRef.current.get(id) !== false),
        pickHovered: pickHighlightSelectionRef.current.hovered,
        pickSelected: [...pickHighlightSelectionRef.current.selection].sort(),
        dagVersion: dagVersionRef.current,
        gesture: {
          mode: pushPullModeRef.current.kind,
          active: pushPullActiveGestureRef.current !== null,
          ending: pushPullEndingRef.current,
          previewHandle: pushPullPreviewHandleRef.current,
          inFlight: pushPullPreviewStateRef.current.inFlight,
          pendingDelta: pushPullPreviewStateRef.current.pendingDelta,
          generation: pushPullGenerationRef.current,
        },
      }),
      getBodyPresentationIdentity: (featureId) => {
        const cached = cacheRef.current.get(featureId)
        const pair = meshesRef.current.get(featureId)
        const sceneObjects: THREE.Object3D[] = []
        runtimeRef.current?.scene.traverse((object) => {
          if (object.userData.workbenchFeatureId === featureId) sceneObjects.push(object)
        })
        return {
          cache: cached,
          geometry: cached?.geometry,
          edgeGeometry: cached?.edgeGeometry,
          bvh: cached?.bvh,
          mesh: pair?.mesh,
          edgeLines: pair?.edgeLines,
          meshGeometry: pair?.mesh.geometry,
          renderedEdgeGeometry: pair?.edgeLines.geometry,
          colorAttribute: cached?.geometry.getAttribute('color') as THREE.BufferAttribute | undefined,
          edgeColorAttribute: cached?.edgeGeometry.getAttribute('color') as THREE.BufferAttribute | undefined,
          pristine: pristineGeometryRef.current.get(featureId),
          sceneObjects,
        }
      },
      setPushPullAdoptionProbe: (probe) => {
        pushPullAdoptionProbeRef.current = probe
      },
      setChamferDownstreamReplayProbe: (probe) => {
        chamferDownstreamReplayProbeRef.current = probe
      },
      setShellDownstreamReplayProbe: (probe) => {
        shellDownstreamReplayProbeRef.current = probe
      },
      setResizeHoleDownstreamReplayProbe: (probe) => {
        resizeHoleDownstreamReplayProbeRef.current = probe
      },
    }

    /**
     * WO-091 items 1 + 2: the geometry kernel, bounded and self-recovering.
     *
     * Before this, `await client.init(...)` had NO deadline and NO catch. A
     * planegcs/occt asset that never resolved left boot()'s promise pending
     * forever and `status` frozen on the literal string "initializing geometry
     * kernel..."; an asset that 404'd rejected boot()'s promise UNHANDLED and
     * froze the same string. Both are Operator's symptom, bit for bit.
     *
     * Returns true when the kernel is live. On exhaustion it sets the honest
     * terminal status and returns false -- it never resolves optimistically,
     * because a workbench that claims to be Ready without a kernel is worse
     * than an honest failure: the user will act on the claim.
     */
    async function bootGeometryKernel(): Promise<boolean> {
      // WO-2865: a failed attempt that a retry then RECOVERS is not an error
      // (sweep 3: Full Suite open showed "attempt 1 of 3" as an error though
      // attempt 2 loaded). Its numbered line waits for the retry's outcome and
      // is written as info if the kernel came up, as error otherwise. Every
      // exit writes it (finally), so WO-091's evidence is never lost.
      const retriedFailures: unknown[][] = []
      let recovered = false
      const writeRetriedFailures = (log: (...args: unknown[]) => void) => {
        for (const line of retriedFailures.splice(0)) log(...line)
      }
      try {
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (!ownsBoot()) return false
          const label = attempt === 1
            ? workbenchText('SolidsWorkbenchPage.initializingGeometryKernel')
            // The user sees that the app noticed, and how far along the effort
            // is. They are not asked to do anything.
            : workbenchText('SolidsWorkbenchPage.geometryKernelDidNotLoadRetryingAttemptOf', { attempt: String(attempt), maxAttempts: String(maxAttempts) })
          setStatus(label)
          if (attempt > 1) {
            await sleep(backoffMs[Math.min(attempt - 2, backoffMs.length - 1)] ?? 0)
            if (!ownsBoot()) return false
            replaceClient()
          }
          const attemptClient = client
          const startedAt = Date.now()
          let lastProgress = 0
          let lastPhase = 'starting'
          // WO-091: NEVER A FROZEN STRING. The real-browser capture showed the
          // status sitting unchanged for the full 30s deadline when the payload
          // fetch hangs (an aborted wasm request wedges the worker rather than
          // rejecting it), which is indistinguishable from the hang this WO
          // exists to kill -- the user cannot tell "still working" from "dead".
          // A ticking elapsed count makes the difference visible. It starts only
          // after a boot has already outrun every honest one measured here, so a
          // normal cold start never shows a timer at all.
          const tick = setInterval(() => {
            if (!ownsBoot()) return
            const elapsedMs = Date.now() - startedAt
            if (elapsedMs >= statusTickAfterMs) setStatus(`${label} (${Math.round(elapsedMs / 1000)}s)`)
            // ...and correct the SPLASH, which is what the user is actually
            // looking at while this runs. FINDING (WO-091, from the real-browser
            // capture): index.html's splash fills its bar on a 3-SECOND WALL
            // CLOCK and hardcodes the label 'Ready' at t=3000ms, with no
            // knowledge of whether anything loaded -- so a boot that is hanging
            // shows a full-screen "Ready 100%". That is the false Ready this WO
            // forbids, and its root cause is in index.html, which WO-091 does
            // not own (see the worker result). What IS in reach is the
            // setProgress hook index.html publishes for exactly this purpose:
            // the splash's own timers stop at 3s, so from then on these honest
            // values are the ones left standing.
            window.LienSplash?.setProgress(lastProgress, label)
          }, statusTickEveryMs)
          try {
            await withDeadline(
              attemptClient.init((pct, phase) => {
                lastProgress = pct
                lastPhase = phase
                // WO-091: an ABANDONED attempt's worker is still alive until its
                // terminate() lands, and it keeps reporting progress. Without the
                // identity check a dead attempt would drive the splash backwards
                // over a live one. ownsBoot() alone cannot catch this -- it tracks
                // the effect's ownership, and both attempts belong to this effect.
                if (ownsBoot() && clientRef.current === attemptClient) {
                  window.LienSplash?.setProgress(pct, phase)
                }
              }),
              timeoutMs,
              workbenchText('SolidsWorkbenchPage.geometryEngineInitializationTimedOutAfterMs', { timeoutMs: String(timeoutMs) }),
            )
            if (!ownsBoot()) return false
            recovered = true
            return true
          } catch (err) {
            // StrictMode replays setup on the SAME document instance after cleanup.
            // Cleanup increments the epoch once; only another setup advances it
            // again. A keyed document replacement has a separate ref and cannot
            // satisfy this guard. This is our exact deliberate close, not a kernel
            // failure; never classify by message or suppress all stale boot errors.
            if (err instanceof Error && cancelled && bootOwnershipEpochRef.current > ownershipEpoch + 1 &&
                geomClientCloseErrors.get(attemptClient) === err) return false
            // WO-091 item 5: LOG FIRST, gate only the setState calls.
            // This used to sit behind `if (!ownsBoot()) return`, so the diagnostic
            // was thrown away in exactly the case it was written for: a user who
            // gives up on a hung Model tab and navigates away unmounts the page,
            // `cancelled` flips, and the phase/percentage/elapsed line -- the only
            // evidence a recurrence leaves -- was never written. Operator has hit that
            // twice. The console is not page state; it costs nothing to write.
            // WO-2865: when a retry will run, the line waits for its outcome
            // (above); with no retry coming it is an error at once.
            const failureLine: unknown[] = [
              workbenchText('SolidsWorkbenchPage.solidsworkbenchpage3DGeometryEngineInitializationFailedAttemptOfPhase', { attempt: String(attempt), maxAttempts: String(maxAttempts), lastPhase: String(lastPhase), lastProgress: String(lastProgress), value5: String(Date.now() - startedAt) }),
              err,
            ]
            if (attempt < maxAttempts && ownsBoot()) retriedFailures.push(failureLine)
            else {
              writeRetriedFailures(console.error)
              console.error(...failureLine)
            }
            if (!ownsBoot()) return false
            if (abandonable) {
              const reason = err instanceof Error ? err.message : String(err)
              ;(attemptClient as AbandonableGeomClient).abandon(
                workbenchText('SolidsWorkbenchPage.geometryEngineDidNotLoad', { reason }),
              )
            }
          } finally {
            clearInterval(tick)
          }
        }
        // WO-108 BLOCKER 2. The budget is spent, so there is no attempt 4 and
        // replaceClient() will never run again -- which is exactly why the LAST
        // failed worker used to be left running for the life of the tab, still
        // spinning on a wasm compile that is never going to finish. It gets the
        // same treatment every earlier attempt got. Unconditional, and BEFORE the
        // ownership gate below: a page the user has already navigated away from
        // is the case where a leaked thread matters most, and killing a worker
        // costs nothing whether or not anyone is still watching.
        terminateClient(client)
        if (!ownsBoot()) return false
        setStatus(GEOMETRY_INIT_EXHAUSTED_STATUS)
        setGeometryInitFailed(true)
        return false
      } finally {
        writeRetriedFailures(recovered ? console.info : console.error)
      }
    }

    /**
     * WO-091 item 1: the constraint-solver half of the boot path.
     *
     * Both awaits here were unbounded; the FIRST one (createSketch3dSolveService)
     * had no catch either, so a planegcs failure rejected boot() and froze the
     * status -- and because it runs BEFORE the createGcsWrapper try/catch below,
     * that catch was UNREACHABLE for a planegcs load failure. WO-085's claim
     * that this path was already "the standard to match" was wrong.
     *
     * Both are now bounded by the loader's own deadline (planegcsLoader.ts) and
     * both failures are caught. Neither is fatal: the solver is optional BY
     * DESIGN -- a sketch entered without it is committed exactly as drawn and
     * every commit says so -- so it must never hold the workbench's Ready back
     * and must never turn into a false failure of the geometry kernel.
     *
     * Returns false if the shared planegcs module failed, so the caller can
     * schedule quiet recovery instead of leaving the tab permanently solverless.
     */
    /**
     * WO-2121: the kernel half of the status strip's Cancel. Swaps in a fresh
     * worker (its calls wait for its kernel to load) and boots it through the
     * same bounded path as the first boot; the old worker is killed at once
     * and `abandonOld` rejects every call still waiting on it -- the caller
     * queues its rebuild first, so the stuck pass unwinds as cancelled.
     */
    kernelRestartRef.current = (reason: string) => {
      if (!abandonable || !ownsBoot()) return null
      const dead = client as AbandonableGeomClient
      replaceClient(false)
      const booted = (async (): Promise<boolean> => {
        const ok = await bootGeometryKernel()
        if (!ownsBoot()) return false
        if (ok) setStatus(workbenchText('SolidsWorkbenchPage.ready'))
        else (client as AbandonableGeomClient).abandon(workbenchText('SolidsWorkbenchPage.theGeometryKernelDidNotLoad'))
        return ok
      })()
      return { abandonOld: () => dead.abandon(reason), booted }
    }

    async function bootConstraintSolver(): Promise<boolean> {
      // WO SKC-5: the planegcs solve service boots independently of the
      // geometry kernel (a separate wasm module) -- a face-pick sketch entry
      // before this resolves simply has no solve service yet (guarded at the
      // call site below), never a crash.
      try {
        const solveService = await createSolveService()
        if (!ownsBoot()) {
          solveService.dispose()
          return false
        }
        solveServiceRef.current = solveService
      } catch (err) {
        console.error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageTheSketch3dSolveServiceFailedToLoad'), err)
        // Do NOT pay the deadline a second time. Both calls resolve through the
        // SAME memoized planegcs module; if it just failed, createGcsWrapper()
        // would only start another attempt and make the user wait for it.
        return false
      }
      // WO SKC-15B: the SYNCHRONOUS planegcs wrapper THE Sketcher's document port solves on
      // (solveSketchOnWrapper). Deliberately NOT the worker-backed path CAM uses -- ~28 existing
      // tests already drive this exact seam in-process. A sketch entered before this resolves is
      // committed as drawn, and the port says so; never a crash.
      try {
        const wrapper = await createGcsWrapper()
        if (!ownsBoot()) wrapper.destroy_gcs_module?.()
        else gcsWrapperRef.current = wrapper
      } catch (err) {
        // WO-091 item 5 again: log BEFORE the ownership gate, same reason.
        // The constraint solver failed to load. Sketching still works (geometry is placed exactly
        // as drawn); only the solve is unavailable, and every commit says so. Named, never silent.
        console.error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageTheSketchConstraintSolverFailedToLoad'), err)
        return false
      }
      return true
    }

    /**
     * WO-091 item 2, applied to the optional half: when the solver fails, the
     * app fixes it ITSELF, behind an already-usable workbench. This is only
     * possible because the loader's memo is now cleared on failure -- before
     * this WO every later call re-awaited the same dead promise, so a
     * solverless tab stayed solverless until the user reloaded.
     *
     * WO-108 changes what "silent" means here. WO-091 recovered quietly on the
     * grounds that the workbench was already Ready and there was nothing to
     * report. That was half right: there IS nothing to ASK -- there is still no
     * control, and there never will be -- but there is something to SAY. A
     * workbench that reports Ready while unable to solve a constraint has
     * claimed a capability it does not have, so this loop drives the visible
     * solver state: 'loading' with a moving elapsed count while attempts remain,
     * 'ready' the moment one lands, 'unavailable' (naming the consequence) once
     * the budget is spent.
     *
     * Runs CONCURRENTLY with the geometry kernel, not after it. They are
     * separate wasm modules with no dependency between them; serializing them
     * only added the solver's latency to every boot.
     */
    async function bootConstraintSolverWithRecovery(): Promise<void> {
      const startedAt = Date.now()
      // WO-108: never a frozen message. Same rule, and the same thresholds, as
      // the geometry kernel's own elapsed tick -- so a normal start shows no
      // timer at all, and a slow one is visibly still working.
      const tick = setInterval(() => {
        if (!ownsBoot()) return
        const elapsedMs = Date.now() - startedAt
        if (elapsedMs >= statusTickAfterMs) setSolverElapsedS(Math.round(elapsedMs / 1000))
      }, statusTickEveryMs)
      try {
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (attempt > 1) {
            await sleep(backoffMs[Math.min(attempt - 2, backoffMs.length - 1)] ?? 0)
            if (!ownsBoot()) return
          }
          if (await bootConstraintSolver()) {
            if (!ownsBoot()) return
            setSolverAvailability('ready')
            setSolverElapsedS(null)
            return
          }
          if (!ownsBoot()) return
        }
        // WO-120: TERMINAL. This line is the whole reason the seams needed a
        // named state: past it, `gcsWrapperRef.current` stays null forever and
        // no further attempt will ever run, so anything that goes on saying
        // "still loading" is saying something that will never come true.
        setSolverAvailability('unavailable')
        setSolverElapsedS(null)
      } finally {
        clearInterval(tick)
      }
    }

    async function boot(): Promise<void> {
      if (!ownsBoot()) return
      setGeometryInitFailed(false)
      // WO-120: 'not-started' ends HERE and nowhere else -- the one transition
      // out of it is a boot actually beginning. A remount re-enters this line,
      // so a fresh mount is honestly 'loading' again rather than inheriting the
      // previous mount's terminal verdict.
      setSolverAvailability('loading')
      setSolverElapsedS(null)
      // WO-108 BLOCKER 1. This used to read
      //     if (!await bootGeometryKernel()) return
      //     if (!await bootConstraintSolver()) recoverConstraintSolverInBackground()
      // -- so a hung planegcs fetch burned the loader's full 30-SECOND deadline
      // AFTER the geometry kernel was already live, with the status strip still
      // reading the literal `initializing geometry kernel...`. By then that
      // string was false and the workbench underneath was fully rendered and
      // usable. Captured in a real browser:
      // src/tests/evidence/WO-091/wo091-solver-hang-RED.png (geom:ready at
      // 6395ms; the same string unchanged for 30284ms).
      //
      // The solver now starts alongside the kernel and is never awaited here.
      // Ready is gated on the thing the workbench actually needs, and the
      // solver's own state is disclosed on the strip instead of being hidden
      // behind a stale message. Not awaited, so a rejection inside it would be
      // unhandled -- hence the explicit catch; every failure it cares about is
      // already handled at its own await, so this is a backstop, not a path.
      void bootConstraintSolverWithRecovery().catch((err: unknown) => {
        console.error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageTheConstraintSolverBootRejectedUnexpectedly'), err)
      })
      if (!await bootGeometryKernel()) return
      if (!ownsBoot()) return
      window.LienSplash?.ready()
      // BK-117(1): CAM's status strip reads 'Ready' (App.tsx:90); this page
      // read lowercase 'ready' -- capitalization parity, same string family.
      setStatus(workbenchText('SolidsWorkbenchPage.ready'))

      // WO UI-24 (REPLAY half): the dag/rollback/display-mode were already seeded from
      // initialDebugScene at construction (lazy-ref-init above) -- everything left is state that
      // lives OUTSIDE the dag (camera, plane visibility) plus forcing the kernel to actually
      // recompute every restored node (a freshly-restored dag has no scheduler-side cache; nothing
      // is 'dirty' until marked so, see doc/regen/scheduler.ts's run() -- markDirty every node,
      // mirroring what a real "recompute all" would do, rather than inventing a second recompute
      // path). Runs AFTER 'ready' so a probe's own ready-wait already passed; the extra recompute
      // pass is what debugSceneLoadStatus below lets a probe wait on next.
      if (initialDebugScene !== undefined) {
        try {
          if (!ownsBoot()) return
          // Replay the projection-specific camera before geometry rebuild. Keep
          // the persisted radio in sync with the imported scene, just as this
          // loader already synchronizes the persisted genesis visibility below.
          setCameraProjectionPref(initialDebugScene.camera.projection)
          runtime.setDebugCameraState(initialDebugScene.camera)
          const targetHidden = new Set(initialDebugScene.hiddenGenesisIds)
          const currentHidden = new Set(useUiPrefs.getState().workbenchHiddenGenesisIds)
          for (const id of GENESIS_NODE_IDS) {
            if (targetHidden.has(id) !== currentHidden.has(id)) useUiPrefs.getState().toggleWorkbenchGenesisHidden(id)
          }
          const pass = await fullResync(dag.nodeIds(), ownsBoot)
          if (!ownsBoot()) return
          const failedIds = pass.executed.filter((id) => scheduler.statusOf(id) === 'failed')
          setDebugSceneLoadStatus(failedIds.length > 0 ? workbenchText('SolidsWorkbenchPage.loadedWithRefusals', { value1: String(failedIds.join(', ')) }) : 'ok')
        } catch (err) {
          if (!ownsBoot()) return
          setDebugSceneLoadStatus(workbenchText('SolidsWorkbenchPage.failed2', { value1: String(err instanceof Error ? err.message : String(err)) }))
        }
      } else if (documentSeedRef.current !== null) {
        // WO INT-14: a document restored from an opened .camproject needs the
        // SAME forced recompute the debug-scene replay above documents, for the
        // same reason: a freshly-restored dag has no scheduler-side cache, so
        // NOTHING is dirty and nothing would rebuild. Without this the feature
        // tree would list every feature over an EMPTY viewport -- the model would
        // look lost even though it loaded fine, which is the whole complaint this
        // WO answers. markDirty-every-node (what fullResync over nodeIds() does)
        // is the same "recompute all" the debug path uses rather than a second,
        // divergent recompute path.
        //
        // Bodies that refuse to rebuild are NAMED here, never silently absent:
        // a load that produced an empty body must say so (ADR-0003).
        try {
          const pass = await fullResync(dag.nodeIds(), ownsBoot)
          if (!ownsBoot()) return
          const failedIds = pass.executed.filter((id) => scheduler.statusOf(id) === 'failed')
          if (failedIds.length > 0) {
            notify('error', workbenchText('SolidsWorkbenchPage.openedProjectFeatureSCouldNotBeRebuilt', { length: String(failedIds.length), value2: String(failedIds.join(', ')) }))
          }
          setDocumentLoadStatus(failedIds.length > 0 ? workbenchText('SolidsWorkbenchPage.loadedWithRefusals', { value1: String(failedIds.join(', ')) }) : 'ok')
        } catch (err) {
          if (!ownsBoot()) return
          const message = err instanceof Error ? err.message : String(err)
          notify('error', workbenchText('SolidsWorkbenchPage.openedProjectThe3DModelCouldNotBeRebuilt', { message: String(message) }))
          setDocumentLoadStatus(workbenchText('SolidsWorkbenchPage.failed2', { value1: String(message) }))
        }
      }
    }

    // GEO-23-R1 C1: render-matrix DEV probe. The audit's blocker was that the
    // matrix's camera/frame seams were added to the PRODUCTION SolidsWorkbenchHooks
    // interface (and SceneRuntime), growing exported API the WO never authorized.
    // Cure (a): scope the harness need behind a dev-only window object gated by
    // import.meta.env.DEV -- installed ONLY in the vite dev server the headed
    // Playwright matrix drives, absent from any production build, and NOT a member
    // of any exported interface. It forwards to methods that ALREADY exist on the
    // live SceneRuntime (requestRender/getCameraPose/setCameraPose/setCameraView/
    // frameCount/projectToCanvas -- all present on main), so it adds ZERO runtime
    // capability; it is pure test plumbing. The G3a env/headlight mutation is now
    // done at SOURCE level (rigDescriptors constants), so no lighting-mutation seam
    // is exposed at all.
    if (import.meta.env.DEV) {
      ;(window as unknown as { __geo23MatrixProbe?: Geo23MatrixProbe }).__geo23MatrixProbe = {
        setCameraView: (view) => runtimeRef.current?.setCameraView(view),
        setCameraPose: (pose) => runtimeRef.current?.setCameraPose(pose),
        getCameraPose: () => runtimeRef.current?.getCameraPose() ?? null,
        frameCount: () => runtimeRef.current?.frameCount() ?? 0,
        projectToCanvas: (point) => runtimeRef.current?.projectToCanvas(point) ?? null,
        requestRender: () => runtimeRef.current?.requestRender(),
      }
    }
    // WO-091: every failure mode inside boot() is caught at its own await, so
    // this can no longer reject. The catch is a backstop against a future edit
    // reintroducing the exact defect this WO closes -- an unhandled rejection
    // out of boot() is invisible, and its symptom is a frozen status string.
    void boot().then(() => {
      // Part-open step 2: this part is open; boot the next part's kernel now, in its own worker.
      if (abandonable && !cancelled) prepareSpareKernel(createClient, timeoutMs)
    }).catch((err: unknown) => {
      console.error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageBootRejectedUnexpectedly'), err)
    })

    return () => {
      cancelled = true
      kernelRestartRef.current = null
      if (bootOwnershipEpochRef.current === ownershipEpoch) {
        bootOwnershipEpochRef.current++
      }
      delete window.__solidsWorkbenchHooks
      if (import.meta.env.DEV) delete (window as unknown as { __geo23MatrixProbe?: Geo23MatrixProbe }).__geo23MatrixProbe
      for (const presentation of bodyInteractionPresentationsRef.current.values()) {
        disposeInteractionOverlay(presentation.object)
      }
      bodyInteractionPresentationsRef.current.clear()
      runtime.dispose()
      cacheRef.current.disposeAll()
      bridge.cache.disposeAll()
      bridgeSessionRef.current = null
      // WO-108 BLOCKER 2. This was `void client.disposeAll()` alone --
      // an RPC, i.e. a request that the worker thread receive a message and
      // run a handler. The whole reason this page has a recovery loop is that
      // the worker can be wedged mid-import, and a wedged worker never runs
      // ANY handler, so that promise never settled and the thread outlived the
      // page. The cleanup path for a hung worker cannot depend on the hung
      // worker's cooperation.
      //
      // TERMINATE, unconditionally, and do not ask first. It is a thread kill
      // that needs nothing from the worker.
      //
      // disposeAll() is not called here at all any more, and nothing is lost by
      // that: every handle it would have released lives in the worker's own
      // heap, and terminating the thread reclaims that heap wholesale. It was
      // the strictly weaker cleanup that also happened to be the one that could
      // hang. The bridge/scene caches above are main-thread objects and are
      // still disposed properly.
      terminateClient(client)
      solveServiceRef.current?.dispose()
      solveServiceRef.current = null
      // WO INT-6A-R1 (audit major, INT-6A.audit.json findings[2]): the doc-
      // close flush point pendingImportCacheEvictionRef's own comment
      // promises -- evict ONLY the ids still absent from the dag right now
      // (a delete that was Undone since is live again and correctly
      // skipped; a delete that stuck is finally reclaimed).
      for (const [nid, cacheKey] of pendingImportCacheEvictionRef.current) {
        if (!dag.has(nid)) void removeCachedStep(cacheKey).catch(() => undefined)
      }
      pendingImportCacheEvictionRef.current.clear()
    }
    // Mount-once bootstrap effect (mirrors Lab3DView/ChassisDemo's own contract).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return {}
}
