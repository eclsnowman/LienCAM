// WO-3285 (UI M2 W1-H): the workspace tabs. Six flat tabs, one click apart, number keys 1 to 6
// (spec 5). Each tab drives the same store action as the shipped tab strip, so the same click
// gives the same result; the New UI adds no state of its own here.
import { openPartId } from '../model/openPart'
import { TABS, TAB_WORKSPACES, tabOf, type Tab, type Workspace as WorkspaceId } from '../../commands'
import { useCamStore } from '../../store'
import { carryModelBodySelectionToCam } from '../../store/modelSelectionHandoff'
import { resolveSketchTabSelection } from '../../lib/sketch/entryChooser'
import { design, openPart } from '../context-menu/editPart'
import type { Workspace } from '../../types'

/** The four tabs, in order: the command contract's list, so the ribbon and the registry agree. A tab
 *  with two workspaces (Design: Sketch and Model; Toolpath: Toolpath and Simulate) shows its own
 *  small switch until the Design and Play-mode lanes fold them into one. */
export const TAB_IDS = TABS
export type { Tab, WorkspaceId }
export { tabOf, TAB_WORKSPACES }

/** The workspaces a tab's mode switch shows and its number key turns between. M3 B7: Simulate is
 *  Toolpath's Play mode, entered from the Toolpath strip and the operation card and left with Back
 *  to Toolpath, so the Toolpath tab has no switch and its key does not turn to Simulate.
 *  M3-D2: Design is one workspace with no Sketch / Model switch. The part being edited says where it
 *  opens: a part made in Design in the model view, a 2D drawing or an older sketch in the sketch
 *  editor (an edit mode of Design); the two ids stay as the views' registry hosts. */
export const TAB_MODES: Readonly<Record<Tab, readonly WorkspaceId[]>> = { ...TAB_WORKSPACES, design: ['model'], toolpath: ['toolpath'] }

export function isWorkspaceId(value: unknown): value is WorkspaceId {
  return Object.values(TAB_WORKSPACES).some(list => (list as readonly unknown[]).includes(value))
}

/** The workspace each tab opens on: Design remembers the view it was last left in (the part being
 *  edited), else opens the model view when the project has a part made in Design and the empty
 *  Design view (New part, Import) when it has none; every other tab opens on its first. */
const lastIn: Partial<Record<Tab, WorkspaceId>> = {}
export function workspaceForTab(tab: Tab): WorkspaceId {
  if (tab !== 'design') return TAB_WORKSPACES[tab][0]
  const s = useCamStore.getState()
  const hasModel = s.activeModelItemId !== null || (s.project.modelItems?.length ?? 0) > 0
  return lastIn[tab] ?? (hasModel ? 'model' : 'sketch')
}
// follows the store, so a Model entry that was dismissed (New model not confirmed) is never remembered
useCamStore.subscribe(s => {
  const id = workspaceIdFor(s.workspace, s.viewer.mode)
  lastIn[tabOf(id)] = id
})

/** Which tab is lit, from the store: Control and Model are workspaces, the rest are CAM modes. */
export function workspaceIdFor(workspace: Workspace, viewerMode: string): WorkspaceId {
  if (workspace === 'control') return 'control'
  if (workspace === 'part') return 'model'
  switch (viewerMode) {
    case 'sketch': return 'sketch'
    case 'toolpath': return 'toolpath'
    case 'simulation': return 'simulate'
    default: return 'setup'
  }
}

export function useActiveWorkspaceId(): WorkspaceId {
  const workspace = useCamStore(s => s.workspace)
  const mode = useCamStore(s => s.viewer.mode)
  return workspaceIdFor(workspace, mode)
}

export function useActiveTab(): Tab {
  return tabOf(useActiveWorkspaceId())
}

/** A tab's click: nothing when the tab is already the one showing, else its last workspace.
 *  11-03 (Architect, for the Design tab card): Design with a part selected opens THAT part in the
 *  part editor, as Edit part does, even while another part is still open; with nothing selected it
 *  goes on as before (the part still open, else the Design home). */
export function enterTab(tab: Tab): void {
  const s = useCamStore.getState()
  if (tabOf(workspaceIdFor(s.workspace, s.viewer.mode)) === tab) return
  if (tab === 'design') {
    const id = s.viewer.selectedGeometryId
    const ref = id ? { partId: id, partKind: 'geometry' as const } : null
    if (ref !== null && design.canEditPart(ref)) { design.editPart(ref); return }
    // A workspace transition can remember the intermediate CAM sketch view. Resume the
    // part through its opener so a flat part also re-enters its saved sketch session.
    const remembered = openPartId()
    if (remembered !== null && s.project.modelItems?.some(m => m.id === remembered)) { openPart(remembered); return }
  }
  enterWorkspace(workspaceForTab(tab))
}

/** The number key of the tab already showing: a tab with two workspaces turns to its other one (the
 *  mode switch is not drawn in the compact class). */
export function cycleTab(tab: Tab): void {
  const s = useCamStore.getState()
  const current = workspaceIdFor(s.workspace, s.viewer.mode)
  const own = TAB_MODES[tab]
  if (tabOf(current) !== tab || own.length < 2 || !own.includes(current)) return enterTab(tab)
  enterWorkspace(own[(own.indexOf(current) + 1) % own.length])
}

/** M3-B6: the New UI's way into Sketch never raises the old chooser dialog and never makes a sketch
 *  by itself. One part editor: a selected part with one sketch opens in the part editor, exactly as
 *  Edit part opens it, never in the old sketch editor on the bed; otherwise Design shows with nothing
 *  open (the Design home). The shipped tab strip keeps its own entry. */
function enterSketch(): void {
  const s = useCamStore.getState()
  const route = resolveSketchTabSelection(s.project.geometry, s.viewer.selectedGeometryId)
  s.setViewerMode('sketch', { blankSketch: false })
  const ref = route.kind === 'direct' ? { partId: route.geoId, partKind: 'geometry' as const } : null
  if (ref !== null && design.canEditPart(ref)) design.editPart(ref)
}

/** Enter a workspace exactly as the shipped tab strip does. M3-D2: Design never raises the New
 *  Model dialog. Design redo step 3: Design shows the part still open (leaving Design by another
 *  tab keeps it open, so coming back resumes it: a part made in Design in the model view, a 2D part
 *  in Design's sketch view); with no part open it shows the Design home. */
export function enterWorkspace(id: WorkspaceId): void {
  const s = useCamStore.getState()
  if (id === 'model') {
    if (s.workspace === 'part') return
    const open = openPartId()
    if (open !== null && (s.project.modelItems ?? []).some(m => m.id === open)) {
      openPart(open)
      return
    }
    id = 'sketch'
  }
  if (id === 'control') { s.setWorkspace('control'); return }
  if (s.workspace !== 'cam') {
    const fromModel = s.workspace === 'part'
    s.setWorkspace('cam')
    if (fromModel) carryModelBodySelectionToCam()
  }
  if (id === 'sketch') { enterSketch(); return }
  s.setViewerMode(id === 'simulate' ? 'simulation' : id)
}
