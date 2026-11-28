// Owner 2026-11-08: a nest and its copies have one home in the Setup tree.
// Read-only ancestry; no geometry or toolpath expansion happens here.
import type { NestRecord, Project, Setup } from '../../types'
import type { PartLink } from '../../types/beds'
import { partLinksOf } from '../../lib/project/beds'
import { stockIdOfSetup } from './setupStock'

type Placement = NestRecord['placements'][number]

/** Resolve new links by identity. Older D5 links kept only their pose: require the owning sheet,
 *  the source file (or name when no file was stored), and a matching placement on that sheet. */
export function placementOfLink(project: Project, setup: Setup, nest: NestRecord, link: PartLink): Placement | undefined {
  if (link.nestPlacement) return link.nestPlacement.nestId === nest.id
    ? nest.placements.find(p => p.instanceId === link.nestPlacement?.instanceId) : undefined
  if (link.partKind !== 'geometry') return undefined
  const geo = project.geometry.find(g => g.id === link.partId)
  if (!geo) return undefined
  const direct = nest.sources.some(s => s.geometryId === geo.id)
  if (!direct && (!nest.boundStockId || stockIdOfSetup(setup) !== nest.boundStockId)) return undefined
  return nest.placements.find(p => {
    const seed = project.geometry.find(g => g.id === p.partId)
    const sameSource = direct ? p.partId === geo.id : seed?.format === geo.format
      && (seed.filename && geo.filename ? seed.filename === geo.filename : seed.name === geo.name)
    return sameSource && Math.abs(link.pose.position.x - (nest.origin?.x ?? 0) - p.x) < 1e-5
      && Math.abs(link.pose.position.y - (nest.origin?.y ?? 0) - p.y) < 1e-5
  })
}

/** Stable home, including 2D nests that have no solid part links. Unbound nests stay reachable
 *  under the first setup (or the bed when there is no setup), never in a second Nests section. */
export function nestHome(project: Project, nest: NestRecord): string | null {
  const onStock = nest.boundStockId && project.setups.find(s => stockIdOfSetup(s) === nest.boundStockId)
  if (onStock) return onStock.id
  return project.setups.find(s => partLinksOf(project, s).some(l => l.nestPlacement?.nestId === nest.id
    || nest.sources.some(src => src.geometryId === l.partId)))?.id ?? project.setups[0]?.id ?? null
}

export function nestOfSelection(project: Project, viewer: {
  selectedNestId: string | null; selectedStockId: string | null; selectedGeometryId: string | null
}): NestRecord | undefined {
  const nests = project.nests ?? []
  if (viewer.selectedNestId) return nests.find(n => n.id === viewer.selectedNestId)
  if (viewer.selectedStockId) return nests.find(n => n.boundStockId === viewer.selectedStockId)
  const id = viewer.selectedGeometryId
  if (!id) return undefined
  const owned = project.geometry.find(g => g.id === id)?.ownerNestId
  if (owned) return nests.find(n => n.id === owned)
  const setup = project.setups.find(s => s.id === project.activeSetupId)
  if (!setup) return undefined
  return nests.find(n => partLinksOf(project, setup).some(l => l.partId === id && placementOfLink(project, setup, n, l)))
}
