// M3 B7: when the Toolpath Properties slot shows the selected setup's card (./SetupCard).
import { useClampUi } from '../../components/workholding/ClampEditor'
import type { RegistryState } from '../registry/types'

/** As the old Properties cascade: the setup shows when nothing with a card of its own is selected. */
export function setupCardMatches(s: RegistryState): boolean {
  const v = s.viewer
  return s.project.activeSetupId !== null && v.setupSelectionDismissed !== true && s.project.activeOperationId === null
    && v.selectedGeometryId === null && v.selectedStockId === null && v.selectedNestId === null
    && v.selectedLayerId === null && v.selectedLayerGeoId === null && v.selectedFolderId === null
    && v.selectedMove === null && v.brepSelections.length === 0
    && useClampUi.getState().selectedClampId === null
}
