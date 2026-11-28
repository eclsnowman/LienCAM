// Owner 2026-11-10: Escape and an empty workspace click exit the current selection.
// Keep the active setup as the working context; dropping a selection never stops generation.
import { viewportTools } from '../../components/viewport/viewportTools'
import { useCamStore } from '../../store'
import { getViewport } from '../../store/slices/setup'
import { useClampUi } from '../../components/workholding/ClampEditor'
import { objectPick } from '../setup/objectPick'
import { projectRow } from '../setup/projectRow'
import { partPicks } from '../setup/setupWorkflow'
import { stockGizmo } from '../setup/stockGizmo'
import { placement } from '../setup/placement'
import { setupBus } from '../setup/setupBus'
import { cardPickArmed } from '../operation-card/cardPickArmed'
import { cancelOperationCreate, useOperationCreateTarget } from '../operation-card/createTarget'

/** Leave a card's current edit/pick before clearing its selection. No compute or machine API. */
export function exitWorkspaceAction(): boolean {
  const s = useCamStore.getState()
  const origin = s.activeModal === 'edit-setup' ? setupBus.get() : null
  if (origin !== null) {
    if (origin.isPickingStockCorner) origin.handleCancelStockCornerPick()
    else if (origin.isPickingVertex) origin.handleCancelVertexPick()
    else if (origin.isPickingBoreFace) origin.handleCancelBorePick()
    else origin.handleClose()
    return true
  }
  if (useOperationCreateTarget.getState() !== null) { cancelOperationCreate(); return true }
  const tools = viewportTools()
  if (tools?.interactionMode === 'lay-on-face') { tools.exitLayOnFace(); return true }
  if (tools?.interactionMode === 'project-plane') { tools.exitProjectPlane(); return true }
  if (placement.get().layOnFace) { placement.toggleLayOnFace(); return true }
  return false
}

export function clearWorkspaceSelection(): void {
  projectRow.reset()
  objectPick.pickBed(null)
  partPicks.clear()
  useClampUi.getState().selectClamp(null)
  stockGizmo.stop()
  getViewport()?.setSelectedPart?.(null)
  useCamStore.setState(s => ({
    project: { ...s.project, activeOperationId: null },
    viewer: { ...s.viewer, setupSelectionDismissed: true,
      selectedGeometryId: null, selectedStockId: null, selectedNestId: null,
      selectedLayerId: null, selectedLayerGeoId: null, selectedFolderId: null,
      selectedFolderKind: null, selectedFolderSetupId: null, selectedMove: null,
      selectedFaceIds: [], selectedEdgeIds: [], brepSelections: [],
    },
  }))
}

export function exitEmptyWorkspace(): void {
  if (useCamStore.getState().workspace === 'control') return
  // a missed click while a card's Pick on part is armed is a missed pick: keep the card and its draft
  if (cardPickArmed()) return
  exitWorkspaceAction()
  clearWorkspaceSelection()
}
