// WO-3300 (UI M2 W2-7a): the Model scene runtime: every hook of the workbench page, called in the page's original order.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { useRef } from 'react'
import type { SolidsWorkbenchPageProps } from './workbenchProps'
import type { WorkbenchLate, WorkbenchScope } from './scope'
import { useWorkbenchDocument } from './useWorkbenchDocument'
import { useWorkbenchPickState } from './useWorkbenchPickState'
import { useBodyPresentation } from './useBodyPresentation'
import { usePreviewPainting } from './usePreviewPainting'
import { usePreviewGhosts } from './usePreviewGhosts'
import { useSketchOutlinesAndInspect } from './useSketchOutlinesAndInspect'
import { usePickHandlers } from './usePickHandlers'
import { useUi4Overlays } from './useUi4Overlays'
import { useReplayExecutor } from './useReplayExecutor'
import { useFilletChamferSessions } from './tools/useFilletChamferSessions'
import { useShellResizeHoleSessions } from './tools/useShellResizeHoleSessions'
import { useDefeatureDraftSessions } from './tools/useDefeatureDraftSessions'
import { useFullResync } from './useFullResync'
import { useFilletApply } from './tools/useFilletApply'
import { useChamferApply } from './tools/useChamferApply'
import { useShellDefeatureApply } from './tools/useShellDefeatureApply'
import { useDraftApply } from './tools/useDraftApply'
import { usePackageSketch } from './tools/usePackageSketch'
import { useStlTools } from './tools/useStlTools'
import { useCanvasClick } from './useCanvasClick'
import { useDressUpPick } from './tools/useDressUpPick'
import { usePushPull } from './tools/usePushPull'
import { useExportAndSave } from './useExportAndSave'
import { useSceneMount } from './useSceneMount'
import { useResizeHoleApply } from './tools/useResizeHoleApply'
import { useRenderedLook } from './useRenderedLook'
import { useDialogsAndModes } from './useDialogsAndModes'
import { useHistoryAndTree } from './useHistoryAndTree'
import { useConstructDatums } from './tools/useConstructDatums'
import { useOffsetPlaneExtrude } from './tools/useOffsetPlaneExtrude'
import { useRevolveHolePreview } from './tools/useRevolveHolePreview'
import { useFeaturePayloadPreview } from './tools/useFeaturePayloadPreview'
import { useHoleEditEntry } from './tools/useHoleEditEntry'
import { useToolSections } from './useToolSections'
import { usePublishSketchSession } from './usePublishSketchSession'

/** The whole Model scene runtime (scene, camera, picking, gizmos, feature previews and every tool).
 *  The old workbench page and the New UI both host it; each draws its own chrome around the view. */
export function useWorkbenchRuntime(props: SolidsWorkbenchPageProps): WorkbenchScope {
  const late = useRef({} as WorkbenchLate).current
  const s0 = useWorkbenchDocument(props)
  const s1 = { ...s0, ...useWorkbenchPickState(s0) }
  const s2 = { ...s1, ...useBodyPresentation(s1) }
  const s3 = { ...s2, ...usePreviewPainting(s2) }
  const s4 = { ...s3, ...usePreviewGhosts(s3) }
  const s5 = { ...s4, ...useSketchOutlinesAndInspect(s4, late) }
  const s6 = { ...s5, ...usePickHandlers(s5) }
  const s7 = { ...s6, ...useUi4Overlays(s6) }
  const s8 = { ...s7, ...useReplayExecutor(s7) }
  const s9 = { ...s8, ...useFilletChamferSessions(s8) }
  const s10 = { ...s9, ...useShellResizeHoleSessions(s9) }
  const s11 = { ...s10, ...useDefeatureDraftSessions(s10) }
  const s12 = { ...s11, ...useFullResync(s11, late) }
  const s13 = { ...s12, ...useFilletApply(s12) }
  const s14 = { ...s13, ...useChamferApply(s13) }
  const s15 = { ...s14, ...useShellDefeatureApply(s14) }
  const s16 = { ...s15, ...useDraftApply(s15, late) }
  const s17 = { ...s16, ...usePackageSketch(s16) }
  const s18 = { ...s17, ...useStlTools(s17, late) }
  const s19 = { ...s18, ...useCanvasClick(s18) }
  const s20 = { ...s19, ...useDressUpPick(s19) }
  const s21 = { ...s20, ...usePushPull(s20) }
  const s22 = { ...s21, ...useExportAndSave(s21) }
  const s23 = { ...s22, ...useSceneMount(s22, late) }
  const s24 = { ...s23, ...useResizeHoleApply(s23), ...useRenderedLook(s23) }
  const s25 = { ...s24, ...useDialogsAndModes(s24, late) }
  const s26 = { ...s25, ...useHistoryAndTree(s25, late) }
  const s27 = { ...s26, ...useConstructDatums(s26) }
  const s28 = { ...s27, ...useOffsetPlaneExtrude(s27) }
  const s29 = { ...s28, ...useRevolveHolePreview(s28) }
  const s30 = { ...s29, ...useHoleEditEntry(s29, late), ...useFeaturePayloadPreview(s29) }
  const s31 = { ...s30, ...useToolSections(s30) }
  usePublishSketchSession(s31)
  return s31
}
