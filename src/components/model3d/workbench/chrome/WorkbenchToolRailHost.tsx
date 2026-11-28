// WO-3300 (UI M2 W2-7a): the old page's tool rail.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { WorkbenchScope } from '../../runtime/scope'
import { WorkbenchToolRail } from '../WorkbenchToolRail'
import { Undo2, Redo2 } from 'lucide-react'
import type { ReactElement } from 'react'

export function WorkbenchRailHost({ w }: { w: Pick<WorkbenchScope, 'cancelPackageSketch' | 'featureAdoptionPending' | 'finishPackageSketch' | 'form' | 'handleRedo' | 'handleUndo' | 'history' | 'insertReferenceImage' | 'modelingSections' | 'relief' | 'sketchMode' | 'workbenchText'> }): ReactElement {
  const {
    cancelPackageSketch, featureAdoptionPending, finishPackageSketch, form, handleRedo, handleUndo, history,
    insertReferenceImage, modelingSections, relief, sketchMode, workbenchText
  } = w
  return (
    <>
      {/* WO UI-17 (criterion 2): THE tool surface -- the mode-switching right
          rail (modeling sections at rest, the CAM sketch tool sections during
          a session), .sketch-tool-grid/.sketch-tool-btn presentation. */}
      <WorkbenchToolRail
        onInsertReferenceImage={insertReferenceImage}
        sketchActive={sketchMode.kind === 'package'}
        modelingSections={form.active ? form.railSections : relief.active ? relief.railSections : featureAdoptionPending
          ? modelingSections.map((section) => ({
              ...section,
              tools: section.tools.map((tool) => ({ ...tool, disabled: true })),
            }))
          : modelingSections}
        sketchHistoryTools={[
          { testId: 'workbench-undo', label: workbenchText('SolidsWorkbenchPage.undo'), icon: Undo2, disabled: featureAdoptionPending || !history.canUndo(), onClick: handleUndo },
          { testId: 'workbench-redo', label: workbenchText('SolidsWorkbenchPage.redo'), icon: Redo2, disabled: featureAdoptionPending || !history.canRedo(), onClick: handleRedo },
        ]}
        onFinishSketch={() => { void finishPackageSketch() }}
        onCancelSketch={() => { void cancelPackageSketch() }}
      />
    </>
  )
}
