// M3 (B10): what Show only this changes. The view draws one setup on one bed (the B2 scene): the
// bed's table gear, that setup's stock, its linked parts and its hold-downs. Show only this hides
// every one of those but the object picked, and shows the object, its setup and its bed, so the
// object is the one thing drawn. Nothing is removed; each object's eye in the tree turns it back on.
import type { Project } from '../../types'
import type { ProjectObjectRef } from '../../types/beds'
import { bedOfSetup, holdDownsOf, partLinksOf, tableItemsOf } from '../../lib/project/beds'
import type { HideChange } from '../../lib/project/hiding'

type ShowOnlyProject = Pick<Project, 'beds' | 'setups' | 'machine' | 'geometry' | 'workholding' | 'activeSetupId'>

/** The kinds Show only this is offered on: the objects the view draws. */
export const SHOW_ONLY_KINDS = ['table-item', 'hold-down', 'stock', 'part-link', 'part'] as const

/** The setup a target is shown in: its own, else the active one. */
export function showOnlySetupId(project: ShowOnlyProject, target: ProjectObjectRef): string | null {
  return 'setupId' in target && typeof target.setupId === 'string' ? target.setupId : project.activeSetupId ?? project.setups[0]?.id ?? null
}

/** The hide and show changes that leave `target` the only object drawn; null when the view would
 *  not draw it at all (a part no link in the setup uses, gear on another bed). */
export function showOnlyChanges(project: ShowOnlyProject, target: ProjectObjectRef): HideChange[] | null {
  const setupId = showOnlySetupId(project, target)
  const setup = setupId === null ? undefined : project.setups.find(s => s.id === setupId)
  const bed = setup ? bedOfSetup(project, setup.id) : null
  if (!setup || !bed) return null
  const links = partLinksOf(project, setup)
  const keepLink = (linkId: string, partId: string) =>
    (target.kind === 'part-link' && target.linkId === linkId) || (target.kind === 'part' && target.partId === partId)
  if (target.kind === 'part' && !links.some(l => l.partId === target.partId)) return null
  if (target.kind === 'table-item' && !tableItemsOf(project, bed).some(i => i.id === target.instanceId)) return null

  const out: HideChange[] = []
  const hide = (ref: ProjectObjectRef, keep: boolean) => out.push({ ref, hidden: !keep })
  for (const item of tableItemsOf(project, bed)) {
    const keep = target.kind === 'table-item' && target.instanceId === item.id
    hide({ kind: 'table-item', bedId: bed.id, instanceId: item.id }, keep)
    if (keep) hide({ kind: 'table-item', bedId: bed.id, instanceId: item.id, setupId: setup.id }, true)
  }
  for (const item of holdDownsOf(project, setup.id)) {
    hide({ kind: 'hold-down', setupId: setup.id, instanceId: item.id }, target.kind === 'hold-down' && target.instanceId === item.id)
  }
  hide({ kind: 'stock', setupId: setup.id }, target.kind === 'stock')
  for (const link of links) {
    const keep = keepLink(link.id, link.partId)
    hide({ kind: 'part-link', setupId: setup.id, linkId: link.id }, keep)
    if (keep) hide({ kind: 'part', partId: link.partId, partKind: link.partKind }, true)
  }
  // the object's setup and bed are drawn, or nothing is
  hide({ kind: 'setup', setupId: setup.id }, true)
  hide({ kind: 'bed', bedId: bed.id }, true)
  return out
}
