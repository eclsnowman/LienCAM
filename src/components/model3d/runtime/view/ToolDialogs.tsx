// WO-3300 (UI M2 W2-7a): the tool dialogs and the push/pull gizmos.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { Vec3 } from '../../../../geom/geom-service'
import { isOffsetPlaneDatumPayload, isParentPlaneDefinition, isAxisDatumPayload, isPointDatumPayload } from '../../../../sketch3d'
import { featureLabel } from '../../bodyLineage'
import { AxisDialog, AXIS_TYPE_WORDS } from '../../dialogs/AxisDialog'
import { BooleanDialog } from '../../dialogs/BooleanDialog'
import { ConstructDatumDialog, PICKED_PLANE_TYPE_WORDS, PICKED_PLANE_HINTS, POINT_TYPE_WORDS, POINT_HINTS } from '../../dialogs/ConstructDatumDialog'
import { DefeatureDialog, defeatureRemovedLine } from '../../dialogs/DefeatureDialog'
import { DraftDialog } from '../../dialogs/DraftDialog'
import { ExtrudeDialog } from '../../dialogs/ExtrudeDialog'
import { HoleDialog } from '../../dialogs/HoleDialog'
import { LoftDialog } from '../../dialogs/LoftDialog'
import { MirrorDialog } from '../../dialogs/MirrorDialog'
import { BodyCopiesDialog } from '../../dialogs/BodyCopiesDialog'
import { FeaturePatternDialog } from '../../dialogs/FeaturePatternDialog'
import { nextId } from '../../dialogs/nextId'
import { OffsetPlaneDialog } from '../../dialogs/OffsetPlaneDialog'
import { ResizeHoleDialog, buildResizeHoleListRows } from '../../dialogs/ResizeHoleDialog'
import { RevolveDialog } from '../../dialogs/RevolveDialog'
import { SweepDialog } from '../../dialogs/SweepDialog'
import { PushPullGizmo } from '../../gizmos'
import type { WorkbenchScope } from '../scope'
import { axisDatumOptions, constructionPlaneConsumes, formatPushPullDraftNumber } from '../workbenchDiagnostics'
import { useContext, type ReactElement } from 'react'
import { InViewHostContext } from '../../inview/host'
import { useRestGate } from '../../inview/restGate'
import { textFor } from '../../../../i18n'
const planeWaysText = textFor('plane-ways.later6')

/** Review B-24: a new offset plane starts this far from its source. 0 mm stays allowed. */
const OFFSET_PLANE_START_MM = 10

export function ToolDialogs({ w }: { w: Pick<WorkbenchScope, 'STL_HOLE_RECORDED' | 'addConsoleEvent' | 'applyAxis' | 'applyOffsetPlane' | 'applyPickedPlane' | 'applyPointDatum' | 'applyStlBodyBoolean' | 'takeStlIntoModel' | 'availableSketches' | 'booleanBodyOptions' | 'booleanBodyPickRole' | 'bumpUi4Repaint' | 'cancelBooleanBodyPick' | 'cancelDefeaturePreviewSession' | 'cancelDraftPreviewSession' | 'cancelExtrudeEndTargetPick' | 'cancelExtrudeTargetPick' | 'canvasRef' | 'choosePickedPlaneParallel' | 'choosePointPlane' | 'closeStlCreateTool' | 'createPushPullTestDriver' | 'dag' | 'defeatureHoverKey' | 'defeaturePreviewFeedback' | 'defeatureSelectedKeys' | 'defeatureSelectedKeysRef' | 'defeatureVerdictsRef' | 'dialog' | 'draftPreviewState' | 'dressUpPickMode' | 'extrudeBodyOptions' | 'extrudePreviewState' | 'featurePayloadPreviewState' | 'handleFeaturePayloadPreview' | 'featurePatternBodyOptions' | 'featurePatternPreview' | 'handleFeaturePatternDialogPayload' | 'flipAwareOffsetPlaneDistance' | 'followAxisDialogValue' | 'followPickedPlaneValue' | 'guardExtrudeApply' | 'guardHoleApply' | 'guardRevolveApply' | 'handleDefeaturePreviewApply' | 'handleDefeatureRowHover' | 'handleDefeatureToggleKey' | 'handleDialogApplied' | 'handleDraftPreviewApply' | 'handleDraftPreviewIntent' | 'handleExtrudePreviewIntent' | 'handleHolePreviewIntent' | 'handleMirrorSelectionChange' | 'handleOffsetPlanePreviewIntent' | 'handleResizeHoleListSelect' | 'handleRevolvePreviewIntent' | 'handleStlDraftPreviewIntent' | 'handleStlHolePreviewIntent' | 'handleTreeSketchPickConsumed' | 'history' | 'holePreviewState' | 'mirrorBodyOptions' | 'bodyCopiesBodyOptions' | 'mirrorPreview' | 'offsetPlanePreviewState' | 'pickHighlightSelectionRef' | 'pushPullDraftText' | 'pushPullMode' | 'referencePlaneSources' | 'requestBooleanBodyPick' | 'requestExtrudeEndTargetPick' | 'requestExtrudeTargetPick' | 'resizeHoleVerdictsByBody' | 'revolvePreviewState' | 'runPushPullPreview' | 'runtimeRef' | 'selectOffsetPlaneSecondSource' | 'selectOffsetPlaneSource' | 'setAxisType' | 'setBooleanBodySelection' | 'setDialog' | 'setDialogState' | 'setDressUpPickMode' | 'setPickHoverInfo' | 'setPickedPlaneType' | 'setPointType' | 'setProfilePickPreview' | 'setPushPullDraftText' | 'setSelectedId' | 'setSweepPathPreview' | 'startProfilePick' | 'stlBody' | 'stlBooleanSeed' | 'stlDraftNeutralFrame' | 'stlInModel' | 'stlShapePreviewState' | 'stlTools' | 'stlToolsApply' | 'workbenchText'> }): ReactElement {
  // In-view handles (B3): under the New UI (a handle host), a Push/Pull drag previews only at rest
  const restFirst = useContext(InViewHostContext) !== null
  const pushPullGate = useRestGate()
  const {
    STL_HOLE_RECORDED, addConsoleEvent, applyAxis, applyOffsetPlane, applyPickedPlane, applyPointDatum,
    applyStlBodyBoolean, takeStlIntoModel, availableSketches, booleanBodyOptions, booleanBodyPickRole, bumpUi4Repaint,
    cancelBooleanBodyPick, cancelDefeaturePreviewSession, cancelDraftPreviewSession,
    cancelExtrudeEndTargetPick, cancelExtrudeTargetPick, canvasRef, choosePickedPlaneParallel, choosePointPlane, closeStlCreateTool,
    createPushPullTestDriver, dag, defeatureHoverKey, defeaturePreviewFeedback, defeatureSelectedKeys,
    defeatureSelectedKeysRef, defeatureVerdictsRef, dialog, draftPreviewState, dressUpPickMode,
    extrudeBodyOptions, extrudePreviewState, flipAwareOffsetPlaneDistance, followAxisDialogValue,
    followPickedPlaneValue, guardExtrudeApply, guardHoleApply, guardRevolveApply, handleDefeaturePreviewApply,
    handleDefeatureRowHover, handleDefeatureToggleKey, handleDialogApplied,
    featurePatternBodyOptions, featurePatternPreview, handleFeaturePatternDialogPayload, handleDraftPreviewApply,
    handleDraftPreviewIntent, handleExtrudePreviewIntent, handleHolePreviewIntent, handleMirrorSelectionChange,
    handleOffsetPlanePreviewIntent, handleResizeHoleListSelect, handleRevolvePreviewIntent,
    handleStlDraftPreviewIntent, handleStlHolePreviewIntent, handleTreeSketchPickConsumed, history,
    holePreviewState, mirrorBodyOptions, bodyCopiesBodyOptions, mirrorPreview, offsetPlanePreviewState, pickHighlightSelectionRef,
    pushPullDraftText, pushPullMode, referencePlaneSources, requestBooleanBodyPick,
    requestExtrudeEndTargetPick, requestExtrudeTargetPick, resizeHoleVerdictsByBody, revolvePreviewState,
    runPushPullPreview, runtimeRef, selectOffsetPlaneSecondSource, selectOffsetPlaneSource, setAxisType,
    setBooleanBodySelection, setDialog, setDialogState, setDressUpPickMode, setPickHoverInfo,
    setPickedPlaneType, setPointType, setProfilePickPreview, setPushPullDraftText, setSelectedId,
    featurePayloadPreviewState, handleFeaturePayloadPreview,
    setSweepPathPreview, startProfilePick, stlBody, stlBooleanSeed, stlDraftNeutralFrame, stlInModel,
    stlShapePreviewState, stlTools, stlToolsApply, workbenchText
  } = w
  return (
    <>
      {dialog.kind === 'offset-plane' && (() => {
        if (dialog.mode === 'create') {
          return (
            <OffsetPlaneDialog
              settingsScope={dag}
              mode="create"
              sources={dialog.sources}
              initialSourceId={dialog.initialSourceId}
              initialName={dialog.initialName}
              // review B-24: a new offset plane starts off its source, not lying on top of it
              initialDistance={OFFSET_PLANE_START_MM}
              initialFlipNormal={false}
              planeType={dialog.planeType ?? 'offset'}
              initialSecondSourceId={dialog.initialSecondSourceId}
              axisOptions={axisDatumOptions(dag)}
              onSourceChange={selectOffsetPlaneSource}
              onSecondSourceChange={selectOffsetPlaneSecondSource}
              onApply={applyOffsetPlane}
              onClose={() => setDialog({ kind: 'none' })}
              previewState={offsetPlanePreviewState}
              onPreviewIntent={handleOffsetPlanePreviewIntent}
            />
          )
        }
        const node = dag.getNode(dialog.featureId)
        if (node === undefined || !isOffsetPlaneDatumPayload(node.payload) || !isParentPlaneDefinition(node.payload.definition)) return null
        const { planeIds, axisId: hingeAxisId } = constructionPlaneConsumes(dag, node.consumes)
        const sourceId = planeIds[0] ?? ''
        const secondId = planeIds[1]
        const definition = node.payload.definition
        // an edit may turn about any axis made before this plane
        const upstreamAxes = axisDatumOptions(dag).filter((option) => dag.featureOrder().indexOf(option.id) < dag.featureOrder().indexOf(dialog.featureId) && !dag.transitiveConsumersOf(dialog.featureId).includes(option.id))
        return (
          <OffsetPlaneDialog
              settingsScope={dag}
            mode="edit"
            sources={[sourceId, ...(secondId === undefined ? [] : [secondId])].map((id) => ({ id, label: featureLabel(dag, id) }))}
            initialSourceId={sourceId}
            initialName={node.payload.name}
            initialDistance={definition.kind === 'offset' ? flipAwareOffsetPlaneDistance(definition.distance, definition.flipNormal) : 0}
            initialFlipNormal={definition.flipNormal}
            planeType={definition.kind}
            initialSecondSourceId={secondId}
            initialAngleDeg={definition.kind === 'angle' ? definition.angleDeg : undefined}
            initialHinge={definition.kind === 'angle' ? definition.hinge : undefined}
            initialHingeAxisId={hingeAxisId}
            axisOptions={upstreamAxes}
            onApply={applyOffsetPlane}

            onClose={() => setDialog({ kind: 'none' })}
            previewState={offsetPlanePreviewState}
            onPreviewIntent={handleOffsetPlanePreviewIntent}
          />
        )
      })()}
      {dialog.kind === 'axis' && (() => {
        if (dialog.mode === 'create') {
          return (
            <AxisDialog
              settingsScope={dag}
              mode="create"
              kind={dialog.axisType}
              initialName={dialog.initialName}
              initialFlip={false}
              picked={dialog.pick?.said ?? null}
              waitingForSecondPoint={dialog.firstPoint !== undefined}
              onKindChange={setAxisType}
              onValueChange={followAxisDialogValue}
              onApply={applyAxis}
              onClose={() => setDialog({ kind: 'none' })}
            />
          )
        }
        const node = dag.getNode(dialog.featureId)
        if (node === undefined || !isAxisDatumPayload(node.payload)) return null
        return (
          <AxisDialog
              settingsScope={dag}
            key={dialog.featureId}
            mode="edit"
            kind={node.payload.definition.kind}
            initialName={node.payload.name}
            initialFlip={node.payload.definition.flip}
            picked={AXIS_TYPE_WORDS[node.payload.definition.kind].toLowerCase()}
            onValueChange={followAxisDialogValue}

            onApply={applyAxis}
            onClose={() => setDialog({ kind: 'none' })}
          />
        )
      })()}
      {dialog.kind === 'picked-plane' && (() => {
        if (dialog.mode === 'create') {
          const want = dialog.planeType === 'three-points' ? 3 : 2
          const so = dialog.planeType === 'three-points' ? (dialog.points ?? []).length : dialog.planeType === 'two-edges' ? (dialog.lines ?? []).length : 0
          // LATER-6: through a point, parallel to a plane (a Plane list, as the Point palette has);
          // normal to an edge at a point (the edge so far)
          const parallel = dialog.planeType === 'point-parallel'
          const pointSoFar = parallel && (dialog.points ?? []).length > 0 ? planeWaysText('pointPicked') : undefined
          const edgeSoFar = dialog.planeType === 'edge-normal' && dialog.pick === undefined && (dialog.lines ?? []).length > 0
            ? planeWaysText('edgePicked', { value1: String(dialog.lines?.[0]?.said ?? '') })
            : undefined
          return (
            <ConstructDatumDialog
              settingsScope={dag}
              testId="picked-plane"
              key={`picked-plane:${dialog.planeType}`}
              title={workbenchText('SolidsWorkbenchPage.plane')}
              mode="create"
              kind={dialog.planeType}
              typeWords={PICKED_PLANE_TYPE_WORDS}
              hints={PICKED_PLANE_HINTS}
              initialName={dialog.initialName}
              initialFlip={false}
              showFlip
              picked={dialog.pick?.said ?? null}
              progress={so > 0 ? workbenchText('SolidsWorkbenchPage.ofPickedNowTheNext', { value1: String(so), value2: String(want), value3: String(dialog.planeType === 'three-points' ? workbenchText('SolidsWorkbenchPage.points') : workbenchText('SolidsWorkbenchPage.edges')) }) : pointSoFar ?? edgeSoFar}
              {...(parallel ? {
                planeOptions: referencePlaneSources().map((source) => ({ id: source.id, label: source.label })),
                planeId: dialog.planeId ?? '',
                pickedFaceLabel: workbenchText('SolidsWorkbenchPage.theClickedFace'),
                onPlaneChange: choosePickedPlaneParallel,
              } : {})}
              onKindChange={setPickedPlaneType}
              onValueChange={followPickedPlaneValue}
              onApply={applyPickedPlane}
              onClose={() => setDialog({ kind: 'none' })}
            />
          )
        }
        const node = dag.getNode(dialog.featureId)
        if (node === undefined || !isOffsetPlaneDatumPayload(node.payload) || isParentPlaneDefinition(node.payload.definition)) return null
        return (
          <ConstructDatumDialog
              settingsScope={dag}
            key={dialog.featureId}
            testId="picked-plane"
            title={workbenchText('SolidsWorkbenchPage.plane')}
            mode="edit"
            kind={node.payload.definition.kind}
            typeWords={PICKED_PLANE_TYPE_WORDS}
            hints={PICKED_PLANE_HINTS}
            initialName={node.payload.name}
            initialFlip={node.payload.definition.flipNormal}
            showFlip
            picked={PICKED_PLANE_TYPE_WORDS[node.payload.definition.kind].toLowerCase()}
            onValueChange={followPickedPlaneValue}
            onApply={applyPickedPlane}
            onClose={() => setDialog({ kind: 'none' })}
          />
        )
      })()}
      {dialog.kind === 'point-datum' && (() => {
        if (dialog.mode === 'create') {
          const edgePlane = dialog.pointType === 'edge-plane'
          return (
            <ConstructDatumDialog
              settingsScope={dag}
              testId="point-datum"
              title={workbenchText('SolidsWorkbenchPage.point')}
              mode="create"
              kind={dialog.pointType}
              typeWords={POINT_TYPE_WORDS}
              hints={POINT_HINTS}
              initialName={dialog.initialName}
              initialFlip={false}
              showFlip={false}
              picked={dialog.pick?.said ?? null}
              progress={edgePlane && dialog.line !== undefined ? workbenchText('SolidsWorkbenchPage.edgePickedNowThePlane', { value1: String(dialog.line.said) }) : undefined}
              {...(edgePlane ? {
                planeOptions: referencePlaneSources().map((source) => ({ id: source.id, label: source.label })),
                planeId: dialog.planeId ?? '',
                pickedFaceLabel: workbenchText('SolidsWorkbenchPage.theClickedFace'),
                onPlaneChange: choosePointPlane,
              } : {})}
              onKindChange={setPointType}
              onApply={applyPointDatum}
              onClose={() => setDialog({ kind: 'none' })}
            />
          )
        }
        const node = dag.getNode(dialog.featureId)
        if (node === undefined || !isPointDatumPayload(node.payload)) return null
        return (
          <ConstructDatumDialog
              settingsScope={dag}
            key={dialog.featureId}
            testId="point-datum"
            title={workbenchText('SolidsWorkbenchPage.point')}
            mode="edit"
            kind={node.payload.definition.kind}
            typeWords={POINT_TYPE_WORDS}
            hints={POINT_HINTS}
            initialName={node.payload.name}
            initialFlip={false}
            showFlip={false}
            picked={POINT_TYPE_WORDS[node.payload.definition.kind].toLowerCase()}
            onApply={applyPointDatum}
            onClose={() => setDialog({ kind: 'none' })}
          />
        )
      })()}

      {dialog.kind === 'extrude' && (
        <ExtrudeDialog
          dag={dag}
          history={history}
          mode={dialog.mode}
          featureId={dialog.featureId}
          sketchOptions={availableSketches}
          treeSketchPick={dialog.treeSketchPick}
          onTreePickConsumed={handleTreeSketchPickConsumed}
          bodyOptions={extrudeBodyOptions}
          onStartProfilePick={startProfilePick}
          onProfileSelectionChange={setProfilePickPreview}
          onRequestTargetPick={requestExtrudeTargetPick}
          onRequestEndTargetPick={requestExtrudeEndTargetPick}
          onCancelEndTargetPick={cancelExtrudeEndTargetPick}
          endTargetLabel={(identity) => 'planeFeatureId' in identity
            ? workbenchText('SolidsWorkbenchPage.plane3', { value1: String(featureLabel(dag, identity.planeFeatureId)) })
            : `${featureLabel(dag, identity.bodyFeatureId)}${identity.subshape === undefined ? '' : ` / ${identity.subshape.kind}`}`}
          previewState={extrudePreviewState}
          onPreviewIntent={handleExtrudePreviewIntent}
          onApplyGuard={guardExtrudeApply}
          meshTarget={stlBody !== null && !stlInModel ? { id: stlBody.bodyId, label: stlBody.name, take: takeStlIntoModel } : undefined}
          onApplied={(id) => handleDialogApplied(id, dialog.mode === 'create')}
          onClose={() => {
            cancelExtrudeTargetPick()
            cancelExtrudeEndTargetPick()
            setDialog({ kind: 'none' })
          }}
        />
      )}
      {dialog.kind === 'revolve' && (
        <RevolveDialog
          dag={dag}
          history={history}
          mode={dialog.mode}
          featureId={dialog.featureId}
          sketchOptions={availableSketches}
          treeSketchPick={dialog.treeSketchPick}
          onTreePickConsumed={handleTreeSketchPickConsumed}
          onStartProfilePick={startProfilePick}
          onProfileSelectionChange={setProfilePickPreview}
          previewState={revolvePreviewState}
          onPreviewIntent={handleRevolvePreviewIntent}
          onApplyGuard={guardRevolveApply}
          onApplied={(id) => handleDialogApplied(id, dialog.mode === 'create')}
          onClose={() => setDialog({ kind: 'none' })}
        />
      )}
      {dialog.kind === 'body-copies' && (
        <BodyCopiesDialog dag={dag} history={history}
          featureId={dialog.mode === 'edit' ? dialog.featureId : undefined}
          bodyOptions={bodyCopiesBodyOptions}
          onApplied={handleDialogApplied} onClose={() => setDialog({ kind: 'none' })} />
      )}
      {dialog.kind === 'mirror' && (
        <MirrorDialog
          dag={dag}
          history={history}
          {...(dialog.mode === 'edit'
            ? { mode: 'edit' as const, featureId: dialog.featureId }
            : { mode: 'create' as const })}
          bodyOptions={mirrorBodyOptions}
          planeOptions={referencePlaneSources().map((source) => ({ id: source.id, label: source.label }))}
          meshName={stlBody !== null && !stlInModel ? stlBody.name : undefined}
          preview={mirrorPreview}
          onSelectionChange={handleMirrorSelectionChange}
          onApplied={handleDialogApplied}
          onClose={() => setDialog({ kind: 'none' })}
        />
      )}
      {dialog.kind === 'feature-pattern' && (
        <FeaturePatternDialog
          dag={dag}
          history={history}
          {...(dialog.mode === 'edit'
            ? { mode: 'edit' as const, featureId: dialog.featureId }
            : { mode: 'create' as const, seedFeatureId: dialog.seedFeatureId })}
          bodyOptions={featurePatternBodyOptions}
          preview={featurePatternPreview}
          onPayloadChange={handleFeaturePatternDialogPayload}
          onApplied={handleDialogApplied}
          onClose={() => setDialog({ kind: 'none' })}
        />
      )}
      {dialog.kind === 'boolean' && (
        // WO UI-51A-R2 (audit MAJOR): liveBodyOptions, not the raw
        // availableBodies superset -- see the extrude target picker's own
        // comment above (liveBodyOptions' definition) for why the raw list
        // still contains superseded ancestors with retained undo handles.
        <BooleanDialog
          dag={dag}
          history={history}
          {...(dialog.mode === 'edit'
            ? { mode: 'edit' as const, featureId: dialog.featureId }
            : { mode: 'create' as const })}
          bodyOptions={booleanBodyOptions}
          // WO-1961: the open STL as a target - union adds a box or cylinder,
          // subtract cuts one, into the part's own edit journal. WO-2823: not
          // once a body Boolean has taken it in (stlInModel).
          meshTarget={dialog.mode === 'create' && stlBody !== null && !stlInModel && stlBooleanSeed !== null
            ? {
                id: stlBody.bodyId,
                label: stlBody.name,
                seedCenter: stlBooleanSeed.center,
                seedLengthMm: stlBooleanSeed.lengthMm,
                preview: stlTools.session.kind === 'boolean'
                  ? stlTools.session.preview
                  : { kind: 'idle', message: workbenchText('SolidsWorkbenchPage.enterAShapeToPreviewIt') },
                onToolShapeChange: stlTools.setBooleanShape,
                onApply: stlTools.apply,
                onApplyBody: applyStlBodyBoolean,
              }
            : undefined}
          activeBodyPickRole={booleanBodyPickRole}
          onRequestBodyPick={requestBooleanBodyPick}
          onSelectionChange={setBooleanBodySelection}
          previewState={featurePayloadPreviewState}
          onPreviewIntent={handleFeaturePayloadPreview}
          onApplied={handleDialogApplied}
          onClose={() => {
            cancelBooleanBodyPick()
            stlTools.setBooleanShape(null)
            setDialog({ kind: 'none' })
          }}
        />
      )}
      {dialog.kind === 'defeature' && (
        <DefeatureDialog
          dag={dag}
          history={history}
          ownerId={dialog.ownerId}
          verdicts={dialog.verdicts}
          mode={dialog.mode}
          featureId={dialog.mode === 'edit' ? dialog.featureId : undefined}
          initialFeatureKeys={dialog.mode === 'edit' ? dialog.initialFeatureKeys : undefined}
          selectedKeys={defeatureSelectedKeys}
          onToggleKey={handleDefeatureToggleKey}
          hoverKey={defeatureHoverKey}
          onRowHover={handleDefeatureRowHover}
          previewFeedback={defeaturePreviewFeedback}
          onApplyPreview={handleDefeaturePreviewApply}
          onApplied={(id) => {
            const applied = defeatureVerdictsRef.current.filter((verdict) => defeatureSelectedKeysRef.current.has(verdict.featureKey))
            addConsoleEvent({ severity: 'success', source: 'workbench', message: defeatureRemovedLine(applied, featureLabel(dag, dialog.ownerId)) })
            setSelectedId(id)
          }}
          onClose={() => {
            void cancelDefeaturePreviewSession()
            setDialog({ kind: 'none' })
          }}
        />
      )}
      {/* WO-1936: the SAME Defeature dialog, on the open STL's recognised
          features. Clicking a feature in the viewport toggles it, as a face
          click does on a kernel body. */}
      {stlTools.session.kind === 'defeature' && stlBody !== null && (
        <DefeatureDialog
          key={`stl-defeature:${stlBody.geoId}`}
          dag={dag}
          history={history}
          ownerId={stlBody.bodyId}
          verdicts={stlTools.session.verdicts}
          selectedKeys={stlTools.session.selected}
          onToggleKey={stlTools.toggleDefeatureKey}
          hoverKey={stlTools.session.hoverKey}
          onRowHover={stlTools.hoverDefeatureRow}
          previewFeedback={stlTools.session.preview}
          onApplyPreview={() => stlTools.apply()}
          onApplied={() => {}}
          onClose={stlTools.close}
        />
      )}
      {dressUpPickMode.kind !== 'none' && dressUpPickMode.feature === 'draft' && (
        <DraftDialog
          dag={dag}
          history={history}
          mode="create"
          ownerId={dressUpPickMode.kind === 'armed' ? dressUpPickMode.ownerId : undefined}
          faceIds={dressUpPickMode.kind === 'armed' ? dressUpPickMode.ids : []}
          selectedFaceFrame={dressUpPickMode.kind === 'armed' ? dressUpPickMode.draftFaceFrames?.[dressUpPickMode.ids[0]] : undefined}
          selectionStep={dressUpPickMode.kind === 'armed' && dressUpPickMode.draftStep === 'faces' ? 'faces' : 'neutral'}
          previewFeatureId={nextId(dag, 'F')}
          previewState={draftPreviewState}
          onPreviewIntent={handleDraftPreviewIntent}
          onApplyPreview={handleDraftPreviewApply}
          onConfirmNeutral={() => {
            setDressUpPickMode((current) => current.kind === 'armed' && current.feature === 'draft'
              ? { ...current, draftStep: 'faces' }
              : current)
          }}
          onReselectNeutral={() => {
            void cancelDraftPreviewSession()
            pickHighlightSelectionRef.current.clearSelection()
            pickHighlightSelectionRef.current.setHover(null)
            setPickHoverInfo(null)
            setDressUpPickMode({ kind: 'arm', feature: 'draft', draftStep: 'neutral' })
          }}
          onApplied={() => {
            setDressUpPickMode({ kind: 'none' })
          }}
          onClose={() => {
            void cancelDraftPreviewSession()
            setDressUpPickMode({ kind: 'none' })
          }}
        />
      )}
      {/* WO-2090: the SAME Draft dialog on the STL: its neutral face, then the
          flat faces to draft, picked in the viewport. */}
      {dialog.kind === 'stl-draft' && stlBody !== null && (
        <DraftDialog
          key={`stl-draft:${stlBody.geoId}`}
          dag={dag}
          history={history}
          mode="create"
          ownerId={stlBody.bodyId}
          faceIds={[dialog.neutral.id, ...dialog.faces.map((face) => face.id)]}
          selectedFaceFrame={stlDraftNeutralFrame}
          selectionStep={dialog.step}
          previewFeatureId={`stl-draft:${stlBody.geoId}`}
          previewState={stlShapePreviewState}
          onPreviewIntent={handleStlDraftPreviewIntent}
          onApplyPreview={stlToolsApply}
          onConfirmNeutral={() => {
            setDialogState((current) => current.kind === 'stl-draft' ? { ...current, step: 'faces' } : current)
          }}
          onReselectNeutral={() => {
            stlTools.close()
            setDialogState((current) => current.kind === 'stl-draft' ? { ...current, step: 'neutral', faces: [] } : current)
          }}
          onApplied={() => {}}
          onClose={closeStlCreateTool}
        />
      )}
      {dialog.kind === 'draft' && (
        <DraftDialog
          dag={dag}
          history={history}
          {...(dialog.mode === 'edit'
            ? { mode: 'edit' as const, featureId: dialog.featureId }
            : {
                mode: 'create' as const,
                ownerId: dialog.ownerId,
                faceIds: dialog.faceIds,
                selectedFaceFrame: dialog.selectedFaceFrame,
                previewFeatureId: nextId(dag, 'F'),
              })}
          previewState={draftPreviewState}
          onPreviewIntent={handleDraftPreviewIntent}
          onApplyPreview={handleDraftPreviewApply}
          onApplied={() => {}}
          onClose={() => {
            void cancelDraftPreviewSession()
            pickHighlightSelectionRef.current.clearSelection()
            pickHighlightSelectionRef.current.setHover(null)
            bumpUi4Repaint()
            setDialog({ kind: 'none' })
          }}
        />
      )}
      {dialog.kind === 'sweep' && (
        <SweepDialog
          dag={dag}
          history={history}
          sketchOptions={availableSketches}
          mode={dialog.mode}
          featureId={dialog.featureId}
          treeSketchPick={dialog.treeSketchPick}
          onTreePickConsumed={handleTreeSketchPickConsumed}
          onStartProfilePick={startProfilePick}
          onPathPreview={setSweepPathPreview}
          previewState={featurePayloadPreviewState}
          onPreviewIntent={handleFeaturePayloadPreview}
          onApplied={(id) => handleDialogApplied(id, dialog.mode === 'create')}
          onClose={() => setDialog({ kind: 'none' })}
        />
      )}
      {dialog.kind === 'loft' && (
        <LoftDialog
          dag={dag}
          history={history}
          sketchOptions={availableSketches}
          mode={dialog.mode}
          featureId={dialog.featureId}
          treeSketchPick={dialog.treeSketchPick}
          onTreePickConsumed={handleTreeSketchPickConsumed}
          onStartProfilePick={startProfilePick}
          previewState={featurePayloadPreviewState}
          onPreviewIntent={handleFeaturePayloadPreview}
          onApplied={(id) => handleDialogApplied(id, dialog.mode === 'create')}
          onClose={() => setDialog({ kind: 'none' })}
        />
      )}
      {dialog.kind === 'hole' && (
        <HoleDialog
          dag={dag}
          history={history}
          {...(dialog.mode === 'edit'
            ? { mode: 'edit' as const, featureId: dialog.featureId }
            : {
                mode: 'create' as const,
                ownerId: dialog.ownerId,
                faceId: dialog.faceId,
                origin: dialog.origin,
                normal: dialog.normal,
                snapCandidates: dialog.snapCandidates,
                selectedSnapId: dialog.selectedSnapId,
                onSeedChange: (origin: Vec3, selectedSnapId: string) => {
                  setDialogState((current) => current.kind === 'hole' && current.mode === 'create'
                    ? { ...current, origin, selectedSnapId }
                    : current)
                },
              })}
          previewState={holePreviewState}
          onPreviewIntent={handleHolePreviewIntent}
          onApplyGuard={guardHoleApply}
          onApplied={handleDialogApplied}
          onClose={() => setDialog({ kind: 'none' })}
        />
      )}
      {dialog.kind === 'stl-hole' && stlBody !== null && (
        <HoleDialog
          key={`stl-hole:${stlBody.geoId}`}
          dag={dag}
          history={history}
          mode="create"
          ownerId={stlBody.bodyId}
          faceId={stlBody.bodyId}
          origin={dialog.origin}
          normal={dialog.normal}
          snapCandidates={[]}
          selectedSnapId=""
          onSeedChange={(origin: Vec3) => {
            setDialogState((current) => current.kind === 'stl-hole' ? { ...current, origin } : current)
          }}
          previewState={stlShapePreviewState}
          onPreviewIntent={handleStlHolePreviewIntent}
          onApplyGuard={async () => {
            // The STL edit is the whole Apply: once it is recorded the guard
            // answers, so HoleDialog does not also commit a kernel feature.
            const refusal = await stlToolsApply()
            if (refusal !== undefined) return refusal
            setDialog({ kind: 'none' })
            return STL_HOLE_RECORDED
          }}
          onApplied={() => {}}
          onClose={closeStlCreateTool}
        />
      )}
      {dialog.kind === 'resize-hole' && (
        <ResizeHoleDialog
          rows={buildResizeHoleListRows(resizeHoleVerdictsByBody)}
          onSelect={handleResizeHoleListSelect}
          onClose={() => setDialog({ kind: 'none' })}
        />
      )}
      {pushPullMode.kind === 'mounted' && runtimeRef.current && canvasRef.current && (
        <PushPullGizmo
          scene={runtimeRef.current.scene}
          camera={runtimeRef.current.camera}
          domElement={canvasRef.current}
          face={pushPullMode.frame}
          // WO UI-57 Design 2 (P4 fix): the drag readout now updates LIVE --
          // every onChange sets the SAME pushPullDraftText the typed-entry
          // field reads/writes, so a drag and a typed edit are ONE state,
          // never two that can disagree (SKC-44's single-source standard).
          // The near-zero guard on the PREVIEW call only (not the readout)
          // skips a wasted editFeature round trip for the first
          // sub-tolerance pointer sample of a drag; the readout still tracks
          // the pointer exactly so it never looks stuck at "0" mid-drag.
          onChange={(delta) => {
            setPushPullDraftText(formatPushPullDraftNumber(delta))
            if (Math.abs(delta) <= 1e-6) return
            // In-view handles (B3), New UI only: the arrow and readout follow the pointer; the
            // kernel preview runs once the pointer rests, or on release (restGate.ts)
            if (restFirst) {
              pushPullGate.moved()
              pushPullGate.set(() => { void runPushPullPreview(pushPullMode, delta) })
            } else void runPushPullPreview(pushPullMode, delta)
          }}
          // WO UI-79 F-A: releasing the drag NO LONGER completes the tool -- the
          // gizmo has no onCommit seam. The tool stays armed with the live value
          // (pushPullDraftText, kept in sync by onChange above), and the shared
          // AnchoredValueEntry's Apply path (a second Enter, or the Apply button
          // -- handlePushPullCommit) is the sole commit, mirroring the SKC-44
          // fillet-drag standard. `value` seeds a re-grab so it continues from
          // the current offset instead of snapping back to zero.
          value={parseFloat(pushPullDraftText) || 0}
          onDraggingChange={(dragging) => {
            runtimeRef.current?.setOrbitEnabled(!dragging)
            if (!dragging) pushPullGate.flush()
          }}
          createTestDriver={createPushPullTestDriver}
          requestRender={() => runtimeRef.current?.requestRender()}
        />
      )}
      {stlTools.session.kind === 'push-pull' && runtimeRef.current && canvasRef.current && (
        <PushPullGizmo
          key={`stl:${stlTools.session.featureId}`}
          scene={runtimeRef.current.scene}
          camera={runtimeRef.current.camera}
          domElement={canvasRef.current}
          face={stlTools.session.frame}
          // WO-1936: the drag and the typed entry are ONE draft (the kernel
          // path's rule); a drag previews, Apply alone records.
          onChange={(delta) => {
            const draft = formatPushPullDraftNumber(delta)
            stlTools.setDraft(draft)
            if (Math.abs(delta) > 1e-6) stlTools.adjust(draft)
          }}
          value={parseFloat(stlTools.session.draft) || 0}
          onDraggingChange={(dragging) => runtimeRef.current?.setOrbitEnabled(!dragging)}
          createTestDriver={createPushPullTestDriver}
          requestRender={() => runtimeRef.current?.requestRender()}
        />
      )}
    </>
  )
}
