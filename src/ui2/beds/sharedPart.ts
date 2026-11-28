// M3 (B10): the same part, wherever it is used. A part is made once and linked into setups; when the
// selection is that part (its row under Parts, or a link to it in any setup), every tree row that
// stands for it is outlined violet: the part's own row and each setup's link row (the plan's
// design-tree picture: "Violet outline = the same part, wherever it is used"). A part no setup
// links lights nothing; it is in one place only.
import { useMemo } from 'react'
import { useCamStore } from '../../store'
import type { Project } from '../../types'
import type { PartLink, ProjectObjectRef } from '../../types/beds'
import { partLinksOf } from '../../lib/project/beds'

export interface PartIdentity {
  readonly partId: string
  readonly partKind: PartLink['partKind']
}

type SharedProject = Pick<Project, 'geometry' | 'workholding' | 'setups' | 'modelItems'>

const same = (a: PartIdentity, b: PartIdentity) => a.partId === b.partId && a.partKind === b.partKind

/** The part a selected geometry row is: a model item's body is that item, any other row itself.
 *  Null for a row that is not a part (workholding shapes). */
export function partOfGeometry(project: SharedProject, geometryId: string | null): PartIdentity | null {
  const g = geometryId === null ? undefined : project.geometry.find(x => x.id === geometryId)
  if (!g || g.workholding) return null
  return g.format === 'model' && g.modelItemId ? { partId: g.modelItemId, partKind: 'model-item' } : { partId: g.id, partKind: 'geometry' }
}

/** The part a tree row stands for: a part row its part, a link row the part it links. */
export function partOfRef(project: SharedProject, ref: ProjectObjectRef | undefined): PartIdentity | null {
  if (ref?.kind === 'part') return { partId: ref.partId, partKind: ref.partKind }
  if (ref?.kind !== 'part-link') return null
  const setup = project.setups.find(s => s.id === ref.setupId)
  const link = setup ? partLinksOf(project, setup).find(l => l.id === ref.linkId) : undefined
  return link ? { partId: link.partId, partKind: link.partKind } : null
}

/** The part to light: the selected one, when at least one setup links it. */
export function litPart(project: SharedProject, selectedGeometryId: string | null): PartIdentity | null {
  const part = partOfGeometry(project, selectedGeometryId)
  if (part === null) return null
  const linked = project.setups.some(s => partLinksOf(project, s).some(l => same(l, part)))
  return linked ? part : null
}

/** Whether a row stands for the lit part. */
export function rowSharesPart(project: SharedProject, ref: ProjectObjectRef | undefined, lit: PartIdentity | null): boolean {
  if (lit === null) return false
  const part = partOfRef(project, ref)
  return part !== null && same(part, lit)
}

/** The lit part, kept current with the selection and the project. */
export function useLitPart(): PartIdentity | null {
  const selected = useCamStore(s => s.viewer.selectedGeometryId)
  const project = useCamStore(s => s.project)
  const lit = litPart(project, selected)
  const key = lit === null ? '' : `${lit.partKind}:${lit.partId}`
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key names the part; one object per part keeps the rows still
  return useMemo(() => lit, [key])
}
