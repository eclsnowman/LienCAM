// WO-3300 (UI M2 W2-7a): the tool sections (every tool entry point) and the model item actions.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { LEGACY_MODEL_ITEM_ID, documentIdForProject } from '../../../doc/documentHolder'
import { buildMeshDrawingSource } from '../../../lib/drawing/meshSource'
import { loadCachedSTL } from '../../../lib/stlCache'
import { MOVE_FLAT_FACE_KIND, MOVE_HOLE_KIND } from '../../../mesh/edit'
import { useCamStore } from '../../../store'
import { cadIcon } from '../../icons/cadIcons'
import type { ChamferPreviewState } from '../dialogs/ChamferDialog'
import { type HoleSnapCandidate, pickProjectedHolePoint } from '../dialogs/HoleDialog'
import { type DrawingBody, meshBodyRead, type DrawingSourceStatus } from '../drawing/DrawingEntry'
import { useSectionPlaneDrag } from '../section'
import { visibleFeatureTreeOrder } from '../tree'
import { stlEditRowId } from '../tree/StlEditTree'
import { stlFaceRef } from '../workbench/stlFeatureEdits'
import { type StlModelFeature, isStlModelBodyId, stlModelBodyId } from '../workbench/stlModelBody'
import type { RailSection } from '../workbench/WorkbenchToolRail'
import { findModelBodyGeometryRow } from './camModelLink'
import type { WorkbenchScope30 } from './scope'
import { takePreselection } from './tools/preselectInto'
import type { PreselectTool } from './preselection'
import { draftFaceFrameFromMesh, mirrorText, mirrorCopyText, featurePatternText, cutPatternText, circularPatternText, bodyCopiesText } from './workbenchBasics'
import { PenTool, Link, ArrowUpFromLine, Rotate3d, Spline as FormIcon, Mountain as ReliefIcon, Combine, Move3D, TriangleRight, Drill, CircleDot, Eraser, FlipHorizontal2 as MirrorIcon, Columns3 as FeaturePatternIcon, Pencil, Undo2, Redo2, Upload, Bug } from 'lucide-react'
import { useMemo, useCallback } from 'react'
import { textFor } from '../../../i18n'
const planeWaysText = textFor('plane-ways.later6')

export function useToolSections(scope: Pick<WorkbenchScope30, 'armBasePlanePick' | 'bodyHandlesRef' | 'cacheRef' | 'handlePushPullPick' | 'meshesRef' | 'autosaveProjectId' | 'availableBodies' | 'availableSketches' | 'beginResizeHoleInteraction' | 'bodies' | 'booleanBodyPickRole' | 'bridgeSessionRef' | 'bumpUi4Repaint' | 'cancelBasePlanePick' | 'cancelDraftPreviewSession' | 'cancelShellPreviewSession' | 'canvasRef' | 'chamferPreviewSelectionRestoreRef' | 'closeStlCreateTool' | 'currentLiveBodyIds' | 'dag' | 'defeatureDisabledReason' | 'defeatureOwnerId' | 'dialog' | 'dressUpPickMode' | 'editEntryFor' | 'filletPreviewSelectionRestoreRef' | 'finishShellInteraction' | 'handleDebugExportClick' | 'handleDefeatureClick' | 'handleExportStepClick' | 'handleExportStlClick' | 'handleImportStepClick' | 'handlePushPullCancel' | 'handleRedo' | 'handleResizeHoleCancel' | 'handleUndo' | 'history' | 'modelItemId' | 'modelStlDrawingJournalKey' | 'modelStlMeshEdits' | 'nPickArmed' | 'notify' | 'openAxisCreate' | 'openForm' | 'openOffsetPlaneCreate' | 'openPickedPlaneCreate' | 'openPointCreate' | 'openRelief' | 'otherPickModeArmed' | 'pickHighlightSelectionRef' | 'pickStlBodyAt' | 'pushPullMode' | 'reattachTarget' | 'resizeHoleAnyLiveBody' | 'resizeHolePickMode' | 'resizeHoleRecognizing' | 'runAfterResizeHoleToolSwitch' | 'runtimeRef' | 'runtimeState' | 'scheduler' | 'section' | 'selectedFacePickRef' | 'selectedId' | 'selectedIsAxis' | 'selectedIsOffsetPlane' | 'selectedIsPackageSketch' | 'selectedIsPoint' | 'selectedOpType' | 'selectedStlFeatureFor' | 'setDialog' | 'setDialogState' | 'setDressUpPickMode' | 'setPushPullMode' | 'setSelectedBodyRowId' | 'setSketchMode' | 'shellPreviewSelectionRestoreRef' | 'sketchMode' | 'stlBody' | 'stlBodyRef' | 'stlInModel' | 'stlSelection' | 'stlTools' | 'treeSketchPickForCreate' | 'workbenchText'>) {
  const {
    armBasePlanePick, autosaveProjectId, availableBodies, availableSketches, beginResizeHoleInteraction,
    bodies, booleanBodyPickRole, bridgeSessionRef, bumpUi4Repaint, cancelBasePlanePick, cancelDraftPreviewSession,
    cancelShellPreviewSession, canvasRef, chamferPreviewSelectionRestoreRef, closeStlCreateTool,
    currentLiveBodyIds, dag, defeatureDisabledReason, defeatureOwnerId, dialog, dressUpPickMode, editEntryFor,
    filletPreviewSelectionRestoreRef, finishShellInteraction, handleDebugExportClick, handleDefeatureClick,
    handleExportStepClick, handleExportStlClick, handleImportStepClick, handlePushPullCancel, handleRedo,
    handleResizeHoleCancel, handleUndo, history, modelItemId, modelStlDrawingJournalKey, modelStlMeshEdits,
    nPickArmed, notify, openAxisCreate, openForm, openOffsetPlaneCreate, openPickedPlaneCreate,
    openPointCreate, openRelief, otherPickModeArmed, pickHighlightSelectionRef, pickStlBodyAt, pushPullMode,
    reattachTarget, resizeHoleAnyLiveBody, resizeHolePickMode, resizeHoleRecognizing,
    runAfterResizeHoleToolSwitch, runtimeRef, runtimeState, scheduler, section, selectedFacePickRef,
    selectedId, selectedIsAxis, selectedIsOffsetPlane, selectedIsPackageSketch, selectedIsPoint,
    selectedOpType, selectedStlFeatureFor, setDialog, setDialogState, setDressUpPickMode, setPushPullMode,
    setSelectedBodyRowId, setSketchMode, shellPreviewSelectionRestoreRef, sketchMode, stlBody, stlBodyRef,
    stlInModel, stlSelection, stlTools, treeSketchPickForCreate, workbenchText
  } = scope
  const { bodyHandlesRef, cacheRef, handlePushPullPick, meshesRef } = scope
  /** P1-91: the selection made before the tool opened, taken over by it */
  const preselect = (tool: PreselectTool) => takePreselection({ bridgeSessionRef, bodyHandlesRef, cacheRef, dag, meshesRef, selectedFacePickRef }, tool)
  /** WO-2090: the flat face of the STL under a canvas point - what Shell and
   *  Draft pick (the faces Push/Pull moves) - or null. */
  const stlFlatFaceAt = (clientX: number, clientY: number): StlModelFeature | null => {
    const pick = pickStlBodyAt(clientX, clientY)
    const feature = pick?.kind === 'feature' ? stlBodyRef.current?.model.features[pick.featureIndex] : undefined
    // WO-2803 changes Push/Pull's floor pick only. Shell/Draft retain their
    // existing resting-feature eligibility, including whole-hole priority.
    return feature?.target.family === 'flat' ? feature : null
  }
  /** WO-2090: an armed Shell whose click lands on a flat face of the STL
   *  opens Shell on the STL with that face to open (the kernel pick stands
   *  down). */
  const startStlShellAt = (clientX: number, clientY: number): boolean => {
    const face = stlFlatFaceAt(clientX, clientY)
    if (face === null || stlBody === null) return false
    void cancelShellPreviewSession()
    finishShellInteraction()
    setDressUpPickMode({ kind: 'none' })
    stlTools.close()
    setDialog({ kind: 'stl-shell', faces: [face] })
    notify('info', workbenchText('SolidsWorkbenchPage.shellOnOpeningThe1Selected', { name: String(stlBody.name), label: String(face.label) }))
    return true
  }
  /** WO-2090: with Shell open on the STL, a click on a flat face opens it too,
   *  or keeps it closed again. */
  const toggleStlShellFaceAt = (clientX: number, clientY: number): void => {
    if (dialog.kind !== 'stl-shell') return
    const face = stlFlatFaceAt(clientX, clientY)
    if (face === null) return
    const removing = dialog.faces.some((f) => f.id === face.id)
    const faces = removing ? dialog.faces.filter((f) => f.id !== face.id) : [...dialog.faces, face]
    setDialogState((current) => current.kind === 'stl-shell' ? { ...current, faces } : current)
    notify('info', workbenchText('SolidsWorkbenchPage.theSelected', { value1: String(removing ? workbenchText('SolidsWorkbenchPage.keepingClosed') : workbenchText('SolidsWorkbenchPage.opening')), label: String(face.label), length: String(faces.length) }))
  }
  /** WO-2090: an armed Draft whose click lands on a flat face of the STL
   *  opens Draft on the STL with that face as its neutral face. */
  const startStlDraftAt = (clientX: number, clientY: number): boolean => {
    const face = stlFlatFaceAt(clientX, clientY)
    if (face === null || stlBody === null) return false
    void cancelDraftPreviewSession()
    setDressUpPickMode({ kind: 'none' })
    stlTools.close()
    setDialog({ kind: 'stl-draft', neutral: face, step: 'neutral', faces: [] })
    notify('info', workbenchText('SolidsWorkbenchPage.draftOnNeutralFaceThe', { name: String(stlBody.name), label: String(face.label) }))
    return true
  }
  /** WO-2090: with Draft open on the STL, a click picks the neutral face (its
   *  first step), then adds a face to draft or takes one back. */
  const pickStlDraftFaceAt = (clientX: number, clientY: number): void => {
    if (dialog.kind !== 'stl-draft') return
    const face = stlFlatFaceAt(clientX, clientY)
    if (face === null) return
    if (dialog.step === 'neutral') {
      setDialogState((current) => current.kind === 'stl-draft'
        ? { ...current, neutral: face, faces: current.faces.filter((f) => f.id !== face.id) }
        : current)
      notify('info', workbenchText('SolidsWorkbenchPage.draftNeutralFaceThe', { label: String(face.label) }))
      return
    }
    if (face.id === dialog.neutral.id) return
    const removing = dialog.faces.some((f) => f.id === face.id)
    const faces = removing ? dialog.faces.filter((f) => f.id !== face.id) : [...dialog.faces, face]
    setDialogState((current) => current.kind === 'stl-draft' ? { ...current, faces } : current)
    notify('info', workbenchText('SolidsWorkbenchPage.theToDraft', { value1: String(removing ? workbenchText('SolidsWorkbenchPage.removed') : workbenchText('SolidsWorkbenchPage.added')), label: String(face.label), length: String(faces.length) }))
  }
  /** WO-2089 / WO-2090: what the STL Hole, Chamfer, Shell and Draft dialogs
   *  show of their preview - the STL tool session's boolean-body preview. */
  const stlShapePreviewState: ChamferPreviewState = stlTools.session.kind !== 'boolean'
    ? { status: 'idle' }
    : stlTools.session.preview.kind === 'failed'
      ? { status: 'refused', message: stlTools.session.preview.message }
      : { status: stlTools.session.preview.kind === 'building' ? 'pending' : stlTools.session.preview.kind }
  /** WO-2090: the Draft dialog's neutral-face frame on the STL, in the part's
   *  own coordinates (the frame its pull direction and neutral plane come
   *  from). */
  const stlDraftNeutralFrame = (() => {
    const model = stlBodyRef.current?.model
    if (dialog.kind !== 'stl-draft' || model === undefined) return undefined
    try {
      const { point, normal } = stlFaceRef(model, dialog.neutral)
      return { origin: { x: point[0], y: point[1], z: point[2] }, normal: { x: normal[0], y: normal[1], z: normal[2] } }
    } catch {
      return undefined
    }
  })()
  const anyPickModeArmed =
    sketchMode.kind !== 'none' ||
    pushPullMode.kind !== 'none' ||
    dressUpPickMode.kind !== 'none' ||
    nPickArmed ||
    resizeHolePickMode.kind !== 'none' ||
    booleanBodyPickRole !== null ||
    section.state.dragEnabled
  const modelingSections: RailSection[] = [
    {
      id: 'sketch',
      title: workbenchText('SolidsWorkbenchPage.sketch'),
      tools: [
        {
          testId: 'workbench-new-sketch', label: workbenchText('SolidsWorkbenchPage.newSketch'), icon: PenTool,
          disabled: anyPickModeArmed,
          // WO SKETCH-PLANE-INWORKSPACE (Operator Q-68 item 4): "New sketch" arms the plane pick ENTIRELY
          // in the workspace -- no modal step. The three labeled base-plane glyphs light up and the
          // operator clicks XY/XZ/YZ directly (SKC-15B's SketchPlaneDialog chooser is removed).
          onClick: () => runAfterResizeHoleToolSwitch(armBasePlanePick),
        },
        ...(reattachTarget !== undefined && sketchMode.kind === 'none'
          ? [{
              testId: 'workbench-reattach-face', label: workbenchText('SolidsWorkbenchPage.reattach'), icon: Link, title: workbenchText('SolidsWorkbenchPage.reattachFace'),
              onClick: () => runAfterResizeHoleToolSwitch(() => setSketchMode({ kind: 'pick-face', forDatumId: reattachTarget })),
            }]
          : []),
      ],
    },
    {
      id: 'create',
      title: workbenchText('SolidsWorkbenchPage.create'),
      tools: [
        { testId: 'workbench-extrude', label: workbenchText('SolidsWorkbenchPage.extrude'), icon: ArrowUpFromLine, disabled: availableSketches.length === 0, onClick: () => runAfterResizeHoleToolSwitch(() => setDialog({ kind: 'extrude', mode: 'create', treeSketchPick: treeSketchPickForCreate() })) },
        { testId: 'workbench-revolve', label: workbenchText('SolidsWorkbenchPage.revolve'), icon: Rotate3d, disabled: availableSketches.length === 0, onClick: () => runAfterResizeHoleToolSwitch(() => setDialog({ kind: 'revolve', mode: 'create', treeSketchPick: treeSketchPickForCreate() })) },
        { testId: 'workbench-sweep', label: workbenchText('SolidsWorkbenchPage.sweep'), icon: cadIcon('sweep'), disabled: availableSketches.length === 0, onClick: () => runAfterResizeHoleToolSwitch(() => setDialog({ kind: 'sweep', mode: 'create', treeSketchPick: treeSketchPickForCreate() })) },
        { testId: 'workbench-loft', label: workbenchText('SolidsWorkbenchPage.loft'), icon: cadIcon('loft'), disabled: availableSketches.length < 2, onClick: () => runAfterResizeHoleToolSwitch(() => setDialog({ kind: 'loft', mode: 'create', treeSketchPick: treeSketchPickForCreate() })) },
        // WO UI-51A-R2 (audit MAJOR): gated on the LIVE count -- two consumed
        // bodies plus zero live ones must not enable a dialog that can only
        // offer stale targets (currentLiveBodyIds is the same live-body
        // source liveBodyOptions/the extrude target picker already use).
        // WO-1961: an open STL is a Boolean target on its own - its tool is a
        // box or cylinder made in the dialog.
        {
          testId: 'workbench-form', label: workbenchText('SolidsWorkbenchPage.form'), icon: FormIcon,
          title: workbenchText('SolidsWorkbenchPage.formShapeASmoothOrganicBodyFromAControl'),
          onClick: () => runAfterResizeHoleToolSwitch(() => {
            stlTools.close()
            setDialog({ kind: 'none' })
            // B-07: a pending New sketch plane pick ends (its prompt stayed over the Form view), and
            // the console's line says what is armed now instead of that pick's stale prompt
            cancelBasePlanePick()
            openForm()
            notify('info', workbenchText('SolidsWorkbenchPage.formOpened'))
          }),
        },
        {
          testId: 'workbench-relief', label: workbenchText('SolidsWorkbenchPage.relief'), icon: ReliefIcon,
          disabled: currentLiveBodyIds.length === 0,
          // WO-2820: the open STL alone cannot take a relief yet - the button says why
          title: currentLiveBodyIds.length === 0 && stlBody !== null
            ? workbenchText('SolidsWorkbenchPage.reliefNotOnAMeshYet', { name: String(stlBody.name) })
            : workbenchText('SolidsWorkbenchPage.reliefEmbossOrEngraveAPictureIntoAFlat'),
          onClick: () => runAfterResizeHoleToolSwitch(() => {
            stlTools.close()
            setDialog({ kind: 'none' })
            cancelBasePlanePick()
            openRelief()
            notify('info', workbenchText('SolidsWorkbenchPage.reliefOpened'))
            // the picked face is the relief's now: its selection tint would sit over the preview
            bridgeSessionRef.current?.selection.clearSelection()
            setSelectedBodyRowId(null)
          }),
        },
        {
          testId: 'workbench-boolean', label: workbenchText('SolidsWorkbenchPage.boolean'), icon: Combine,
          disabled: currentLiveBodyIds.length < 2 && stlBody === null,
          onClick: () => runAfterResizeHoleToolSwitch(() => {
            stlTools.close()
            setDialog({ kind: 'boolean', mode: 'create' })
          }),
        },
        {
          // WO-3246: linear copies of a whole body.
          testId: 'workbench-body-copies', label: bodyCopiesText('title'), icon: FeaturePatternIcon,
          disabled: anyPickModeArmed || currentLiveBodyIds.length === 0,
          active: dialog.kind === 'body-copies',
          onClick: () => runAfterResizeHoleToolSwitch(() => { stlTools.close(); setDialog({ kind: 'body-copies', mode: 'create' }) }),
        },
        {
          // WO-3247: Feature pattern repeats the Hole selected in the feature
          // tree in a straight row on a body that contains it.
          testId: 'workbench-feature-pattern', label: featurePatternText('railLabel'), icon: FeaturePatternIcon,
          // WO-3248/WO-3249 (main): a blind Extrude cut seeds a row too; a Hole also goes around an axis
          title: selectedOpType === 'hole' ? circularPatternText('railTip') : selectedOpType === 'extrude' ? cutPatternText('railTip') : cutPatternText('noSeed'),
          disabled: anyPickModeArmed || (selectedOpType !== 'hole' && selectedOpType !== 'extrude') || selectedId === null,
          active: dialog.kind === 'feature-pattern',
          onClick: () => runAfterResizeHoleToolSwitch(() => {
            if (selectedId === null || (selectedOpType !== 'hole' && selectedOpType !== 'extrude')) return
            stlTools.close()
            setDialog({ kind: 'feature-pattern', mode: 'create', seedFeatureId: selectedId })
          }),
        },
      ],
    },
    {
      id: 'construct',
      title: workbenchText('SolidsWorkbenchPage.construct'),
      tools: [
        {
          testId: 'workbench-offset-plane',
          label: workbenchText('SolidsWorkbenchPage.offsetPlane'),
          icon: cadIcon('offset-plane'),
          disabled: anyPickModeArmed,
          title: selectedFacePickRef.current === null
            ? workbenchText('SolidsWorkbenchPage.createASignedOffsetFromABaseOrConstruction')
            : workbenchText('SolidsWorkbenchPage.createASignedOffsetFromTheSelectedPlanarFace'),
          onClick: openOffsetPlaneCreate,
        },
      // Midplane and At angle open the same construction-plane dialog, so they take Offset plane's state as is
      ].flatMap((offsetPlaneTool) => [
        offsetPlaneTool,
        {
          ...offsetPlaneTool,
          testId: 'workbench-midplane',
          label: workbenchText('SolidsWorkbenchPage.midplane'),
          icon: cadIcon('midplane'),
          title: workbenchText('SolidsWorkbenchPage.aPlaneHalfwayBetweenTwoPlanesOrPlanarFaces'),
          onClick: () => openOffsetPlaneCreate('midplane'),
        },
        {
          ...offsetPlaneTool,
          testId: 'workbench-angle-plane',
          label: workbenchText('SolidsWorkbenchPage.atAngle'),
          icon: cadIcon('angle-plane'),
          title: workbenchText('SolidsWorkbenchPage.planeAtAngleAPlaneOrPlanarFaceTurned'),
          onClick: () => openOffsetPlaneCreate('angle'),
        },
        {
          ...offsetPlaneTool,
          testId: 'workbench-axis',
          label: workbenchText('SolidsWorkbenchPage.axis'),
          icon: cadIcon('axis-datum'),
          title: workbenchText('SolidsWorkbenchPage.axisThroughACylinderOrHoleAlongAnEdge'),
          onClick: () => openAxisCreate(),
        },
        {
          ...offsetPlaneTool,
          testId: 'workbench-plane-through',
          label: workbenchText('SolidsWorkbenchPage.planeThrough'),
          icon: cadIcon('plane-through'),
          title: workbenchText('SolidsWorkbenchPage.aPlaneThroughThreePointsOrThroughTwoEdges'),
          onClick: () => openPickedPlaneCreate('three-points'),
        },
        {
          ...offsetPlaneTool,
          testId: 'workbench-tangent-plane',
          label: workbenchText('SolidsWorkbenchPage.tangentPlane'),
          icon: cadIcon('tangent-plane'),
          title: workbenchText('SolidsWorkbenchPage.aPlaneTangentToACylinderOrShaftTouching'),
          onClick: () => openPickedPlaneCreate('tangent'),
        },
        // LATER-6: the rest of the Plane palette's ways, each a tool of its own
        {
          ...offsetPlaneTool,
          testId: 'workbench-plane-two-edges',
          label: planeWaysText('planeTwoEdges'),
          icon: cadIcon('plane-through'),
          title: workbenchText('ConstructDatumDialog.clickTwoEdgesInTheViewportARoundEdge'),
          onClick: () => openPickedPlaneCreate('two-edges'),
        },
        {
          ...offsetPlaneTool,
          testId: 'workbench-plane-point-parallel',
          label: planeWaysText('planePointParallel'),
          icon: cadIcon('plane-through'),
          title: planeWaysText('hintPointParallel'),
          onClick: () => openPickedPlaneCreate('point-parallel'),
        },
        {
          ...offsetPlaneTool,
          testId: 'workbench-plane-edge-normal',
          label: planeWaysText('planeEdgeNormal'),
          icon: cadIcon('plane-through'),
          title: planeWaysText('hintEdgeNormal'),
          onClick: () => openPickedPlaneCreate('edge-normal'),
        },
        {
          ...offsetPlaneTool,
          testId: 'workbench-point',
          label: workbenchText('SolidsWorkbenchPage.point'),
          icon: cadIcon('point-datum'),
          title: workbenchText('SolidsWorkbenchPage.pointAtAVertexAtACircleSCentre'),
          onClick: () => openPointCreate(),
        },
      ]),
    },
    {
      id: 'modify',
      title: workbenchText('SolidsWorkbenchPage.modify'),
      tools: [
        {
          testId: 'workbench-push-pull', label: workbenchText('SolidsWorkbenchPage.pushPull2'), icon: Move3D,
          // WO-1936: an STL open in this screen is a body Push/Pull edits too.
          disabled: sketchMode.kind !== 'none' || dressUpPickMode.kind !== 'none' || resizeHolePickMode.kind !== 'none' || (availableBodies.length === 0 && stlBody === null),
          active: pushPullMode.kind !== 'none' || stlTools.session.kind === 'push-pull',
          onClick: () => {
            if (pushPullMode.kind !== 'none') return void handlePushPullCancel()
            if (stlTools.session.kind === 'push-pull') return stlTools.close()
            stlTools.close()
            // A flat face of the STL already selected starts on it; otherwise
            // arm, and the next pick decides (STL face or kernel face).
            const picked = selectedStlFeatureFor('push-pull')
            if (picked !== null) return stlTools.start('push-pull', picked)
            // P1-91: a face selected before Push/pull opened is its face, taken where it was clicked
            const { pre, face, note } = preselect('push-pull')
            setPushPullMode(note === undefined ? { kind: 'arm' } : { kind: 'arm', note })
            if (pre.kind === 'fill' && face !== null) {
              void handlePushPullPick({ clientX: face.clientX, clientY: face.clientY }, { ownerId: pre.ownerId, faceId: pre.ids[0], ray: face.ray, point: face.point })
            }
          },
        },
        ...([
          { feature: 'fillet' as const, icon: cadIcon('fillet') },
          { feature: 'chamfer' as const, icon: cadIcon('chamfer') },
          { feature: 'shell' as const, icon: cadIcon('shell') },
          { feature: 'draft' as const, icon: TriangleRight },
          { feature: 'hole' as const, icon: Drill },
        ].map(({ feature, icon }) => ({
          testId: `workbench-${feature}`,
          label: feature.charAt(0).toUpperCase() + feature.slice(1),
          icon,
          // WO-1936: Fillet also changes an STL blend's radius.
          // WO-2089: Chamfer and Hole also make their edit on an STL.
          // WO-2090: so do Shell and Draft - every one of these edits an STL.
          disabled: anyPickModeArmed ||
            (availableBodies.length === 0 && stlBody === null),
          active: (dressUpPickMode.kind !== 'none' && dressUpPickMode.feature === feature) ||
            (feature === 'fillet' && (dialog.kind === 'stl-fillet' || stlTools.session.kind === 'fillet')) ||
            (feature === 'chamfer' && (dialog.kind === 'stl-chamfer' || stlTools.session.kind === 'chamfer')) ||
            (feature === 'hole' && dialog.kind === 'stl-hole') ||
            (feature === 'shell' && dialog.kind === 'stl-shell') ||
            (feature === 'draft' && dialog.kind === 'stl-draft'),
          onClick: () => {
            if ((feature === 'fillet' && stlTools.session.kind === 'fillet') || (feature === 'chamfer' && stlTools.session.kind === 'chamfer')) return stlTools.close()
            if ((feature === 'chamfer' && dialog.kind === 'stl-chamfer') || (feature === 'fillet' && dialog.kind === 'stl-fillet') || (feature === 'hole' && dialog.kind === 'stl-hole') ||
              (feature === 'shell' && dialog.kind === 'stl-shell') || (feature === 'draft' && dialog.kind === 'stl-draft')) {
              return closeStlCreateTool()
            }
            if (dialog.kind === 'stl-chamfer' || dialog.kind === 'stl-fillet' || dialog.kind === 'stl-hole' || dialog.kind === 'stl-shell' || dialog.kind === 'stl-draft') {
              setDialog({ kind: 'none' })
            }
            stlTools.close()
            if (feature === 'fillet' || feature === 'chamfer') {
              const picked = selectedStlFeatureFor(feature)
              if (picked !== null) return stlTools.start(feature, picked)
            }
            if (feature === 'fillet') {
              filletPreviewSelectionRestoreRef.current = {
                selected: [...pickHighlightSelectionRef.current.selection],
                hovered: pickHighlightSelectionRef.current.hovered,
              }
              pickHighlightSelectionRef.current.clearSelection()
              pickHighlightSelectionRef.current.setHover(null)
              bumpUi4Repaint()
              setDialog({ kind: 'fillet', mode: 'create', edgeIds: [] })
            }
            if (feature === 'chamfer') {
              chamferPreviewSelectionRestoreRef.current = {
                selected: [...pickHighlightSelectionRef.current.selection],
                hovered: pickHighlightSelectionRef.current.hovered,
              }
              pickHighlightSelectionRef.current.clearSelection()
              pickHighlightSelectionRef.current.setHover(null)
              bumpUi4Repaint()
              setDialog({ kind: 'chamfer', mode: 'create', edgeIds: [] })
            }
            if (feature === 'shell') {
              shellPreviewSelectionRestoreRef.current = {
                selected: [...pickHighlightSelectionRef.current.selection],
                hovered: pickHighlightSelectionRef.current.hovered,
              }
              pickHighlightSelectionRef.current.clearSelection()
              pickHighlightSelectionRef.current.setHover(null)
              bumpUi4Repaint()
              setDialog({ kind: 'shell', mode: 'create', faceIds: [] })
            }
            // P1-91 (the owner 11-22): the edges or faces selected before the tool opened are its first picks
            let preNote: string | undefined
            if (feature !== 'hole') {
              const { pre, face, note } = preselect(feature)
              preNote = note
              const draftFrame = feature === 'draft' && pre.kind === 'fill' && face !== null
                ? draftFaceFrameFromMesh(meshesRef.current.get(pre.ownerId), face.ray, face.point)
                : undefined
              if (pre.kind === 'fill' && (feature !== 'draft' || draftFrame !== undefined)) {
                pickHighlightSelectionRef.current.selectMany(pre.ids)
                pickHighlightSelectionRef.current.setHover(null)
                bumpUi4Repaint()
                setDressUpPickMode({
                  kind: 'armed',
                  feature,
                  ownerId: pre.ownerId,
                  ids: [...pre.ids],
                  ...(note === undefined ? {} : { note }),
                  ...(feature === 'draft' && draftFrame !== undefined ? { draftStep: 'neutral' as const, draftFaceFrames: { [pre.ids[0]]: draftFrame } } : {}),
                })
                return
              }
            }
            setDressUpPickMode(feature === 'draft'
              ? { kind: 'arm', feature, draftStep: 'neutral', ...(preNote === undefined ? {} : { note: preNote }) }
              : { kind: 'arm', feature, ...(preNote === undefined ? {} : { note: preNote }) })
          },
        }))),
        {
          testId: 'workbench-move-hole', label: workbenchText('MoveHoleEntry.title'), icon: CircleDot,
          title: workbenchText('MoveHoleEntry.hint'),
          active: (resizeHolePickMode.kind !== 'none' && resizeHolePickMode.field === 'move') || stlTools.session.kind === 'move-hole',
          disabled: otherPickModeArmed || (!resizeHoleAnyLiveBody && stlBody === null),
          onClick: () => {
            if (resizeHolePickMode.kind !== 'none' && resizeHolePickMode.field === 'move') return handleResizeHoleCancel()
            if (stlTools.session.kind === 'move-hole') return stlTools.close()
            runAfterResizeHoleToolSwitch(() => {
              stlTools.close()
              const picked = selectedStlFeatureFor('move-hole')
              if (picked !== null) stlTools.start('move-hole', picked)
              else beginResizeHoleInteraction('move')
            })
          },
        },
        {
          testId: 'workbench-resize-hole', label: workbenchText('SolidsWorkbenchPage.resizeHole'), icon: CircleDot,
          title: resizeHolePickMode.kind !== 'none'
            ? (resizeHoleRecognizing ? workbenchText('SolidsWorkbenchPage.resizeHoleRecognizingFeatures') : workbenchText('SolidsWorkbenchPage.clickARecognizedHoleInTheViewportToResize'))
            : resizeHoleAnyLiveBody
              ? workbenchText('SolidsWorkbenchPage.resizeHoleClickARecognizedHoleInTheViewport')
              : workbenchText('SolidsWorkbenchPage.resizeHoleNoLiveBody'),
          // Tier A in the existing Modify section; this fills the section's
          // existing third-row empty cell rather than adding a new rail row.
          // WO UI-58: re-click-to-disarm toggle (own state excluded from the
          // disabled test, matching push-pull's own button above) -- armed
          // whenever >=1 live body exists (P5, no single-owner requirement).
          // WO-1936: an STL's holes resize here too.
          active: (resizeHolePickMode.kind !== 'none' && resizeHolePickMode.field !== 'move') || stlTools.session.kind === 'resize-hole',
          disabled: otherPickModeArmed || (resizeHolePickMode.kind === 'none' && !resizeHoleAnyLiveBody && stlBody === null),
          onClick: () => {
            if (resizeHolePickMode.kind !== 'none') return handleResizeHoleCancel()
            if (stlTools.session.kind === 'resize-hole') return stlTools.close()
            stlTools.close()
            const picked = selectedStlFeatureFor('resize-hole')
            if (picked !== null) stlTools.start('resize-hole', picked, undefined, stlSelection?.kind === 'feature' ? stlSelection.facet : undefined)
            else beginResizeHoleInteraction()
          },
        },
        {
          testId: 'workbench-defeature', label: workbenchText('SolidsWorkbenchPage.defeature'), icon: Eraser,
          // WO-1936: with the STL selected (or no kernel body to defeature),
          // Defeature opens on the STL's recognised features.
          disabled: defeatureOwnerId === undefined && stlBody === null,
          title: stlBody !== null && (stlSelection !== null || defeatureOwnerId === undefined)
            ? workbenchText('SolidsWorkbenchPage.removeRecognizedFeaturesFrom', { name: String(stlBody.name) })
            : (defeatureDisabledReason ?? workbenchText('SolidsWorkbenchPage.deleteRecognizedFaceGroupsAndHealTheBody')),
          onClick: () => {
            if (stlBody !== null && (stlSelection !== null || defeatureOwnerId === undefined)) {
              runAfterResizeHoleToolSwitch(() => stlTools.start('defeature', selectedStlFeatureFor('defeature')))
              return
            }
            stlTools.close()
            handleDefeatureClick()
          },
        },
        {
          // WO-3244: Mirror one solid across a plane (replace original, or
          // WO-3245 New body). An open mesh that is not a solid is not
          // offered; the dialog says why.
          testId: 'workbench-mirror', label: mirrorText('railLabel'), icon: MirrorIcon,
          title: currentLiveBodyIds.length === 0 && stlBody !== null ? mirrorText('meshNeedsExactBody') : mirrorCopyText('railTip'),
          disabled: anyPickModeArmed || currentLiveBodyIds.length === 0,
          active: dialog.kind === 'mirror',
          onClick: () => runAfterResizeHoleToolSwitch(() => {
            stlTools.close()
            setDialog({ kind: 'mirror', mode: 'create' })
          }),
        },
        {
          testId: 'workbench-edit-feature', label: workbenchText('SolidsWorkbenchPage.edit'), icon: Pencil,
          // WO UI-80: push/pull is editable-after-the-fact (AM4), so the toolbar
          // Edit button enables for it too -- keeping this gate in lockstep with
          // editEntryFor's onEdit set (extrude/revolve/boolean/fillet/chamfer/shell/draft/hole/pushPull/package-sketch),
          // the SAME resolver this button's onClick and the tree menu both call.
          disabled: !modelStlMeshEdits?.some((record) => stlEditRowId(record.id) === selectedId && (record.kind === MOVE_FLAT_FACE_KIND || record.kind === MOVE_HOLE_KIND)) && selectedOpType !== 'extrude' && selectedOpType !== 'revolve' && selectedOpType !== 'boolean' && selectedOpType !== 'fillet' && selectedOpType !== 'chamfer' && selectedOpType !== 'shell' && selectedOpType !== 'draft' && selectedOpType !== 'hole' && selectedOpType !== 'pushPull' && selectedOpType !== 'sweep' && selectedOpType !== 'loft' && selectedOpType !== 'defeature' && selectedOpType !== 'resizeHole' && selectedOpType !== 'bodyCopies' && selectedOpType !== 'bodyTransform' && selectedOpType !== 'featurePattern' && !selectedIsPackageSketch && !selectedIsOffsetPlane && !selectedIsAxis && !selectedIsPoint,
          // WO UI-18 (D3): routed through editEntryFor -- the SAME per-node
          // resolver the tree context menu's own "Edit..." item calls, so this
          // button and that menu item are provably the SAME code path, not two
          // parallel ones that could drift.
          onClick: () => {
            if (selectedId === null) return
            const entry = editEntryFor(selectedId)
            if (entry !== undefined && 'onEdit' in entry) entry.onEdit()
          },
        },
      ],
    },
    {
      id: 'document',
      title: workbenchText('SolidsWorkbenchPage.document'),
      tools: [
        { testId: 'workbench-undo', label: workbenchText('SolidsWorkbenchPage.undo'), icon: Undo2, disabled: !history.canUndo(), onClick: handleUndo },
        { testId: 'workbench-redo', label: workbenchText('SolidsWorkbenchPage.redo'), icon: Redo2, disabled: !history.canRedo(), onClick: handleRedo },
        // WO INT-6A (deliverable #1): beside Export -- import STEP into the SAME
        // Document rail group its export counterpart lives in (no new UI pattern,
        // COHESION-STANDARD item 2). The real affordance is the hidden file input
        // below (importStepInputRef); this button just opens its picker, same
        // click-through shape a styled upload button always uses.
        { testId: 'workbench-import-step', label: workbenchText('SolidsWorkbenchPage.import'), icon: Upload, title: workbenchText('SolidsWorkbenchPage.importSTEP'), onClick: handleImportStepClick },
        { testId: 'workbench-export-step', label: workbenchText('SolidsWorkbenchPage.export'), icon: cadIcon('export-step'), title: workbenchText('SolidsWorkbenchPage.exportSTEP'), disabled: availableBodies.length === 0, onClick: () => void handleExportStepClick() },
        // WO MODEL-WORKSPACE-STL-EXPORT: one-click STL export in the SAME
        // Document rail group, immediately after Export STEP -- reuses the
        // SAME .sketch-tool-btn pattern (no new UI pattern, COHESION-STANDARD
        // item 2), no dialog (a single-click download, exactly like Export
        // STEP). Same availableBodies affordance gate as Export STEP; named
        // failures surface on the existing workbench-export-error strip.
        { testId: 'workbench-export-stl', label: 'STL', icon: cadIcon('export-stl'), title: workbenchText('SolidsWorkbenchPage.exportSTL'), disabled: availableBodies.length === 0, onClick: () => void handleExportStlClick() },
        // WO UI-24 (Operator Q-17): same Document-section rail-tool shape as Export STEP above --
        // reuses the SAME .sketch-tool-btn pattern (no new UI pattern, COHESION-STANDARD item 2),
        // no dialog (a single-click download, exactly like Export STEP has no dialog either).
        { testId: 'workbench-debug-export', label: workbenchText('SolidsWorkbenchPage.debugExport'), icon: Bug, title: workbenchText('SolidsWorkbenchPage.downloadADebugSceneSnapshotJSON'), onClick: handleDebugExportClick },
      ],
    },
  ]

  /** UI-67/UI-93: the visible marker is an anchor, not a pixel-perfect gate.
   *  Resolve the same projected candidates from canvas pointer events so a
   *  nearby click selects the sketch point instead of falling through to an
   *  unrelated workbench canvas action. */
  const holePointCandidateAt = (clientX: number, clientY: number): HoleSnapCandidate | null => {
    if (dialog.kind !== 'hole' || dialog.mode !== 'create' || dialog.snapCandidates.length === 0) return null
    const canvas = canvasRef.current
    const runtime = runtimeRef.current
    if (canvas === null || runtime === null) return null
    const rect = canvas.getBoundingClientRect()
    return pickProjectedHolePoint(
      dialog.snapCandidates,
      (point) => runtime.projectToCanvas(point),
      { x: clientX - rect.left, y: clientY - rect.top },
    )
  }

  const setHolePointHover = (candidate: HoleSnapCandidate | null): void => {
    if (dialog.kind !== 'hole' || dialog.mode !== 'create') return
    const hoveredSnapId = candidate?.id ?? null
    if (dialog.hoveredSnapId === hoveredSnapId) return
    setDialogState((current) => current.kind === 'hole' && current.mode === 'create'
      ? { ...current, hoveredSnapId }
      : current)
  }

  // WO SR-3: the section-plane viewport drag's single owner lives outside this page (see
  // useSectionPlaneDrag's own header) -- the canvas below carries no onPointerDown/Up/Cancel/Leave
  // of its own any more. `enabled` is the exact same combined gate WO UI-43's inline handler used.
  // `onLeave` preserves WO UI-67's unconditional hole-hover clear that later rode along on the same
  // handler.
  useSectionPlaneDrag({
    domElement: canvasRef.current,
    enabled:
      section.state.dragEnabled &&
      section.state.enabled &&
      runtimeState !== null &&
      currentLiveBodyIds.length > 0,
    section,
    onLeave: () => setHolePointHover(null),
  })

  const featureCount = visibleFeatureTreeOrder(dag).length + (modelStlMeshEdits?.length ?? 0)

  // WO GEO-UNIFY-S1b: the workspace header's own data -- see
  // ModelWorkspaceHeader.tsx's header comment for the full design and the
  // save-correctness citation for `openModelItem` (the switcher's action).
  // `?? []`/`?.find` are plain render-body derivations, not selector return
  // values -- the INT-MODEL-UNIFY-fixed unstable-selector hazard is about a
  // NEW ARRAY LITERAL returned FROM a `useCamStore` selector callback itself
  // (defeats the store's Object.is subscription check); reading the raw
  // `project.modelItems` reference here, then deriving locally, carries none
  // of that risk (PropertiesPanel.tsx's ModelItemPlacementProperties uses the
  // identical pattern).
  const workspaceModelItems = useCamStore((s) => s.project.modelItems)
  const workspaceActiveModelItemId = useCamStore((s) => s.activeModelItemId)
  const renameModelItemAction = useCamStore((s) => s.renameModelItem)
  const openModelItemAction = useCamStore((s) => s.openModelItem)
  const addModelItemAction = useCamStore((s) => s.addModelItem)
  const finishModelItemAction = useCamStore((s) => s.finishModelItem)

  // NAV-BODY-ROW (paths 1+2): the SAME two store actions DesignTree.tsx's own
  // row click already uses to select+switch (setSelectedGeometry + setWorkspace,
  // DesignTree.tsx:630) -- reused, not reinvented. `bodyCamRowByBodyId` is the
  // forward lookup (findModelBodyGeometryRow, src/lib/cam/modelBodyAdapter.ts)
  // every affordance below gates itself on, so the context menu and the inline
  // icon can never disagree about which bodies are navigable.
  //
  // Deliberately NOT a `useCamStore((s) => s.project.geometry)` SUBSCRIPTION
  // (found + fixed post-commit, coordinator bisect dc9dd534a): this giant
  // component had NO prior subscription to that store slice, and adding one
  // made it re-render on every CAM-geometry write anywhere in the app --
  // including the SAME regen pass that models a body (syncCamModelBodies
  // writes `project.geometry` mid-regen). That extra render landed at exactly
  // the wrong moment relative to the mass-properties effect's async settle
  // (`massBusy`, ~L3298), reopening it right as a caller's own `waitFor` +
  // synchronous read raced it -- a real, observable regression (WO
  // UI-24-R1's `SolidsWorkbenchPage.debugExport.test.tsx` "clean scene ->
  // skipped: []" contract), not a test that needed updating. `bodies` (this
  // page's OWN regen-driven state, `refreshBodiesList`) already changes on
  // the exact same regen pass `syncModelBodies` writes on -- reading the
  // store IMPERATIVELY (`getState()`, a snapshot, not a subscription) inside
  // the memo, keyed off `bodies` instead, gets the identical fresh-enough
  // result with zero extra render.
  const setWorkspaceAction = useCamStore((s) => s.setWorkspace)
  const setSelectedGeometryAction = useCamStore((s) => s.setSelectedGeometry)
  const bodyCamRowByBodyId = useMemo(() => {
    const geometry = useCamStore.getState().project.geometry
    const map = new Map<string, string>()
    for (const b of bodies) {
      const row = findModelBodyGeometryRow(geometry, b.bodyId, modelItemId)
      if (row !== undefined) map.set(b.bodyId, row.id)
    }
    return map
  }, [bodies, modelItemId])
  const handleShowBodyInCam = useCallback((bodyId: string): void => {
    const geoId = bodyCamRowByBodyId.get(bodyId)
    if (geoId === undefined) return
    setSelectedGeometryAction(geoId)
    setWorkspaceAction('cam')
    // Mirrors DesignTree.tsx's own row-click 3D-viewport highlight
    // (getVp()?.setSelectedPart) -- the CAM viewport publishes this handle on
    // `window` whenever it is mounted; harmless no-op when it is not.
    ;(window as unknown as { __cncViewport?: { setSelectedPart?: (id: string | null) => void } })
      .__cncViewport?.setSelectedPart?.(geoId)
  }, [bodyCamRowByBodyId, setSelectedGeometryAction, setWorkspaceAction])
  const workspaceHeaderActiveItem = workspaceActiveModelItemId === null ? null : {
    id: workspaceActiveModelItemId,
    name: workspaceModelItems?.find((m) => m.id === workspaceActiveModelItemId)?.name
      ?? (workspaceActiveModelItemId === LEGACY_MODEL_ITEM_ID ? workbenchText('SolidsWorkbenchPage.model') : workspaceActiveModelItemId),
  }
  const workspaceHeaderItems = (workspaceModelItems ?? []).map((m) => ({ id: m.id, name: m.name }))
  // WO-2120: Finish says so, so the last Model-screen line (a Defeature's
  // "Removed ...") does not stay on Setup's console strip as if it were news.
  // WO-2994: where a drawing's source body stands right now. Read from the dag
  // on every render (a delete, suppress, rollback or undo re-renders the page),
  // so the drawing says what happened instead of drawing a blank sheet.
  // WO-3092: the STL kept as an STL is a body a drawing can be made of, as the
  // Bodies panel lists it. It reads its own mesh - the row's bytes with its
  // edit journal replayed, through the WO-2988 drawing adapter - so an edit
  // (a chamfer) redraws the views, and its key follows the journal.
  const stlDrawingBody: DrawingBody | null = stlBody === null || stlInModel ? null : (() => {
    const { geoId, bodyId, name } = stlBody
    const edits = modelStlMeshEdits
    const scope = { modelItemId, documentId: documentIdForProject(autosaveProjectId, modelItemId), lineageId: bodyId }
    return {
      bodyId,
      name,
      mesh: {
        key: `${geoId}|${modelStlDrawingJournalKey}`,
        read: async () => meshBodyRead(buildMeshDrawingSource({ scope, bytes: await loadCachedSTL(geoId), edits })),
      },
    }
  })()
  const drawingBodies = stlDrawingBody === null ? bodies : [...bodies, stlDrawingBody]
  const drawingSourceStatus = (lineageId: string): DrawingSourceStatus => {
    if (isStlModelBodyId(lineageId)) {
      if (stlDrawingBody?.bodyId === lineageId) return 'present'
      // The row is still in the project: its STL is just not open here (or went into a Boolean).
      return useCamStore.getState().project.geometry.some((g) => stlModelBodyId(g.id) === lineageId) ? 'closed' : 'deleted'
    }
    if (!dag.has(lineageId)) return 'deleted'
    if (dag.isEffectivelySuppressed(lineageId) || dag.isRolledBack(lineageId)) return 'off'
    if (scheduler.statusOf(lineageId) === 'failed') return 'failed'
    return 'present'
  }

  const finishModelItemWithLine = (): void => {
    if (workspaceHeaderActiveItem !== null) notify('info', workbenchText('SolidsWorkbenchPage.finishedBackToSetup', { name: String(workspaceHeaderActiveItem.name) }))
    void finishModelItemAction()
  }
  return {
    stlFlatFaceAt, startStlShellAt, toggleStlShellFaceAt, startStlDraftAt, pickStlDraftFaceAt,
    stlShapePreviewState, stlDraftNeutralFrame, anyPickModeArmed, modelingSections, holePointCandidateAt,
    setHolePointHover, featureCount, workspaceModelItems, workspaceActiveModelItemId, renameModelItemAction,
    openModelItemAction, addModelItemAction, finishModelItemAction, setWorkspaceAction,
    setSelectedGeometryAction, bodyCamRowByBodyId, handleShowBodyInCam, workspaceHeaderActiveItem,
    workspaceHeaderItems, stlDrawingBody, drawingBodies, drawingSourceStatus, finishModelItemWithLine,
  }
}
