// WO-3300 (UI M2 W2-7a): painting feature previews and replay finalizing.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { DagNodeSnapshot } from '../../../doc'
import type { BodyHandle, OpResult } from '../../../geom/geom-service'
import { rendererDpr } from '../../../lib/ui/zoomDpr'
import { modeledBodyEdgesVisibleForMode } from '../../../lib/viewport/displayModes'
import { type TessellatingClient, progressiveTessellate, setBodyPresentationVisible, disposeBodyPresentation, disposeInteractionOverlay, createCachedBodyInteractionOverlay } from '../../../viewport3d'
import { DRAFT_PREVIEW_BODY_ID, FILLET_PREVIEW_BODY_ID, CHAMFER_PREVIEW_BODY_ID, SHELL_PREVIEW_BODY_ID, RESIZE_HOLE_PREVIEW_BODY_ID, EXTRUDE_PREVIEW_BODY_ID, REVOLVE_PREVIEW_BODY_ID, HOLE_PREVIEW_BODY_ID, type ReplayWorld, type FaceEditPayload } from './previewTypes'
import type { WorkbenchScope2 } from './scope'
import { useCallback } from 'react'
import * as THREE from 'three'
import { previewActivity } from '../previewActivity'

export function usePreviewPainting(scope: Pick<WorkbenchScope2, 'STALE_CHAMFER_PREVIEW_PAINT' | 'STALE_DEFEATURE_PREVIEW_PAINT' | 'STALE_DRAFT_PREVIEW_PAINT' | 'STALE_EXTRUDE_PREVIEW_PAINT' | 'STALE_FILLET_PREVIEW_PAINT' | 'STALE_HOLE_PREVIEW_PAINT' | 'STALE_PREVIEW_PAINT' | 'STALE_RESIZE_HOLE_PREVIEW_PAINT' | 'STALE_REVOLVE_PREVIEW_PAINT' | 'STALE_SHELL_PREVIEW_PAINT' | 'bodyHandlesRef' | 'bridgeSessionRef' | 'cacheRef' | 'canvasRef' | 'clientRef' | 'defeaturePreviewGhostRef' | 'displayMode' | 'disposeBodyInteractionPresentation' | 'draftPreviewGhostRef' | 'meshesRef' | 'paintCachedBody' | 'pickHighlightSelectionRef' | 'pristineGeometryRef' | 'pushPullGenerationRef' | 'runtimeRef' | 'themeColorsRef' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>) {
  const {
    STALE_CHAMFER_PREVIEW_PAINT, STALE_DEFEATURE_PREVIEW_PAINT, STALE_DRAFT_PREVIEW_PAINT,
    STALE_EXTRUDE_PREVIEW_PAINT, STALE_FILLET_PREVIEW_PAINT, STALE_HOLE_PREVIEW_PAINT, STALE_PREVIEW_PAINT,
    STALE_RESIZE_HOLE_PREVIEW_PAINT, STALE_REVOLVE_PREVIEW_PAINT, STALE_SHELL_PREVIEW_PAINT, bodyHandlesRef,
    bridgeSessionRef, cacheRef, canvasRef, clientRef, defeaturePreviewGhostRef, displayMode,
    disposeBodyInteractionPresentation, draftPreviewGhostRef, meshesRef, paintCachedBody,
    pickHighlightSelectionRef, pristineGeometryRef, pushPullGenerationRef, runtimeRef, themeColorsRef,
    visibilityStoreRef, visibleRef, workbenchText
  } = scope
  /** WO UI-5-R2: the STALE-PREVIEW-SAFE paint path for the live push/pull
   *  preview. The plain paintFeatureBody above (used by commit/cancel/regen)
   *  drives progressiveTessellate, which has TWO internal await boundaries --
   *  the coarse and display `client.tessellate` calls
   *  (progressiveTessellate.ts:89/:93). Each await is immediately followed by
   *  a `cache.ingest(bodyId, ...)` that DISPOSES the prior entry under the
   *  same bodyId (GeometryCache.ingest:63) and an onPaint that swaps the
   *  OWNER mesh's geometry in place. If the gesture ends (cancel/commit bumps
   *  pushPullGenerationRef) while one of those tessellate calls is in flight,
   *  the resumed pass would ingest STALE buffers over the just-restored /
   *  just-committed body -- disposing the live committed BufferGeometry and
   *  repainting the owner mesh with dead geometry. progressiveTessellate is
   *  in src/viewport3d/** (outside this WO's write ownership), so rather than
   *  thread a predicate through it, this wraps the client it receives: the
   *  wrapper re-checks the captured generation IMMEDIATELY after each
   *  tessellate await and throws before returning a stale buffer, so the
   *  synchronous cache.ingest + onPaint that would follow never runs. A stale
   *  outcome -- whether the wrapper throws or the kernel itself rejects
   *  (defence-in-depth: with the R2 disposal-ordering below, cancel/commit no
   *  longer dispose an in-flight preview handle, so this reject path should
   *  not fire in practice) -- is swallowed, never re-thrown into the
   *  void-called preview promise. A genuine in-gesture failure (generation
   *  still current) propagates unchanged, exactly as paintFeatureBody would.
   *
   *  WO UI-14A-R1 (BK-87 item 1) removed the SECOND
   *  `pushPullGenerationRef.current !== generation` re-check that used to sit
   *  in the onPaint callback below, on the ground that no bump can land
   *  between the wrapper's check and the ingest/paint it guards. WO UI-14A-R2
   *  (UI-14A-R1.audit.json blocker) found that ground FALSE as written: the
   *  gap here is crossed by promise reactions (the wrapper is `async`, so its
   *  return hops a microtask before runProgressiveTessellate's synchronous
   *  `cache.ingest` + `onPaint` run), and handlePushPullCommit really did bump
   *  the generation from a post-await continuation. Reinstating the onPaint
   *  predicate would NOT have fixed it either -- `cache.ingest` runs BEFORE
   *  onPaint, so a stale buffer would still corrupt the GeometryCache entry
   *  that PickEngine/measure/mass-properties read through.
   *
   *  The fix is upstream, in the gesture LIFECYCLE (see pushPullEndingRef and
   *  beginPushPullGestureEnd): no bump can occur in any post-await
   *  continuation, and no new gesture can start while one is ending. The
   *  generation is therefore constant for the entire duration of a preview's
   *  paint unless a real DOM-event macrotask ended the gesture -- and a
   *  macrotask cannot interleave with the microtask drain that carries the
   *  wrapper's return into cache.ingest. So the onPaint re-check stays REMOVED
   *  (this WO's standing rule: a check that cannot fail a test is not a gate),
   *  and the wrapper's throw below remains the SOLE staleness gate for a paint
   *  that was in flight when its own gesture ended -- individually
   *  mutation-bound exactly as the audit's own mutation D proves.
   *
   *  WO UI-14A-R3 (UI-14A-R2.audit.json blocker) marks the LIMIT of everything
   *  above. This guard is sound for a paint that BELONGED to the gesture that
   *  ended: `generation` was captured while that gesture was live, and the
   *  bump invalidates it. It is silent about a paint STARTED AFTER the end, by
   *  a callback closing over the dead mount -- such a paint captures the
   *  post-bump generation and every check here passes. Nothing in this function
   *  can distinguish that case; the caller must, and does, before it ever gets
   *  here (runPushPullPreview's first statement, see pushPullActiveGestureRef).
   *  Keep both: this gate binds path (e) of the tail enumeration, the token
   *  binds paths (a)-(d), and mutation MD vs MT1 prove neither masks the
   *  other. */
  const paintPreviewBodyGuarded = useCallback(
    async (featureId: string, handle: BodyHandle, generation: number): Promise<void> => {
      const client = clientRef.current
      if (client === null) return
      const guardedClient: TessellatingClient = {
        tessellate: async (h, q) => {
          const buffers = await client.tessellate(h, q)
          if (pushPullGenerationRef.current !== generation) throw STALE_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(guardedClient, cacheRef.current, featureId, handle, (phase, cachedBody) => {
          paintCachedBody(featureId, cachedBody, phase)
        })
      } catch (err) {
        if (pushPullGenerationRef.current !== generation) return // stale: swallow (wrapper throw or disposed-handle reject)
        throw err
      }
    },
    [paintCachedBody],
  )

  /** Defeature preview paints under its own non-DAG body id so the original
   * cached body remains available for direct face picking. The generation
   * check runs immediately after each kernel await, before progressive
   * tessellation can ingest stale buffers into the shared cache. */
  const paintDefeaturePreviewGuarded = useCallback(
    async (featureId: string, handle: BodyHandle, isCurrent: () => boolean): Promise<void> => {
      const client = clientRef.current
      if (client === null) return
      const guardedClient: TessellatingClient = {
        tessellate: async (candidate, quality) => {
          const buffers = await client.tessellate(candidate, quality)
          if (!isCurrent()) throw STALE_DEFEATURE_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(
          guardedClient,
          cacheRef.current,
          featureId,
          handle,
          (phase, cachedBody) => {
            if (!isCurrent()) throw STALE_DEFEATURE_PREVIEW_PAINT
            paintCachedBody(featureId, cachedBody, phase)
          },
        )
      } catch (err) {
        if (!isCurrent()) return
        throw err
      }
    },
    [paintCachedBody],
  )

  /** Draft uses an offside body id so scratch geometry never replaces a live
   * DAG node's cache/mesh identity. FeaturePreviewSession supplies the current
   * generation predicate at every asynchronous tessellation boundary. */
  const paintDraftPreviewGuarded = useCallback(
    async (handle: BodyHandle, isCurrent: () => boolean): Promise<void> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.draftPreviewRefusedGeometryServiceIsUnavailable'))
      const guardedClient: TessellatingClient = {
        tessellate: async (candidate, quality) => {
          const buffers = await client.tessellate(candidate, quality)
          if (!isCurrent()) throw STALE_DRAFT_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(
          guardedClient,
          cacheRef.current,
          DRAFT_PREVIEW_BODY_ID,
          handle,
          (phase, cachedBody) => {
            if (!isCurrent()) throw STALE_DRAFT_PREVIEW_PAINT
            paintCachedBody(DRAFT_PREVIEW_BODY_ID, cachedBody, phase)
          },
          // P2-18: during a handle drag only the coarse pass paints; the fine pass waits for a rest or release
          (refine) => previewActivity.deferRefine(DRAFT_PREVIEW_BODY_ID, refine),
        )
      } catch (error) {
        if (!isCurrent() || error === STALE_DRAFT_PREVIEW_PAINT) return
        throw error
      }
    },
    [paintCachedBody],
  )

  const paintFilletPreviewGuarded = useCallback(
    async (handle: BodyHandle, isCurrent: () => boolean): Promise<void> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.filletPreviewRefusedGeometryServiceIsUnavailable'))
      const guardedClient: TessellatingClient = {
        tessellate: async (candidate, quality) => {
          const buffers = await client.tessellate(candidate, quality)
          if (!isCurrent()) throw STALE_FILLET_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(
          guardedClient,
          cacheRef.current,
          FILLET_PREVIEW_BODY_ID,
          handle,
          (phase, cachedBody) => {
            if (!isCurrent()) throw STALE_FILLET_PREVIEW_PAINT
            paintCachedBody(FILLET_PREVIEW_BODY_ID, cachedBody, phase)
          },
          // P2-18: during a handle drag only the coarse pass paints; the fine pass waits for a rest or release
          (refine) => previewActivity.deferRefine(FILLET_PREVIEW_BODY_ID, refine),
        )
      } catch (error) {
        if (!isCurrent() || error === STALE_FILLET_PREVIEW_PAINT) return
        throw error
      }
    },
    [paintCachedBody],
  )

  const paintChamferPreviewGuarded = useCallback(
    async (handle: BodyHandle, isCurrent: () => boolean): Promise<void> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.chamferPreviewRefusedGeometryServiceIsUnavailable'))
      const guardedClient: TessellatingClient = {
        tessellate: async (candidate, quality) => {
          const buffers = await client.tessellate(candidate, quality)
          if (!isCurrent()) throw STALE_CHAMFER_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(
          guardedClient,
          cacheRef.current,
          CHAMFER_PREVIEW_BODY_ID,
          handle,
          (phase, cachedBody) => {
            if (!isCurrent()) throw STALE_CHAMFER_PREVIEW_PAINT
            paintCachedBody(CHAMFER_PREVIEW_BODY_ID, cachedBody, phase)
          },
          // P2-18: during a handle drag only the coarse pass paints; the fine pass waits for a rest or release
          (refine) => previewActivity.deferRefine(CHAMFER_PREVIEW_BODY_ID, refine),
        )
      } catch (error) {
        if (!isCurrent() || error === STALE_CHAMFER_PREVIEW_PAINT) return
        throw error
      }
    },
    [paintCachedBody],
  )

  const paintShellPreviewGuarded = useCallback(
    async (handle: BodyHandle, isCurrent: () => boolean): Promise<void> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.shellPreviewRefusedGeometryServiceIsUnavailable'))
      const guardedClient: TessellatingClient = {
        tessellate: async (candidate, quality) => {
          const buffers = await client.tessellate(candidate, quality)
          if (!isCurrent()) throw STALE_SHELL_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(
          guardedClient,
          cacheRef.current,
          SHELL_PREVIEW_BODY_ID,
          handle,
          (phase, cachedBody) => {
            if (!isCurrent()) throw STALE_SHELL_PREVIEW_PAINT
            paintCachedBody(SHELL_PREVIEW_BODY_ID, cachedBody, phase)
          },
          // P2-18: during a handle drag only the coarse pass paints; the fine pass waits for a rest or release
          (refine) => previewActivity.deferRefine(SHELL_PREVIEW_BODY_ID, refine),
        )
      } catch (error) {
        if (!isCurrent() || error === STALE_SHELL_PREVIEW_PAINT) return
        throw error
      }
    },
    [paintCachedBody],
  )

  const paintResizeHolePreviewGuarded = useCallback(
    async (handle: BodyHandle, isCurrent: () => boolean): Promise<void> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.resizeHolePreviewRefusedGeometryServiceIsUnavailable'))
      const guardedClient: TessellatingClient = {
        tessellate: async (candidate, quality) => {
          const buffers = await client.tessellate(candidate, quality)
          if (!isCurrent()) throw STALE_RESIZE_HOLE_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(
          guardedClient,
          cacheRef.current,
          RESIZE_HOLE_PREVIEW_BODY_ID,
          handle,
          (phase, cachedBody) => {
            if (!isCurrent()) throw STALE_RESIZE_HOLE_PREVIEW_PAINT
            paintCachedBody(RESIZE_HOLE_PREVIEW_BODY_ID, cachedBody, phase)
          },
          // P2-18: during a handle drag only the coarse pass paints; the fine pass waits for a rest or release
          (refine) => previewActivity.deferRefine(RESIZE_HOLE_PREVIEW_BODY_ID, refine),
        )
      } catch (error) {
        if (!isCurrent() || error === STALE_RESIZE_HOLE_PREVIEW_PAINT) return
        throw error
      }
    },
    [paintCachedBody],
  )

  // WO-035: extrude's ghost paint, same guarded progressive-tessellation shape
  // as the dress-up previews above.
  const paintExtrudePreviewGuarded = useCallback(
    async (handle: BodyHandle, isCurrent: () => boolean): Promise<void> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.extrudePreviewRefusedGeometryServiceIsUnavailable'))
      const guardedClient: TessellatingClient = {
        tessellate: async (candidate, quality) => {
          const buffers = await client.tessellate(candidate, quality)
          if (!isCurrent()) throw STALE_EXTRUDE_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(
          guardedClient,
          cacheRef.current,
          EXTRUDE_PREVIEW_BODY_ID,
          handle,
          (phase, cachedBody) => {
            if (!isCurrent()) throw STALE_EXTRUDE_PREVIEW_PAINT
            paintCachedBody(EXTRUDE_PREVIEW_BODY_ID, cachedBody, phase)
          },
          // P2-18: during a handle drag only the coarse pass paints; the fine pass waits for a rest or release
          (refine) => previewActivity.deferRefine(EXTRUDE_PREVIEW_BODY_ID, refine),
        )
      } catch (error) {
        if (!isCurrent() || error === STALE_EXTRUDE_PREVIEW_PAINT) return
        throw error
      }
    },
    [paintCachedBody],
  )

  // WO-039: revolve's ghost paint, same guarded progressive-tessellation shape
  // as the extrude/dress-up previews above.
  const paintRevolvePreviewGuarded = useCallback(
    async (handle: BodyHandle, isCurrent: () => boolean): Promise<void> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.revolvePreviewRefusedGeometryServiceIsUnavailable'))
      const guardedClient: TessellatingClient = {
        tessellate: async (candidate, quality) => {
          const buffers = await client.tessellate(candidate, quality)
          if (!isCurrent()) throw STALE_REVOLVE_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(
          guardedClient,
          cacheRef.current,
          REVOLVE_PREVIEW_BODY_ID,
          handle,
          (phase, cachedBody) => {
            if (!isCurrent()) throw STALE_REVOLVE_PREVIEW_PAINT
            paintCachedBody(REVOLVE_PREVIEW_BODY_ID, cachedBody, phase)
          },
          // P2-18: during a handle drag only the coarse pass paints; the fine pass waits for a rest or release
          (refine) => previewActivity.deferRefine(REVOLVE_PREVIEW_BODY_ID, refine),
        )
      } catch (error) {
        if (!isCurrent() || error === STALE_REVOLVE_PREVIEW_PAINT) return
        throw error
      }
    },
    [paintCachedBody],
  )

  // WO-042: hole's ghost paint, same guarded progressive-tessellation shape
  // as the extrude/revolve/dress-up previews above.
  const paintHolePreviewGuarded = useCallback(
    async (handle: BodyHandle, isCurrent: () => boolean): Promise<void> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.holePreviewRefusedGeometryServiceIsUnavailable'))
      const guardedClient: TessellatingClient = {
        tessellate: async (candidate, quality) => {
          const buffers = await client.tessellate(candidate, quality)
          if (!isCurrent()) throw STALE_HOLE_PREVIEW_PAINT
          return buffers
        },
      }
      try {
        await progressiveTessellate(
          guardedClient,
          cacheRef.current,
          HOLE_PREVIEW_BODY_ID,
          handle,
          (phase, cachedBody) => {
            if (!isCurrent()) throw STALE_HOLE_PREVIEW_PAINT
            paintCachedBody(HOLE_PREVIEW_BODY_ID, cachedBody, phase)
          },
          // P2-18: during a handle drag only the coarse pass paints; the fine pass waits for a rest or release
          (refine) => previewActivity.deferRefine(HOLE_PREVIEW_BODY_ID, refine),
        )
      } catch (error) {
        if (!isCurrent() || error === STALE_HOLE_PREVIEW_PAINT) return
        throw error
      }
    },
    [paintCachedBody],
  )

  /** WO UI-5 (mission #3): replay a body-producing node's accumulated
   *  `payload.faceEdits` (push/pull commits, in order) against the FRESH
   *  base handle its own opType branch (extrude/revolve/boolean) just
   *  built, chaining each editFeature call's output handle into the next --
   *  the same "an edited body is a first-class input to the next op" chain
   *  GEO-10's own #regen test proves at the engine level, driven here by the
   *  regen executor instead of a second op kind. Every intermediate handle
   *  (including the pre-faceEdits base, on a mid-chain refusal) is disposed
   *  as soon as it is superseded so a regen pass with N accumulated edits
   *  never leaks N-1 kernel bodies. A no-faceEdits node (the overwhelming
   *  common case) skips the chain entirely -- byte-identical to this WO's
   *  pre-existing "set handle, paint, return result" shape. */
  const makeReplayFinalizer = useCallback(
    (world: ReplayWorld) => async (node: DagNodeSnapshot, result: OpResult): Promise<OpResult> => {
      if (!result.ok || result.body === undefined) return result
      const publishResult = async (handle: BodyHandle): Promise<void> => {
        world.bodyHandles.set(node.id, handle)
        world.inheritBodyAppearance(node)
        await world.publishBody(node.id, handle)
      }
      const client = clientRef.current
      world.ownHandle(result.body)
      const faceEdits = (node.payload.faceEdits as FaceEditPayload[] | undefined) ?? []
      // WO UI-80 AM2 (no dual-format): push/pull (kind 'faceOffset') is now a
      // first-class pushPull DAG node. It MUST NOT survive as a payload.faceEdits
      // sub-record -- the commit path no longer writes one and the converting
      // load migration (doc/persist/versioning.ts migrationV3ToV4) promotes every
      // legacy faceOffset record to a sibling node. A faceOffset reaching this
      // replay is a dual-format defect: refuse BY NAME rather than silently
      // resurrecting the retired path. The remaining kinds (holeDiameter --
      // resize-hole, UI-58; pocketDepth) are out of UI-80 scope and still replay
      // below, so this narrows the deleted path to faceOffset only.
      const strayFaceOffset = faceEdits.find((e) => e.kind === 'faceOffset')
      if (strayFaceOffset !== undefined) {
        return {
          ok: false,
          diagnostics: [{
            code: 'KERNEL_OP_FAILED', severity: 'error',
            params: { reason: workbenchText('SolidsWorkbenchPage.nodeCarriesALegacyFaceOffsetFaceEditThatWasNot', { id: String(node.id), featureKey: String(strayFaceOffset.featureKey) }), id: node.id },
          }],
        }
      }
      if (client === null || faceEdits.length === 0) {
        await publishResult(result.body)
        return result
      }
      let current = result.body
      let last: OpResult = result
      for (const edit of faceEdits) {
        const r = await client.editFeature({ featureId: node.id, body: current, featureKey: edit.featureKey, delta: edit.delta, kind: edit.kind })
        if (!r.ok || r.body === undefined) {
          await world.disposeHandle(current)
          return r
        }
        world.ownHandle(r.body)
        // WO UI-5-R1 (finding 2): editFeature mints a NEW handle and never
        // consumes `req.body` -- the input handle (including `result.body`
        // itself on this loop's first iteration) is superseded the instant
        // a call succeeds, so it must be disposed here too, not just on
        // later iterations.
        await world.disposeHandle(current)
        current = r.body
        last = r
        // WO UI-57-R1 blocker 2: a faceOffset commit can seam-HEAL, merging
        // several pre-existing faces into one. Every face id this UI holds
        // (selection, face colours, hidden/isolated faces) is compared by
        // string equality against the tessellation's ids, where only the merge
        // WINNER survives -- so migrate them here, at the one point the delta
        // that declares the merge is in hand, BEFORE the repaint below reads
        // them. A delta with no merges is a no-op (see faceIdMigration.ts).
        if (r.elementMap !== undefined) world.migrateFaceIds(r.elementMap)
      }
      await publishResult(current)
      return last
    },
    [],
  )

  const setFeatureVisible = useCallback((featureId: string, visible: boolean): void => {
    visibleRef.current.set(featureId, visible)
    const pair = meshesRef.current.get(featureId)
    if (pair === undefined) return
    setBodyPresentationVisible(pair, visible)
    // WO UI-35 latent cleanup: a superseded body must not remain enrolled
    // as a hidden shadow caster, even if an older runtime or test fixture
    // set the flag before the CAD no-self-shadow policy was applied.
    if (!visible) pair.mesh.castShadow = false
    runtimeRef.current?.setSectionableVisible(pair.mesh, visible)
    runtimeRef.current?.requestRender()
  }, [])

  const disposeFeatureBody = useCallback(async (featureId: string): Promise<void> => {
    const client = clientRef.current
    const runtime = runtimeRef.current
    const pair = meshesRef.current.get(featureId)
    disposeBodyInteractionPresentation(featureId)
    if (runtime !== null && pair !== undefined) {
      runtime.removeObject(pair.mesh)
      runtime.removeObject(pair.edgeLines)
      runtime.unregisterSectionable(pair.mesh, pair.edgeLines)
    }
    if (pair !== undefined) {
      disposeBodyPresentation(pair, {
        disposeMeshGeometry: false,
        disposeMeshMaterial: true,
        disposeEdgeMaterial: true,
      })
    }
    meshesRef.current.delete(featureId)
    cacheRef.current.evict(featureId)
    visibleRef.current.delete(featureId)
    pristineGeometryRef.current.delete(featureId)
    // WO UI-13B: evict the UI-4 bridge session's OWN cache entry too -- ONLY
    // the cache (bridgeSession.cache.evict), never bridgeSession.disposeBody
    // (that would call client.dispose() a SECOND time on the SAME handle this
    // function is about to dispose below -- a double-free the real kernel
    // does not tolerate). The bridge's internal handle-bookkeeping map is
    // left stale (harmless -- see this page's bridgeSessionRef doc comment:
    // liveBodyIds() already filters picking to bodyFeatureIds(dag), so a
    // disposed/removed feature is never reachable through a pick again).
    bridgeSessionRef.current?.cache.evict(featureId)
    const handle = bodyHandlesRef.current.get(featureId)
    bodyHandlesRef.current.delete(featureId)
    if (client !== null && handle !== undefined) {
      await client.dispose(handle).catch(() => undefined)
    }
  }, [disposeBodyInteractionPresentation])

  /** WO INT-4A-R1 (R1.2): fullResync's own disposal pass only covers a
   *  feature whose DAG NODE no longer exists (removed by undo/delete) --
   *  this covers the OTHER leak the audit found: a SURVIVING body feature
   *  that re-executes (edit, or a param-driven regen) overwrote
   *  bodyHandlesRef with the new handle and never released the old kernel
   *  body, so it leaked, AND a failed replay left the STALE pre-edit handle
   *  sitting in bodyHandlesRef -- still reachable from export/measure/UI as
   *  if it were current. Called at the TOP of each body-producing executor
   *  branch, before the kernel op runs, so BOTH the leak and the stale-
   *  exportable-handle case are fixed the same way: there is no handle for
   *  this node id at all while a replay is in flight, and none left behind
   *  if it fails. */
  const disposePriorReplayHandle = useCallback(async (featureId: string): Promise<void> => {
    const client = clientRef.current
    const prior = bodyHandlesRef.current.get(featureId)
    if (prior === undefined) return
    bodyHandlesRef.current.delete(featureId)
    if (client !== null) await client.dispose(prior).catch(() => undefined)
  }, [])

  /** WO INT-6A-R2 (INT-6A-R1 audit major: probe D "never directly checks that the old mesh is
   *  removed, never performs a pick, and substitutes absence of body-volume-IMP1 for absence of
   *  the complete Bodies row"): evicts the STALE runtime mesh and geometry-cache entry for a
   *  feature whose replay just reported scheduler status 'failed' -- called from fullResync's own
   *  post-pass sweep below, INSTEAD OF the mere `setFeatureVisible(id, false)` a superseded-but-
   *  live body gets. Deliberately does NOT touch bodyHandlesRef (disposePriorReplayHandle's own
   *  job, called at the top of the import executor branch, well before this ever runs) so this
   *  WO's mutation-proof can bind each surface independently:
   *    - the runtime.removeObject block governs "mesh absent from the runtime scene" (Probe D
   *      surface 2 -- WO INT-6A-R3: hasSceneMesh now reads the AUTHORITATIVE runtime.scene graph,
   *      not meshesRef, so skipping only this block -- even with meshesRef.delete(featureId) still
   *      running just below -- still fails surface 2, per the INT-6A-R2 audit major this fixes).
   *    - the cacheRef.current.evict call governs "a real pick misses" (Probe D surface 4 --
   *      pickAcrossBodies's own per-candidate `cache.has(bodyId)` guard is what a raycast
   *      ultimately depends on; pickAt's candidate list is gated on THIS cache, not on
   *      bodyHandlesRef, so commenting out just this line -- leaving the mesh/handle disposal
   *      intact -- is what reproduces a pick HIT in isolation).
   *  Also does not touch visibleRef -- refreshBodiesList's own status filter is what makes the
   *  Bodies row disappear (Probe D surface 3), independently of whether this function ever runs. */
  const evictStaleBodyMesh = useCallback((featureId: string): void => {
    const runtime = runtimeRef.current
    const pair = meshesRef.current.get(featureId)
    disposeBodyInteractionPresentation(featureId)
    if (runtime !== null && pair !== undefined) {
      runtime.removeObject(pair.mesh)
      runtime.removeObject(pair.edgeLines)
      runtime.unregisterSectionable(pair.mesh, pair.edgeLines)
    }
    if (pair !== undefined) {
      disposeBodyPresentation(pair, {
        disposeMeshGeometry: false,
        disposeMeshMaterial: true,
        disposeEdgeMaterial: true,
      })
    }
    meshesRef.current.delete(featureId)
    pristineGeometryRef.current.delete(featureId)
    bridgeSessionRef.current?.cache.evict(featureId)
    cacheRef.current.evict(featureId)
  }, [disposeBodyInteractionPresentation])

  const setDefeatureSourcePresentationVisible = useCallback((bodyId: string, requestedVisible: boolean): void => {
    const pair = meshesRef.current.get(bodyId)
    if (pair === undefined) return
    const visible = requestedVisible
      && (visibleRef.current.get(bodyId) ?? true)
      && visibilityStoreRef.current.isBodyVisible(bodyId)
    setBodyPresentationVisible(pair, visible)
    pair.edgeLines.visible = visible && modeledBodyEdgesVisibleForMode(displayMode)
    runtimeRef.current?.setSectionableVisible(pair.mesh, visible)
    runtimeRef.current?.requestRender()
  }, [displayMode])

  const disposeDefeaturePreviewGhost = useCallback((): void => {
    const ghost = defeaturePreviewGhostRef.current
    if (ghost === null) return
    runtimeRef.current?.removeObject(ghost)
    disposeInteractionOverlay(ghost)
    defeaturePreviewGhostRef.current = null
    runtimeRef.current?.requestRender()
  }, [])

  const syncDefeaturePreviewGhost = useCallback((sourceBodyId: string): void => {
    disposeDefeaturePreviewGhost()
    const runtime = runtimeRef.current
    const canvas = canvasRef.current
    const cached = cacheRef.current.get(sourceBodyId)
    const sourcePair = meshesRef.current.get(sourceBodyId)
    if (runtime === null || canvas === null || cached === undefined || sourcePair === undefined) return
    const dpr = runtime.getPixelRatio?.() ?? rendererDpr()
    const ghost = createCachedBodyInteractionOverlay({
      body: cached,
      selection: pickHighlightSelectionRef.current,
      resolution: {
        width: Math.max(1, Math.round(canvas.clientWidth * dpr)),
        height: Math.max(1, Math.round(canvas.clientHeight * dpr)),
      },
      clippingPlanes: (sourcePair.mesh.material as THREE.Material).clippingPlanes,
      colors: themeColorsRef.current.interaction,
    })
    if (ghost === null) return
    // A successful heal often adds material, placing the original hole or
    // rounded/beveled source faces inside the preview solid. Keep the
    // shared orange interaction styling, but render this temporary source-face
    // ghost as an X-ray so the user's selected removal never disappears behind
    // the very healed result it is explaining.
    ghost.traverse((child) => {
      child.renderOrder = 40
      const material = (child as THREE.Mesh).material
      const materials = material === undefined ? [] : (Array.isArray(material) ? material : [material])
      for (const candidate of materials) {
        candidate.depthTest = false
        candidate.depthWrite = false
        candidate.needsUpdate = true
      }
    })
    runtime.addObject(ghost)
    defeaturePreviewGhostRef.current = ghost
    runtime.requestRender()
  }, [disposeDefeaturePreviewGhost])

  const disposeDraftPreviewGhost = useCallback((): void => {
    const ghost = draftPreviewGhostRef.current
    if (ghost === null) return
    runtimeRef.current?.removeObject(ghost)
    disposeInteractionOverlay(ghost)
    draftPreviewGhostRef.current = null
    runtimeRef.current?.requestRender()
  }, [])
  return {
    paintPreviewBodyGuarded, paintDefeaturePreviewGuarded, paintDraftPreviewGuarded, paintFilletPreviewGuarded,
    paintChamferPreviewGuarded, paintShellPreviewGuarded, paintResizeHolePreviewGuarded,
    paintExtrudePreviewGuarded, paintRevolvePreviewGuarded, paintHolePreviewGuarded, makeReplayFinalizer,
    setFeatureVisible, disposeFeatureBody, disposePriorReplayHandle, evictStaleBodyMesh,
    setDefeatureSourcePresentationVisible, disposeDefeaturePreviewGhost, syncDefeaturePreviewGhost,
    disposeDraftPreviewGhost,
  }
}
