// M3 B1: which parts a stock holds, read the way the classic tree's Member parts list reads it: a
// derived (auto) stock through derivedStockMembers, the resolver its drawn box uses, so an
// unassigned model part folded into the catch-all counts too; a fixed stock by the parts' stockId.
// Read only: nothing here writes membership.
import type { ImportedGeometry, Project } from '../../types'
import { derivedStockMembers, linkedPartIds } from '../../store/stockAssignment'

type StockProject = Pick<Project, 'geometry' | 'stocks'> & Partial<Pick<Project, 'setups'>>

export function stockMembersOf(project: StockProject, stockId: string | null | undefined): ImportedGeometry[] {
  if (!stockId) return []
  const all = project.stocks ?? []
  const twin = all.find(s => s.id === stockId && s.mode === 'derived')
  const members = twin ? derivedStockMembers(twin, project.geometry, all, linkedPartIds(project.setups)) : project.geometry.filter(g => g.stockId === stockId)
  // a sketch is drawing input, never a stock's part, unless it is a flat part's own row (review
  // C-21: a part drawn in Design is its 2D row)
  return members.filter(g => g.format !== 'sketch' || g.partItemId !== undefined)
}
