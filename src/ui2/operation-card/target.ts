// M3 B11: what an operation cuts, read from what it stores. "How can I tell it would cut the part
// in the right stock?" The card says it in one line ("Cuts Plate · in Auto Stock 1 · Setup 1") and
// the view shows it: the operation's parts show selected, every other part and stock is dimmed.
// Nothing here changes CAM: the parts are the operation's own sources (its picked geometry, or the
// solids it names), the stock is the one the setup's work origin is bound to (wcsBoundStockId), and
// a part is in that stock when its own stock assignment (effectiveStockIdForCompute) names it.
import { setupStock } from '../../lib/workholding/stockSeat'
import { effectiveStockIdForCompute } from '../../store/stockAssignment'
import type { Project } from '../../types'
import { isFlatPartGeometry } from '../../lib/project/flatPartHeights'

export interface OperationTarget {
  /** The parts the operation cuts, by id and name. */
  readonly parts: readonly { readonly id: string; readonly name: string }[]
  /** The stock the setup cuts, when its work origin names one. */
  readonly stock: { readonly id: string; readonly name: string } | undefined
  readonly setupName: string
  /** The parts that are not members of that stock. */
  readonly outside: readonly string[]
}

type Sources = { readonly params?: unknown; readonly geometrySelections?: unknown }
type ProjectView = Pick<Project, 'setups' | 'geometry'> & Partial<Pick<Project, 'stocks' | 'nests'>>

/** The operation's parts and stock, or undefined when its setup is gone. */
export function operationTarget(project: ProjectView, setupId: string, op: Sources): OperationTarget | undefined {
  const setup = project.setups.find(s => s.id === setupId)
  if (!setup) return undefined
  const stock = setupStock(project, setupId) ?? undefined
  const stockOf = (id: string) => {
    const geo = project.geometry.find(g => g.id === id)
    return geo ? effectiveStockIdForCompute(geo, project.nests ?? [], project.stocks ?? []) : undefined
  }
  const params = (op.params ?? {}) as { geometryId?: unknown; boundarySource?: unknown }
  const ids: string[] = []
  if (params.boundarySource !== 'stock') {
    const geometryId = typeof params.geometryId === 'string' ? params.geometryId : ''
    if (geometryId === '__all__') {
      // every part: the ones in the setup's stock
      for (const g of project.geometry) if (stock && stockOf(g.id) === stock.id) ids.push(g.id)
    } else if (geometryId) ids.push(geometryId)
  }
  // a 3D operation names its solids (a 2D one stores loop ids here, which name no part)
  if (Array.isArray(op.geometrySelections)) {
    for (const id of op.geometrySelections) if (typeof id === 'string' && !ids.includes(id)) ids.push(id)
  }
  const parts = ids.flatMap(id => {
    const geo = project.geometry.find(g => g.id === id)
    return geo ? [{ id: geo.id, name: geo.name }] : []
  })
  return {
    parts,
    stock: stock ? { id: stock.id, name: stock.name } : undefined,
    setupName: setup.name,
    outside: stock ? parts.filter(p => stockOf(p.id) !== stock.id).map(p => p.name) : [],
  }
}

const SOLID_TYPES: ReadonlySet<string> = new Set(['brep', 'mesh', 'model'])

/** M3 B11: the setup's one solid part (a solid in the setup's stock, not workholding), when it has
 *  exactly one; a new rough on it starts on that part. */
export function soleSolidOfSetup(project: ProjectView, setupId: string): string | undefined {
  const stock = setupStock(project, setupId) ?? undefined
  const solids = project.geometry.filter(g => SOLID_TYPES.has(g.type) && !(g as { workholding?: boolean }).workholding)
  const inStock = stock
    ? solids.filter(g => effectiveStockIdForCompute(g, project.nests ?? [], project.stocks ?? []) === stock.id)
    : solids
  return inStock.length === 1 ? inStock[0].id : undefined
}

/** Review C-11: whether the setup holds a part with a 3D body (a STEP, mesh or modelled part), so
 *  a 3D operation has something to cut. A setup of flat drawings (DXF, SVG, a 2D part) has none. */
export function setupHasBody(project: ProjectView, setupId: string): boolean {
  const stock = setupStock(project, setupId) ?? undefined
  return project.geometry.some(g => SOLID_TYPES.has(g.type) && !isFlatPartGeometry(g) && !(g as { workholding?: boolean }).workholding
    && (!stock || effectiveStockIdForCompute(g, project.nests ?? [], project.stocks ?? []) === stock.id))
}
