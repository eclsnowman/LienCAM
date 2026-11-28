import type { BoundingBox, ImportedGeometry, Project } from '../../types'
import { partLinksOf } from '../../lib/project/beds'
import { collectOperationFolderTreeIds } from '../../lib/tree/operationFolders'
import { owningModelItemId } from '../../store/slices/setup'
import { deriveStockBounds, linkedPartIds } from '../../store/stockAssignment'
// eslint-disable-next-line liencam-ui/no-engine-import -- beta release lint (P4-7 dry run 11-26); tracked for a view-model hook after beta
import { autoOffsetsOf } from '../../kernel/world/autoMargins'
import { stockIdOfSetup } from './setupStock'
import { stockMembersOf } from './stockMembers'

export interface SummaryPart {
  id: string
  name: string
  geometryId?: string
  box?: BoundingBox
  bodies: number
  loops: number
  layers: number
  setups: string[]
  stocks: string[]
}

/** Count authored parts once, even when their bodies occupy several rows. */
export function summaryParts(project: Project, rows: readonly ImportedGeometry[], emptyModelIds: readonly string[] = []): SummaryPart[] {
  const groups = new Map<string, ImportedGeometry[]>()
  for (const g of rows) {
    const id = owningModelItemId(g) ?? g.partItemId ?? g.id
    groups.set(id, [...(groups.get(id) ?? []), g])
  }
  for (const id of emptyModelIds) if (!groups.has(id)) groups.set(id, [])
  return [...groups].map(([id, geos]) => {
    const ids = new Set([id, ...geos.map(g => g.id)])
    const stocks = (project.stocks ?? []).filter(s => stockMembersOf(project, s.id).some(g => ids.has(g.id)))
    const setups = project.setups.filter(s => partLinksOf(project, s).some(l => ids.has(l.partId))
      || stocks.some(stock => stock.id === stockIdOfSetup(s))
      || s.operations.some(o => ids.has(String(o.params?.geometryId ?? ''))))
    const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity }
    for (const g of geos) for (const axis of ['x', 'y', 'z'] as const) {
      min[axis] = Math.min(min[axis], g.boundingBox.min[axis])
      max[axis] = Math.max(max[axis], g.boundingBox.max[axis])
    }
    const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z }
    const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 }
    return {
      id, geometryId: geos[0]?.id, name: project.modelItems?.find(m => m.id === id)?.name ?? geos[0]?.name ?? id,
      box: geos.length ? { min, max, size, center } : undefined,
      bodies: geos.reduce((n, g) => n + (g.type === 'curves_2d' || g.format === 'sketch' ? 0 : g.solidCount ?? 1), 0),
      loops: geos.reduce((n, g) => n + (g.loops?.length ?? 0), 0),
      layers: geos.reduce((n, g) => n + (g.layers2d?.length ?? 0), 0),
      setups: setups.map(s => s.name), stocks: stocks.map(s => s.name),
    }
  })
}

/** Include nested folders, guarding malformed parent cycles. */
export function folderSummary(project: Project, folderId: string) {
  const folders = project.geometryFolders ?? []
  const folder = folders.find(f => f.id === folderId)
  if (!folder) return null
  const ids = new Set([folderId])
  let count = 0
  while (count !== ids.size) {
    count = ids.size
    for (const f of folders) if (f.parentId && ids.has(f.parentId)) ids.add(f.id)
  }
  const rows = project.geometry.filter(g => g.folderId && ids.has(g.folderId) && !g.ownerNestId)
  const empty = (project.modelItems ?? []).filter(m => m.folderId && ids.has(m.folderId)
    && !project.geometry.some(g => owningModelItemId(g) === m.id || g.partItemId === m.id)).map(m => m.id)
  return { folder, parts: summaryParts(project, rows, empty) }
}

export function operationFolderSummary(project: Project, setupId: string | null, folderId: string) {
  const setup = project.setups.find(s => s.id === setupId)
  const folder = setup?.operationFolders?.find(f => f.id === folderId)
  if (!setup || !folder) return null
  const ids = collectOperationFolderTreeIds(setup.operationFolders ?? [], folderId)
  return { setup, folder, operations: setup.operations.filter(o => o.folderId && ids.has(o.folderId)) }
}

export function unownedStockSummary(project: Project, id: string | null) {
  if (!id || project.setups.some(s => stockIdOfSetup(s) === id)) return null
  const stock = project.stocks?.find(s => s.id === id)
  if (!stock) return null
  const auto = project.sceneStock.autoStocks?.find(s => s.id === id)
  const offsets = autoOffsetsOf(auto ?? project.sceneStock)
  const box = deriveStockBounds(stock, project.geometry, offsets, project.modelItemPlacements, project.stocks, linkedPartIds(project.setups))
  return { stock, box, parts: summaryParts(project, stockMembersOf(project, id)) }
}
