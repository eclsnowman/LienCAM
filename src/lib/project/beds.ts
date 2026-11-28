// UI M3 contracts (new-UI lead, ui/m2): read beds, part links and workholding roles from a
// project. Screens read through these and never through the raw fields, so a project that has no
// beds yet (every project today) still reads as one bed holding every setup. Lane A1 owns the
// bed and part-link bodies and lane A2 the workholding ones; the signatures belong to the lead.
import type { MachineConfig, Project, Setup, WorkholdingInstance } from '../../types'
import type { Bed, PartLink, ProjectObjectRef, SetupGearState, WorkholdingRole } from '../../types/beds'
import { wcsBoundStockId } from '../post/workOffsets'
import { derivedStockMembers } from '../../store/stockAssignment'

type BedProject = Pick<Project, 'beds' | 'setups' | 'machine' | 'geometry' | 'workholding' | 'activeBedId'>
/** What reading a setup's links needs; `setups` lets a second side read its first side's links. */
type LinkReadProject = Pick<Project, 'geometry' | 'workholding'> & Partial<Pick<Project, 'setups' | 'stocks'>>
type HideProject = BedProject & Pick<Project, 'hiddenObjects'>

/** The id of the bed a project without beds reads as. */
export const DEFAULT_BED_ID = 'bed-1'

/** The project's beds, in order. A project with no beds reads as one bed with the project's
 *  machine, every setup and every table item. */
export function bedsOf(project: BedProject): Bed[] {
  if (project.beds && project.beds.length > 0) return tidyBeds(project, project.beds)
  return [{
    id: DEFAULT_BED_ID,
    name: 'Bed 1',
    setupIds: project.setups.map(s => s.id),
    tableItemIds: (project.workholding?.instances ?? [])
      .filter(i => workholdingRoleOf(project, i) === 'table').map(i => i.id),
  }]
}

/** Saved beds as the screens read them: every setup on exactly one bed. A setup id that no
 *  longer exists, or that an earlier bed already holds, is dropped; a setup no bed names (made
 *  by a route that does not know about beds) joins the first bed. Table items that no longer
 *  exist are dropped, and table gear no bed names joins the first bed. Returns the saved array
 *  itself when nothing needed tidying. */
function tidyBeds(project: BedProject, saved: Bed[]): Bed[] {
  const setupIds = new Set([...project.setups, ...saved.flatMap(b => b.workspace?.setups ?? [])].map(s => s.id))
  const itemIds = new Set([...(project.workholding?.instances ?? []), ...saved.flatMap(b => b.workspace?.workholding?.instances ?? [])].map(i => i.id))
  const placed = new Set<string>()
  let changed = false
  const beds = saved.map(bed => {
    const ids = bed.setupIds.filter(id => {
      const keep = setupIds.has(id) && !placed.has(id)
      placed.add(id)
      return keep
    })
    const items = bed.tableItemIds.filter(id => itemIds.has(id))
    if (ids.length === bed.setupIds.length && items.length === bed.tableItemIds.length) return bed
    changed = true
    return { ...bed, setupIds: ids, tableItemIds: items }
  })
  const orphans = project.setups.filter(s => !placed.has(s.id)).map(s => s.id)
  const onBeds = new Set(beds.flatMap(b => b.tableItemIds))
  const orphanItems = (project.workholding?.instances ?? [])
    .filter(i => !onBeds.has(i.id) && workholdingRoleOf(project, i) === 'table').map(i => i.id)
  if (orphans.length > 0 || orphanItems.length > 0) {
    changed = true
    const at = Math.max(0, beds.findIndex(b => b.id === project.activeBedId))
    beds[at] = { ...beds[at], setupIds: [...beds[at].setupIds, ...orphans], tableItemIds: [...beds[at].tableItemIds, ...orphanItems] }
  }
  return changed ? beds : saved
}

export function bedById(project: BedProject, bedId: string): Bed | null {
  return bedsOf(project).find(b => b.id === bedId) ?? null
}

/** The bed a setup runs on; null for an unknown setup. */
export function bedOfSetup(project: BedProject, setupId: string): Bed | null {
  return bedsOf(project).find(b => b.setupIds.includes(setupId)) ?? null
}

/** The machine a bed runs on. */
export function machineOfBed(project: Pick<Project, 'machine'>, bed: Bed): MachineConfig {
  return bed.machine ?? project.machine
}

/** The setups on a bed, in run order. */
export function setupsOfBed(project: BedProject, bed: Bed): Setup[] {
  const byId = new Map(project.setups.map(s => [s.id, s]))
  return bed.setupIds.map(id => byId.get(id)).filter((s): s is Setup => s !== undefined)
}

/** Geometry rows that are workholding shapes, not parts. */
function workholdingGeometryIds(project: Pick<Project, 'workholding'>): Set<string> {
  const ids = new Set<string>()
  for (const d of project.workholding?.definitions ?? []) for (const c of d.components) ids.add(c.geometryId)
  return ids
}

/** The parts linked into a setup. A setup with no links reads as the parts in its own stock
 *  (the stock its work origin is bound to: the same members the stock's box and member list
 *  show), at their scene pose, not turned; a setup bound to no stock reads as every part row.
 *  A second side (flipOf) with no links of its own reads its first side's
 *  links turned over about its axis (the first side's setups are read when the project passed
 *  in carries them), or every part row turned over. */
export function partLinksOf(project: LinkReadProject, setup: Setup): PartLink[] {
  return linksOf(project, setup, 0)
}

function linksOf(project: LinkReadProject, setup: Setup, depth: number): PartLink[] {
  if (Array.isArray(setup.partLinks)) return setup.partLinks
  const flip = setup.flipOf
  const setups = project.setups
  const first = flip && depth < 8 ? setups?.find(s => s.id === flip.setupId) : undefined
  if (flip && first) {
    return linksOf(project, first, depth + 1).map(l => ({
      ...l, pose: { position: { ...l.pose.position }, rotation: { ...l.pose.rotation } }, turn: turnedOver(l.turn, flip.axis),
    }))
  }
  const holding = workholdingGeometryIds(project)
  return stockParts(project, setup).filter(g => !holding.has(g.id)).map(g => ({
    id: `link-${setup.id}-${g.id}`,
    partId: g.id,
    partKind: 'geometry' as const,
    pose: { position: { ...g.position }, rotation: { ...g.rotation } },
    turn: flip?.axis ?? 'none',
  }))
}

/** The part rows in the stock a setup is bound to, in project order. Every part row when the
 *  setup names no stock, or names one the project does not carry. */
function stockParts(project: LinkReadProject, setup: Setup): Project['geometry'] {
  const stockId = setup.wcs ? wcsBoundStockId(setup.wcs) : undefined
  const stock = stockId === undefined ? undefined : project.stocks?.find(s => s.id === stockId)
  if (!stock) return project.geometry
  const members = new Set(derivedStockMembers(stock, project.geometry, project.stocks).map(g => g.id))
  return project.geometry.filter(g => members.has(g.id))
}

/** A link turned over once more about `axis`. Turning twice about the same axis puts it back as
 *  designed. X then Y is a half turn about Z, which a link cannot say; it reads as over about
 *  `axis`, the side that faces up. */
function turnedOver(turn: PartLink['turn'], axis: 'x' | 'y'): PartLink['turn'] {
  if (turn === 'none') return axis
  return turn === axis ? 'none' : axis
}

/** The setups that link a part, in project order (the A/B chips on a link row). */
export function setupsLinkingPart(project: Pick<Project, 'geometry' | 'workholding' | 'setups'>, partId: string): Setup[] {
  return project.setups.filter(s => partLinksOf(project, s).some(l => l.partId === partId))
}

/** Table gear or a hold-down. Without a saved role, clamps are hold-downs and vises and fixtures
 *  are table gear. */
export function workholdingRoleOf(project: Pick<Project, 'workholding'>, instance: WorkholdingInstance): WorkholdingRole {
  if (instance.role) return instance.role
  const def = project.workholding?.definitions.find(d => d.id === instance.definitionId)
  return def?.kind === 'clamp' ? 'hold-down' : 'table'
}

/** The table gear on a bed. */
export function tableItemsOf(project: BedProject, bed: Bed): WorkholdingInstance[] {
  const byId = new Map((project.workholding?.instances ?? []).map(i => [i.id, i]))
  return bed.tableItemIds.map(id => byId.get(id)).filter((i): i is WorkholdingInstance => i !== undefined)
}

/** The hold-downs in a setup: hold-down instances whose setup scope includes it. */
export function holdDownsOf(project: Pick<Project, 'workholding'>, setupId: string): WorkholdingInstance[] {
  return (project.workholding?.instances ?? []).filter(i => workholdingRoleOf(project, i) === 'hold-down'
    && (i.setupScope.kind === 'all' || i.setupScope.setupIds.includes(setupId)))
}

/** A setup's state for one piece of table gear: off or on, and its joint values (the vise
 *  opening). Without a saved state the gear is on and keeps the instance's own joint values. */
export function gearStateIn(setup: Setup, instance: WorkholdingInstance): Required<Pick<SetupGearState, 'off' | 'jointValuesMm'>> {
  const saved = Array.isArray(setup.gear) ? setup.gear.find(g => g.equipmentId === instance.id) : undefined
  return { off: saved?.off ?? false, jointValuesMm: saved?.jointValuesMm ?? instance.jointValuesMm }
}

/** A stable key for a tree object, for selection, expand state and menus. */
export function objectKey(ref: ProjectObjectRef): string {
  switch (ref.kind) {
    case 'project': return 'project'
    case 'bed': return `bed:${ref.bedId}`
    case 'table-item': return `table-item:${ref.bedId}:${ref.instanceId}${ref.setupId ? `:${ref.setupId}` : ''}`
    case 'setup': return `setup:${ref.setupId}`
    case 'work-origin': return `work-origin:${ref.setupId}`
    case 'stock': return `stock:${ref.setupId}`
    case 'part-link': return `part-link:${ref.setupId}:${ref.linkId}`
    case 'hold-down': return `hold-down:${ref.setupId}:${ref.instanceId}`
    case 'operation': return `operation:${ref.setupId}:${ref.operationId}`
    case 'part': return `part:${ref.partKind}:${ref.partId}`
  }
}

/** Whether a tree object is hidden in the 3D view. A bed and a part link carry their own flag;
 *  every other object is hidden when its key is in `project.hiddenObjects`. An object inside a
 *  hidden bed or setup is not reported hidden here; the view hides it with its parent. */
export function isObjectHidden(project: HideProject, ref: ProjectObjectRef): boolean {
  if (ref.kind === 'bed') return bedById(project, ref.bedId)?.hidden === true
  if (ref.kind === 'part-link') {
    const setup = project.setups.find(s => s.id === ref.setupId)
    return setup ? partLinksOf(project, setup).find(l => l.id === ref.linkId)?.hidden === true : false
  }
  return project.hiddenObjects?.includes(objectKey(ref)) === true
}
