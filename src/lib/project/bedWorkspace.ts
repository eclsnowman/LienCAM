import type { Project, Setup } from '../../types'
import { bedsOf, partLinksOf, workholdingRoleOf } from './beds'
import type { Bed } from '../../types/beds'

// These fields are the active bed's working document. Libraries and project
// identity stay on Project. An inactive bed owns its working document instead;
// the active bed never keeps a second, potentially stale copy.
export const BED_WORKSPACE_FIELDS = [
  'geometry', 'geometryFolders', 'modelItems', 'parts', 'modelItemPlacements',
  'setups', 'activeSetupId', 'activeOperationId', 'sceneStock', 'stocks', 'nests',
  'workholding', 'hiddenObjects', 'postToolNumbers', 'referenceImages2d',
] as const satisfies readonly (keyof Project)[]

export type BedWorkspace = Pick<Project, typeof BED_WORKSPACE_FIELDS[number]>

export function bedWorkspace(project: Project): BedWorkspace {
  return Object.fromEntries(BED_WORKSPACE_FIELDS.map(k => [k, project[k]])) as BedWorkspace
}

export function emptyBedWorkspace(project: Project): BedWorkspace {
  return {
    geometry: [], geometryFolders: [], modelItems: [], parts: [], modelItemPlacements: [],
    setups: [], activeSetupId: null, activeOperationId: null, stocks: [], nests: [],
    workholding: undefined, hiddenObjects: [], postToolNumbers: undefined, referenceImages2d: [],
    sceneStock: { ...project.sceneStock, mode: 'auto', fixedStocks: [], autoStocks: [] },
  }
}

/** All working documents, for portable Save and project-wide asset collection. */
export function allBedWorkspaces(project: Project): BedWorkspace[] {
  return [bedWorkspace(project), ...(project.beds ?? []).flatMap(b => b.workspace ? [b.workspace] : [])]
}

export function allBedModelItems(project: Project): NonNullable<Project['modelItems']> {
  return [...new Map(allBedWorkspaces(project).flatMap(w => w.modelItems ?? []).map(m => [m.id, m])).values()]
}

/** Apply persistence/checkpoint policy to active and inactive documents alike. */
export function mapBedWorkspaces(project: Project, map: (workspace: BedWorkspace) => BedWorkspace): Project {
  return { ...project, ...map(bedWorkspace(project)), beds: project.beds?.map(b => b.workspace ? { ...b, workspace: map(b.workspace) } : b) }
}

/** Independent placements, stock, setups and operations; model documents are shared assets. */
export function copyBedWorkspace(workspace: BedWorkspace): BedWorkspace {
  const ids = new Map<string, string>()
  const add = (id: string) => { ids.set(id, crypto.randomUUID()) }
  // Model rows keep the source document's stable body identity. Placement is
  // independent in each working document; its next model reconcile must find
  // the same row rather than orphaning the copied operations' references.
  for (const row of [...workspace.geometry.filter(g => g.format !== 'model'), ...(workspace.geometryFolders ?? []),
    ...(workspace.stocks ?? []), ...(workspace.nests ?? []), ...(workspace.workholding?.instances ?? [])]) add(row.id)
  for (const setup of workspace.setups) {
    add(setup.id); add(setup.wcs.id)
    for (const row of [...setup.operations, ...(setup.partLinks ?? [])]) add(row.id)
  }
  const copy = (value: unknown, key = ''): unknown => {
    if (key === 'modelBody' || key === 'modelItems' || key === 'parts') return structuredClone(value)
    if (typeof value === 'string') {
      if (key === 'hiddenObjects') return [...ids].reduce((s, [from, to]) => s.replaceAll(from, to), value)
      return ids.get(value) ?? value
    }
    if (Array.isArray(value)) return value.map(v => copy(v, key))
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copy(v, k)]))
    return value
  }
  const result = copy(workspace) as BedWorkspace
  return { ...result, setups: result.setups.map(s => ({ ...s, operations: s.operations.map(op => ({
    ...op, status: op.status === 'ready' || op.status === 'computing' ? 'outdated' : op.status, toolpathMoves: undefined,
  })) })) }
}

const merged = <T extends { id: string }>(a: readonly T[] | undefined, b: readonly T[] | undefined): T[] =>
  [...new Map([...(a ?? []), ...(b ?? [])].map(x => [x.id, x])).values()]

/** Move a setup across workspace boundaries with its own placed parts and stock. */
export function projectWithSetupOnBed(project: Project, setupId: string, bedId: string): Project | null {
  const beds = bedsOf(project)
  const target = beds.find(b => b.id === bedId)
  const setup = project.setups.find(s => s.id === setupId)
  if (!target || !setup || target.id === project.activeBedId) return null
  const placed = workspaceForBed(project, { ...target, setupIds: [setupId], tableItemIds: [] })
  const destination = target.workspace ?? emptyBedWorkspace(project)
  const moved: Setup = { ...structuredClone(setup), gear: [], operations: setup.operations.map(op => ({
    ...structuredClone(op), status: 'outdated', toolpathMoves: undefined,
  })) }
  const workspace: BedWorkspace = {
    ...destination, setups: [...destination.setups, moved],
    geometry: merged(destination.geometry, structuredClone(placed.geometry)),
    modelItems: merged(destination.modelItems, placed.modelItems), parts: merged(destination.parts, placed.parts),
    modelItemPlacements: [...new Map([...(destination.modelItemPlacements ?? []), ...structuredClone(placed.modelItemPlacements ?? [])]
      .map(p => [`${p.modelItemId}/${p.bodyId ?? ''}`, p])).values()],
    stocks: merged(destination.stocks, structuredClone(placed.stocks)),
    nests: merged(destination.nests, structuredClone(placed.nests)),
    workholding: { definitions: merged(destination.workholding?.definitions, placed.workholding?.definitions),
      instances: merged(destination.workholding?.instances, structuredClone(placed.workholding?.instances)) },
    activeSetupId: destination.activeSetupId ?? setupId,
  }
  const setups = project.setups.filter(s => s.id !== setupId)
  return { ...project, setups, activeSetupId: project.activeSetupId === setupId ? setups[0]?.id ?? null : project.activeSetupId,
    activeOperationId: null,
    beds: beds.map(b => b.id === bedId ? { ...b, workspace, setupIds: [...b.setupIds.filter(id => id !== setupId), setupId] }
      : { ...b, setupIds: b.setupIds.filter(id => id !== setupId) }),
  }
}

/** Table gear carries its placed instance and shape rows to the destination. */
export function projectWithTableItemOnBed(project: Project, instanceId: string, bedId: string): Project | null {
  const beds = bedsOf(project), target = beds.find(b => b.id === bedId)
  const instance = project.workholding?.instances.find(i => i.id === instanceId)
  const definition = project.workholding?.definitions.find(d => d.id === instance?.definitionId)
  if (!target || !instance || !definition) return null
  const destination = target.workspace ?? emptyBedWorkspace(project)
  const shapeIds = new Set(definition.components.map(c => c.geometryId))
  const instances = project.workholding!.instances.filter(i => i.id !== instanceId)
  const shapeStillUsed = instances.some(i => i.definitionId === definition.id)
  const workspace: BedWorkspace = { ...destination,
    geometry: merged(destination.geometry, structuredClone(project.geometry.filter(g => shapeIds.has(g.id)))),
    workholding: { definitions: merged(destination.workholding?.definitions, [definition]),
      instances: merged(destination.workholding?.instances, [structuredClone(instance)]) },
  }
  return { ...project, workholding: { ...project.workholding!, instances },
    geometry: shapeStillUsed ? project.geometry : project.geometry.filter(g => !shapeIds.has(g.id)),
    beds: beds.map(b => b.id === bedId ? { ...b, workspace, tableItemIds: [...b.tableItemIds.filter(id => id !== instanceId), instanceId] }
      : { ...b, tableItemIds: b.tableItemIds.filter(id => id !== instanceId) }),
  }
}

/** Read an existing bed's placements when its setups are still in the root document. */
function workspaceForBed(project: Project, bed: Bed): BedWorkspace {
  const setups = project.setups.filter(s => bed.setupIds.includes(s.id))
  const links = setups.flatMap(s => partLinksOf(project, s))
  const nests = project.nests?.filter(n => n.sources.some(source =>
    links.some(link => link.partId === source.geometryId)
    || setups.some(setup => setup.operations.some(op => op.params.geometryId === source.geometryId))))
  const nestSources = new Set(nests?.flatMap(n => n.sources.map(s => s.geometryId)))
  const instances = (project.workholding?.instances ?? []).filter(i => bed.tableItemIds.includes(i.id)
    || (workholdingRoleOf(project, i) === 'hold-down' && setups.some(s => i.setupScope.kind === 'all' || i.setupScope.setupIds.includes(s.id))))
  const gear = new Set((project.workholding?.definitions ?? []).filter(d => instances.some(i => i.definitionId === d.id)).flatMap(d => d.components.map(c => c.geometryId)))
  const geometry = project.geometry.filter(g => gear.has(g.id) || nestSources.has(g.id)
    || links.some(l => l.partId === g.id || l.partId === g.modelItemId || l.partId === g.partItemId))
  const itemIds = new Set(geometry.flatMap(g => [g.modelItemId, g.partItemId]).filter(Boolean))
  const stockIds = new Set(setups.map(s => s.wcs.stockId))
  const activeSetupId = setups.some(s => s.id === project.activeSetupId) ? project.activeSetupId : setups[0]?.id ?? null
  return { ...bedWorkspace(project), setups, geometry, nests,
    modelItems: project.modelItems?.filter(m => itemIds.has(m.id)),
    modelItemPlacements: project.modelItemPlacements?.filter(m => itemIds.has(m.modelItemId)),
    stocks: project.stocks?.filter(s => stockIds.has(s.id)),
    workholding: project.workholding ? { ...project.workholding, instances } : undefined,
    activeSetupId, activeOperationId: null,
  }
}

/** Switch in one project write, including an empty bed with no active setup. */
export function projectOnBed(project: Project, bedId: string): Project | null {
  const beds = bedsOf(project)
  const fromId = project.activeBedId ?? beds.find(b => b.setupIds.includes(project.activeSetupId ?? ''))?.id ?? beds[0].id
  const target = beds.find(b => b.id === bedId)
  if (!target || fromId === bedId) return null
  const current = project.activeBedId ? bedWorkspace(project) : { ...bedWorkspace(project),
    setups: project.setups.filter(s => beds.find(b => b.id === fromId)!.setupIds.includes(s.id)) }
  const next = target.workspace ?? (target.setupIds.length ? workspaceForBed(project, target) : emptyBedWorkspace(project))
  return {
    ...project, ...next, activeBedId: bedId, machine: target.machine ?? project.machine,
    beds: beds.map(b => {
      if (b.id === fromId) return { ...b, machine: b.machine ?? project.machine, workspace: current }
      if (b.id === bedId) { const { workspace: _workspace, ...active } = b; return active }
      return !project.activeBedId && !b.workspace ? { ...b, workspace: workspaceForBed(project, b) } : b
    }),
  }
}
