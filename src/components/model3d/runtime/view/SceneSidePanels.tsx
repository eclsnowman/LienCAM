// WO-3300 (UI M2 W2-7a): the import file input, the Form and Relief palettes and the reference image tools.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { referenceImageFrame } from '../../../../referenceImage/referenceImage'
import { FormPanel } from '../../form/FormPanel'
import { ReferenceImageCalibration } from '../../referenceImage/ReferenceImageCalibration'
import { ReferenceImageLayer } from '../../referenceImage/ReferenceImageLayer'
import { ReferenceImagePanel } from '../../referenceImage/ReferenceImagePanel'
import { ReferenceImagePlacement } from '../../referenceImage/ReferenceImagePlacement'
import { ReliefPanel } from '../../relief/ReliefPanel'
import type { WorkbenchScope } from '../scope'
import { useContext, useEffect, type ReactElement } from 'react'
import { SlotFill, useSlotElement } from '../../../kit'
import { InModeCard, MODE_SLOT_ID, ModeCardHostContext, setCardPanel } from '../modeSlot'

export function SceneSidePanels({ w }: { w: Pick<WorkbenchScope, 'beginReferenceCalibration' | 'cancelReferenceCalibration' | 'canvasRef' | 'changeReferenceImage' | 'dag' | 'dagVersion' | 'displayUnits' | 'editReferenceImage' | 'editingReferenceImageId' | 'form' | 'moveReferenceImage' | 'handleImportStepFileChange' | 'importStepInputRef' | 'referenceCalibration' | 'referenceImageNode' | 'referenceImagePayload' | 'referencePlacementPreview' | 'relief' | 'runtimeState' | 'setDialog' | 'setDialogState' | 'toggleReferenceScaleLock'> }): ReactElement {
  const {
    beginReferenceCalibration, cancelReferenceCalibration, canvasRef, changeReferenceImage, dag, dagVersion, moveReferenceImage,
    displayUnits, editReferenceImage, editingReferenceImageId, form, handleImportStepFileChange,
    importStepInputRef, referenceCalibration, referenceImageNode, referenceImagePayload,
    referencePlacementPreview, relief, runtimeState, setDialog, setDialogState, toggleReferenceScaleLock
  } = w
  // B-07: the New UI's Properties card holds a mode's palette; the old page docks it beside its rail
  const modeSlot = useSlotElement(MODE_SLOT_ID)
  const cardHost = useContext(ModeCardHostContext)
  const palette = form.active ? <FormPanel session={form} /> : relief.active ? <ReliefPanel session={relief} /> : null
  // under the New UI the reference image's panel asks for the same card slot (it docked under the view)
  const referenceOpen = cardHost && referenceImagePayload !== undefined
  useEffect(() => {
    if (!referenceOpen) return
    setCardPanel('reference-image')
    return () => setCardPanel(null)
  }, [referenceOpen])
  const inCard = (panel: ReactElement): ReactElement | null =>
    modeSlot === null ? (cardHost ? null : panel) : <SlotFill slotId={MODE_SLOT_ID}><InModeCard>{panel}</InModeCard></SlotFill>
  return (
    <>
      {/* WO INT-6A (deliverable #1): the real file-pick affordance behind the
          "Import" rail button above -- hidden (a styled button drives it, not
          the browser's own file-input chrome), but a REAL <input type=file>
          a harness can `setInputFiles` directly, same seam Lab3DView's own
          lab3d-open-step control (a visible twin of this one) already is. */}
      <input
        ref={importStepInputRef}
        type="file"
        accept=".step,.stp,.stl"
        data-testid="workbench-import-step-input"
        style={{ display: 'none' }}
        onChange={(e) => void handleImportStepFileChange(e)}
      />
      {/* the Form and Relief palettes, docked as a column beside the rail while their mode is open (the view narrows
          for it; its chevron folds it to a strip at the side) */}
      {palette !== null && inCard(palette)}
      <ReferenceImageLayer dag={dag} version={dagVersion} runtime={runtimeState} preview={referencePlacementPreview} />
      {!referenceCalibration && referenceImageNode && !referenceImageNode.hidden && !dag.isEffectivelySuppressed(referenceImageNode.id) && !dag.isRolledBack(referenceImageNode.id) && referenceImagePayload && runtimeState && canvasRef.current && (() => {
        const frame = referenceImageFrame(dag, referenceImagePayload)
        return frame && <ReferenceImagePlacement key={editingReferenceImageId} payload={referenceImagePayload} frame={frame}
          runtime={runtimeState} canvas={canvasRef.current}
          onPreview={(center) => setDialogState((current) => current.kind === 'reference-image'
            && current.featureId === editingReferenceImageId && current.calibrationSerial === undefined
            ? { ...current, placementPreview: center ?? undefined } : current)}
          onScalePreview={(placement) => setDialogState((current) => current.kind === 'reference-image'
            && current.featureId === editingReferenceImageId && current.calibrationSerial === undefined
            ? { ...current, scalePreview: placement ?? undefined } : current)}
          onScaleCommit={changeReferenceImage}
          onCommit={(center) => changeReferenceImage({ center })} />
      })()}
      {referenceCalibration && referenceCalibration.id === editingReferenceImageId && referenceImagePayload && !referenceImagePayload.scaleLocked && runtimeState && canvasRef.current && (() => {
        const frame = referenceImageFrame(dag, referenceImagePayload)
        return frame && <ReferenceImageCalibration key={`${referenceCalibration.id}:${referenceCalibration.serial}`}
          payload={referenceImagePayload} frame={frame} runtime={runtimeState} canvas={canvasRef.current} units={displayUnits}
          onCancel={cancelReferenceCalibration}
          onCommit={(next) => editReferenceImage(referenceCalibration.id, { widthMm: next.widthMm, heightMm: next.heightMm, center: next.center })} />
      })()}

      {referenceImagePayload && palette === null && inCard(<ReferenceImagePanel units={displayUnits} onPlace={changeReferenceImage} payload={referencePlacementPreview?.id === editingReferenceImageId ? { ...referenceImagePayload, ...referencePlacementPreview } : referenceImagePayload} onOpacity={(opacity) => changeReferenceImage({ opacity })} onRename={(name) => changeReferenceImage({ name })} onCalibrate={() => beginReferenceCalibration(editingReferenceImageId!)} onToggleLock={() => toggleReferenceScaleLock(editingReferenceImageId!)} onClose={() => setDialog({ kind: 'none' })} onMove={() => moveReferenceImage(editingReferenceImageId!)} />)}
    </>
  )
}
