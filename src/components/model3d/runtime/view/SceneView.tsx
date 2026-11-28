import * as THREE from 'three'
import { isClick, isPlainClick, trackClickMove, type ClickGesture } from '../../../../lib/viewport/plainClick'
import { modelPort } from '../../../../ui2/model/modelPort'
import { referenceImageAt } from '../../../../referenceImage/selection'
import { resolveBasePlanePick } from '../../workbench/basePlanePick'
import { resolveReferencePlanePick } from '../../workbench/referencePlanePick'
import { pickProfileRegion } from '../../workbench/profileRegionPicker'
// WO-3300 (UI M2 W2-7a): the scene view: drawing editor, canvas, view cube, display mode, the pick confirm bars and the value entries.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { SketcherOverlays } from '../../../../lib/sketch/sketcher'
import { useCamStore } from '../../../../store'
import { featureLabel } from '../../bodyLineage'
import { HolePointPickerOverlay } from '../../dialogs/HoleDialog'
import { DrawingEditor } from '../../drawing/DrawingEditor'
import { isStlModelBodyId, stlModelBodyId } from '../../workbench/stlModelBody'
import { WorkbenchConfirmBar } from '../../workbench/WorkbenchConfirmBar'
import { WorkbenchDisplayMode } from '../../workbench/WorkbenchDisplayMode'
import { workbenchOverlaysPort } from '../../workbench/workbenchOverlaysPort'
import { WorkbenchViewCube } from '../../workbench/WorkbenchViewCube'
import { dressUpEntityKind } from '../pickModes'
import { datumPickArmed } from '../pickPreview'
import type { WorkbenchScope } from '../scope'
import { profilePickCandidates, pickHoverReadoutText } from '../workbenchDiagnostics'
import { SceneEntries } from './SceneEntries'
import { InViewHandles } from '../../inview/InViewHandles'
import { useEffect, useRef, useSyncExternalStore, type ReactElement } from 'react'
import { BASE_PLANE_XY_NODE_ID } from '../../../../doc'
import { basePlaneFrame } from '../../workbench/basePlanes'
import { planeTargetMessage, subscribePlaneTarget, takePlaneTarget } from '../planeTarget'
import { useViewportProfilePick } from './viewportProfilePick'

export function SceneView({ w }: { w: Pick<WorkbenchScope, 'ambientGenesisGlyphsRef' | 'referencePlaneGlyphsRef' | 'sketchLinesRef' | 'activeUi4Tool' | 'appearance' | 'basePlanePickFaceHover' | 'basePlanePickHintMessage' | 'bodyHandlesRef' | 'booleanBodyHoverId' | 'booleanBodyPickRole' | 'cameraProjection' | 'cancelBasePlanePick' | 'cancelBooleanBodyPick' | 'cancelChamferPreviewSession' | 'cancelExtrudeEndTargetPick' | 'cancelExtrudeTargetPick' | 'cancelFilletPreviewSession' | 'cancelProfilePick' | 'cancelResizeHoleSelection' | 'cancelShellPreviewSession' | 'canvasRef' | 'chamferPreviewState' | 'clientRef' | 'closeStlCreateTool' | 'computeUi4Ray' | 'curvature' | 'dag' | 'defeatureHoverKey' | 'dialog' | 'displayMode' | 'drawingBodies' | 'drawingSourceStatus' | 'dressUpPickMode' | 'explainStlFilletPick' | 'extrudeEndTargetHoverBodyId' | 'extrudeEndTargetPickKind' | 'extrudeTargetHoverId' | 'extrudeTargetPickArmed' | 'filletPreviewState' | 'finishChamferInteraction' | 'finishFilletInteraction' | 'finishProfilePick' | 'finishShellInteraction' | 'form' | 'handleSketchPlanePickClick' | 'handleSketchPlanePickHover' | 'handleBooleanBodyPick' | 'handleBooleanBodyPickHover' | 'handleBooleanStlTargetHover' | 'handleBooleanStlTargetPick' | 'handleCanvasClick' | 'handleChamferDialogPreviewApply' | 'handleChamferDialogPreviewIntent' | 'handleDefeaturePick' | 'handleDefeaturePickHover' | 'handleDialogApplied' | 'handleDressUpPick' | 'handleExtrudeEndTargetPick' | 'handleExtrudeEndTargetPickHover' | 'handleExtrudeTargetPick' | 'handleExtrudeTargetPickHover' | 'handleFilletDialogPreviewApply' | 'handleFilletDialogPreviewIntent' | 'handleNormalToFacePick' | 'handlePickHover' | 'handleIdleDesignHover' | 'handleProfilePickClick' | 'handleProfilePickHover' | 'handlePushPullCancel' | 'handlePushPullCommit' | 'handlePushPullPick' | 'handleResizeHoleCancel' | 'handleResizeHoleDraftChange' | 'handleResizeHoleEntryApply' | 'handleResizeHoleFieldToggle' | 'handleResizeHolePick' | 'handleShellPreviewApply' | 'handleShellPreviewIntent' | 'handleStlBodyClick' | 'handleStlBodyHover' | 'handleStlChamferPreviewIntent' | 'handleStlChamferSizePreviewIntent' | 'handleStlFilletPreviewIntent' | 'handleStlSharpFilletPreviewIntent' | 'handleStlShellPreviewIntent' | 'history' | 'holePointCandidateAt' | 'hoverStlChamferEdgeAt' | 'hoverStlFilletEdgeAt' | 'hoverStlHoleAt' | 'hoveredBasePlaneNodeId' | 'map' | 'measure' | 'meshesRef' | 'modelItemId' | 'nPickArmed' | 'offsetPlaneFacePickArmed' | 'openResizeHoleSupplementList' | 'pickHighlightSelectionRef' | 'pickHoverInfo' | 'pickVertexHover' | 'pickStlBodyAt' | 'pickStlDraftFaceAt' | 'placeStlHoleAt' | 'planePickStatus' | 'profilePickMode' | 'pushPullDraftText' | 'pushPullMode' | 'pushPullRefusal' | 'relief' | 'resizeHoleEligibleCount' | 'resizeHoleFailuresByBody' | 'resizeHolePickMode' | 'resizeHoleRecognizing' | 'runPushPullPreview' | 'runtimeRef' | 'runtimeState' | 'section' | 'setCameraProjectionPref' | 'setCurvatureDisplay' | 'setDialog' | 'setDialogState' | 'setDisplayMode' | 'setDressUpPickMode' | 'setHolePointHover' | 'setNPickArmed' | 'setPickHoverInfo' | 'setPushPullDraftText' | 'setSketchMode' | 'setZebraDisplay' | 'shellPreviewState' | 'sketchMode' | 'startStlChamferAt' | 'startStlDraftAt' | 'startStlFilletAt' | 'startStlShellAt' | 'startStlToolFromPick' | 'stlBody' | 'stlBodyRef' | 'stlShapePreviewState' | 'stlTools' | 'stlToolsApply' | 'suspended' | 'toggleStlChamferEdgeAt' | 'toggleStlFilletEdgeAt' | 'toggleStlShellFaceAt' | 'workbenchText' | 'zebra'> }): ReactElement {
  const {
    activeUi4Tool, appearance, basePlanePickFaceHover, basePlanePickHintMessage, bodyHandlesRef,
    booleanBodyHoverId, booleanBodyPickRole, cameraProjection, cancelBasePlanePick, cancelBooleanBodyPick,
    cancelExtrudeEndTargetPick, cancelExtrudeTargetPick, cancelProfilePick, canvasRef, clientRef,
    computeUi4Ray, curvature, dag, defeatureHoverKey, dialog, displayMode, drawingBodies, drawingSourceStatus,
    dressUpPickMode, explainStlFilletPick, extrudeEndTargetHoverBodyId, extrudeEndTargetPickKind,
    extrudeTargetHoverId, extrudeTargetPickArmed, finishChamferInteraction, finishFilletInteraction,
    finishProfilePick, finishShellInteraction, form, handleSketchPlanePickClick, handleSketchPlanePickHover,
    handleBooleanBodyPick, handleBooleanBodyPickHover, handleBooleanStlTargetHover, handleBooleanStlTargetPick,
    handleCanvasClick, handleDefeaturePick, handleDefeaturePickHover, handleDressUpPick,
    handleExtrudeEndTargetPick, handleExtrudeEndTargetPickHover, handleExtrudeTargetPick,
    handleExtrudeTargetPickHover, handleNormalToFacePick, handlePickHover, handleIdleDesignHover, handleProfilePickClick,
    handleProfilePickHover, handlePushPullCancel, handlePushPullPick, handleResizeHolePick, handleStlBodyClick,
    handleStlBodyHover, holePointCandidateAt, hoverStlChamferEdgeAt, hoverStlFilletEdgeAt, hoverStlHoleAt,
    hoveredBasePlaneNodeId, measure, modelItemId, nPickArmed, offsetPlaneFacePickArmed, pickHoverInfo, pickVertexHover, pickHighlightSelectionRef, setPickHoverInfo,
    pickStlBodyAt, pickStlDraftFaceAt, placeStlHoleAt, planePickStatus, profilePickMode, pushPullMode,
    pushPullRefusal, relief, resizeHolePickMode, runtimeRef, runtimeState, section, setCameraProjectionPref,
    setCurvatureDisplay, setDialog, setDialogState, setDisplayMode, setDressUpPickMode, setHolePointHover,
    setNPickArmed, setSketchMode, setZebraDisplay, sketchMode, startStlChamferAt, startStlDraftAt,
    startStlFilletAt, startStlShellAt, startStlToolFromPick, stlBodyRef, stlTools, suspended,
    toggleStlChamferEdgeAt, toggleStlFilletEdgeAt, toggleStlShellFaceAt, workbenchText, zebra
  } = w
  // P1-86: a tool waiting for a profile (Extrude open): the move outlines the region a click takes
  const { hoverViewportProfile, offerViewportProfile } = useViewportProfilePick(w)
  const clickGesture = useRef<ClickGesture | null>(null)
  const emptyAt = (x: number, y: number): boolean => {
    const ray = computeUi4Ray(x, y)
    const runtime = runtimeRef.current
    if (ray === null || runtime === null) return false
    // What the hover lit, the click takes: an edge within pick reach of the pointer is not empty
    // space, even just off the solid's outline or while a preview hides the solid's own mesh.
    if (pickHoverInfo !== null || pickVertexHover !== null) return false
    if (pickStlBodyAt(x, y) !== null || referenceImageAt(dag, ray) !== null) return false
    if (profilePickMode !== null && pickProfileRegion(profilePickCandidates(dag, profilePickMode.request.allowedIds), ray) !== null) return false
    if (dialog.kind === 'hole' && dialog.mode === 'create' && holePointCandidateAt(x, y) !== null) return false
    const meshes = [...w.meshesRef.current.values()].map(entry => entry.mesh).filter(mesh => mesh.visible)
    if (resolveReferencePlanePick(ray, w.referencePlaneGlyphsRef.current, meshes).kind !== 'miss') return false
    if ((sketchMode.kind === 'pick-base-plane' || nPickArmed || (dialog.kind === 'offset-plane' && dialog.mode === 'create')) && resolveBasePlanePick(ray, w.ambientGenesisGlyphsRef.current, meshes).kind !== 'miss') return false
    const caster = new THREE.Raycaster(new THREE.Vector3(ray.origin.x, ray.origin.y, ray.origin.z), new THREE.Vector3(ray.direction.x, ray.direction.y, ray.direction.z))
    caster.camera = runtime.camera
    return caster.intersectObjects([...meshes, ...[...w.sketchLinesRef.current.values()].filter(line => line.visible)], true).length === 0
  }
  const exitEmpty = (): void => {
    modelPort().actions.cancelAction?.()
    modelPort().actions.clearSelection?.()
  }
  // Insert > Image waiting for its plane: the pick bar says so and offers XY (planeTarget.ts)
  const targetMessage = useSyncExternalStore(subscribePlaneTarget, planeTargetMessage)
  // The part view right-click picks what is under the cursor first, as a plain left click does. Only
  // while nothing is armed: an open tool, pick mode or dialog owns its clicks, and then the right-click
  // acts on the selection as it stands.
  const idle = !section.state.dragEnabled && !form.active && !relief.active && profilePickMode === null &&
    sketchMode.kind === 'none' && booleanBodyPickRole === null && !extrudeTargetPickArmed &&
    extrudeEndTargetPickKind === null && !dialog.kind.startsWith('stl-') && dialog.kind !== 'defeature' &&
    !(dialog.kind === 'hole' && dialog.mode === 'create') && stlTools.session.kind === 'none' && !nPickArmed &&
    pushPullMode.kind !== 'arm' && dressUpPickMode.kind === 'none' && resizeHolePickMode.kind === 'none' &&
    activeUi4Tool === 'none'
  useEffect(() => {
    const hooks = window.__solidsWorkbenchHooks
    if (hooks === undefined) return
    if (!idle) { delete hooks.selectAt; return }
    const selectAt = async (x: number, y: number) => {
      if (!handleStlBodyClick(x, y)) await handleCanvasClick({ clientX: x, clientY: y })
    }
    hooks.selectAt = selectAt
    return () => { if (hooks.selectAt === selectAt) delete hooks.selectAt }
  })
  return (
      <div style={{ flex: 1, position: 'relative', minWidth: 0 }}>
        {/* WO-2994: an open drawing covers the Model canvas; the canvas stays mounted underneath. */}
        <DrawingEditor
          modelItemId={modelItemId}
          bodies={drawingBodies}
          getClient={() => clientRef.current}
          getBodyHandle={(id) => bodyHandlesRef.current.get(id)}
          sourceStatus={drawingSourceStatus}
          partName={(lineageId) => isStlModelBodyId(lineageId)
            ? useCamStore.getState().project.geometry.find((g) => stlModelBodyId(g.id) === lineageId)?.name ?? lineageId
            : drawingBodies.find((b) => b.lineageId === lineageId)?.name ?? featureLabel(dag, lineageId)}
        />
        <canvas
          ref={canvasRef}
          data-testid="solids-workbench-canvas"
          data-ui78-sanctioned=""
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            // WO SKC-15C: the sketch cursor belongs to the PACKAGE. `SketchInteraction.setCursor`
            // writes this element's style directly, from inside the module that actually knows
            // whether a grab target sits under the pointer. This page styles the cursor only for
            // its OWN pick modes, which the package knows nothing about.
            // WO UI-15 (B1.1 "cursor communicates pickability"): crosshair only while armed AND
            // something pickable sits under the pointer right now (pickHoverInfo, kept live by
            // handlePickHover below) -- armed-but-hovering-nothing reads as the default cursor, the
            // same pointer/default split CNCViewport.handleBrepHoverMove's own reference pattern uses.
            cursor:
              section.state.dragEnabled
                ? 'ns-resize'
                : // WO UI-23 (C3): "N" pick gets its own unconditional crosshair
                  // (no hover-highlight wiring for this mode -- see
                  // handleNormalToFacePick's own doc comment on that scoped-down
                  // affordance), independent of the armed-AND-hovering-pickable
                  // rule the other three pick modes use below.
                  nPickArmed ||
                    profilePickMode !== null ||
                    (dialog.kind === 'hole' && dialog.mode === 'create' && dialog.hoveredSnapId !== null) ||
                    (sketchMode.kind === 'pick-base-plane' && (hoveredBasePlaneNodeId !== null || basePlanePickFaceHover)) ||
                    (offsetPlaneFacePickArmed && pickHoverInfo !== null) ||
                    (datumPickArmed(dialog) && (pickHoverInfo !== null || pickVertexHover !== null)) ||
                    (booleanBodyPickRole !== null && booleanBodyHoverId !== null) ||
                    (extrudeTargetPickArmed && extrudeTargetHoverId !== null) ||
                    (extrudeEndTargetPickKind !== null && extrudeEndTargetHoverBodyId !== null) ||
                    (dialog.kind === 'defeature' && defeatureHoverKey !== null) ||
                    ((sketchMode.kind === 'pick-face' ||
                      pushPullMode.kind === 'arm' ||
                      dressUpPickMode.kind !== 'none' ||
                      resizeHolePickMode.kind !== 'none') &&
                      pickHoverInfo !== null)
                  ? 'crosshair'
                  : 'default',
          }}
          onPointerDown={e => { clickGesture.current = { x: e.clientX, y: e.clientY, dragged: e.button !== 0, modified: e.ctrlKey || e.metaKey || e.altKey || e.shiftKey } }}
          onPointerCancel={() => { if (clickGesture.current) clickGesture.current.dragged = true }}
          onClick={(e) => {
            // A click consumes its press: a click with no press of its own (keyboard, automation) is
            // never judged by an earlier drag.
            const gesture = clickGesture.current
            clickGesture.current = null
            if (!isClick(e, gesture)) return
            if (section.state.dragEnabled) return
            if (form.active) return // form mode owns clicks on the canvas (formInteraction.ts)
            // An empty click exits an armed tool or pick (owner 11-10). With nothing armed it is the ordinary
            // miss below, which already clears the selection the way every pick route expects.
            // Owner 11-22: once a Fillet, Chamfer, Shell or Draft holds a pick, a missed click keeps the
            // tool and its picks; Escape or Cancel ends it. With nothing picked yet it still exits.
            if (!idle && sketchMode.kind !== 'package' && !relief.active && emptyAt(e.clientX, e.clientY)) { if (isPlainClick(e, gesture) && dressUpPickMode.kind !== 'armed') exitEmpty(); return }
            if (relief.active) { relief.pickAt(e.clientX, e.clientY); return } // relief mode: a click picks the face
            if (dialog.kind === 'hole' && dialog.mode === 'create' && dialog.snapCandidates.length > 0) {
              const candidate = holePointCandidateAt(e.clientX, e.clientY)
              if (candidate !== null) {
                setDialogState((current) => current.kind === 'hole' && current.mode === 'create'
                  ? { ...current, origin: candidate.world, selectedSnapId: candidate.id, hoveredSnapId: candidate.id }
                  : current)
              } else void handleCanvasClick({ clientX: e.clientX, clientY: e.clientY })
            } else if (profilePickMode !== null) handleProfilePickClick({ clientX: e.clientX, clientY: e.clientY })
            else if (sketchMode.kind === 'pick-base-plane') handleSketchPlanePickClick({ clientX: e.clientX, clientY: e.clientY })
            else if (booleanBodyPickRole !== null) {
              if (!handleBooleanStlTargetPick(e.clientX, e.clientY)) handleBooleanBodyPick({ clientX: e.clientX, clientY: e.clientY })
            }
            else if (extrudeTargetPickArmed) handleExtrudeTargetPick({ clientX: e.clientX, clientY: e.clientY })
            else if (extrudeEndTargetPickKind !== null) handleExtrudeEndTargetPick({ clientX: e.clientX, clientY: e.clientY })
            // WO-2089: Chamfer / Hole open on the STL take its edges / points.
            else if (dialog.kind === 'stl-chamfer') toggleStlChamferEdgeAt(e.clientX, e.clientY)
            // WO-3092: Fillet open on the STL takes its sharp edges.
            else if (dialog.kind === 'stl-fillet') toggleStlFilletEdgeAt(e.clientX, e.clientY)
            else if (dialog.kind === 'stl-hole') placeStlHoleAt(e.clientX, e.clientY)
            // WO-2090: Shell / Draft open on the STL take its flat faces.
            else if (dialog.kind === 'stl-shell') toggleStlShellFaceAt(e.clientX, e.clientY)
            else if (dialog.kind === 'stl-draft') pickStlDraftFaceAt(e.clientX, e.clientY)
            // WO-1936: a Model tool open on the STL takes its picks.
            else if (stlTools.session.kind !== 'none') stlTools.pick(pickStlBodyAt(e.clientX, e.clientY))
            else if (dialog.kind === 'defeature') handleDefeaturePick({ clientX: e.clientX, clientY: e.clientY })
            else if (nPickArmed) handleNormalToFacePick({ clientX: e.clientX, clientY: e.clientY })
            else if (pushPullMode.kind === 'arm') {
              if (!startStlToolFromPick('push-pull', e.clientX, e.clientY)) void handlePushPullPick({ clientX: e.clientX, clientY: e.clientY })
            } else if (dressUpPickMode.kind !== 'none') {
              const armed = dressUpPickMode.feature
              if (!(armed === 'fillet' && (startStlToolFromPick('fillet', e.clientX, e.clientY) || startStlFilletAt(e.clientX, e.clientY) || explainStlFilletPick(e.clientX, e.clientY))) &&
                !(armed === 'chamfer' && (startStlToolFromPick('chamfer', e.clientX, e.clientY) || startStlChamferAt(e.clientX, e.clientY))) &&
                !(armed === 'hole' && placeStlHoleAt(e.clientX, e.clientY)) &&
                !(armed === 'shell' && startStlShellAt(e.clientX, e.clientY)) &&
                !(armed === 'draft' && startStlDraftAt(e.clientX, e.clientY))) {
                void handleDressUpPick({ clientX: e.clientX, clientY: e.clientY })
              }
            } else if (resizeHolePickMode.kind !== 'none') {
              if (!startStlToolFromPick('resize-hole', e.clientX, e.clientY)) handleResizeHolePick({ clientX: e.clientX, clientY: e.clientY })
            }
            else if (activeUi4Tool !== 'none' && sketchMode.kind === 'none') {
              const ray = computeUi4Ray(e.clientX, e.clientY)
              if (ray !== null) {
                if (activeUi4Tool === 'measure') measure.handlePointerClick(ray)
                else appearance.handlePointerClick(ray)
              }
            } else if (sketchMode.kind === 'none' && offerViewportProfile(e.clientX, e.clientY)) {
              // P1-86: Extrude open, the click inside a sketch region picked that region (profileTarget.ts)
            } else if (sketchMode.kind === 'none' && handleStlBodyClick(e.clientX, e.clientY)) {
              // WO-1935: the click selected a whole feature (or the body) of the STL.
              // P1-91: Shift or Ctrl adds the edge or face to the selection
            } else void handleCanvasClick({ clientX: e.clientX, clientY: e.clientY, additive: e.shiftKey || e.ctrlKey || e.metaKey })
          }}
          // WO SKC-15C (THE SEVERING): Move never routes to the sketch package --
          // `sketchMode.kind === 'pick-face'` below is the pre-sketch FACE PICK
          // step, not the package session itself (that stays 'package'), so
          // this still never drives a live sketch gesture. The section-plane drag
          // gesture (down/move/up/cancel/leave) is owned entirely by
          // useSectionPlaneDrag (see its mount above and its own header comment) --
          // it has its own raw pointermove listener on this same canvas, so this
          // JSX handler carries no section-drag branch at all any more.
          // WO UI-15 (B1.3 "widen the gate PER-MODE"): the armed pick modes get FIRST claim on
          // pointermove (handlePickHover, above); the UI-4 measure/appearance branch's own gate is
          // otherwise UNCHANGED (still excludes sketch/push-pull/dress-up/resize-hole), now reached
          // only via the `else` so the two branches can never both fire for the same event (no
          // double-painting).
          onPointerLeave={() => handleIdleDesignHover(null)}
          onPointerMove={(e) => {
            trackClickMove(clickGesture.current, e.clientX, e.clientY)
            if (form.active) return // form mode owns hover on the canvas (formInteraction.ts)
            if (relief.active) {
              // Pick preview: the face a relief click would take.
              const face = relief.hoverAt(e.clientX, e.clientY)
              pickHighlightSelectionRef.current.setHover(face?.faceId ?? null)
              setPickHoverInfo((prev) => (prev?.id ?? null) === (face?.faceId ?? null) ? prev : face === null ? null : { kind: 'face', id: face.faceId, ownerId: face.ownerId })
              return
            }
            if (dialog.kind === 'hole' && dialog.mode === 'create' && dialog.snapCandidates.length > 0) {
              setHolePointHover(holePointCandidateAt(e.clientX, e.clientY))
            } else if (profilePickMode !== null) {
              handleProfilePickHover({ clientX: e.clientX, clientY: e.clientY })
            } else if (sketchMode.kind === 'pick-base-plane') {
              handleSketchPlanePickHover({ clientX: e.clientX, clientY: e.clientY })
            } else if (booleanBodyPickRole !== null) {
              handleBooleanBodyPickHover({ clientX: e.clientX, clientY: e.clientY })
              handleBooleanStlTargetHover(e.clientX, e.clientY)
            } else if (extrudeTargetPickArmed) {
              handleExtrudeTargetPickHover({ clientX: e.clientX, clientY: e.clientY })
            } else if (extrudeEndTargetPickKind !== null) {
              handleExtrudeEndTargetPickHover({ clientX: e.clientX, clientY: e.clientY })
            } else if (dialog.kind === 'stl-chamfer') {
              hoverStlChamferEdgeAt(e.clientX, e.clientY)
            } else if (dialog.kind === 'stl-fillet') {
              hoverStlFilletEdgeAt(e.clientX, e.clientY)
            } else if (dialog.kind === 'stl-hole') {
              // Pick preview: where the next click moves the hole to.
              hoverStlHoleAt(e.clientX, e.clientY)
            } else if (dialog.kind === 'stl-shell' || dialog.kind === 'stl-draft') {
              // WO-2090: the flat faces Shell / Draft pick light up.
              stlTools.hover('push-pull', pickStlBodyAt(e.clientX, e.clientY))
            } else if (stlTools.session.kind !== 'none' && stlTools.session.kind !== 'boolean') {
              // WO-1936: only the features the open tool edits light up.
              // (WO-1961: Boolean's tool is typed, so it lights none.)
              stlTools.hover(stlTools.session.kind, pickStlBodyAt(e.clientX, e.clientY))
            } else if (dialog.kind === 'defeature') {
              handleDefeaturePickHover({ clientX: e.clientX, clientY: e.clientY })
            } else if (nPickArmed || (sketchMode.kind === 'none' && activeUi4Tool === 'none' && datumPickArmed(dialog))) {
              // Pick preview (owner 11-05): Normal to, and the Point, Axis and Plane palettes, show what
              // a click will pick (face tint, edge highlight, vertex snap marker) before the click.
              handlePickHover({ clientX: e.clientX, clientY: e.clientY })
            } else if (pushPullMode.kind === 'arm' || dressUpPickMode.kind !== 'none' || sketchMode.kind === 'pick-face' || offsetPlaneFacePickArmed || resizeHolePickMode.kind !== 'none') {
              handlePickHover({ clientX: e.clientX, clientY: e.clientY })
              // WO-1936: an armed tool also shows which STL features it edits.
              const armedStlTool = pushPullMode.kind === 'arm'
                ? 'push-pull'
                : resizeHolePickMode.kind === 'arm'
                  ? 'resize-hole'
                  : dressUpPickMode.kind !== 'none' && (dressUpPickMode.feature === 'fillet' || dressUpPickMode.feature === 'chamfer')
                    ? dressUpPickMode.feature
                    // WO-2090: Shell and Draft pick the flat faces Push/Pull does.
                    : dressUpPickMode.kind !== 'none' && (dressUpPickMode.feature === 'shell' || dressUpPickMode.feature === 'draft')
                      ? 'push-pull'
                      : null
              if (armedStlTool !== null && stlBodyRef.current !== null) stlTools.hover(armedStlTool, pickStlBodyAt(e.clientX, e.clientY))
              if (dressUpPickMode.kind !== 'none' && dressUpPickMode.feature === 'chamfer' && stlBodyRef.current !== null) {
                hoverStlChamferEdgeAt(e.clientX, e.clientY)
              }
              if (dressUpPickMode.kind !== 'none' && dressUpPickMode.feature === 'fillet' && stlBodyRef.current !== null) {
                hoverStlFilletEdgeAt(e.clientX, e.clientY)
              }
              if (dressUpPickMode.kind !== 'none' && dressUpPickMode.feature === 'hole' && stlBodyRef.current !== null) {
                hoverStlHoleAt(e.clientX, e.clientY)
              }
            } else if (activeUi4Tool !== 'none' && sketchMode.kind === 'none' && pushPullMode.kind === 'none' && dressUpPickMode.kind === 'none') {
              const ray = computeUi4Ray(e.clientX, e.clientY)
              if (ray !== null) {
                if (activeUi4Tool === 'measure') measure.handlePointerMove(ray)
                else appearance.handlePointerMove(ray)
              }
            } else if (sketchMode.kind === 'none' && hoverViewportProfile(e.clientX, e.clientY)) {
              // P1-86: Extrude open, the sketch region under the pointer is outlined (the click takes it);
              // nothing stays lit from the idle hover (P1-90)
              handleIdleDesignHover(null)
            } else if (sketchMode.kind === 'none') {
              // P1-90 (the owner 11-22: "hover highlighting should work period"): no tool open, the edge
              // or face under the pointer lights, the one a click there selects
              handleIdleDesignHover(dialog.kind === 'none' ? { clientX: e.clientX, clientY: e.clientY } : null)
              if (stlBodyRef.current !== null) handleStlBodyHover(e.clientX, e.clientY)
            }
          }}
        />
        {dialog.kind === 'hole' && dialog.mode === 'create' && dialog.snapCandidates.length > 0 && (
          <HolePointPickerOverlay
            candidates={dialog.snapCandidates}
            selectedId={dialog.selectedSnapId}
            hoveredId={dialog.hoveredSnapId}
            onHoveredIdChange={(hoveredSnapId) => {
              setDialogState((current) => current.kind === 'hole' && current.mode === 'create'
                ? { ...current, hoveredSnapId }
                : current)
            }}
            projectToCanvas={(point) =>
              runtimeRef.current?.projectToCanvas(point) ?? null}
            onPick={(candidate) => {
              setDialogState((current) => current.kind === 'hole' && current.mode === 'create'
                ? {
                    ...current,
                    origin: candidate.world,
                    selectedSnapId: candidate.id,
                    hoveredSnapId: candidate.id,
                  }
                : current)
            }}
          />
        )}
        {/* WO SKC-15B: the package renders ALL eight sketch overlays -- dimension labels + value
            editor, live draw dims, the type-a-value box, the WYSIWYG text input, the on-path anchor
            pill, the prompt bar, the confirm overlay and the context menu. This page renders no
            sketch DOM of its own; there is no file here in which a second version could be written.
            NOT wrapped in a div (SKC-14C do-not-redo): app.css positions its children against the
            viewport-root stacking context, and a wrapper breaks every one of them. */}
        {sketchMode.kind === 'package' && <SketcherOverlays port={workbenchOverlaysPort} />}
        {/* WO SKC-15C: the `workbench-sketch-hover-grabbable` / `-id` probe divs are deleted along
            with the hover state they mirrored. The package's own hover lives in `sketchLayer`, and
            src/tests/model3d/workbenchSketchMount.test.ts reads the DOCUMENT (the DAG payload the
            gesture produced) rather than a hidden div that restated a React state field. */}
        {/* WO UI-17 (criterion 3): the kernel-status readout moved off its
            floating top overlay into the compact bottom status strip (same
            testid -- every harness that waits on /ready/ keeps working). */}
        {/* WO UI-17 (criterion 6): the CAM ViewCube, bottom-left corner --
            same component, same .view-cube-wrap placement as the CAM
            viewport.
            WO INT-13B (D1.3): the cube now takes this runtime's camera as a PROP
            (WorkbenchViewCube no longer publishes or reads window.__cncViewport),
            and spec 3.2 step 6 UNMOUNTS it while this workspace is suspended --
            unmounting is what runs ViewCube's cleanup and actually returns the
            WebGL context, taking the D1.1 budget from 4 peak to 3 steady. Hiding
            it with CSS would keep the context live and blow the B1 gate. */}
        {runtimeState !== null && !suspended && <WorkbenchViewCube runtime={runtimeState} />}
        {/* WO UI-17 (criterion 7): display-mode flyout, docked by the cube
            exactly as CAM's DisplayModeControl is (.display-mode-control). */}
        <WorkbenchDisplayMode
          mode={displayMode}
          onModeChange={setDisplayMode}
          projection={cameraProjection}
          onProjectionChange={setCameraProjectionPref}
          zebra={zebra}
          onZebraChange={setZebraDisplay}
          curvature={curvature}
          onCurvatureChange={setCurvatureDisplay}
          onCurvatureSettingsChange={() => runtimeRef.current?.requestRender()}
        />
        {profilePickMode !== null && (
          <WorkbenchConfirmBar
            testId="solids-workbench-profile-pick-hint"
            message={
              profilePickMode.request.maxPicks === 1
                ? profilePickMode.request.prompt
                : profilePickMode.request.maxPicks === 'many'
                  ? workbenchText('SolidsWorkbenchPage.selected', { prompt: String(profilePickMode.request.prompt), length: String(profilePickMode.selected.length) })
                  : workbenchText('SolidsWorkbenchPage.2Selected', { prompt: String(profilePickMode.request.prompt), length: String(profilePickMode.selected.length) })
            }
            actions={[
              { testId: 'workbench-cancel-profile-pick', label: workbenchText('SolidsWorkbenchPage.cancel'), onClick: cancelProfilePick },
              ...((profilePickMode.request.maxPicks === 2 && profilePickMode.selected.length === 2) ||
                  (profilePickMode.request.maxPicks === 'many' && profilePickMode.selected.length > 0)
                ? [{ testId: 'workbench-done-profile-pick', label: workbenchText('SolidsWorkbenchPage.done'), variant: 'primary' as const, onClick: finishProfilePick }]
                : []),
            ]}
          >
            {profilePickMode.hoveredKey !== null && (() => {
              const hovered = profilePickCandidates(dag, profilePickMode.request.allowedIds)
                .find((candidate) => candidate.key === profilePickMode.hoveredKey)
              return hovered === undefined ? null : (
                <span className="workbench-confirm-readout" data-testid="workbench-profile-hover-readout">
                  {featureLabel(dag, hovered.sketchId)}{workbenchText('SolidsWorkbenchPage.closedRegion')}</span>
              )
            })()}
          </WorkbenchConfirmBar>
        )}
        {sketchMode.kind === 'pick-base-plane' && (
          <WorkbenchConfirmBar
            testId="solids-workbench-plane-pick-hint"
            message={targetMessage ?? basePlanePickHintMessage}
            // SKETCH-ON-FACE-FIX: a face hover is a VALID target, not a refusal -- only style the bar
            // as a refusal for a genuine "orbit for a clear pick" status (no plane AND no face hovered).
            refusal={planePickStatus !== null && hoveredBasePlaneNodeId === null && !basePlanePickFaceHover}
            actions={[
              // Owner 11-05: a picture's default place is XY, one click away while the pick waits.
              ...(targetMessage === null ? [] : [{
                testId: 'workbench-plane-target-xy',
                label: 'XY',
                tooltip: workbenchText('SolidsWorkbenchPage.putItOnTheXYPlane'),
                onClick: () => { takePlaneTarget({ planeNodeId: BASE_PLANE_XY_NODE_ID, frame: basePlaneFrame(BASE_PLANE_XY_NODE_ID)! }) },
              }]),
              {
                testId: 'workbench-cancel-plane-pick',
                label: workbenchText('SolidsWorkbenchPage.cancel'),
                onClick: () => cancelBasePlanePick(),
              },
            ]}
          >
            {/* a picture's pick names a plane or a refusal here; a face shows by its tint (pick preview) */}
            {planePickStatus !== null && !(targetMessage !== null && basePlanePickFaceHover) && (
              <span
                data-testid="solids-workbench-plane-hover-readout"
                data-plane-node-id={hoveredBasePlaneNodeId ?? ''}
                className="workbench-confirm-readout"
                data-tooltip={planePickStatus}
              >
                {planePickStatus}
              </span>
            )}
          </WorkbenchConfirmBar>
        )}
        {booleanBodyPickRole !== null && (
          <WorkbenchConfirmBar
            testId="solids-workbench-boolean-pick-hint"
            message={
              booleanBodyPickRole === 'target'
                ? workbenchText('SolidsWorkbenchPage.clickTheTargetBodyForTheBoolean')
                : workbenchText('SolidsWorkbenchPage.targetSelectedClickTheToolBody')
            }
            actions={[{
              testId: 'workbench-cancel-boolean-pick',
              label: workbenchText('SolidsWorkbenchPage.cancelPick'),
              onClick: cancelBooleanBodyPick,
            }]}
          />
        )}
        {/* MW-PICKS-1 (Q-68): Extrude's target-body pick hint, ported from
            Boolean's own hint bar above -- the console line lives in
            handleExtrudeTargetPickHover/requestExtrudeTargetPick (the
            2026-07-25 contextual-feedback rule); this readout is the
            in-viewport echo of the same hover state so the feedback is never
            console-only. */}
        {extrudeTargetPickArmed && (
          <WorkbenchConfirmBar
            testId="solids-workbench-extrude-target-pick-hint"
            message={
              extrudeTargetHoverId !== null
                ? workbenchText('SolidsWorkbenchPage.clickToSetTheExtrudeTargetHovering', { value1: String(featureLabel(dag, extrudeTargetHoverId)) })
                : workbenchText('SolidsWorkbenchPage.clickABodyInTheViewportToSetThe')
            }
            actions={[{
              testId: 'workbench-cancel-extrude-target-pick',
              label: workbenchText('SolidsWorkbenchPage.cancelPick'),
              onClick: cancelExtrudeTargetPick,
            }]}
          />
        )}
        {extrudeEndTargetPickKind !== null && (
          <WorkbenchConfirmBar
            testId="solids-workbench-extrude-end-target-pick-hint"
            message={extrudeEndTargetHoverBodyId !== null
              ? workbenchText('SolidsWorkbenchPage.clickTheEligibleTargetOn', { value1: String(extrudeEndTargetPickKind === 'part' ? 'body' : extrudeEndTargetPickKind), value2: String(featureLabel(dag, extrudeEndTargetHoverBodyId)) })
              : extrudeEndTargetPickKind === 'face'
                ? workbenchText('SolidsWorkbenchPage.hoverAPlanarFaceOrClickAPlaneIn')
                : extrudeEndTargetPickKind === 'part'
                  ? workbenchText('SolidsWorkbenchPage.hoverALiveBodyOrClickItInThe')
                  : workbenchText('SolidsWorkbenchPage.hoverAStableTopologicalVertex')}
            actions={[{ testId: 'workbench-cancel-extrude-end-target-pick', label: workbenchText('SolidsWorkbenchPage.cancel'), onClick: cancelExtrudeEndTargetPick }]}
          />
        )}
        {/* WO UI-18 (D2): all four pick-flow hint bars now route through the ONE
            shared WorkbenchConfirmBar -- centered, capped-width, never
            intersecting .view-cube-wrap (Operator's Operator-02 annotated screenshot). */}
        {sketchMode.kind === 'pick-face' && (
          <WorkbenchConfirmBar
            testId="solids-workbench-pick-hint"
            message={workbenchText('SolidsWorkbenchPage.clickAPlanarFaceToReattachThePlane')}
            actions={[{ testId: 'workbench-cancel-pick', label: workbenchText('SolidsWorkbenchPage.cancel'), onClick: () => setSketchMode({ kind: 'none' }) }]}
          >
            {pickHoverInfo !== null && (
              <span
                data-testid="solids-workbench-hover-readout"
                className="workbench-confirm-readout"
                data-tooltip={pickHoverReadoutText(pickHoverInfo, dag) ?? undefined}
              >
                {pickHoverReadoutText(pickHoverInfo, dag)}
              </span>
            )}
          </WorkbenchConfirmBar>
        )}
        {offsetPlaneFacePickArmed && pickHoverInfo !== null && (
          <WorkbenchConfirmBar
            testId="solids-workbench-offset-plane-pick-hint"
            message={workbenchText('SolidsWorkbenchPage.clickToUseThisPlanarFaceAsTheOffset')}
            actions={[]}
          >
            <span
              data-testid="solids-workbench-hover-readout"
              className="workbench-confirm-readout"
              data-tooltip={pickHoverReadoutText(pickHoverInfo, dag) ?? undefined}
            >
              {pickHoverReadoutText(pickHoverInfo, dag)}
            </span>
          </WorkbenchConfirmBar>
        )}
        {nPickArmed && (
          <WorkbenchConfirmBar
            testId="solids-workbench-npick-hint"
            message={workbenchText('SolidsWorkbenchPage.clickAFaceOrAPlaneToLookNormal')}
            actions={[{ testId: 'workbench-cancel-npick', label: workbenchText('SolidsWorkbenchPage.cancel'), onClick: () => setNPickArmed(false) }]}
          />
        )}
        {pushPullMode.kind !== 'none' && (
          <WorkbenchConfirmBar
            testId="solids-workbench-pushpull-hint"
            refusal={pushPullRefusal !== null}
            message={
              pushPullRefusal !== null
                ? pushPullRefusal
                : pushPullMode.kind === 'arm'
                  ? workbenchText('SolidsWorkbenchPage.clickAPlanarFaceToPushPull')
                  // WO-011: the old 138-char mounted hint measured 763px against
                  // the bar's 444px message slot (real-app probe, evidence/WO-011)
                  // and ellipsized mid-word ("Apply (Enter) comm...") at EVERY
                  // width 1280-1920 - the hint exists to be read. This 73-char
                  // form measures 403px: full sentence visible across the sweep.
                  // Dropped: "along the face normal" (the arrow gizmo shows the
                  // direction) and "releasing the drag keeps the value staged"
                  // (the staged value stays visible in the bar's own mm input).
                  : workbenchText('SolidsWorkbenchPage.dragTheArrowOrTypeADistanceApplyEnter')
            }
            actions={[{ testId: 'workbench-cancel-pushpull', label: workbenchText('SolidsWorkbenchPage.cancel'), onClick: () => void handlePushPullCancel() }]}
          >
            {pushPullMode.kind === 'arm' && pickHoverInfo !== null && (
              <span
                data-testid="solids-workbench-hover-readout"
                className="workbench-confirm-readout"
                data-tooltip={pickHoverReadoutText(pickHoverInfo, dag) ?? undefined}
              >
                {pickHoverReadoutText(pickHoverInfo, dag)}
              </span>
            )}
          </WorkbenchConfirmBar>
        )}
        {dressUpPickMode.kind !== 'none' && dressUpPickMode.feature !== 'draft' && dressUpPickMode.feature !== 'fillet' && dressUpPickMode.feature !== 'chamfer' && dressUpPickMode.feature !== 'shell' && (
          <WorkbenchConfirmBar
            testId="solids-workbench-dressup-hint"
            message={
              dressUpPickMode.kind === 'arm'
                // audit A6 (11-03): "Click faces on the body to hole..." read as cut off; Hole is the one
                // tool this bar still serves, so it says what Hole wants in its own words
                ? (dressUpPickMode.feature === 'hole'
                  ? workbenchText('SolidsWorkbenchPage.holeClickAFace')
                  : workbenchText('SolidsWorkbenchPage.clickSOnTheBodyTo', { value1: String(dressUpEntityKind(dressUpPickMode.feature)), feature: String(dressUpPickMode.feature) }))
                : workbenchText('SolidsWorkbenchPage.sPickedClickMoreOrDone', { length: String(dressUpPickMode.ids.length), value2: String(dressUpEntityKind(dressUpPickMode.feature)) })
            }
            actions={[
              {
                testId: 'workbench-dressup-cancel',
                label: workbenchText('SolidsWorkbenchPage.cancel'),
                onClick: () => {
                  finishFilletInteraction()
                  finishChamferInteraction()
                  finishShellInteraction()
                  setDressUpPickMode({ kind: 'none' })
                },
              },
              ...(dressUpPickMode.kind === 'armed' && dressUpPickMode.ids.length > 0
                ? [{
                    testId: 'workbench-dressup-done', label: workbenchText('SolidsWorkbenchPage.done'), variant: 'primary' as const,
                    onClick: () => {
                      const { feature, ownerId, ids } = dressUpPickMode
                      if (feature === 'shell') setDialog({ kind: 'shell', mode: 'create', ownerId, faceIds: ids })
                      setDressUpPickMode({ kind: 'none' })
                    },
                  }]
                : []),
            ]}
          >
            {pickHoverInfo !== null && (
              <span
                data-testid="solids-workbench-hover-readout"
                className="workbench-confirm-readout"
                data-tooltip={pickHoverReadoutText(pickHoverInfo, dag) ?? undefined}
              >
                {pickHoverReadoutText(pickHoverInfo, dag)}
              </span>
            )}
          </WorkbenchConfirmBar>
        )}
        <SceneEntries w={w} />
        {/* In-view handles: drawn only under a host that turns them on (the New UI) */}
        <InViewHandles runtimeRef={w.runtimeRef} canvasRef={w.canvasRef} />
      </div>
  )
}
