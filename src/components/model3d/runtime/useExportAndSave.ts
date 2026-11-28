import { isTextEntry } from '../../../ui2/shell/undoKeys'
// WO-3300 (UI M2 W2-7a): push/pull commit, export (STEP, STL, 3MF, debug) and save input.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { isGenesisNodeId } from '../../../doc'
import { isEmptyDocument, acknowledgePendingDocumentSeed, registerLiveDocument, registerModelSession, startDocumentAutosave, documentIdForProject } from '../../../doc/documentHolder'
import type { DocumentSaveInput } from '../../../doc/persist'
import type { BodyHandle } from '../../../geom/geom-service'
import { setBodyFacts } from '../../../lib/agent/model/summary'
import { saveFile, modelExportFilename } from '../../../lib/saveFile'
import { exportBinaryStl } from '../../../mesh/stl'
import { useCamStore } from '../../../store'
import { APP_VERSION, GIT_COMMIT, GIT_BRANCH, BUILD_DATE } from '../../../version'
import { export3mf as write3mf } from '../threeMf'
import { bodyFeatureIds } from '../bodyLineage'
import { type DebugSceneExport, DEBUG_SCENE_SCHEMA_VERSION } from '../debugScene'
import { createDirectEditFeatureCommand } from '../dialogs/createFeatureCommand'
import { nextId } from '../dialogs/nextId'
import type { PushPullFeaturePayload } from '../dialogs/PushPullEditDialog'
import { BUILTIN_MATERIALS } from '../massProperties'
import { type MeshExportQuality, type StlBodyInput, composeWorkbenchStl, exportSizeOf, mergeTessellatedBodies, tessellateBodiesForExport } from '../modelStlExport'
import { stlModelBodyId } from '../workbench/stlModelBody'
import { type PushPullMounted, pushPullGestureFailureReason } from './previewTypes'
import type { WorkbenchScope21 } from './scope'
import { diagnosticsReason } from './workbenchDiagnostics'
import type { SolidsWorkbenchHooks } from './workbenchHooks'
import { useCallback, useEffect, useRef } from 'react'

export function useExportAndSave(scope: Pick<WorkbenchScope21, 'activeUi4Tool' | 'appearance' | 'appearanceStoreRef' | 'beginPushPullGestureEnd' | 'bodies' | 'bodyHandlesRef' | 'cacheRef' | 'clientRef' | 'customDensity' | 'dag' | 'dagVersion' | 'dialog' | 'displayMode' | 'documentSeedLeaseRef' | 'dressUpPickMode' | 'embedded' | 'folders' | 'fullResync' | 'glyphNodeId' | 'handlePushPullCancel' | 'hiddenGenesisIds' | 'history' | 'hoveredTreeId' | 'map' | 'massBodySelectId' | 'massBusy' | 'materialId' | 'measure' | 'measureFilterMode' | 'modelItemId' | 'notify' | 'pushPullActiveGestureRef' | 'pushPullEndingRef' | 'pushPullMode' | 'resizeHolePickMode' | 'resizeHoleRecognizing' | 'restorePushPullBase' | 'restorePushPullRefusal' | 'runtimeRef' | 'section' | 'selectedBodyRowId' | 'session' | 'setDebugExportError' | 'setExportError' | 'setPushPullMode' | 'setPushPullRefusal' | 'setSelectedId' | 'sketchMode' | 'stlBody' | 'stlBodyRef' | 'stlBodyVisible' | 'stlInModel' | 'touchedFutureRef' | 'touchedPastRef' | 'transactExistingPushPull' | 'visibilityStoreRef' | 'visibleRef' | 'workbenchText'>) {
  const {
    activeUi4Tool, appearance, appearanceStoreRef, beginPushPullGestureEnd, bodies, bodyHandlesRef, cacheRef,
    clientRef, customDensity, dag, dagVersion, dialog, displayMode, documentSeedLeaseRef, dressUpPickMode,
    embedded, folders, fullResync, glyphNodeId, handlePushPullCancel, hiddenGenesisIds, history, hoveredTreeId,
    map, massBodySelectId, massBusy, materialId, measure, measureFilterMode, modelItemId, notify,
    pushPullActiveGestureRef, pushPullEndingRef, pushPullMode, resizeHolePickMode, resizeHoleRecognizing,
    restorePushPullBase, restorePushPullRefusal, runtimeRef, section, selectedBodyRowId, session,
    setDebugExportError, setExportError, setPushPullMode, setPushPullRefusal, setSelectedId, sketchMode,
    stlBody, stlBodyRef, stlBodyVisible, stlInModel, touchedFutureRef, touchedPastRef,
    transactExistingPushPull, visibilityStoreRef, visibleRef, workbenchText
  } = scope
  /** WO UI-5 (mission #3) / WO UI-79 F-A: the COMMIT path -- reached ONLY from
   *  the shared AnchoredValueEntry's Apply (a second Enter, or the Apply button;
   *  the gizmo's release no longer completes the tool -- see the gizmo mount's
   *  `onChange`/`value` wiring). Issues ONE undoable command (UI-80: a
   *  first-class pushPull node via createFeatureCommand). Re-validates the FINAL
   *  delta with its own fresh
   *  editFeature call rather than trusting whichever preview happened to be
   *  in flight when Apply fired (pushPullPreviewStateRef's own throttle can
   *  coalesce/delay the last drag preview) -- an Apply on a delta that refuses
   *  cancels instead of committing (never a broken regen). A near-zero delta
   *  (Apply with no real offset) also cancels: editFeature's own "zero offset
   *  is a no-op" guard
   *  would otherwise refuse this exact case at the NEXT regen and wedge the
   *  feature. */
  const handlePushPullCommit = useCallback(
    async (mounted: PushPullMounted, delta: number): Promise<void> => {
      const mode = pushPullMode
      const client = clientRef.current
      // WO UI-14A-R3 (tail path (b); WO UI-79 F-A retired the gizmo's own
      // onCommit seam -- this callback is reached only via the shared
      // AnchoredValueEntry's Apply path, never 'dragging-changed'): an Apply
      // already queued ahead of React's cleanup would otherwise run a SECOND
      // commit for a gesture that is over -- executing a second
      // EditFeaturePayloadCommand against the same face and a second
      // fullResync. The lock cannot refuse it: in the tail the lock is free.
      // The token can, and does, before the bump. `mounted` and `mode` are the
      // same object (both come from the render that mounted this gesture, and
      // the AnchoredValueEntry's onApply closure and this callback are created
      // together); the token check is what makes that provable rather than
      // assumed, so `mode` stays the argument to restorePushPullBase below
      // exactly as R2 left it.
      if (mounted.gesture !== pushPullActiveGestureRef.current) return
      // WO UI-14A-R2: synchronous prefix -- see handlePushPullCancel. A second
      // Apply arriving while this gesture is already ending is refused.
      const begun = beginPushPullGestureEnd()
      if (begun === null) return
      // WO UI-14A-R3 (audit finding 3): the exception policy below must NOT
      // repaint the base once history.execute has landed the edit -- past that
      // point the base is no longer what the document says, and fullResync owns
      // the paint. Before it, the preview's own geometry is on screen and a
      // throw that just dropped to idle would strand it there forever (the
      // pre-R3 code left the gizmo mounted, so an Escape could still clean up;
      // with the token retired in the finally, that Escape is refused too).
      let committed = false
      try {
        const preview = begun.preview
        if (preview !== null && client !== null) await client.dispose(preview).catch(() => undefined)

        // WO UI-14A-R2: every early exit below used to `await
        // handlePushPullCancel()`, whose synchronous prefix bumped the
        // generation a SECOND time -- from inside a promise continuation, the
        // post-await increment the R1 audit reproduced. They now call the
        // non-bumping restore directly. `preview` was already stolen and
        // disposed above, so nothing is left for the restore to release.
        if (client === null || Math.abs(delta) < 1e-6) {
          await restorePushPullBase(mode, null)
          return
        }
        // WO-2856: a refused Apply used to set its reason and then call
        // restorePushPullBase, which cleared it -- the panel closed and nothing
        // changed without a word. The resting state stays idle (UI-5 #4); the
        // reason now lands on the console as one line (WO-2761's dead-click
        // precedent) and survives the restore, so re-arming shows it too.
        const refuse = async (reason: string): Promise<void> => {
          await restorePushPullBase(mode, null)
          setPushPullRefusal(reason)
          notify('warning', reason)
        }
        const node = dag.getNode(mounted.ownerId)
        if (node === undefined) {
          await refuse(workbenchText('SolidsWorkbenchPage.pushPullApplyRefusedTheEditedFeatureIsNo'))
          return
        }

        // UI-82-R4: an edit has downstream consumers, so validating only the
        // edited face is insufficient. The transaction replays and stages the
        // complete downstream closure before the one live history mutation.
        if (mounted.editFeatureId !== null) {
          const refusal = await transactExistingPushPull(mounted.editFeatureId, delta, mounted.presentation)
          if (refusal !== null) {
            await restorePushPullRefusal(mounted, refusal)
            return
          }
          committed = true
          return
        }

        const check = await client.editFeature({ featureId: 'pushpull-commit-check', body: mounted.baseHandle, featureKey: mounted.faceId, delta, kind: 'faceOffset' })
        if (!check.ok || check.body === undefined) {
          await refuse(diagnosticsReason(check.diagnostics))
          return
        }
        await client.dispose(check.body).catch(() => undefined)

        // WO UI-80: promote a new commit to a first-class node (createFeatureCommand
        // -> InsertNodeCommand, the SAME rollback-marker-aware create path every
        // dress-up dialog uses) instead of the RETIRED
        // EditFeaturePayloadCommand-on-owner + touchedPastRef([ownerId]) hack.
        // The result: the edit is a real tree row (kind 'feature', opType
        // 'pushPull'), ONE undo removes it AND restores the prior body
        // (RemoveNodeCommand + regen), and it is deletable/editable like any
        // feature. AM1: the target face rides node.refs as a single-face
        // FeatureRef (ElementMap-healed at regen), never a raw faceId string.
        const id = nextId(dag, 'F')
        const pushPullPayload: PushPullFeaturePayload = {
          opType: 'pushPull',
          ownerId: mounted.ownerId,
          delta,
          normal: mounted.frame.normal,
          name: workbenchText('SolidsWorkbenchPage.pushPull', { id: String(id) }),
        }
        history.execute(
          createDirectEditFeatureCommand(dag, {
            id,
            kind: 'feature',
            consumes: [mounted.ownerId],
            refs: [{ id: mounted.faceId, kind: 'single-face' }],
            payload: pushPullPayload,
          }),
        )
        cacheRef.current.releaseRetained(mounted.presentation)
        committed = true
        // Keep the parallel touched-id stack in lockstep with CommandHistory
        // (the SAME contract handleDialogApplied uses): record the NEW node,
        // clear the redo tail, select it, and regen. Regen supersedes the owner
        // in the tree lineage exactly as a fillet/chamfer create does.
        //
        // Re-dirty the OWNER as well as the new node: the live preview repainted
        // the owner's mesh in place (runPushPullPreview), and on a successful
        // commit the owner is hidden but never restored (restorePushPullBase
        // runs only on cancel/refuse). Marking it dirty here repaints it to its
        // true base geometry, so a later undo/delete that un-hides it never
        // reveals stale preview pixels. Topo order regens the owner before the
        // consuming pushPull node, so the node still builds on the fresh base.
        touchedPastRef.current.push([id, mounted.ownerId])
        touchedFutureRef.current = []
        setSelectedId(id)
        setPushPullMode({ kind: 'none' })
        setPushPullRefusal(null)
        void fullResync([id, mounted.ownerId])
      } catch (err) {
        // WO UI-14A-R3 (audit finding 3): the R2 report claimed an
        // `any -> idle (exception)` transition this code did not perform -- a
        // throwing editFeature/tessellate skipped every setter after the await
        // and left the mode 'mounted'. Harmless while the released lock still
        // let a later Escape clean up; NOT harmless once the finally below
        // retires this gesture's token, which would refuse that Escape too.
        // The transition the report described is therefore implemented here --
        // and it restores the pre-gesture body, because the preview that is on
        // screen when the validation throws belongs to a gesture that will now
        // never commit. `mode` is provably this gesture's mounted mode (the
        // token check above), so the restore targets the right baseHandle.
        if (!committed) await restorePushPullBase(mode, null).catch(() => undefined)
        setPushPullMode({ kind: 'none' })
        setPushPullRefusal(pushPullGestureFailureReason(err))
        // WO-2856: idle hides the hint bar until the tool is re-armed; the
        // console carries the line now.
        notify('warning', pushPullGestureFailureReason(err))
      } finally {
        // WO UI-14A-R2: released on EVERY exit (including a throwing
        // editFeature) -- a wedged lock would make push/pull permanently inert.
        // WO UI-14A-R3: the R2 comment that used to sit here claimed "past this
        // point pushPullMode is 'none' on every path, so the gizmo unmounts and
        // no onChange/onCommit source survives to race the void-called
        // fullResync above." THAT WAS FALSE, and it is the whole R2 blocker:
        // setPushPullMode only SCHEDULES the idle render. The gizmo, its
        // listeners, and their already-queued callbacks all survive this line.
        // Retiring the token here -- in the same synchronous step, ahead of
        // every one of those callbacks -- is what actually ends the gesture.
        pushPullActiveGestureRef.current = null
        pushPullEndingRef.current = false
      }
    },
    [pushPullMode, dag, history, fullResync, beginPushPullGestureEnd, restorePushPullBase, restorePushPullRefusal, transactExistingPushPull, notify],
  )

  useEffect(() => {
    if (pushPullMode.kind === 'none') return
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented && !isTextEntry(event.target)) void handlePushPullCancel()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [pushPullMode, handlePushPullCancel])

  // WO UI-56-R2 / MODEL-WORKSPACE-STL-EXPORT: the ONE factored effective
  // export-visibility resolver shared by STEP and STL. Effective export
  // visibility has two independent sources. The persisted node flag captures
  // user intent even before the first resync, while visibleRef also hides
  // retained superseded ancestors whose handles stay cached for fast undo.
  // Both gates are required: neither source alone describes every body that is
  // currently visible. Read live at click time (visibleRef is a ref) so a
  // toggle that lands between renders is honored.
  const effectiveExportIds = useCallback((): string[] => {
    const visibleIds = bodyFeatureIds(dag).filter((id) => dag.getNode(id)?.hidden !== true)
    return visibleIds.filter((id) => visibleRef.current.get(id) !== false)
  }, [dag])

  // MODEL-WORKSPACE-STL-EXPORT: the ONE factored feature-id -> BodyHandle
  // resolver shared by STEP and STL. Missing handles fail LOUD with the
  // missing feature ids (ADR-0003) -- never silently export a subset. An empty
  // input (all-hidden/no-body reaching here with the button enabled) also
  // refuses by name.
  const resolveExportBodyHandles = useCallback((featureIds: string[]): BodyHandle[] => {
    if (featureIds.length === 0) throw new Error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageNoBodyToExport'))
    const handles: BodyHandle[] = []
    const missing: string[] = []
    for (const id of featureIds) {
      const bodyHandle = bodyHandlesRef.current.get(id)
      if (bodyHandle === undefined) missing.push(id)
      else handles.push(bodyHandle)
    }
    if (missing.length > 0) {
      throw new Error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageMissingBodyHandleSForExport', { value1: String(missing.join(', ')) }))
    }
    return handles
  }, [])

  const exportStep = useCallback(
    async (featureIds: string[]): Promise<ArrayBuffer> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageKernelNotReady'))
      const handles = resolveExportBodyHandles(featureIds)
      return client.exportStep(handles)
    },
    [resolveExportBodyHandles],
  )

  // MODEL-WORKSPACE-STL-EXPORT: re-tessellate each effectively-visible body's
  // live BodyHandle through the geometry client at DISPLAY_TESS_QUALITY (fresh
  // buffers, never the live GeometryCache's retained arrays), then compose one
  // deterministic binary STL. Workbench body coordinates are already
  // kernel/model coordinates -- no camera/scene/CAM transform, no scaling, no
  // axis/winding/normal flip (the writer derives facet normals from winding).
  // WO-3351: `quality` picks the export tessellation; Standard (the default)
  // is DISPLAY_TESS_QUALITY, the same call and the same file as before.
  const tessellateForExport = useCallback(
    async (featureIds: string[], quality: MeshExportQuality): Promise<StlBodyInput[]> => {
      const client = clientRef.current
      if (client === null) throw new Error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageKernelNotReady'))
      const handles = resolveExportBodyHandles(featureIds)
      return tessellateBodiesForExport(client, featureIds.map((featureId, i) => ({ featureId, handle: handles[i] })), quality)
    },
    [resolveExportBodyHandles],
  )

  const exportStl = useCallback(
    async (featureIds: string[], quality: MeshExportQuality = 'standard'): Promise<ArrayBuffer> => {
      const presentation = stlBodyRef.current
      if (featureIds.length === 1 && featureIds[0] === stlModelBodyId(presentation?.model.geoId ?? '')) {
        if (presentation === null) throw new Error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageMissingMeshForExport', { value1: String(featureIds[0]) }))
        // An imported mesh is already triangles: every quality writes it as is.
        return exportBinaryStl(presentation.model.mesh).bytes
      }
      return composeWorkbenchStl(await tessellateForExport(featureIds, quality)).bytes
    },
    [tessellateForExport],
  )

  const export3mf = useCallback(
    async (featureIds: string[], quality: MeshExportQuality = 'standard'): Promise<ArrayBuffer> => {
      const inputs = await tessellateForExport(featureIds, quality)
      // Bodies already use model-space millimeters; the shared merge rebases
      // indices without changing coordinates, winding, or the source buffers.
      return write3mf(mergeTessellatedBodies(inputs)).bytes
    },
    [tessellateForExport],
  )

  const exportMeshSize = useCallback(
    async (featureIds: string[], quality: MeshExportQuality): Promise<{ triangleCount: number; stlBytes: number }> => {
      const presentation = stlBodyRef.current
      if (featureIds.length === 1 && featureIds[0] === stlModelBodyId(presentation?.model.geoId ?? '') && presentation !== null) {
        const triangleCount = Math.floor(presentation.model.mesh.indices.length / 3)
        return { triangleCount, stlBytes: 84 + 50 * triangleCount }
      }
      return exportSizeOf(await tessellateForExport(featureIds, quality))
    },
    [tessellateForExport],
  )

  const getExportBodiesRef = useRef<NonNullable<SolidsWorkbenchHooks['getExportBodies']>>(() => [])
  getExportBodiesRef.current = () => [
    ...bodies.map((body) => ({ id: body.bodyId, name: body.name, mesh: false,
      visible: dag.getNode(body.bodyId)?.hidden !== true && visibleRef.current.get(body.bodyId) !== false })),
    ...(stlBody === null || stlInModel ? [] : [{ id: stlBody.bodyId, name: stlBody.name, mesh: true, visible: stlBodyVisible }]),
  ]

  const handleExportStepClick = useCallback(async (): Promise<void> => {
    setExportError(null)
    try {
      const bytes = await exportStep(effectiveExportIds())
      await saveFile(modelExportFilename(useCamStore.getState().project.name, 'step'), new Blob([bytes], { type: 'application/step' }), 'application/step')
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err))
    }
  }, [exportStep, effectiveExportIds])

  const handleExportStlClick = useCallback(async (): Promise<void> => {
    setExportError(null)
    try {
      const bytes = await exportStl(effectiveExportIds())
      await saveFile(modelExportFilename(useCamStore.getState().project.name, 'stl'), new Blob([bytes], { type: 'model/stl' }), 'model/stl')
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err))
    }
  }, [exportStl, effectiveExportIds])

  /**
   * WO UI-24 (EXPORT half, Operator Q-17): a self-contained JSON snapshot of the live scene -- the
   * exact live objects (dag.serialize(), the live runtime's camera, the live displayMode/
   * hiddenGenesisIds state), not a re-derivation of them. Fail-loud manifest (WORKER-CHARTER item
   * 2): every piece of live UI state this snapshot format has NO field for is named in `skipped`
   * rather than dropped silently -- an in-progress (unfinished) sketch session lives in a separate
   * ephemeral store (sketchSessionStore) until Finish commits it to the dag, and an open dialog's
   * draft field values live in component state (`dialog`) -- neither is reachable from `dag`.
   */
  const buildDebugSceneExport = useCallback((): DebugSceneExport => {
    const runtime = runtimeRef.current
    if (runtime === null) throw new Error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageSceneRuntimeNotReady'))
    const skipped: string[] = []
    if (sketchMode.kind !== 'none') {
      skipped.push('active in-progress sketch session (not yet committed to the feature tree by Finish)')
    }
    if (dialog.kind !== 'none') {
      skipped.push(workbenchText('SolidsWorkbenchPage.openDialogSUnsavedDraftFieldValues', { kind: String(dialog.kind) }))
    }
    // WO UI-24-R1 (audit finding 2): a THIRD uncapturable live state -- an in-flight push/pull
    // gesture changes what the user sees (the gizmo's own preview body swap, see
    // pushPullPreviewHandleRef/pushPullPreviewStateRef's own header docs) without ever touching
    // `dag` until commit. Armed-but-not-yet-touching is a lighter case (hover/prompt only, no
    // preview body swap yet) but still an uncaptured pick-mode state, so it is named separately.
    if (pushPullMode.kind === 'mounted') {
      skipped.push('active push/pull gesture (uncommitted preview body + in-flight/pending delta not yet applied to the feature tree)')
    } else if (pushPullMode.kind === 'arm') {
      skipped.push('armed push/pull pick mode (hover/prompt highlight, no committed delta yet)')
    }
    // The other two of the three armed pick paths (see WO UI-15's own "three armed pick paths"
    // convention, pickHighlightSelectionRef) -- dress-up (fillet/chamfer/shell/draft/hole) and
    // sketch-on-face both drive the SAME kind of live hover/selection highlight sketchMode's own
    // check above does not cover once sketchMode itself is 'none'.
    if (dressUpPickMode.kind !== 'none') {
      skipped.push(workbenchText('SolidsWorkbenchPage.armedDressUpPickModeSHoverSelectionHighlight', { value1: String(dressUpPickMode.kind === 'arm' ? dressUpPickMode.feature : dressUpPickMode.feature + ' (picked, not yet applied)') }))
    }
    // WO UI-58: the FOURTH armed pick path (resize-hole) -- same "live hover/selection highlight,
    // no dag effect until Apply" shape as dress-up above, plus (while armed with a selected hole)
    // the anchored value entry's own uncommitted draft diameter text, folded into this one entry
    // rather than a second (resizeHoleRecognizing's busy state is likewise folded in here, not a
    // separate STATE_CENSUS 'skip-when-live' entry of its own).
    if (resizeHolePickMode.kind !== 'none') {
      skipped.push(
        resizeHolePickMode.kind === 'armed'
          ? workbenchText('SolidsWorkbenchPage.armedResizeHolePickModeHoleSelectedAnchoredValue', { featureKey: String(resizeHolePickMode.featureKey) })
          : workbenchText('SolidsWorkbenchPage.armedResizeHolePickModeHoverHighlightOnlyNo', { value1: String(resizeHoleRecognizing ? ', recognizing features' : '') }),
      )
    }
    // WO UI-24-R2 (census-derived, debugSceneCensus.ts's own selectedId/hoveredTreeId entries,
    // scoped to match glyphNodeId's OWN precedence a few hundred lines up): selecting/hovering an
    // ORDINARY feature changes only tree-row CSS + a side-panel affordance button -- cosmetic, no
    // 3D-scene effect (buildGenesisGlyph "returns null for every non-genesis id"), trivially
    // reproduced by clicking the row again after a reload, so it does not interrupt this format's
    // "empty is the normal case" invariant. Selecting/hovering a GENESIS row is different: it drives
    // a real object added to the live three.js scene (the emphasis glyph), which is genuinely
    // uncaptured live-only visual state.
    if (glyphNodeId !== null && isGenesisNodeId(glyphNodeId)) {
      skipped.push(workbenchText('SolidsWorkbenchPage.genesisEmphasisGlyphActiveVia', { glyphNodeId: String(glyphNodeId), value2: String(hoveredTreeId === glyphNodeId ? 'row hover' : 'tree selection') }))
    }
    // WO UI-24-R2 (census-derived, activeUi4Tool/measure/appearance entries -- audit R1 finding 3's
    // own "measure/appearance hover+selection state" gap): repaintUi4Overlays reads activeUi4Tool,
    // measure.state, and appearance.state DIRECTLY to paint body-highlight tints and face/edge
    // overlays whenever no pick-mode is armed -- none of it is dag-derived or has a field here.
    if (activeUi4Tool !== 'none') {
      skipped.push(workbenchText('SolidsWorkbenchPage.ui4ToolArmedToolbarPressedStateCanvasPick', { activeUi4Tool: String(activeUi4Tool) }))
    }
    if (selectedBodyRowId !== null) {
      skipped.push(workbenchText('SolidsWorkbenchPage.selectedBodyRowPresentationActiveWholeBodyTintTopology', { selectedBodyRowId: String(selectedBodyRowId) }))
    }
    const measureIsLive =
      measure.state.mode !== 'single' ||
      measure.state.busy ||
      measure.state.outcomes.length > 0 ||
      measure.state.armedCount > 0 ||
      measure.state.hoveredBodyId !== null ||
      measure.state.selectedBodyIds.size > 0 ||
      measure.state.hoveredVertex !== null ||
      measure.state.selectedVertex !== null
    if (measureIsLive) {
      skipped.push('live measure-tool session state (mode/selection/hover/outcomes)')
    }
    const appearanceIsLive = appearance.state.filterMode !== 'face' || appearance.state.hoveredBodyId !== null || appearance.state.target !== null
    if (appearanceIsLive) {
      skipped.push('live appearance-tool pick target/hover (distinct from the persisted color overrides named separately below)')
    }
    // WO UI-24-R2 (census-derived): the Inspect panel's mass-properties/measure-filter controls are
    // ALWAYS docked (WO UI-13B: "never toggled in/out of the DOM"), so their state is visible
    // regardless of activeUi4Tool -- checked against each hook's own fresh-session default.
    // `massProps` is deliberately EXCLUDED: it is a pure kernel-computed function of (massBodyId,
    // materialId, customDensity) that auto-recomputes for the first live body the instant one exists
    // (see the effect a few hundred lines up) -- not itself a distinguishing user action. A reload
    // reproduces the identical result automatically once its OWN inputs (already checked here, or
    // dag-derived) match, so naming it separately would report EVERY nontrivial scene as non-clean.
    const massPanelIsLive = measureFilterMode !== 'face' || massBodySelectId !== null || materialId !== BUILTIN_MATERIALS[0].id || customDensity !== 2.7 || massBusy
    if (massPanelIsLive) {
      skipped.push('Inspect panel state (mass-properties body selection/material/density, or measure filter mode) not at its fresh-session default')
    }
    // WO UI-24-R1 (audit finding 2 suggestedFix): appearance/visibility/section are real live visual
    // state with NO field in this format and no wiring into `dag` (AppearanceStore's own
    // APPEARANCE_PARAMETERS_KEY doc comment: intended to ride the document's `parameters` bag, but
    // nothing currently reads/writes it there either) -- checked structurally (never just "assume
    // active"), so a clean scene still reports skipped:[] (see the round-trip test's own assertion).
    const appearanceSnapshot = appearanceStoreRef.current.snapshot()
    if (appearanceSnapshot.faceColors.size > 0 || appearanceSnapshot.bodyColors.size > 0) {
      skipped.push(workbenchText('SolidsWorkbenchPage.faceBodyAppearanceColorOverrideS', { size: String(appearanceSnapshot.faceColors.size), size2: String(appearanceSnapshot.bodyColors.size) }))
    }
    const visibilitySnapshot = visibilityStoreRef.current.snapshot()
    if (visibilitySnapshot.hiddenBodyIds.size > 0 || visibilitySnapshot.hiddenFaceIds.size > 0 || visibilitySnapshot.isolate !== null) {
      skipped.push(
        workbenchText('SolidsWorkbenchPage.visibilityOverridesHiddenBodHiddenFaceS', { size: String(visibilitySnapshot.hiddenBodyIds.size), value2: String(visibilitySnapshot.hiddenBodyIds.size === 1 ? 'y' : 'ies'), size3: String(visibilitySnapshot.hiddenFaceIds.size), value4: String(visibilitySnapshot.isolate !== null ? ', isolate active' : '') }),
      )
    }
    // WO UI-56: the eye-icon toggle's hidden state is no longer session-only
    // -- it is the node's own PERSISTED `hidden` flag (WO UI-53 machinery,
    // reused kind-agnostically), which dag.serialize() below already
    // captures byte-for-byte. `visibleRef` (this page's mesh-visibility
    // cache) is re-derived FROM node.hidden on every fullResync pass, so it
    // never carries information dag cannot reconstruct for a live body
    // anymore -- the entry this comment used to sit above (`hiddenByEyeIcon`)
    // is deleted rather than left as a check that can never fire (WORKER
    // CHARTER item 1: a probe that cannot fail is not a gate).
    if (section.state.enabled) {
      skipped.push(workbenchText('SolidsWorkbenchPage.activeSectionClipPlaneViewAxisPos', { axis: String(section.state.axis), pos: String(section.state.pos) }))
    }
    const cam = runtime.getDebugCameraState()
    return {
      schemaVersion: DEBUG_SCENE_SCHEMA_VERSION,
      appVersion: APP_VERSION,
      gitCommit: GIT_COMMIT,
      gitBranch: GIT_BRANCH,
      buildDate: BUILD_DATE,
      exportedAt: new Date().toISOString(),
      dag: dag.serialize(),
      featureOrder: dag.featureOrder(),
      rollbackMarker: dag.getRollbackMarker(),
      camera: cam,
      displayMode,
      hiddenGenesisIds: [...hiddenGenesisIds],
      skipped,
    }
  }, [
    dag,
    sketchMode,
    dialog,
    displayMode,
    hiddenGenesisIds,
    pushPullMode,
    dressUpPickMode,
    resizeHolePickMode,
    resizeHoleRecognizing,
    section.state.enabled,
    section.state.axis,
    section.state.pos,
    glyphNodeId,
    hoveredTreeId,
    activeUi4Tool,
    selectedBodyRowId,
    measure.state,
    appearance.state,
    measureFilterMode,
    massBodySelectId,
    materialId,
    customDensity,
    massBusy,
  ])

  const handleDebugExportClick = useCallback((): void => {
    setDebugExportError(null)
    try {
      const snapshot = buildDebugSceneExport()
      void saveFile(`debug-scene-${snapshot.exportedAt.replace(/[:.]/g, '-')}.json`, new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }), 'application/json')
    } catch (err) {
      setDebugExportError(err instanceof Error ? err.message : String(err))
    }
  }, [buildDebugSceneExport])

  // WO UI-24: buildDebugSceneExport's identity changes every render (sketchMode/dialog/displayMode/
  // hiddenGenesisIds all do) -- the window.__solidsWorkbenchHooks object below is assigned ONCE,
  // inside the mount-only effect, so a captured function reference there would go stale forever
  // (same defect class addConsoleEventRef's own doc comment describes). Mirrors that exact fix:
  // a ref kept in lockstep by its own effect, read through indirection by the mount effect's hook.
  const buildDebugSceneExportRef = useRef(buildDebugSceneExport)
  useEffect(() => {
    buildDebugSceneExportRef.current = buildDebugSceneExport
  }, [buildDebugSceneExport])

  /**
   * WO INT-14: assemble the archive input for a Save. Every field's live source
   * is named here, because "it round-trips" is only true if each one actually
   * came from somewhere (INT-14 preflight amendment 2):
   *
   *  - `dag`          -- dagRef, THE document. Also carries the parameters
   *                      table: parameter entries are ordinary FeatureDag nodes
   *                      (params/types.ts:12-13 -- the AST is plain JSON living
   *                      in a node payload precisely so it round-trips through
   *                      dag.serialize/restore with no persistence code of its
   *                      own), which is why the archive's separate `parameters`
   *                      field is deliberately NOT populated from paramTable.
   *                      Doing so would write the table twice and invite the two
   *                      copies to disagree. src/tests/doc/params/persistence
   *                      .test.ts is the standing proof that the generic dag
   *                      path round-trips them.
   *  - `elementMapDeltas` -- map.deltaHistory(): the document's REAL lineage
   *                      history -- whatever this map was loaded with, plus every
   *                      delta the ops emitted since. WO INT-14-R1 (BLOCKER 1):
   *                      this was `[]`, justified on the claim that the loader
   *                      "does not need one" because dag.regenerate(map) resolves
   *                      refs anyway. It does not: regenerate RESOLVES refs
   *                      THROUGH the map, it does not rebuild the map, and the
   *                      map's lineage edges come only from deltas. Saving []
   *                      therefore destroyed the history that lets a stored
   *                      reference to a historical id find its survivor, so a
   *                      load/save/load reopened healthy features degraded. See
   *                      documentHolder.ts's "Lineage history" block.
   *  - `rollback`     -- dag.featureOrder() + dag.getRollbackMarker(), read
   *                      through the exact accessor pair buildDebugSceneExport
   *                      above already uses. Required explicitly because the
   *                      timeline order lives OUTSIDE dag.serialize() by design
   *                      (format.ts:35-49: deriving it here would break the
   *                      archive's insertion-order independence).
   *  - `folders`      -- foldersRef.serialize(). Its own top-level field for the
   *                      same reason (format.ts:50-57).
   *  - `bodyCaches`   -- omitted. Bodies are DERIVED: the loader regenerates
   *                      them from the dag through the kernel on mount, the same
   *                      way the standalone debug-scene branch already rebuilds
   *                      a restored scene's bodies. Embedding brep bytes would
   *                      make the file bigger AND give it a second, staleable
   *                      copy of something the dag already determines.
   *  - `sketches` / `camBindings` / `thumbnailPng` -- omitted. Sketches live in
   *                      their nodes' payloads (already in `dag`); the other two
   *                      have no live source in this page to draw from, and
   *                      inventing one is out of this WO's scope.
   *
   * Returns null for a document holding nothing but its genesis fixtures, so
   * merely visiting the Model workspace never starts writing a `document` field
   * into an otherwise 2D-only .camproject (see isEmptyDocument).
   */
  const buildDocumentSaveInput = useCallback((): DocumentSaveInput | null => {
    if (isEmptyDocument(dag)) return null
    return {
      dag,
      elementMapDeltas: map.deltaHistory(),
      rollback: { featureOrder: dag.featureOrder(), marker: dag.getRollbackMarker() },
      folders: folders.serialize(),
    }
  }, [dag, folders, map])

  // Same ref-indirection contract buildDebugSceneExportRef above documents: the
  // holder registration below is a MOUNT-ONLY effect, so it must never capture a
  // callback identity directly or it would go stale forever.
  const buildDocumentSaveInputRef = useRef(buildDocumentSaveInput)
  useEffect(() => {
    buildDocumentSaveInputRef.current = buildDocumentSaveInput
  }, [buildDocumentSaveInput])

  // MODEL-TRANSITION-RELIABILITY: commit is the first safe consumption point.
  // Exact acknowledgement means a late/stale mount cannot delete a newer seed.
  useEffect(() => {
    const lease = documentSeedLeaseRef.current
    if (lease !== null && lease !== undefined) {
      acknowledgePendingDocumentSeed(lease, modelItemId)
    }
  }, [modelItemId])

  // WO INT-14: publish the live document to the holder for the lifetime of this
  // mount. Registered in its own mount-only effect (not folded into the big
  // scene-runtime effect below) because it must not depend on a canvas or a
  // kernel client: a save has to reach the feature tree whether or not the
  // viewport ever came up. registerLiveDocument's returned cleanup is
  // identity-guarded, so a load's remount -- which can mount the replacement
  // before unmounting this tree -- cannot leave the holder holding nothing.
  //
  // EDIT-MODEL-REGRESSION fix: `embedded` (this page's own App-host flag,
  // already destructured above) is threaded through as the stash-on-unmount
  // eligibility signal for the LEGACY id -- see registerLiveDocument's own
  // doc comment for why the legacy id needs a real signal here now that
  // GEO-UNIFY-S1b's model switcher can unmount it mid-session.
  useEffect(
    () => registerLiveDocument(() => buildDocumentSaveInputRef.current(), modelItemId, embedded),
    [modelItemId, embedded],
  )
  // WO-2978: the live ModelSession, reachable by model item id for this mount's
  // lifetime. Identity-guarded cleanup, same reasoning as the collector above.
  useEffect(() => registerModelSession(session), [session])
  // WO-3202: lend the session this mount's committed body handles and kernel,
  // so Resize Hole and a Setup Bore pick read ONE recognition result per body
  // revision (partFeatureBinding.ts). Declared after the collector above, so
  // its cleanup runs after the collector's -- the unmount stash still sees the
  // live bodies when it decides which results to carry into the archive.
  useEffect(() => {
    session.setLiveBodySource({
      handleOf: (bodyId) => bodyHandlesRef.current.get(bodyId),
      kernel: () => clientRef.current,
    })
    return () => session.setLiveBodySource(null)
  }, [session])
  // WO-3013: model.summary reports each body's volume as the Bodies list shows it.
  useEffect(() => {
    setBodyFacts(session, () => Object.fromEntries(bodies.flatMap((b) => (b.volume === undefined ? [] : [[b.bodyId, { volume: b.volume }]]))))
    return () => setBodyFacts(session, null)
  }, [session, bodies])

  // WO INT-14 (AC7): autosave. The controller and its OPFS storage are the
  // shipped DOC-3 pair (autosave.ts:22 / opfs-storage.ts:7) -- nothing here is a
  // second autosave engine. Keyed by the owning project's id, since the document
  // rides inside the .camproject and has no id of its own; startDocumentAutosave
  // is idempotent per id, so this never churns the controller on re-render, and
  // the controller itself lives in the holder module so a pending debounce still
  // flushes after this page unmounts.
  const autosaveProjectId = useCamStore((s) => s.project.id)
  useEffect(() => {
    startDocumentAutosave({
      documentId: documentIdForProject(autosaveProjectId, modelItemId),
      onFlushed: (revision) => {
        const state = useCamStore.getState()
        if (state.project.id === autosaveProjectId) {
          state.recordModelItemDocumentCheckpoint(modelItemId, revision)
        }
      },
    }, modelItemId)
  }, [autosaveProjectId, modelItemId])

  // The dag-mutation signal. `dagVersion` is this page's single re-render bump
  // for every document mutation (dialog Apply, undo/redo, sketch finish), so
  // marking dirty off it catches them all -- and keeps catching any added later,
  // which enumerating today's individual mutation sites would not. Generation 0
  // is the initial mount, not an edit: dirtying there would autosave a document
  // the user has not touched.
  useEffect(() => {
    if (dagVersion === 0) return
    useCamStore.getState().markModelItemDocumentDirty(modelItemId)
  }, [dagVersion, modelItemId])

  useEffect(() => {
    const flushBeforePageExit = () => {
      void useCamStore.getState().flushModelItemDocument(modelItemId)
    }
    window.addEventListener('pagehide', flushBeforePageExit)
    return () => window.removeEventListener('pagehide', flushBeforePageExit)
  }, [modelItemId])
  return {
    handlePushPullCommit, effectiveExportIds, resolveExportBodyHandles, exportStep, exportStl, export3mf, exportMeshSize,
    getExportBodiesRef, handleExportStepClick, handleExportStlClick, buildDebugSceneExport,
    handleDebugExportClick, buildDebugSceneExportRef, buildDocumentSaveInput, buildDocumentSaveInputRef,
    autosaveProjectId,
  }
}
