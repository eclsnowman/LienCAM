// WO-3294: the Project row of the Browser. Like the classic tree's project row it is not a store
// selection kind: a click records the selection it happened over, and the Project card shows only while
// that selection is unchanged, so every other row click wins and takes the Properties card back.
import { useCamStore } from '../../store'
import { useClampUi } from '../../components/workholding/ClampEditor'

type AppState = ReturnType<typeof useCamStore.getState>

function signature(s: AppState): string {
  const v = s.viewer
  return [
    s.project.id, v.mode, v.selectedGeometryId, v.selectedNestId, v.selectedStockId,
    v.selectedLayerId, v.selectedLayerGeoId, v.selectedFolderId, v.selectedFolderKind,
    v.selectedFolderSetupId, v.selectedMove ? 'move' : '', v.brepSelections.length,
    s.project.activeSetupId, s.project.activeOperationId, useClampUi.getState().selectedClampId,
  ].join('|')
}

let clicked: string | null = null
let watching = false

/** Forget the click as soon as the selection moves on, so coming back to the old selection does not
 *  bring the notes back (main's project row does the same). */
function watch(): void {
  if (watching) return
  watching = true
  useCamStore.subscribe(s => { if (clicked !== null && clicked !== signature(s)) clicked = null })
}

export const projectRow = {
  /** Select the project row: remember the selection it was clicked over, and tell the store's
   *  subscribers (the shell picks the Properties card from the store) that it changed. */
  select(): void {
    watch()
    clicked = signature(useCamStore.getState())
    useCamStore.setState({})
  },
  isSelected: (s: AppState): boolean => clicked !== null && clicked === signature(s),
  reset(): void { clicked = null },
}
