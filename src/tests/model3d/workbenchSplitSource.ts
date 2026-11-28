// WO-3300: the Model workbench page was split into model3d/runtime/ (scene runtime, tools, view) and
// model3d/workbench/chrome/ (the old page's chrome). Tests that read the page as text read these
// files instead, in the order their code had in the page. Written by
// src/tests/evidence/WO-3300/split-workbench.cjs; do not edit by hand.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Repository-relative paths, in the page's original order (the page host is the old wrapper). */
export const WORKBENCH_SPLIT_FILES: readonly string[] = [
  'src/components/model3d/runtime/workbenchBasics.ts',
  'src/components/model3d/runtime/sketchOutlinePaint.ts',
  'src/components/model3d/runtime/previewTypes.ts',
  'src/components/model3d/runtime/pickModes.ts',
  'src/components/model3d/runtime/workbenchHooks.ts',
  'src/components/model3d/runtime/geometryBoot.ts',
  'src/components/model3d/runtime/KernelCancelControl.tsx',
  'src/components/model3d/runtime/workbenchProps.ts',
  'src/components/model3d/runtime/workbenchDiagnostics.ts',
  'src/components/model3d/SolidsWorkbenchPage.tsx',
  'src/components/model3d/runtime/useWorkbenchDocument.ts',
  'src/components/model3d/runtime/useWorkbenchPickState.ts',
  'src/components/model3d/runtime/useBodyPresentation.ts',
  'src/components/model3d/runtime/usePreviewPainting.ts',
  'src/components/model3d/runtime/usePreviewGhosts.ts',
  'src/components/model3d/runtime/useSketchOutlinesAndInspect.ts',
  'src/components/model3d/runtime/usePickHandlers.ts',
  'src/components/model3d/runtime/useUi4Overlays.ts',
  'src/components/model3d/runtime/useReplayExecutor.ts',
  'src/components/model3d/runtime/replayBodyCopies.ts',
  'src/components/model3d/runtime/tools/useFilletChamferSessions.ts',
  'src/components/model3d/runtime/tools/useShellResizeHoleSessions.ts',
  'src/components/model3d/runtime/tools/useDefeatureDraftSessions.ts',
  'src/components/model3d/runtime/useFullResync.ts',
  'src/components/model3d/runtime/tools/useFilletApply.ts',
  'src/components/model3d/runtime/tools/useChamferApply.ts',
  'src/components/model3d/runtime/tools/useShellDefeatureApply.ts',
  'src/components/model3d/runtime/tools/useDraftApply.ts',
  'src/components/model3d/runtime/tools/usePackageSketch.ts',
  'src/components/model3d/runtime/tools/useStlTools.ts',
  'src/components/model3d/runtime/useCanvasClick.ts',
  'src/components/model3d/runtime/tools/useDressUpPick.ts',
  'src/components/model3d/runtime/tools/usePushPull.ts',
  'src/components/model3d/runtime/useExportAndSave.ts',
  'src/components/model3d/runtime/useSceneMount.ts',
  'src/components/model3d/runtime/tools/useResizeHoleApply.ts',
  'src/components/model3d/runtime/useDialogsAndModes.ts',
  'src/components/model3d/runtime/useHistoryAndTree.ts',
  'src/components/model3d/runtime/tools/useConstructDatums.ts',
  'src/components/model3d/runtime/tools/useOffsetPlaneExtrude.ts',
  'src/components/model3d/runtime/tools/useRevolveHolePreview.ts',
  'src/components/model3d/runtime/tools/useHoleEditEntry.ts',
  'src/components/model3d/runtime/useToolSections.ts',
  'src/components/model3d/runtime/usePublishSketchSession.ts',
  'src/components/model3d/runtime/view/WorkbenchRoot.tsx',
  'src/components/model3d/workbench/chrome/WorkbenchPageLayout.tsx',
  'src/components/model3d/workbench/chrome/WorkbenchLeftPanel.tsx',
  'src/components/model3d/runtime/view/SceneView.tsx',
  'src/components/model3d/runtime/view/SceneEntries.tsx',
  'src/components/model3d/runtime/view/SceneSidePanels.tsx',
  'src/components/model3d/workbench/chrome/WorkbenchToolRailHost.tsx',
  'src/components/model3d/workbench/chrome/WorkbenchConsoleHost.tsx',
  'src/components/model3d/workbench/chrome/WorkbenchStatusStrip.tsx',
  'src/components/model3d/runtime/view/ToolDialogs.tsx',
]

/** The split files joined in order: what the page's text was, plus each file's imports. */
export function readWorkbenchSplitSource(root: string = process.cwd()): string {
  return WORKBENCH_SPLIT_FILES.map((f) => readFileSync(join(root, f), 'utf8')).join('\n')
}
