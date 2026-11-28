// WO-3300 (UI M2 W2-7a): value entries and dress-up dialogs anchored in the scene view.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { ChamferDialog } from '../../dialogs/ChamferDialog'
import { FilletDialog } from '../../dialogs/FilletDialog'
import { MoveHoleEntry, parseHoleMove } from '../../dialogs/MoveHoleEntry'
import { useNewUi } from '../../../../ui2/newUiSwitch'
import { nextId } from '../../dialogs/nextId'
import { formatMm, validateHoleDepth, formatSignedMm, validateResizeDiameter } from '../../dialogs/ResizeHoleDialog'
import { ShellDialog } from '../../dialogs/ShellDialog'
import { pushPullHandleAvoidRect } from '../../gizmos'
import { AnchoredValueEntry } from '../../workbench/AnchoredValueEntry'
import { ResizeHoleHandle } from './ResizeHoleHandle'
import { WorkbenchConfirmBar } from '../../workbench/WorkbenchConfirmBar'
import type { WorkbenchScope } from '../scope'
import { pickHoverReadoutText, pickHoverCardText, meshExtentOf } from '../workbenchDiagnostics'
import type { ReactElement } from 'react'

export function SceneEntries({ w }: { w: Pick<WorkbenchScope, 'cancelChamferPreviewSession' | 'cancelFilletPreviewSession' | 'cancelResizeHoleSelection' | 'cancelShellPreviewSession' | 'chamferPreviewState' | 'closeStlCreateTool' | 'dag' | 'dialog' | 'dressUpPickMode' | 'filletPreviewState' | 'finishChamferInteraction' | 'finishFilletInteraction' | 'finishShellInteraction' | 'handleChamferDialogPreviewApply' | 'handleChamferDialogPreviewIntent' | 'handleDialogApplied' | 'handleFilletDialogPreviewApply' | 'handleFilletDialogPreviewIntent' | 'handlePushPullCancel' | 'handlePushPullCommit' | 'handleResizeHoleCancel' | 'handleResizeHoleDraftChange' | 'handleResizeHoleEntryApply' | 'handleResizeHoleFieldToggle' | 'handleShellPreviewApply' | 'handleShellPreviewIntent' | 'handleStlChamferPreviewIntent' | 'handleStlChamferSizePreviewIntent' | 'handleStlFilletPreviewIntent' | 'handleStlSharpFilletPreviewIntent' | 'handleStlShellPreviewIntent' | 'history' | 'map' | 'meshesRef' | 'openResizeHoleSupplementList' | 'pickHoverInfo' | 'pushPullDraftText' | 'pushPullMode' | 'resizeHoleEligibleCount' | 'resizeHoleFailuresByBody' | 'resizeHolePickMode' | 'resizeHoleRecognizing' | 'runPushPullPreview' | 'runtimeRef' | 'setDialog' | 'setDressUpPickMode' | 'setPushPullDraftText' | 'shellPreviewState' | 'stlBody' | 'stlShapePreviewState' | 'stlTools' | 'stlToolsApply' | 'workbenchText'> }): ReactElement {
  const newUi = useNewUi()
  const {
    cancelChamferPreviewSession, cancelFilletPreviewSession, cancelResizeHoleSelection,
    cancelShellPreviewSession, chamferPreviewState, closeStlCreateTool, dag, dialog, dressUpPickMode,
    filletPreviewState, finishChamferInteraction, finishFilletInteraction, finishShellInteraction,
    handleChamferDialogPreviewApply, handleChamferDialogPreviewIntent, handleDialogApplied,
    handleFilletDialogPreviewApply, handleFilletDialogPreviewIntent, handlePushPullCancel,
    handlePushPullCommit, handleResizeHoleCancel, handleResizeHoleDraftChange, handleResizeHoleEntryApply,
    handleResizeHoleFieldToggle, handleShellPreviewApply, handleShellPreviewIntent,
    handleStlChamferPreviewIntent, handleStlChamferSizePreviewIntent, handleStlFilletPreviewIntent,
    handleStlSharpFilletPreviewIntent, handleStlShellPreviewIntent, history, map, meshesRef,
    openResizeHoleSupplementList, pickHoverInfo, pushPullDraftText, pushPullMode, resizeHoleEligibleCount,
    resizeHoleFailuresByBody, resizeHolePickMode, resizeHoleRecognizing, runPushPullPreview, runtimeRef,
    setDialog, setDressUpPickMode, setPushPullDraftText, shellPreviewState, stlBody, stlShapePreviewState,
    stlTools, stlToolsApply, workbenchText
  } = w
  return (
    <>
        {/* WO UI-58: the armed resize-hole hint -- named empty state when
            recognizeFeatures found zero eligible holes on every live body
            (Design: "say so by name in the armed hint... never a silent dead
            mode"), a supplement "List" affordance (Design: "reachable from
            the armed state"), and the hover readout every other armed mode
            already shows. */}
        {resizeHolePickMode.kind !== 'none' && (() => {
          const eligibleCount = resizeHoleEligibleCount
          // WO UI-58-R1 (major 2, ADR-0003): a named recognizer failure is
          // its OWN branch, distinct from the honest "recognized fine, zero
          // holes" empty state -- a thrown recognizeFeatures must never read
          // as a valid zero-hole body. Other live bodies that recognized
          // successfully stay pickable and are counted into eligibleCount as
          // usual (the per-body try/catch in the fetch effect is unchanged).
          const failures = resizeHoleFailuresByBody
          const failureText =
            failures.length > 0
              ? workbenchText('SolidsWorkbenchPage.resizeHoleRecognitionFAILEDOn', { value1: String(failures.map((f) => `${f.ownerLabel} (${f.reason})`).join('; ')) })
              : undefined
          // WO-2092: an open STL's holes are found at the pick
          // (startStlToolFromPick), not by the kernel recognizer counted
          // here, so zero kernel holes is no reason to say "no holes".
          const stlHolesPickable = stlBody !== null
          const message = resizeHoleRecognizing
            ? workbenchText('SolidsWorkbenchPage.recognizingHoles')
            : failureText !== undefined
              ? eligibleCount > 0
                ? workbenchText('SolidsWorkbenchPage.eligibleHoleSStillPickableOnOtherLiveBodies', { value1: String(failureText), value2: String(eligibleCount) })
                : failureText
              : eligibleCount === 0 && !stlHolesPickable
                ? workbenchText('SolidsWorkbenchPage.resizeHoleNoRecognizedThroughBlindOrCounterboreHoles')
                : resizeHolePickMode.field === 'move' ? workbenchText('MoveHoleEntry.hint') : resizeHolePickMode.field === 'depth'
                  ? resizeHolePickMode.kind === 'armed'
                    ? workbenchText('SolidsWorkbenchPage.typeANewDepthOrThroughEnterToApply')
                    : workbenchText('SolidsWorkbenchPage.clickAHoleInTheViewportToChangeIts')
                  : resizeHolePickMode.kind === 'armed'
                    ? workbenchText('SolidsWorkbenchPage.typeANewDiameterEnterToApplyOrClick')
                    : workbenchText('SolidsWorkbenchPage.clickAHoleInTheViewportToResizeIt')
          return (
            <WorkbenchConfirmBar
              testId="solids-workbench-resizehole-hint"
              refusal={eligibleCount === 0 && !resizeHoleRecognizing && (failureText !== undefined || !stlHolesPickable)}
              message={message}
              actions={[
                { testId: 'workbench-cancel-resizehole', label: workbenchText('SolidsWorkbenchPage.cancel'), onClick: handleResizeHoleCancel },
                // WO-2091: the same pick edits a hole's depth; this switches field.
                ...(resizeHolePickMode.field === 'move' ? [] : [{
                  testId: 'workbench-resizehole-field',
                  label: resizeHolePickMode.field === 'depth' ? 'Diameter' : 'Depth',
                  onClick: handleResizeHoleFieldToggle,
                }]),
                // Only while NOT already armed-with-a-selection -- the anchored entry (rendered
                // separately below) carries its own List affordance once a hole is selected, and a
                // testid must never render twice at once.
                ...(eligibleCount > 0 && resizeHolePickMode.kind === 'arm'
                  ? [{ testId: 'workbench-resizehole-list', label: workbenchText('SolidsWorkbenchPage.list'), onClick: openResizeHoleSupplementList }]
                  : []),
              ]}
            >
              {resizeHolePickMode.kind === 'arm' && pickHoverInfo !== null && (
                <span
                  data-testid="solids-workbench-hover-readout"
                  className="workbench-confirm-readout"
                  data-tooltip={pickHoverReadoutText(pickHoverInfo, dag) ?? undefined}
                >
                  {pickHoverReadoutText(pickHoverInfo, dag)}
                </span>
              )}
            </WorkbenchConfirmBar>
          )
        })()}
        {/* G4 (edit-in-view audit): in the New UI, Move hole's X,Y,Z delta is typed beside the picked
            hole (the anchored entry resize hole uses: type-over, Enter previews then applies, one Esc
            cancels), not in a floating dialog at the view's edge. Classic keeps its dialog. */}
        {resizeHolePickMode.kind === 'armed' && resizeHolePickMode.field === 'move' && newUi && runtimeRef.current !== null && (
          <AnchoredValueEntry
            key={`${resizeHolePickMode.ownerId}:${resizeHolePickMode.featureKey}:move`}
            testId="move-hole-anchor-entry"
            anchorWorldPoint={resizeHolePickMode.anchorPoint}
            projectToCanvas={(point) => runtimeRef.current?.projectToCanvas(point) ?? null}
            title={workbenchText('MoveHoleEntry.title')}
            currentValueLabel={workbenchText('MoveHoleEntry.picked')}
            currentValueText={`Ø ${formatMm(resizeHolePickMode.currentDiameter)}`}
            valueLabel={workbenchText('MoveHoleEntry.axes')}
            deltaLabel={workbenchText('MoveHoleEntry.movesBy')}
            initialDraft={resizeHolePickMode.draft}
            draftValue={resizeHolePickMode.draft}
            onDraftValueChange={handleResizeHoleDraftChange}
            unitSuffix="mm"
            validate={(draft) => {
              const v = parseHoleMove(draft)
              return v.ok ? { ok: true, deltaText: v.translation.map((n) => formatSignedMm(n)).join(', ') } : { ok: false, reason: v.reason }
            }}
            status={{ kind: resizeHolePickMode.preview.status, message: resizeHolePickMode.preview.message }}
            canApply={resizeHolePickMode.preview.status === 'pending' || resizeHolePickMode.preview.status === 'ready'}
            interactionDisabled={resizeHolePickMode.preview.status === 'applying'}
            onApply={handleResizeHoleEntryApply}
            onCancel={cancelResizeHoleSelection}
          />
        )}
        {resizeHolePickMode.kind === 'armed' && resizeHolePickMode.field === 'move' && !newUi && <MoveHoleEntry
          draft={resizeHolePickMode.draft} onChange={handleResizeHoleDraftChange}
          status={resizeHolePickMode.preview.status} message={resizeHolePickMode.preview.message}
          onApply={() => { void handleResizeHoleEntryApply(resizeHolePickMode.draft) }} onCancel={handleResizeHoleCancel} />}
        {stlTools.session.kind === 'move-hole' && <MoveHoleEntry
          draft={stlTools.session.draft} onChange={stlTools.setDraft}
          status={stlTools.session.preview.kind === 'failed' ? 'refused' : stlTools.session.preview.kind}
          message={stlTools.session.preview.message} onApply={() => { void stlTools.apply() }} onCancel={stlTools.close} />}
        {resizeHolePickMode.kind === 'armed' && runtimeRef.current !== null && resizeHolePickMode.field === 'depth' && resizeHolePickMode.currentDepth !== undefined && (() => {
          // WO-2091: the same anchored entry, editing the hole's depth.
          const armed = resizeHolePickMode
          const currentDepth = resizeHolePickMode.currentDepth
          return (
            <AnchoredValueEntry
              key={`${armed.ownerId}:${armed.featureKey}:depth:${armed.step ?? 'pilot'}`}
              testId="resize-hole-anchor-entry"
              anchorWorldPoint={armed.anchorPoint}
              projectToCanvas={(point) => runtimeRef.current?.projectToCanvas(point) ?? null}
              title={armed.step === 'counterbore'
                ? workbenchText('SolidsWorkbenchPage.counterboreDepth')
                : armed.editFeatureId !== undefined ? workbenchText('SolidsWorkbenchPage.editHoleDepth') : workbenchText('SolidsWorkbenchPage.holeDepth')}
              currentValueLabel={armed.step === 'counterbore' ? 'Current counterbore depth' : 'Current depth'}
              currentValueText={armed.currentThrough === true ? `${formatMm(currentDepth)} (through)` : formatMm(currentDepth)}
              valueLabel="New depth"
              deltaLabel="Depth change"
              initialDraft={armed.draft}
              draftValue={armed.draft}
              onDraftValueChange={handleResizeHoleDraftChange}
              unitSuffix="mm"
              validate={(draft) => {
                const v = validateHoleDepth(draft, currentDepth, armed.currentThrough === true)
                return v.ok ? { ok: true, deltaText: v.newDepth === 'through' ? 'through' : formatSignedMm(v.delta) } : { ok: false, reason: v.reason }
              }}
              status={{ kind: armed.preview.status, message: armed.preview.message }}
              canApply={armed.preview.status === 'pending' || armed.preview.status === 'ready'}
              interactionDisabled={armed.preview.status === 'applying'}
              onApply={handleResizeHoleEntryApply}
              onCancel={cancelResizeHoleSelection}
              extraAction={armed.currentThrough === true
                ? { testId: 'workbench-resizehole-list', label: workbenchText('SolidsWorkbenchPage.list'), onClick: openResizeHoleSupplementList }
                : { testId: 'workbench-holedepth-through', label: workbenchText('SolidsWorkbenchPage.through'), onClick: () => handleResizeHoleDraftChange('through') }}
            />
          )
        })()}
        {resizeHolePickMode.kind === 'armed' && resizeHolePickMode.field !== 'move' && runtimeRef.current !== null && !(resizeHolePickMode.field === 'depth' && resizeHolePickMode.currentDepth !== undefined) && (
          <AnchoredValueEntry
            key={`${resizeHolePickMode.ownerId}:${resizeHolePickMode.featureKey}:${resizeHolePickMode.step ?? 'pilot'}`}
            testId="resize-hole-anchor-entry"
            anchorWorldPoint={resizeHolePickMode.anchorPoint}
            projectToCanvas={(point) => runtimeRef.current?.projectToCanvas(point) ?? null}
            title={resizeHolePickMode.step === 'counterbore'
              ? workbenchText('SolidsWorkbenchPage.resizeCounterbore')
              : resizeHolePickMode.editFeatureId !== undefined ? workbenchText('SolidsWorkbenchPage.editResizeHole') : workbenchText('SolidsWorkbenchPage.resizeHole')}
            currentValueLabel={resizeHolePickMode.step === 'counterbore' ? 'Current counterbore diameter' : 'Current diameter'}
            currentValueText={formatMm(resizeHolePickMode.currentDiameter)}
            valueLabel="New diameter"
            deltaLabel="Diameter change"
            // BK-174: an edit prefills the draft with the STORED newDiameter
            // (what was last typed) so the user sees and can nudge their own
            // prior value, instead of the live currentDiameter -- which
            // validateResizeDiameter refuses as a no-op ("must differ from
            // the current diameter").
            initialDraft={String(resizeHolePickMode.editInitialDiameter ?? resizeHolePickMode.currentDiameter)}
            draftValue={resizeHolePickMode.draft}
            onDraftValueChange={handleResizeHoleDraftChange}
            unitSuffix="mm"
            validate={(draft) => {
              const v = validateResizeDiameter(draft, resizeHolePickMode.currentDiameter)
              return v.ok ? { ok: true, deltaText: formatSignedMm(v.delta) } : { ok: false, reason: v.reason }
            }}
            status={{ kind: resizeHolePickMode.preview.status, message: resizeHolePickMode.preview.message }}
            canApply={resizeHolePickMode.preview.status === 'pending' || resizeHolePickMode.preview.status === 'ready'}
            interactionDisabled={resizeHolePickMode.preview.status === 'applying'}
            onApply={handleResizeHoleEntryApply}
            onCancel={cancelResizeHoleSelection}
            extraAction={{ testId: 'workbench-resizehole-list', label: workbenchText('SolidsWorkbenchPage.list'), onClick: openResizeHoleSupplementList }}
          />
        )}
        {/* in-view B14 (audit #8): the new diameter as an arrow across the hole; the entry above is its box */}
        {resizeHolePickMode.kind === 'armed' && resizeHolePickMode.field === undefined && resizeHolePickMode.preview.status !== 'applying' && (
          <ResizeHoleHandle
            label={resizeHolePickMode.step === 'counterbore' ? workbenchText('SolidsWorkbenchPage.resizeCounterbore') : workbenchText('SolidsWorkbenchPage.resizeHole')}
            featureKey={resizeHolePickMode.featureKey}
            anchorPoint={resizeHolePickMode.anchorPoint}
            currentDiameter={resizeHolePickMode.currentDiameter}
            draft={resizeHolePickMode.draft}
            onDraftChange={handleResizeHoleDraftChange}
            onApply={(draft) => { void handleResizeHoleEntryApply(draft) }}
            onCancel={cancelResizeHoleSelection}
          />
        )}
        {/* WO UI-17 (criterion 2): the top horizontal strip is REMOVED ENTIRELY
            (Operator: "Don't clutter up the tool bar with a dumb string of
            buttons") -- every command it carried lives in the right rail. */}
        {/* WO UI-57 Design 2/3 + WO UI-79 F-A: the shared anchored value entry
            (UI-58's own component; "the two must converge on ONE component" per
            this WO's own design note) -- a SINGLE state (pushPullDraftText)
            drives BOTH the live drag readout (Design 2, fixes P4: the gizmo's
            onChange above keeps this text in sync every pointermove) and the
            two-stage typed entry (Design 3: onAdjust previews without
            completing; onApply -- reached only by a SECOND, unedited Enter, or
            the Apply button -- is the SOLE commit path). WO UI-79 F-A: this is
            now the ONLY way to complete the tool -- releasing the drag no
            longer commits (fillet-drag parity), so onApply -> handlePushPullCommit
            is the single commit the whole feature shares. */}
        {pushPullMode.kind === 'mounted' && runtimeRef.current && (
          <AnchoredValueEntry
            key={pushPullMode.gesture.id}
            testId="pushpull-delta-entry"
            anchorWorldPoint={pushPullMode.frame.origin}
            projectToCanvas={(point) => runtimeRef.current?.projectToCanvas(point) ?? null}
            // UI-57-R1: the gizmo handle is centred on this SAME anchor, so a
            // card placed "above the anchor" lands on the + arrow and SWALLOWS
            // THE GRAB (pointerEvents:auto -> pointerdown never reaches the
            // canvas -> the drag cannot start). Reproduced in a real browser
            // before fixing; jsdom cannot catch it, since the drag tests drive
            // the test-driver seam rather than a real raycast. The card slides
            // clear of this box instead.
            avoidRects={(anchor, box) => [pushPullHandleAvoidRect(anchor, { width: box.right - box.left, height: box.bottom - box.top })]}
            title={workbenchText('SolidsWorkbenchPage.pushPull2')}
            currentValueLabel="Convention"
            currentValueText="+ pulls, - pushes"
            deltaLabel="Offset"
            initialDraft={pushPullDraftText}
            unitSuffix="mm"
            draftValue={pushPullDraftText}
            onDraftValueChange={setPushPullDraftText}
            twoStageEnter
            applyOnWindowEnter
            validate={(draft) => {
              const v = parseFloat(draft)
              if (!Number.isFinite(v)) return { ok: false, reason: workbenchText('SolidsWorkbenchPage.enterANumber') }
              if (Math.abs(v) < 1e-6) return { ok: false, reason: workbenchText('SolidsWorkbenchPage.aZeroOffsetIsANoOp') }
              return { ok: true, deltaText: formatSignedMm(v) }
            }}
            onAdjust={(draft) => {
              const v = parseFloat(draft)
              if (!Number.isFinite(v)) return
              if (Math.abs(v) > 1e-6) void runPushPullPreview(pushPullMode, v)
            }}
            onApply={async (draft) => {
              const v = parseFloat(draft)
              if (!Number.isFinite(v)) return workbenchText('SolidsWorkbenchPage.enterANumber')
              await handlePushPullCommit(pushPullMode, v)
              return undefined
            }}
            onCancel={() => void handlePushPullCancel()}
          />
        )}
        {/* WO-1936: the SAME Resize Hole and Push/Pull entries, on a feature of
            the open STL. Apply writes the row's meshEdits journal (one Model
            undo step); the preview is the part as the edit would leave it. */}
        {stlTools.session.kind === 'resize-hole' && stlTools.session.depth !== undefined && runtimeRef.current !== null && (() => {
          // WO-2117: the same depth card the kernel route shows (WO-2091), on
          // a hole of the open STL.
          const stlDepth = stlTools.session
          const depth = stlTools.session.depth
          return (
            <AnchoredValueEntry
              key={`stl:${stlDepth.featureId}:depth`}
              testId="resize-hole-anchor-entry"
              anchorWorldPoint={stlDepth.anchor}
              projectToCanvas={(point) => runtimeRef.current?.projectToCanvas(point) ?? null}
              title={workbenchText('SolidsWorkbenchPage.holeDepth')}
              currentValueLabel="Current depth"
              currentValueText={depth.through ? `${formatMm(depth.currentMm)} (through)` : formatMm(depth.currentMm)}
              valueLabel="New depth"
              deltaLabel="Depth change"
              initialDraft={stlDepth.draft}
              draftValue={stlDepth.draft}
              onDraftValueChange={stlTools.setDraft}
              unitSuffix="mm"
              validate={(draft) => {
                const v = validateHoleDepth(draft, depth.currentMm, depth.through)
                return v.ok ? { ok: true, deltaText: v.newDepth === 'through' ? 'through' : formatSignedMm(v.delta) } : { ok: false, reason: v.reason }
              }}
              status={{
                kind: stlDepth.preview.kind === 'building' ? 'pending' : stlDepth.preview.kind === 'failed' ? 'refused' : stlDepth.preview.kind,
                message: stlDepth.preview.message,
              }}
              canApply={stlDepth.preview.kind === 'ready'}
              onApply={stlTools.apply}
              onCancel={stlTools.close}
              {...(depth.through ? {} : { extraAction: { testId: 'workbench-holedepth-through', label: workbenchText('SolidsWorkbenchPage.through'), onClick: () => stlTools.setDraft('through') } })}
            />
          )
        })()}
        {stlTools.session.kind === 'resize-hole' && stlTools.session.depth === undefined && runtimeRef.current !== null && (() => {
          const stlResize = stlTools.session
          return (
            <AnchoredValueEntry
              key={`stl:${stlResize.featureId}:${stlResize.step ?? 'pilot'}`}
              testId="resize-hole-anchor-entry"
              anchorWorldPoint={stlResize.anchor}
              projectToCanvas={(point) => runtimeRef.current?.projectToCanvas(point) ?? null}
              title={stlResize.step === 'counterbore' ? workbenchText('SolidsWorkbenchPage.resizeCounterbore') : workbenchText('SolidsWorkbenchPage.resizeHole')}
              currentValueLabel={stlResize.step === 'counterbore' ? 'Current counterbore diameter' : 'Current diameter'}
              currentValueText={formatMm(stlResize.currentDiameter)}
              valueLabel="New diameter"
              deltaLabel="Diameter change"
              initialDraft={stlResize.draft}
              draftValue={stlResize.draft}
              onDraftValueChange={stlTools.setDraft}
              unitSuffix="mm"
              validate={(draft) => {
                const v = validateResizeDiameter(draft, stlResize.currentDiameter)
                return v.ok ? { ok: true, deltaText: formatSignedMm(v.delta) } : { ok: false, reason: v.reason }
              }}
              status={{
                kind: stlResize.preview.kind === 'building' ? 'pending' : stlResize.preview.kind === 'failed' ? 'refused' : stlResize.preview.kind,
                message: stlResize.preview.message,
              }}
              canApply={stlResize.preview.kind === 'ready'}
              onApply={stlTools.apply}
              onCancel={stlTools.close}
            />
          )
        })()}
        {stlTools.session.kind === 'push-pull' && runtimeRef.current !== null && (() => {
          const stlPush = stlTools.session
          return (
            <AnchoredValueEntry
              key={`stl:${stlPush.featureId}`}
              testId="pushpull-delta-entry"
              anchorWorldPoint={stlPush.frame.origin}
              projectToCanvas={(point) => runtimeRef.current?.projectToCanvas(point) ?? null}
              avoidRects={(anchor, box) => [pushPullHandleAvoidRect(anchor, { width: box.right - box.left, height: box.bottom - box.top })]}
              title={workbenchText('SolidsWorkbenchPage.pushPull2')}
              currentValueLabel="Convention"
              currentValueText="+ pulls, - pushes"
              deltaLabel="Offset"
              initialDraft={stlPush.draft}
              unitSuffix="mm"
              draftValue={stlPush.draft}
              onDraftValueChange={stlTools.setDraft}
              twoStageEnter
              validate={(draft) => {
                const v = parseFloat(draft)
                if (!Number.isFinite(v)) return { ok: false, reason: workbenchText('SolidsWorkbenchPage.enterANumber') }
                if (Math.abs(v) < 1e-6) return { ok: false, reason: workbenchText('SolidsWorkbenchPage.aZeroOffsetIsANoOp') }
                return { ok: true, deltaText: formatSignedMm(v) }
              }}
              onAdjust={stlTools.adjust}
              status={{
                kind: stlPush.preview.kind === 'building' ? 'pending' : stlPush.preview.kind === 'failed' ? 'refused' : stlPush.preview.kind,
                message: stlPush.preview.message,
              }}
              canApply={stlPush.preview.kind === 'ready'}
              onApply={stlTools.apply}
              onCancel={stlTools.close}
            />
          )
        })()}
        {stlTools.session.kind === 'fillet' && stlBody !== null && (
          <FilletDialog
            key={`stl-fillet:${stlBody.geoId}`}
            dag={dag}
            history={history}
            mode="create"
            ownerId={stlBody.bodyId}
            edgeIds={stlTools.session.featureIds}
            previewFeatureId={`stl-fillet:${stlBody.geoId}`}
            initialRadius={stlTools.session.initialRadius}
            allowVariable={false}
            previewState={stlTools.session.preview.kind === 'failed'
              ? { status: 'refused', message: stlTools.session.preview.message }
              : { status: stlTools.session.preview.kind === 'building' ? 'pending' : stlTools.session.preview.kind }}
            onPreviewIntent={handleStlFilletPreviewIntent}
            onApplyPreview={stlTools.apply}
            onApplied={() => {}}
            onClose={stlTools.close}
          />
        )}
        {stlTools.session.kind === 'chamfer' && stlBody !== null && (
          <ChamferDialog
            key={`stl-chamfer-size:${stlBody.geoId}`}
            dag={dag}
            history={history}
            mode="create"
            ownerId={stlBody.bodyId}
            edgeIds={stlTools.session.featureIds}
            initialDistance={stlTools.session.initialRadius}
            previewFeatureId={`stl-chamfer-size:${stlBody.geoId}`}
            previewState={stlTools.session.preview.kind === 'failed'
              ? { status: 'refused', message: stlTools.session.preview.message }
              : { status: stlTools.session.preview.kind === 'building' ? 'pending' : stlTools.session.preview.kind }}
            onPreviewIntent={handleStlChamferSizePreviewIntent}
            onApplyPreview={stlTools.apply}
            onApplied={() => {}}
            onClose={stlTools.close}
          />
        )}
        {/* WO-3092: the SAME Fillet dialog, rounding the STL's picked sharp edges. */}
        {dialog.kind === 'stl-fillet' && stlBody !== null && (
          <FilletDialog
            key={`stl-sharp-fillet:${stlBody.geoId}`}
            dag={dag}
            history={history}
            mode="create"
            ownerId={stlBody.bodyId}
            edgeIds={dialog.edges.map((edge) => edge.id)}
            previewFeatureId={`stl-sharp-fillet:${stlBody.geoId}`}
            previewState={stlShapePreviewState}
            onPreviewIntent={handleStlSharpFilletPreviewIntent}
            onApplyPreview={stlToolsApply}
            onApplied={() => {}}
            onClose={closeStlCreateTool}
          />
        )}
        {dialog.kind === 'stl-chamfer' && stlBody !== null && (
          <ChamferDialog
            key={`stl-chamfer:${stlBody.geoId}`}
            dag={dag}
            history={history}
            mode="create"
            ownerId={stlBody.bodyId}
            edgeIds={dialog.edges.map((edge) => edge.id)}
            previewFeatureId={`stl-chamfer:${stlBody.geoId}`}
            previewState={stlShapePreviewState}
            onPreviewIntent={handleStlChamferPreviewIntent}
            onApplyPreview={stlToolsApply}
            onApplied={() => {}}
            onClose={closeStlCreateTool}
          />
        )}
        {/* WO-2090: the SAME Shell dialog, opening the STL's picked flat faces. */}
        {dialog.kind === 'stl-shell' && stlBody !== null && (
          <ShellDialog
            key={`stl-shell:${stlBody.geoId}`}
            dag={dag}
            history={history}
            mode="create"
            ownerId={stlBody.bodyId}
            faceIds={dialog.faces.map((face) => face.id)}
            previewFeatureId={`stl-shell:${stlBody.geoId}`}
            previewState={stlShapePreviewState}
            onPreviewIntent={handleStlShellPreviewIntent}
            onApplyPreview={stlToolsApply}
            onApplied={() => {}}
            onClose={closeStlCreateTool}
          />
        )}
        {dialog.kind === 'fillet' && (
          <FilletDialog
            key={dialog.mode === 'imported-edit' ? `imported-fillet:${dialog.featureKey}` : `fillet:${dialog.mode}`}
            dag={dag}
            history={history}
            {...(dialog.mode === 'edit'
              ? {
                  mode: 'edit' as const,
                  featureId: dialog.featureId,
                  selectedEdgeIds:
                    dressUpPickMode.kind === 'armed' &&
                    dressUpPickMode.feature === 'fillet' &&
                    dressUpPickMode.editFeatureId === dialog.featureId
                      ? dressUpPickMode.ids
                      : dialog.selectedEdgeIds,
                }
              : {
                  mode: 'create' as const,
                  ownerId:
                    dialog.mode === 'imported-edit'
                      ? dialog.ownerId
                      : dressUpPickMode.kind === 'armed' &&
                    dressUpPickMode.feature === 'fillet' &&
                    dressUpPickMode.editFeatureId === undefined
                      ? dressUpPickMode.ownerId
                      : dialog.ownerId,
                  edgeIds:
                    dialog.mode === 'imported-edit'
                      ? [dialog.faceId]
                      : dressUpPickMode.kind === 'armed' &&
                    dressUpPickMode.feature === 'fillet' &&
                    dressUpPickMode.editFeatureId === undefined
                      ? dressUpPickMode.ids
                      : dialog.edgeIds,
                  previewFeatureId: nextId(dag, 'F'),
                  ...(dialog.mode === 'imported-edit' ? { initialRadius: dialog.currentRadius, allowVariable: false } : {}),
                })}
            hoverReadout={
              dressUpPickMode.kind !== 'none' && dressUpPickMode.feature === 'fillet' && pickHoverInfo !== null
                ? pickHoverCardText(pickHoverInfo, dag, (id) => map.snapshotOf(id), (ownerId) => meshExtentOf(meshesRef.current, ownerId))
                : undefined
            }
            previewState={filletPreviewState}
            onPreviewIntent={handleFilletDialogPreviewIntent}
            onApplyPreview={handleFilletDialogPreviewApply}
            onApplied={handleDialogApplied}
            onClose={() => {
              void cancelFilletPreviewSession()
              finishFilletInteraction()
              setDressUpPickMode({ kind: 'none' })
              setDialog({ kind: 'none' })
            }}
          />
        )}
        {dialog.kind === 'chamfer' && (
          <ChamferDialog
            key={dialog.mode === 'imported-edit' ? `imported-chamfer:${dialog.featureKey}` : `chamfer:${dialog.mode}`}
            dag={dag}
            history={history}
            {...(dialog.mode === 'edit'
              ? {
                  mode: 'edit' as const,
                  featureId: dialog.featureId,
                  selectedEdgeIds:
                    dressUpPickMode.kind === 'armed' &&
                    dressUpPickMode.feature === 'chamfer' &&
                    dressUpPickMode.editFeatureId === dialog.featureId
                      ? dressUpPickMode.ids
                      : dialog.selectedEdgeIds,
                }
              : {
                  mode: 'create' as const,
                  ownerId:
                    dialog.mode === 'imported-edit'
                      ? dialog.ownerId
                      : dressUpPickMode.kind === 'armed' &&
                    dressUpPickMode.feature === 'chamfer' &&
                    dressUpPickMode.editFeatureId === undefined
                      ? dressUpPickMode.ownerId
                      : dialog.ownerId,
                  edgeIds:
                    dialog.mode === 'imported-edit'
                      ? [dialog.faceId]
                      : dressUpPickMode.kind === 'armed' &&
                    dressUpPickMode.feature === 'chamfer' &&
                    dressUpPickMode.editFeatureId === undefined
                      ? dressUpPickMode.ids
                      : dialog.edgeIds,
                  previewFeatureId: nextId(dag, 'F'),
                  ...(dialog.mode === 'imported-edit' ? { initialDistance: dialog.currentDistance } : {}),
                })}
            hoverReadout={
              dressUpPickMode.kind !== 'none' && dressUpPickMode.feature === 'chamfer' && pickHoverInfo !== null
                ? pickHoverCardText(pickHoverInfo, dag, (id) => map.snapshotOf(id), (ownerId) => meshExtentOf(meshesRef.current, ownerId))
                : undefined
            }
            previewState={chamferPreviewState}
            onPreviewIntent={handleChamferDialogPreviewIntent}
            onApplyPreview={handleChamferDialogPreviewApply}
            onApplied={handleDialogApplied}
            onClose={() => {
              void cancelChamferPreviewSession()
              finishChamferInteraction()
              setDressUpPickMode({ kind: 'none' })
              setDialog({ kind: 'none' })
            }}
          />
        )}
        {dialog.kind === 'shell' && (
          <ShellDialog
            dag={dag}
            history={history}
            {...(dialog.mode === 'edit'
              ? {
                  mode: 'edit' as const,
                  featureId: dialog.featureId,
                  selectedFaceIds:
                    dressUpPickMode.kind === 'armed' &&
                    dressUpPickMode.feature === 'shell' &&
                    dressUpPickMode.editFeatureId === dialog.featureId
                      ? dressUpPickMode.ids
                      : dialog.selectedFaceIds,
                }
              : {
                  mode: 'create' as const,
                  ownerId:
                    dressUpPickMode.kind === 'armed' &&
                    dressUpPickMode.feature === 'shell' &&
                    dressUpPickMode.editFeatureId === undefined
                      ? dressUpPickMode.ownerId
                      : dialog.ownerId,
                  faceIds:
                    dressUpPickMode.kind === 'armed' &&
                    dressUpPickMode.feature === 'shell' &&
                    dressUpPickMode.editFeatureId === undefined
                      ? dressUpPickMode.ids
                      : dialog.faceIds,
                  previewFeatureId: nextId(dag, 'F'),
                })}
            hoverReadout={
              dressUpPickMode.kind !== 'none' && dressUpPickMode.feature === 'shell' && pickHoverInfo !== null
                ? pickHoverCardText(pickHoverInfo, dag, (id) => map.snapshotOf(id), (ownerId) => meshExtentOf(meshesRef.current, ownerId))
                : undefined
            }
            previewState={shellPreviewState}
            onPreviewIntent={handleShellPreviewIntent}
            onApplyPreview={handleShellPreviewApply}
            onApplied={handleDialogApplied}
            onClose={() => {
              void cancelShellPreviewSession()
              finishShellInteraction()
              setDressUpPickMode({ kind: 'none' })
              setDialog({ kind: 'none' })
            }}
          />
        )}
    </>
  )
}
