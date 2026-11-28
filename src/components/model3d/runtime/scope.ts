// WO-3300 (UI M2 W2-7a): the types of the workbench runtime's accumulated scope (each hook sees what the hooks before it declared).
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import type { useWorkbenchDocument } from './useWorkbenchDocument'
import type { useWorkbenchPickState } from './useWorkbenchPickState'
import type { useBodyPresentation } from './useBodyPresentation'
import type { usePreviewPainting } from './usePreviewPainting'
import type { usePreviewGhosts } from './usePreviewGhosts'
import type { useSketchOutlinesAndInspect } from './useSketchOutlinesAndInspect'
import type { usePickHandlers } from './usePickHandlers'
import type { useUi4Overlays } from './useUi4Overlays'
import type { useReplayExecutor } from './useReplayExecutor'
import type { useFilletChamferSessions } from './tools/useFilletChamferSessions'
import type { useShellResizeHoleSessions } from './tools/useShellResizeHoleSessions'
import type { useDefeatureDraftSessions } from './tools/useDefeatureDraftSessions'
import type { useFullResync } from './useFullResync'
import type { useFilletApply } from './tools/useFilletApply'
import type { useChamferApply } from './tools/useChamferApply'
import type { useShellDefeatureApply } from './tools/useShellDefeatureApply'
import type { useDraftApply } from './tools/useDraftApply'
import type { usePackageSketch } from './tools/usePackageSketch'
import type { useStlTools } from './tools/useStlTools'
import type { useCanvasClick } from './useCanvasClick'
import type { useDressUpPick } from './tools/useDressUpPick'
import type { usePushPull } from './tools/usePushPull'
import type { useExportAndSave } from './useExportAndSave'
import type { useSceneMount } from './useSceneMount'
import type { useResizeHoleApply } from './tools/useResizeHoleApply'
import type { useDialogsAndModes } from './useDialogsAndModes'
import type { useHistoryAndTree } from './useHistoryAndTree'
import type { useConstructDatums } from './tools/useConstructDatums'
import type { useOffsetPlaneExtrude } from './tools/useOffsetPlaneExtrude'
import type { useRevolveHolePreview } from './tools/useRevolveHolePreview'
import type { useFeaturePayloadPreview } from './tools/useFeaturePayloadPreview'
import type { useHoleEditEntry } from './tools/useHoleEditEntry'
import type { useToolSections } from './useToolSections'

export type WorkbenchScope0 = ReturnType<typeof useWorkbenchDocument>
export type WorkbenchScope1 = WorkbenchScope0 & ReturnType<typeof useWorkbenchPickState>
export type WorkbenchScope2 = WorkbenchScope1 & ReturnType<typeof useBodyPresentation>
export type WorkbenchScope3 = WorkbenchScope2 & ReturnType<typeof usePreviewPainting>
export type WorkbenchScope4 = WorkbenchScope3 & ReturnType<typeof usePreviewGhosts>
export type WorkbenchScope5 = WorkbenchScope4 & ReturnType<typeof useSketchOutlinesAndInspect>
export type WorkbenchScope6 = WorkbenchScope5 & ReturnType<typeof usePickHandlers>
export type WorkbenchScope7 = WorkbenchScope6 & ReturnType<typeof useUi4Overlays>
export type WorkbenchScope8 = WorkbenchScope7 & ReturnType<typeof useReplayExecutor>
export type WorkbenchScope9 = WorkbenchScope8 & ReturnType<typeof useFilletChamferSessions>
export type WorkbenchScope10 = WorkbenchScope9 & ReturnType<typeof useShellResizeHoleSessions>
export type WorkbenchScope11 = WorkbenchScope10 & ReturnType<typeof useDefeatureDraftSessions>
export type WorkbenchScope12 = WorkbenchScope11 & ReturnType<typeof useFullResync>
export type WorkbenchScope13 = WorkbenchScope12 & ReturnType<typeof useFilletApply>
export type WorkbenchScope14 = WorkbenchScope13 & ReturnType<typeof useChamferApply>
export type WorkbenchScope15 = WorkbenchScope14 & ReturnType<typeof useShellDefeatureApply>
export type WorkbenchScope16 = WorkbenchScope15 & ReturnType<typeof useDraftApply>
export type WorkbenchScope17 = WorkbenchScope16 & ReturnType<typeof usePackageSketch>
export type WorkbenchScope18 = WorkbenchScope17 & ReturnType<typeof useStlTools>
export type WorkbenchScope19 = WorkbenchScope18 & ReturnType<typeof useCanvasClick>
export type WorkbenchScope20 = WorkbenchScope19 & ReturnType<typeof useDressUpPick>
export type WorkbenchScope21 = WorkbenchScope20 & ReturnType<typeof usePushPull>
export type WorkbenchScope22 = WorkbenchScope21 & ReturnType<typeof useExportAndSave>
export type WorkbenchScope23 = WorkbenchScope22 & ReturnType<typeof useSceneMount>
export type WorkbenchScope24 = WorkbenchScope23 & ReturnType<typeof useResizeHoleApply>
export type WorkbenchScope25 = WorkbenchScope24 & ReturnType<typeof useDialogsAndModes>
export type WorkbenchScope26 = WorkbenchScope25 & ReturnType<typeof useHistoryAndTree>
export type WorkbenchScope27 = WorkbenchScope26 & ReturnType<typeof useConstructDatums>
export type WorkbenchScope28 = WorkbenchScope27 & ReturnType<typeof useOffsetPlaneExtrude>
export type WorkbenchScope29 = WorkbenchScope28 & ReturnType<typeof useRevolveHolePreview>
export type WorkbenchScope30 = WorkbenchScope29 & ReturnType<typeof useHoleEditEntry> & ReturnType<typeof useFeaturePayloadPreview>
export type WorkbenchScope31 = WorkbenchScope30 & ReturnType<typeof useToolSections>
/** Everything the runtime declares: what the page's chrome and the New UI read. */
export type WorkbenchScope = WorkbenchScope31

/** Names a closure reads from further down the page than where it is declared (the page read them
 *  through its one closure; split into hooks they arrive through this object, set as each is declared). */
export interface WorkbenchLate {
  handleKernelCancel: WorkbenchScope['handleKernelCancel']
  displayModeRef: WorkbenchScope['displayModeRef']
  editEntryFor: WorkbenchScope['editEntryFor']
  gcsWrapperRef: WorkbenchScope['gcsWrapperRef']
  handleToggleBodyVisible: WorkbenchScope['handleToggleBodyVisible']
}
