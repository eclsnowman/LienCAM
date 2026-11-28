// M3 (B10): show or hide several tree objects at once (the right-click Show only this), as one
// project write. Each object keeps the flag `setObjectHidden` uses for it: a bed and a part link
// their own `hidden`, every other object its key in `project.hiddenObjects`.
import type { Project } from '../../types'
import type { ProjectObjectRef } from '../../types/beds'
import { withBedPatched } from './bedEdits'
import { isObjectHidden, objectKey } from './beds'
import { withPartLinkPatched } from './partLinks'

export interface HideChange {
  readonly ref: ProjectObjectRef
  readonly hidden: boolean
}

type HideProject = Pick<Project, 'beds' | 'setups' | 'machine' | 'geometry' | 'workholding' | 'modelItems' | 'hiddenObjects'>

/** The project fields `changes` rewrite (beds, setups, hiddenObjects), or null when nothing changes. */
export function withObjectsHidden<P extends HideProject>(project: P, changes: readonly HideChange[]): Pick<P, 'beds' | 'setups' | 'hiddenObjects'> | null {
  let beds = project.beds
  let setups = project.setups
  const keys = new Set(project.hiddenObjects ?? [])
  let changed = false
  const view = () => ({ ...project, beds, setups })
  for (const { ref, hidden } of changes) {
    if (ref.kind === 'bed' || ref.kind === 'part-link') {
      if (isObjectHidden(view(), ref) === hidden) continue
      changed = true
    }
    if (ref.kind === 'bed') {
      beds = withBedPatched(view(), ref.bedId, { hidden }) ?? beds
    } else if (ref.kind === 'part-link') {
      const setup = setups.find(s => s.id === ref.setupId)
      if (!setup) continue
      const links = withPartLinkPatched(view(), setup, ref.linkId, { hidden })
      setups = setups.map(s => s.id === setup.id ? { ...s, partLinks: links } : s)
    } else if (keys.has(objectKey(ref)) !== hidden) {
      changed = true
      if (hidden) keys.add(objectKey(ref))
      else keys.delete(objectKey(ref))
    }
  }
  return changed ? { beds, setups, hiddenObjects: keys.size > 0 ? [...keys] : undefined } : null
}
