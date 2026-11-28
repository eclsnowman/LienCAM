// WO-3300 (UI M2 W2-7a): the old workbench page's layout around the scene runtime's view: the
// resizable left panel, the view, the tool rail, the console and status line, and the tool
// dialogs. The element tree is the page's own (moved from SolidsWorkbenchPage.tsx), so the page
// with the New UI switch off renders exactly as before.
import type { ReactElement } from 'react'
import { ResizableSplit } from '../../../common/ResizableSplit'
import type { WorkbenchScope } from '../../runtime/scope'
import { SceneSidePanels } from '../../runtime/view/SceneSidePanels'
import { SceneView } from '../../runtime/view/SceneView'
import { ToolDialogs } from '../../runtime/view/ToolDialogs'
import { WorkbenchRoot } from '../../runtime/view/WorkbenchRoot'
import {
  WORKBENCH_LEFT_PANEL_DEFAULT, WORKBENCH_LEFT_PANEL_KEY, WORKBENCH_LEFT_PANEL_MAX, WORKBENCH_LEFT_PANEL_MIN,
  WORKBENCH_VIEWPORT_MIN,
} from '../../runtime/workbenchBasics'
import { WorkbenchConsole } from './WorkbenchConsoleHost'
import { WorkbenchLeftPanel } from './WorkbenchLeftPanel'
import { WorkbenchStatusLine } from './WorkbenchStatusStrip'
import { WorkbenchRailHost } from './WorkbenchToolRailHost'

export function WorkbenchPageLayout({ w }: { w: WorkbenchScope }): ReactElement {
  const { workbenchText, leftPanelCollapsed } = w
  return (
    <WorkbenchRoot w={w}>
    <div style={{ flex: 1, display: 'flex', minWidth: 0, minHeight: 0 }}>
      {/* WO UI-17 (criterion 1, Operator verbatim: "I want the right hand [tree] on
          the left ... visually match the look and feel of our geometry and
          setups, ops left hand bar in the main software"): the design tree is
          the LEFT dock, framed with the SAME .panel-left/.panel-header/
          .tree-section classes the CAM shell's Design Tree uses. */}
      <ResizableSplit
        prefKey={WORKBENCH_LEFT_PANEL_KEY}
        testId="workbench-split"
        sizedPane="first"
        defaultSize={WORKBENCH_LEFT_PANEL_DEFAULT}
        minSize={WORKBENCH_LEFT_PANEL_MIN}
        maxSize={WORKBENCH_LEFT_PANEL_MAX}
        fillMinSize={WORKBENCH_VIEWPORT_MIN}
        label={workbenchText('SolidsWorkbenchPage.resizeTheFeatureTreeAndViewport')}
        sizedCollapsed={leftPanelCollapsed}
        first={<WorkbenchLeftPanel w={w} />}
        second={
      <div style={{ display: 'flex', flex: 1, minWidth: 0, minHeight: 0 }}>
        <SceneView w={w} />
        <SceneSidePanels w={w} />
        <WorkbenchRailHost w={w} />
      </div>
      }
      />
    </div>
    <WorkbenchConsole />
    <WorkbenchStatusLine w={w} />
    <ToolDialogs w={w} />
    </WorkbenchRoot>
  )
}
