// UI M3 (lane B2): what a right-click in the 3D view is on, as a tree object, so the view opens the
// same menu as that object's row (lane B3's useViewMenu). The viewport says which body or stock is
// under the pointer; this names it in the active setup: a linked part, a table item on the bed, a
// hold-down, the setup's stock, or a part that is not linked here.
import type { Project } from '../../types'
import type { ProjectObjectRef } from '../../types/beds'
import { bedOfSetup, bedsOf, partLinksOf, workholdingRoleOf } from '../../lib/project/beds'
import { clampInstanceOfDrawId } from '../../components/workholding/clampViewport'
import { rowDrawnInstanceIds } from '../../lib/workholding/reuse'

/** What the viewport reports under the pointer (CNCViewport.pickAtClientPosition). */
export type ViewPick = { kind: 'part'; id: string } | { kind: 'stock'; id: string } | { kind: null; id: null }

/** The workholding instance a viewport body draws, if it draws one. */
function instanceOfBody(project: Project, bodyId: string): string | null {
  const drawn = clampInstanceOfDrawId(bodyId)
  if (drawn) return drawn.instanceId
  const rowDrawn = rowDrawnInstanceIds(project.workholding)
  for (const def of project.workholding?.definitions ?? []) {
    if (!def.components.some(c => c.geometryId === bodyId)) continue
    const first = project.workholding?.instances.find(i => i.definitionId === def.id && rowDrawn.has(i.id))
    if (first) return first.id
  }
  return null
}

/** The tree object a view pick stands for in the active setup; null = nothing (no menu). */
export function viewPickTarget(project: Project, pick: ViewPick): ProjectObjectRef | null {
  const setup = project.setups.find(s => s.id === project.activeSetupId) ?? project.setups[0]
  if (pick.kind === null || !setup) return null
  if (pick.kind === 'stock') return { kind: 'stock', setupId: setup.id }
  const instanceId = instanceOfBody(project, pick.id)
  if (instanceId) {
    const instance = project.workholding?.instances.find(i => i.id === instanceId)
    if (!instance) return null
    if (workholdingRoleOf(project, instance) === 'hold-down') return { kind: 'hold-down', setupId: setup.id, instanceId }
    const bed = bedsOf(project).find(b => b.tableItemIds.includes(instanceId)) ?? bedOfSetup(project, setup.id)
    return bed ? { kind: 'table-item', bedId: bed.id, instanceId, setupId: setup.id } : null
  }
  const geo = project.geometry.find(g => g.id === pick.id)
  if (!geo) return null
  const link = partLinksOf(project, setup).find(l =>
    (l.partKind === 'geometry' && l.partId === geo.id) || (l.partKind === 'model-item' && l.partId === geo.modelItemId))
  if (link) return { kind: 'part-link', setupId: setup.id, linkId: link.id }
  return geo.format === 'model' && geo.modelItemId
    ? { kind: 'part', partId: geo.modelItemId, partKind: 'model-item' }
    : { kind: 'part', partId: geo.id, partKind: 'geometry' }
}

/** Escape belongs to a field being typed in, or to an open menu or dialog, before the view. */
export function escapeTakenElsewhere(target: EventTarget | null, doc: Pick<Document, 'querySelector'> = document): boolean {
  const el = target as HTMLElement | null
  if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return true
  // Inline pick prompts use dialog semantics but belong to the workspace action being exited.
  return doc.querySelector('[role="menu"], [role="dialog"]:not(.workbench-confirm-bar), [aria-modal="true"]') !== null
}
