// Design redo step 3: whether the Design home is on screen. The part bar reads it too (with no part
// open the home's header holds the ribbon card's top row).
import { useCamStore } from '../../store'
import { useActiveWorkspaceId } from '../shell/workspaces'
import { useOpenPartId } from './openPart'
import { usePartOpening } from './partOpening'

/** Is the Design home on screen: Design's sketch view with no part, sketch or block open, and no
 *  part on its way open? */
export function useDesignHomeShown(): boolean {
  const view = useActiveWorkspaceId()
  const openId = useOpenPartId()
  const opening = usePartOpening()
  const busy = useCamStore(s => s.activeSketch !== null || s.sketchBlockEditId !== null)
  return view === 'sketch' && openId === null && opening === null && !busy
}
