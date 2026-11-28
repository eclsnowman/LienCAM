// WO-3300 (UI M2 W2-7a): selection overlays in the scene.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { useFormStore } from '../../../form/formStore'
import { rendererDpr } from '../../../lib/ui/zoomDpr'
import { captureMaterialBaseline, applyModeledBodyShadingToMaterial, modeledBodyEdgesVisibleForMode } from '../../../lib/viewport/displayModes'
import { resolveModeledBodyEdgeModeStyle } from '../../../lib/viewport/lighting/bodyVisualStyle'
import { setZebra, setMeshCurvature } from '../../../lib/viewport/lighting/zebra'
import { applyFaceHighlights, applyEdgeHighlights, syncBodyEdgeOverlayGeometryForVisibility, setBodyPresentationVisible, restoreSelectedBodyMaterialTint, applySelectedBodyMaterialTint, updateSelectedBodyMaterialTint, applyBodyEdgeOverlayStyle, createCachedBodyInteractionOverlay, syncInteractionResolution, syncInteractionClipping, interactionOverlayVisibleForMode } from '../../../viewport3d'
import { applyFaceAppearance } from '../appearance'
import { bodyFeatureIds } from '../bodyLineage'
import { designPickOf, useDesignPick } from '../../../store/designPick'
import { usePickHiddenEdges } from '../../../store/pickHiddenEdges'
import { deriveHiddenEdgeIds, applyGeometryVisibility } from '../visibility'
import { withOneRender } from '../workbench/withOneRender'
import type { WorkbenchScope6 } from './scope'
import { RESTING_SELECTION, bodyColorToHex } from './workbenchBasics'
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import * as THREE from 'three'
import { datumPickArmed } from './pickPreview'
import { useReliefStore } from '../relief/reliefStore'

export function useUi4Overlays(scope: Pick<WorkbenchScope6, 'activeUi4Tool' | 'appearance' | 'appearanceStoreRef' | 'bodyEdgeUsesFatLines' | 'bodyInteractionPresentationsRef' | 'booleanBodyHoverId' | 'booleanBodyPickRole' | 'booleanBodySelection' | 'bridgeSession' | 'bridgeSessionRef' | 'bumpUi4Repaint' | 'cacheRef' | 'canvasRef' | 'chamferPreviewSourceBodyIdRef' | 'chamferPreviewState' | 'curvature' | 'dag' | 'dagVersion' | 'defeaturePreviewFeedback' | 'dialog' | 'displayMode' | 'disposeBodyInteractionPresentation' | 'draftPreviewSourceBodyIdRef' | 'draftPreviewState' | 'dressUpPickMode' | 'extrudeEndTargetHoverBodyId' | 'extrudeEndTargetPickKind' | 'extrudePreviewSourceIdRef' | 'extrudePreviewState' | 'extrudeTargetHoverId' | 'extrudeTargetPickArmed' | 'filletEditPickPresentationRestoreRef' | 'filletPreviewSourceBodyIdRef' | 'filletPreviewState' | 'holePreviewSourceIdRef' | 'holePreviewState' | 'materialBaselinesRef' | 'measure' | 'meshesRef' | 'nPickArmed' | 'offsetPlaneFacePickArmed' | 'pickHighlightSelectionRef' | 'pickHoverInfo' | 'pristineGeometryRef' | 'profilePickMode' | 'pushPullMode' | 'rebuildBodyEdgeOverlay' | 'resizeHolePickMode' | 'resizeHolePreviewPresentedRef' | 'resizeHolePreviewSourceBodyIdRef' | 'revolvePreviewSourceIdRef' | 'revolvePreviewState' | 'runtimeRef' | 'selectedBodyMaterialStatesRef' | 'selectedBodyRowId' | 'selectedId' | 'shellPreviewPresentedRef' | 'shellPreviewSourceBodyIdRef' | 'shellPreviewState' | 'sketchMode' | 'themeColors' | 'ui4RepaintNowRef' | 'ui4RepaintTick' | 'visibilityStoreRef' | 'visibleRef' | 'zebra'>) {
  const {
    activeUi4Tool, appearance, appearanceStoreRef, bodyEdgeUsesFatLines, bodyInteractionPresentationsRef,
    booleanBodyHoverId, booleanBodyPickRole, booleanBodySelection, bridgeSession, bridgeSessionRef,
    bumpUi4Repaint, cacheRef, canvasRef, chamferPreviewSourceBodyIdRef, chamferPreviewState, curvature, dag,
    dagVersion, defeaturePreviewFeedback, dialog, displayMode, disposeBodyInteractionPresentation,
    draftPreviewSourceBodyIdRef, draftPreviewState, dressUpPickMode, extrudeEndTargetHoverBodyId,
    extrudeEndTargetPickKind, extrudePreviewSourceIdRef, extrudePreviewState, extrudeTargetHoverId,
    extrudeTargetPickArmed, filletEditPickPresentationRestoreRef, filletPreviewSourceBodyIdRef,
    filletPreviewState, holePreviewSourceIdRef, holePreviewState, materialBaselinesRef, measure, meshesRef,
    nPickArmed, offsetPlaneFacePickArmed, pickHighlightSelectionRef, pickHoverInfo, pristineGeometryRef,
    profilePickMode, pushPullMode, rebuildBodyEdgeOverlay, resizeHolePickMode, resizeHolePreviewPresentedRef,
    resizeHolePreviewSourceBodyIdRef, revolvePreviewSourceIdRef, revolvePreviewState, runtimeRef,
    selectedBodyMaterialStatesRef, selectedBodyRowId, selectedId, shellPreviewPresentedRef,
    shellPreviewSourceBodyIdRef, shellPreviewState, sketchMode, themeColors, ui4RepaintNowRef, ui4RepaintTick,
    visibilityStoreRef, visibleRef, zebra
  } = scope
  /** WO UI-13B: repaints hover/selected/appearance/hide-face/isolate overlays
   *  onto the REAL rendered CachedBody for every live body -- mirrors
   *  UI4Demo's own repaint() exactly, generalized from one body to N (loop),
   *  and combining this page's PRE-EXISTING visibleRef (boolean/dress-up
   *  owner-hiding) with the NEW VisibilityStore via logical AND so a body
   *  hidden by either mechanism stays hidden. */
  const repaintUi4Overlays = useCallback((): void => {
    const bridge = bridgeSessionRef.current
    if (bridge === null) return
    const appearanceStore = appearanceStoreRef.current
    const visibilityStore = visibilityStoreRef.current
    // P10-13: with the pick-hidden-edges filter on, a lit edge draws over the faces that hide it
    const edgesOnTop = usePickHiddenEdges.getState().on
    // WO UI-15: the three armed pick paths (push-pull/dress-up/sketch-on-face, see
    // pickHighlightSelectionRef's own doc comment above) and the UI-4 measure/appearance tools are
    // mutually exclusive AT THE POINTER (the onClick/onPointerMove gates further down never route a
    // move/click to both in the same event) -- but `activeUi4Tool`/`measure.state`/`appearance.state`
    // are NOT reset when a pick mode arms (the toolbar toggles are independent React state), so
    // measure/appearance's own hoveredBodyId can sit STALE from before push-pull/dress-up/sketch-pick
    // armed. Picking the FACE/EDGE highlight source per repaint (rather than running two independent
    // applyFaceHighlights/applyEdgeHighlights passes) prevents that stale side from stomping the live
    // one; gating the body-tint block below on `!pickModeArmed` closes the same gap for
    // applyBodyHighlight, which reads `activeUi4Tool`/measure/appearance state directly and would
    // otherwise repaint a stale measure/appearance body-hover tint OVER a live pick-mode hover on the
    // same body -- both are exactly the "no double-painting" charter item 10 gate-premise, and the
    // acceptance criterion this satisfies verbatim: arming push-pull must not fire measure hover.
    // WO UI-58 (preflight P9): resize-hole term added -- without it the
    // hover/selected whole-hole highlight this WO paints via
    // pickHighlightSelectionRef is overpainted every repaint by the STALE
    // measure/appearance source (this callback's own comment above, applied
    // to the fourth armed mode).
    const pickModeArmed =
      pushPullMode.kind === 'arm' ||
      dressUpPickMode.kind !== 'none' ||
      sketchMode.kind === 'pick-base-plane' ||
      sketchMode.kind === 'pick-face' ||
      offsetPlaneFacePickArmed ||
      resizeHolePickMode.kind !== 'none' ||
      booleanBodyPickRole !== null ||
      extrudeTargetPickArmed ||
      extrudeEndTargetPickKind !== null ||
      profilePickMode !== null ||
      nPickArmed ||
      // Pick preview: the Point, Axis and Plane palettes hover through the same pick highlight.
      datumPickArmed(dialog) ||
      // ...and so does relief mode's face pick (the store is read live, like the dialog state).
      useReliefStore.getState().active ||
      (dialog.kind === 'hole' && dialog.mode === 'create' && dialog.snapCandidates.length > 0) ||
      // DEFEATURE-CLICK-PICK (Q-68): the defeature dialog owns the viewport
      // highlight (selected face-set tint + hover) the whole time it is open.
      dialog.kind === 'defeature'
    const highlightSelection = pickModeArmed ? pickHighlightSelectionRef.current : bridge.selection
    const bodyIds = bodyFeatureIds(dag)
    const theme = themeColors
    for (const featureId of bodyIds) {
      const cached = cacheRef.current.get(featureId)
      if (cached === undefined) continue
      // Resting vertex colors never carry interaction state. Hover/selection
      // now live in independent shared overlay objects, so a face hover can
      // outline its boundary without changing the face's custom fill and an
      // edge pick can be wider without recoloring the resting topology.
      applyFaceHighlights(cached, RESTING_SELECTION, theme.body)
      applyEdgeHighlights(cached, RESTING_SELECTION, theme.edge)
      applyFaceAppearance(cached, featureId, RESTING_SELECTION, appearanceStore, theme.body.base)
      let bodyInteraction: 'hovered' | 'selected' | null = null
      const promoteBodyInteraction = (next: 'hovered' | 'selected'): void => {
        if (bodyInteraction !== 'selected' || next === 'selected') bodyInteraction = next
      }
      if (pickModeArmed) {
        // no UI-4 body selection while a subshape pick mode owns the viewport.
      } else if (selectedBodyRowId === featureId && activeUi4Tool !== 'appearance') {
        // The Appearance tool shows the real material look: no orange outline on the part
        // that is merely selected. A body the tool itself picked still shows its pick.
        promoteBodyInteraction('selected')
      } else if (activeUi4Tool === 'appearance') {
        if (appearance.state.target?.kind === 'body' && appearance.state.target.bodyId === featureId) promoteBodyInteraction('selected')
        else if (appearance.state.hoveredBodyId === featureId) promoteBodyInteraction('hovered')
      } else if (activeUi4Tool === 'measure') {
        if (measure.state.selectedBodyIds.has(featureId)) promoteBodyInteraction('selected')
        else if (measure.state.hoveredBodyId === featureId) promoteBodyInteraction('hovered')
      }
      if (dialog.kind === 'boolean') {
        if (booleanBodySelection?.targetFeatureId === featureId) {
          promoteBodyInteraction('selected')
        } else if (booleanBodySelection?.toolFeatureId === featureId) {
          promoteBodyInteraction('selected')
        } else if (booleanBodyHoverId === featureId) {
          promoteBodyInteraction('hovered')
        }
      }
      // MW-PICKS-1: the same hover-only highlight (no persistent "selected"
      // tint -- the dialog's own target button subtitle is the persistent
      // reflection of the chosen value once picked).
      if (dialog.kind === 'extrude' && extrudeTargetPickArmed && extrudeTargetHoverId === featureId) {
        promoteBodyInteraction('hovered')
      }
      if (dialog.kind === 'extrude' && extrudeEndTargetPickKind !== null && extrudeEndTargetHoverBodyId === featureId) {
        promoteBodyInteraction('hovered')
      }
      const hiddenFaces = new Set(cached.faceIds.filter((fid) => !visibilityStore.isFaceVisible(featureId, fid)))
      const hiddenEdges = deriveHiddenEdgeIds(cached.edgeIds, (fid) => hiddenFaces.has(fid))
      const pristine = pristineGeometryRef.current.get(featureId)
      if (pristine !== undefined) applyGeometryVisibility(cached, pristine, { hiddenFaceIds: hiddenFaces, hiddenEdgeIds: hiddenEdges })
      const pair = meshesRef.current.get(featureId)
      if (pair !== undefined) {
        // WO SEL3D-FEEDBACK: push this repaint's applyEdgeHighlights write
        // (base/hovered/selected, above) from cachedBody.edgeGeometry onto
        // the ACTUALLY-RENDERED fat-line overlay geometry -- see
        // The shared helper copies geometry visibility into the fat overlay's
        // separate LineSegmentsGeometry. Rest color is now one uniform
        // material in both hosts; interactions use independent overlays.
        const edgeVisibilityKey = hiddenEdges.size === 0
          ? ''
          : [...hiddenEdges].sort().join('\u0000')
        syncBodyEdgeOverlayGeometryForVisibility(
          pair.edgeLines,
          cached.edgeGeometry,
          edgeVisibilityKey,
        )
        const hiddenBehindDefeaturePreview =
          dialog.kind === 'defeature'
          && defeaturePreviewFeedback.kind === 'ready'
          && dialog.recognizeBodyId === featureId
        const hiddenBehindFilletPreview =
          filletPreviewState.status === 'ready'
          && filletPreviewSourceBodyIdRef.current === featureId
        const hiddenBehindChamferPreview =
          chamferPreviewState.status === 'ready'
          && chamferPreviewSourceBodyIdRef.current === featureId
        const hiddenBehindShellPreview =
          shellPreviewPresentedRef.current
          && shellPreviewSourceBodyIdRef.current === featureId
        const hiddenBehindResizeHolePreview =
          resizeHolePreviewPresentedRef.current
          && resizeHolePreviewSourceBodyIdRef.current === featureId
        const hiddenBehindDraftPreview =
          draftPreviewState.status === 'ready'
          && draftPreviewSourceBodyIdRef.current === featureId
        // WO-035: the extrude ghost supersedes its presentation source (the
        // target for create add/remove/intersect, the rendered result for
        // edit) exactly like the dress-up previews above.
        const hiddenBehindExtrudePreview =
          extrudePreviewState.status === 'ready'
          && extrudePreviewSourceIdRef.current === featureId
        // WO-039: the revolve ghost supersedes its presentation source (the
        // rendered result for edit; create hides nothing -- newBody).
        const hiddenBehindRevolvePreview =
          revolvePreviewState.status === 'ready'
          && revolvePreviewSourceIdRef.current === featureId
        // WO-042: the hole ghost supersedes its presentation source (the
        // owner for create -- hole mutates it in place -- or the rendered
        // result for edit) exactly like the dress-up previews above.
        const hiddenBehindHolePreview =
          holePreviewState.status === 'ready'
          && holePreviewSourceIdRef.current === featureId
        const filletEditPickPresentation = filletEditPickPresentationRestoreRef.current
        const forcedFilletEditOwner = filletEditPickPresentation?.ownerId === featureId
        const hiddenBehindFilletEditPick =
          filletEditPickPresentation?.presentationSourceId === featureId
          && filletEditPickPresentation.ownerId !== featureId
        const hiddenBehindFormEdit = useFormStore.getState().active && (useFormStore.getState().featureId === featureId || useFormStore.getState().sourceBodyId === featureId)
        const combinedVisible =
          !hiddenBehindFormEdit && (forcedFilletEditOwner || (
            (visibleRef.current.get(featureId) ?? true)
            && visibilityStore.isBodyVisible(featureId)
          ))
          && !hiddenBehindFilletEditPick
          && !hiddenBehindDefeaturePreview
          && !hiddenBehindFilletPreview
          && !hiddenBehindChamferPreview
          && !hiddenBehindShellPreview
          && !hiddenBehindResizeHolePreview
          && !hiddenBehindDraftPreview
          && !hiddenBehindExtrudePreview
          && !hiddenBehindRevolvePreview
          && !hiddenBehindHolePreview
        setBodyPresentationVisible(pair, combinedVisible)
        // WO UI-17 (criterion 7): apply the workbench display mode through the
        // PURE displayModes.ts helpers, relative to a baseline captured ONCE
        // per material before any mode mutation (that module's own invariant;
        // materials are minted pristine in paintCachedBody and reach here
        // before any mode has touched them). UI-84 makes Unshaded reuse the
        // SAME cachedBody.edgeGeometry overlay Translucent displays; the mesh
        // stays scene-visible for picking/bounds but its material emits no fill.
        const material = pair.mesh.material as THREE.MeshStandardMaterial
        let baseline = materialBaselinesRef.current.get(material)
        if (baseline === undefined) {
          baseline = captureMaterialBaseline(material)
          materialBaselinesRef.current.set(material, baseline)
        }
        const selectedMaterialState = selectedBodyMaterialStatesRef.current.get(material)
        if (bodyInteraction !== 'selected' && selectedMaterialState !== undefined) {
          restoreSelectedBodyMaterialTint(material, selectedMaterialState)
          selectedBodyMaterialStatesRef.current.delete(material)
        }
        applyModeledBodyShadingToMaterial(material, baseline, displayMode)
        setZebra(material, zebra)
        setMeshCurvature(pair.mesh, curvature)
        if (bodyInteraction === 'selected') {
          if (selectedMaterialState === undefined) {
            selectedBodyMaterialStatesRef.current.set(
              material,
              applySelectedBodyMaterialTint(material, theme.interaction.selected),
            )
          } else {
            updateSelectedBodyMaterialTint(material, theme.interaction.selected)
          }
        }
        // Appearance edits emit before their persistence callback completes,
        // so prefer the in-memory body color here. Initial/rebuilt overlays
        // above use the durable geometry row, and both paths share the same
        // resolver. Interaction overlays retain their fixed workflow colors.
        const bodyColor = appearanceStore.bodyColor(featureId)
        applyBodyEdgeOverlayStyle(
          pair.edgeLines,
          resolveModeledBodyEdgeModeStyle(
            displayMode,
            bodyColor === undefined ? undefined : bodyColorToHex(bodyColor),
          ),
        )
        pair.edgeLines.visible = combinedVisible && modeledBodyEdgesVisibleForMode(displayMode)
        runtimeRef.current?.setSectionableVisible(pair.mesh, combinedVisible)

        const faceInteractionKey = cached.faceIds
          .map((faceId) => `${faceId}:${highlightSelection.highlightFor(faceId)}`)
          .filter((entry) => !entry.endsWith(':none'))
          .join('|')
        const edgeInteractionKey = cached.edgeIds
          .map((edgeId) => `${edgeId}:${highlightSelection.highlightFor(edgeId)}`)
          .filter((entry) => !entry.endsWith(':none'))
          .join('|')
        const interactionKey = [
          cached.version,
          bodyInteraction ?? 'none',
          faceInteractionKey,
          edgeInteractionKey,
          theme.interaction.hovered.toString(16),
          theme.interaction.selected.toString(16),
          [...hiddenFaces].sort().join(','),
          [...hiddenEdges].sort().join(','),
          edgesOnTop ? 'edges-on-top' : '',
        ].join('::')
        const priorInteraction = bodyInteractionPresentationsRef.current.get(featureId)
        const hasInteraction = bodyInteraction !== null || faceInteractionKey !== '' || edgeInteractionKey !== ''
        if (!hasInteraction) {
          if (priorInteraction !== undefined) disposeBodyInteractionPresentation(featureId)
        } else {
          const canvas = canvasRef.current
          const dpr = runtimeRef.current?.getPixelRatio?.() ?? rendererDpr()
          const resolution = {
            width: Math.max(1, canvas?.clientWidth ?? 1) * dpr,
            height: Math.max(1, canvas?.clientHeight ?? 1) * dpr,
          }
          let interactionObject = priorInteraction?.object
          if (priorInteraction === undefined || priorInteraction.key !== interactionKey) {
            if (priorInteraction !== undefined) disposeBodyInteractionPresentation(featureId)
            interactionObject = createCachedBodyInteractionOverlay({
              body: cached,
              selection: highlightSelection,
              bodyVariant: bodyInteraction,
              resolution,
              clippingPlanes: material.clippingPlanes,
              colors: theme.interaction,
              hiddenFaceIds: hiddenFaces,
              hiddenEdgeIds: hiddenEdges,
              edgesOnTop,
            }) ?? undefined
            if (interactionObject !== undefined) {
              pair.mesh.add(interactionObject)
              bodyInteractionPresentationsRef.current.set(featureId, {
                key: interactionKey,
                object: interactionObject,
              })
            }
          }
          if (interactionObject !== undefined) {
            syncInteractionResolution(interactionObject, resolution)
            syncInteractionClipping(interactionObject, material.clippingPlanes)
            interactionObject.visible = combinedVisible
            interactionObject.traverse((child) => {
              if (child === interactionObject) return
              const interactionKind = child.userData.interactionKind
              const kind = interactionKind === 'body-silhouette' || interactionKind === 'body-outline'
                ? 'body'
                : interactionKind === 'edge-stroke'
                  ? 'edge'
                  : 'face'
              child.visible = interactionOverlayVisibleForMode(kind, displayMode)
            })
          }
        }
      }
    }
    runtimeRef.current?.requestRender()
  }, [
    dag,
    activeUi4Tool,
    selectedId,
    selectedBodyRowId,
    appearance.state,
    measure.state,
    pushPullMode,
    dressUpPickMode,
    sketchMode,
    resizeHolePickMode,
    booleanBodyPickRole,
    booleanBodySelection,
    booleanBodyHoverId,
    extrudeTargetPickArmed,
    extrudeTargetHoverId,
    extrudeEndTargetPickKind,
    extrudeEndTargetHoverBodyId,
    profilePickMode,
    nPickArmed,
    dialog,
    defeaturePreviewFeedback.kind,
    filletPreviewState.status,
    chamferPreviewState.status,
    shellPreviewState.status,
    resizeHolePickMode.kind === 'armed' ? resizeHolePickMode.preview.status : 'idle',
    draftPreviewState.status,
    extrudePreviewState.status,
    revolvePreviewState.status,
    holePreviewState.status,
    pickHoverInfo,
    displayMode,
    zebra,
    curvature,
    themeColors,
    disposeBodyInteractionPresentation,
  ])

  // P2-31: a paint during a handle drag runs this repaint directly (useBodyPresentation.paintCachedBody)
  useLayoutEffect(() => {
    ui4RepaintNowRef.current = repaintUi4Overlays
    return () => { if (ui4RepaintNowRef.current === repaintUi4Overlays) ui4RepaintNowRef.current = null }
  }, [repaintUi4Overlays, ui4RepaintNowRef])

  useEffect(() => {
    // WO-2124: the per-body loop repaints each body's section/visibility; paint once after it.
    withOneRender(runtimeRef.current, repaintUi4Overlays)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repaintUi4Overlays, ui4RepaintTick, dagVersion])

  // Rebuild only when display semantics cross the native shaded topology <->
  // screen-space wireframe boundary. Color-only theme/mode changes repaint the
  // existing material in place through repaintUi4Overlays above.
  const skipFirstEdgeTechniqueRebuildRef = useRef(true)
  useEffect(() => {
    if (skipFirstEdgeTechniqueRebuildRef.current) {
      skipFirstEdgeTechniqueRebuildRef.current = false
      return
    }
    for (const featureId of bodyFeatureIds(dag)) {
      const cached = cacheRef.current.get(featureId)
      if (cached === undefined) continue
      rebuildBodyEdgeOverlay(featureId, cached)
    }
    runtimeRef.current?.requestRender()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bodyEdgeUsesFatLines])

  useEffect(() => {
    const unsubs = [appearanceStoreRef.current.subscribe(bumpUi4Repaint), visibilityStoreRef.current.subscribe(bumpUi4Repaint)]
    if (bridgeSession !== null) unsubs.push(bridgeSession.selection.subscribe(bumpUi4Repaint))
    // P10-13: turning the pick-hidden-edges filter on or off redraws the lit edges
    unsubs.push(usePickHiddenEdges.subscribe(bumpUi4Repaint))
    return () => unsubs.forEach((u) => u())
  }, [bridgeSession, bumpUi4Repaint])

  // P1-90/P1-87: the Properties card names what the view's own click picked (a face or an edge of a
  // body); it reads the pick here, from the same selection the view paints.
  useEffect(() => {
    if (bridgeSession === null) return
    const publish = (): void => {
      // the drawn bodies only: a replaced body's cache can still hold the same face ids
      const bodies = bodyFeatureIds(dag).filter((id) => meshesRef.current.get(id)?.mesh.visible === true)
      useDesignPick.getState().setPick(designPickOf(bridgeSession.selection.selection, (id) => {
        for (const bodyId of bodies) {
          const cached = cacheRef.current.get(bodyId)
          if (cached === undefined) continue
          if (cached.faceIds.includes(id)) return { kind: 'face', bodyId }
          if (cached.edgeIds.includes(id)) return { kind: 'edge', bodyId }
        }
        return null
      }))
    }
    publish()
    const off = bridgeSession.selection.subscribe(publish)
    return () => { off(); useDesignPick.getState().setPick(null) }
  }, [bridgeSession, dag, dagVersion, cacheRef, meshesRef])

  const selectedFaceIdsForUi4 = bridgeSession !== null ? [...bridgeSession.selection.selection] : []
  const selectedBodyIdsForVisibility = [...measure.state.selectedBodyIds]
  return {
    repaintUi4Overlays, skipFirstEdgeTechniqueRebuildRef, selectedFaceIdsForUi4, selectedBodyIdsForVisibility,
  }
}
