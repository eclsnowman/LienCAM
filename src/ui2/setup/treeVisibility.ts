// M3 B1: the eye on a Project tree row. Whether a row is hidden comes from the bed contract
// (isObjectHidden); hiding goes through the setup slice's setObjectHidden.
import { useCamStore } from '../../store'
import { setObjectHidden } from '../../store/slices/setup'
import { isObjectHidden } from '../../lib/project/beds'
import type { ProjectObjectRef } from '../../types/beds'

export const treeVisibility = {
  isHidden: (ref: ProjectObjectRef): boolean => isObjectHidden(useCamStore.getState().project, ref),
  toggle(ref: ProjectObjectRef): void {
    setObjectHidden(ref, !isObjectHidden(useCamStore.getState().project, ref))
  },
}
