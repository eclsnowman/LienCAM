// B-05 slice 3b part 2: the saved body rows of a part's configurations, and which rows a placed
// copy's operations cut (Architect ruling: SAVED rows, so compute, freshness, post, simulation and
// the machine read one path).
//
//  - A configuration that changes the shape (a value override or a switched-off step) gets its own
//    rows while at least one placed copy uses it. A row carries `configurationId` (part of its id
//    and of every fingerprint that hashes it) and `configurationKey` (the history and the values it
//    was built from), so a default row and a configured row never collide or reconcile each other
//    away, and an edit to either makes the row stale instead of silently reused.
//  - A copy's operations point at the rows of the configuration that copy uses; a copy back on the
//    part's own shape points at the history's rows again.
//  - A project with no switched copy has no configuration row: nothing here changes it.
//
// The rows are built headlessly (store/configurationBodies) by the configurations screen's runner;
// everything in this file is pure over the project, except `configurationKey`, which reads the
// part's held document.
import { collectDocumentArchive, LEGACY_MODEL_ITEM_ID } from '../doc/documentHolder'
import type { DocumentConfiguration } from '../doc/configuration'
import { paramNameFromNodeId } from '../doc/params/node-id'
import { loadDocumentArchive } from '../doc/persist'
import { buildModelBodyGeometry, isModelBodyEntry, modelBodyEntryId, type ModelBodySyncInput } from '../lib/cam/modelBodyAdapter'
import { partLinksOf } from '../lib/project/beds'
import { operatorText } from '../i18n/locales/en/console-and-operator-messages'
import type { ImportedGeometry, Operation, Project } from '../types'
import type { PartLink } from '../types/beds'
import type { PartConfiguration } from '../types/partConfigurations'
import { operationReferencedGeometryIds } from './opModelOriginGuard'

/** The id of configuration `configurationId`'s row for the body whose history row is `historyRowId`. */
export function configurationRowId(historyRowId: string, configurationId: string): string {
  return `${historyRowId}@cfg:${configurationId}`
}

export function isConfigurationRow(geo: Pick<ImportedGeometry, 'configurationId'>): boolean {
  return geo.configurationId !== undefined
}

/** A configuration that makes another shape than the part's history: one that overrides a value or
 *  switches a step off. One that does neither cuts the history's own rows. */
export function changesShape(configuration: PartConfiguration): boolean {
  return Object.keys(configuration.valueOverrides).length > 0 || configuration.suppressedStepIds.length > 0
}

/** What a replay of `configuration` puts into the part's document. Overrides are keyed by the
 *  parameter's node id (`param:<name>`, the configurations table's key). */
export function documentConfigurationOf(configuration: PartConfiguration): DocumentConfiguration {
  const expressions: Record<string, string> = {}
  for (const [id, expression] of Object.entries(configuration.valueOverrides)) expressions[paramNameFromNodeId(id) ?? id] = expression
  return { name: configuration.name, expressions, suppressedStepIds: [...configuration.suppressedStepIds] }
}

type RowsProject = Pick<Project, 'setups' | 'geometry' | 'parts'> & Partial<Pick<Project, 'beds' | 'stocks' | 'workholding'>>

const itemOf = (geo: ImportedGeometry) => geo.modelItemId ?? LEGACY_MODEL_ITEM_ID

/** The model item a link places: a model item link, or a link to one of its body rows. */
function linkedItem(project: RowsProject, link: PartLink): string | undefined {
  if (link.partKind === 'model-item') return link.partId
  const row = project.geometry.find(g => g.id === link.partId)
  return row !== undefined && isModelBodyEntry(row) ? itemOf(row) : undefined
}

/** The configuration a link's copy uses when it makes another shape, else undefined. */
function shapeConfiguration(project: RowsProject, item: string, link: PartLink): PartConfiguration | undefined {
  const record = project.parts?.find(p => p.id === item)
  if (record === undefined) return undefined
  const id = link.configurationId ?? record.defaultConfigurationId
  const configuration = record.configurations.find(c => c.id === id)
  return configuration !== undefined && changesShape(configuration) ? configuration : undefined
}

/** The configuration a link's copy cuts when it is not the history's own shape (B-05), else
 *  undefined: the rows that stand for the copy are that configuration's rows. */
export function linkShapeConfigurationId(project: RowsProject, link: PartLink): string | undefined {
  const item = linkedItem(project, link)
  return item === undefined ? undefined : shapeConfiguration(project, item, link)?.id
}

/** The body rows that stand for a placed model item copy: its configuration's rows once they are
 *  made, the history's rows otherwise (and always for a copy on the part's own shape). */
export function linkModelRows(project: RowsProject, link: PartLink, isOwn: (g: ImportedGeometry) => boolean): ImportedGeometry[] {
  const own = project.geometry.filter(g => isOwn(g) && g.configurationId === undefined)
  const configurationId = linkShapeConfigurationId(project, link)
  if (configurationId === undefined) return own
  const configured = own.map(g => project.geometry.find(c => c.configurationId === configurationId && itemOf(c) === itemOf(g) && lineageOf(c) === lineageOf(g)))
  return configured.every(g => g !== undefined) ? configured as ImportedGeometry[] : own
}

/** Per setup, per model item placed in it: the configurations its copies cut ('' = the history's
 *  own rows). A flipped setup reads its first setup's links. */
export function copyConfigurations(project: RowsProject): Map<string, Map<string, Set<string>>> {
  const out = new Map<string, Map<string, Set<string>>>()
  for (const setup of project.setups) {
    const items = new Map<string, Set<string>>()
    for (const link of partLinksOf(project as Project, setup)) {
      const item = linkedItem(project, link)
      if (item === undefined) continue
      const set = items.get(item) ?? new Set<string>()
      set.add(shapeConfiguration(project, item, link)?.id ?? '')
      items.set(item, set)
    }
    if (items.size > 0) out.set(setup.id, items)
  }
  return out
}

export interface WantedConfiguration {
  readonly modelItemId: string
  readonly configuration: PartConfiguration
}

const wantedKey = (item: string, configurationId: string) => `${item}\u0000${configurationId}`

/** The configurations that need rows: every one a placed copy uses that makes another shape. */
export function wantedConfigurations(project: RowsProject): Map<string, WantedConfiguration> {
  const out = new Map<string, WantedConfiguration>()
  for (const setup of project.setups) {
    for (const link of partLinksOf(project as Project, setup)) {
      const item = linkedItem(project, link)
      if (item === undefined) continue
      const configuration = shapeConfiguration(project, item, link)
      if (configuration !== undefined) out.set(wantedKey(item, configuration.id), { modelItemId: item, configuration })
    }
  }
  return out
}

/** FNV-1a over a string, as 8 hex digits. */
function hash32(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** What a configuration's rows are built from: the part's history (its saved feature list) and the
 *  values and switched-off steps of the configuration. Undefined when no document is held. */
export function configurationKey(modelItemId: string, configuration: PartConfiguration): string | undefined {
  const bytes = collectDocumentArchive(modelItemId)
  if (bytes === undefined) return undefined
  const history = loadDocumentArchive(bytes).dag.serialize()
  return `h${hash32(history)}c${hash32(JSON.stringify(documentConfigurationOf(configuration)))}`
}

const lineageOf = (geo: ImportedGeometry) => geo.modelBody?.ref.lineageId ?? geo.modelBody?.ref.bodyId

/** Point each operation at the rows of the configuration its copy uses (the history's rows for a
 *  copy on the part's own shape). An operation whose copies disagree, or whose row is not made yet,
 *  is left as it is: compute refuses it by name (configurationRowRefusal). */
function repointOperations(project: RowsProject, geometry: ImportedGeometry[]): Project['setups'] {
  const copies = copyConfigurations({ ...project, geometry })
  // an operation may still name a row this same write removes: read it from before the write
  const byId = new Map([...project.geometry, ...geometry].map(g => [g.id, g]))
  const target = (id: string, setupId: string): string => {
    const row = byId.get(id)
    if (row === undefined || !isModelBodyEntry(row)) return id
    const configs = copies.get(setupId)?.get(itemOf(row))
    if (configs === undefined || configs.size !== 1) return id
    const want = [...configs][0] || undefined
    if (row.configurationId === want) return id
    const lineage = lineageOf(row)
    const match = geometry.find(g => isModelBodyEntry(g) && itemOf(g) === itemOf(row) && g.configurationId === want && lineageOf(g) === lineage)
    return match?.id ?? id
  }
  let changed = false
  const setups = project.setups.map(setup => {
    let setupChanged = false
    const operations = setup.operations.map((op): Operation => {
      const refs = operationReferencedGeometryIds(op)
      if (refs.length === 0) return op
      const params = op.params as { geometryId?: unknown }
      let next: Operation = op
      if (typeof params?.geometryId === 'string') {
        const to = target(params.geometryId, setup.id)
        if (to !== params.geometryId) next = { ...next, params: { ...next.params, geometryId: to } } as Operation
      }
      if (Array.isArray(op.geometrySelections)) {
        const selections = op.geometrySelections.map(id => (typeof id === 'string' ? target(id, setup.id) : id))
        if (selections.some((id, i) => id !== op.geometrySelections![i])) next = { ...next, geometrySelections: selections }
      }
      if (next !== op) setupChanged = true
      return next
    })
    if (!setupChanged) return setup
    changed = true
    return { ...setup, operations }
  })
  return changed ? setups : project.setups
}

/** The project with only the configuration rows a placed copy uses, and every operation pointing at
 *  its copy's rows. Called in the same write (and so the same undo step) as the switch, the
 *  configuration edit or the delete that changed which rows are used. Returns `project` itself
 *  when nothing changes (so a project with no switched copy is untouched). */
export function withConfigurationRows<P extends RowsProject>(project: P): P {
  const wanted = wantedConfigurations(project)
  const geometry = project.geometry.some(g => isConfigurationRow(g) && !wanted.has(wantedKey(itemOf(g), g.configurationId!)))
    ? project.geometry.filter(g => !isConfigurationRow(g) || wanted.has(wantedKey(itemOf(g), g.configurationId!)))
    : project.geometry
  const setups = repointOperations(project, geometry)
  if (geometry === project.geometry && setups === project.setups) return project
  return { ...project, geometry, setups }
}

/** True when configuration `configurationId` of `modelItemId` already has rows built from `key`. */
export function hasCurrentRows(project: Pick<Project, 'geometry'>, modelItemId: string, configurationId: string, key: string): boolean {
  const rows = project.geometry.filter(g => g.configurationId === configurationId && itemOf(g) === modelItemId)
  return rows.length > 0 && rows.every(g => g.configurationKey === key)
}

/** Land one configuration's freshly built rows (`input`, from configurationBodiesHeadless): each
 *  sits after the history row of the same body and keeps that row's look (colour, folder, stock), or
 *  its own earlier row's when rebuilding; then operations are re-pointed. */
export function landConfigurationRows<P extends RowsProject>(
  project: P,
  modelItemId: string,
  configurationId: string,
  key: string,
  input: ModelBodySyncInput,
): P {
  const item = modelItemId === LEGACY_MODEL_ITEM_ID ? undefined : modelItemId
  const old = project.geometry.filter(g => g.configurationId === configurationId && itemOf(g) === modelItemId)
  const history = project.geometry.filter(g => isModelBodyEntry(g) && !isConfigurationRow(g) && itemOf(g) === modelItemId)
  const derivedById = new Map(input.derived.map(d => [d.bodyId, d]))
  const built: Array<{ row: ImportedGeometry; after?: string }> = []
  for (const live of input.live) {
    const derived = derivedById.get(live.bodyId)
    if (derived === undefined) continue
    const lineage = live.lineageId ?? live.bodyId
    const own = old.find(g => lineageOf(g) === lineage)
    const base = history.find(g => lineageOf(g) === lineage)
    // a history row's section layers and loops are snapshots of the history's shape: not this one's
    // nor is the row a member of a stock or a folder: it stands for a placed copy, not the part
    const template = own ?? (base === undefined ? undefined : { ...base, layers2d: undefined, sketches: undefined, loops: undefined, loopsVersion: undefined, folderId: undefined, stockId: undefined })
    const made = buildModelBodyGeometry(live, derived, template, item)
    const id = configurationRowId(base?.id ?? modelBodyEntryId(lineage, item), configurationId)
    built.push({ row: { ...made, id, ...(item === undefined ? {} : { modelItemId: item }), configurationId, configurationKey: key }, after: base?.id })
  }
  const rest = project.geometry.filter(g => !(g.configurationId === configurationId && itemOf(g) === modelItemId))
  const geometry: ImportedGeometry[] = []
  for (const g of rest) {
    geometry.push(g)
    for (const b of built) if (b.after === g.id) geometry.push(b.row)
  }
  for (const b of built) if (b.after === undefined || !rest.some(g => g.id === b.after)) geometry.push(b.row)
  const landed = { ...project, geometry }
  const setups = repointOperations(landed, geometry)
  return setups === landed.setups ? landed : { ...landed, setups }
}

/** Compute's check (Architect condition: an operation on a switched copy never generates against
 *  missing or another configuration's rows): undefined when the operation's rows are the ones its
 *  copy uses and are current, else the sentence that refuses it by name. */
export function configurationRowRefusal(
  project: RowsProject & Pick<Project, 'modelItems'>,
  setupId: string,
  op: Pick<Operation, 'name' | 'type' | 'params' | 'geometrySelections'>,
  keyOf: (modelItemId: string, configuration: PartConfiguration) => string | undefined = configurationKey,
): string | undefined {
  const copies = copyConfigurations(project)
  for (const id of operationReferencedGeometryIds(op)) {
    const row = project.geometry.find(g => g.id === id)
    if (row === undefined || !isModelBodyEntry(row)) continue
    const item = itemOf(row)
    const configs = copies.get(setupId)?.get(item)
    if (configs === undefined) continue
    const part = project.modelItems?.find(m => m.id === item)?.name ?? row.name
    if (configs.size > 1) return operatorText('configurationCopiesDisagree', { op: op.name, part })
    const want = [...configs][0]
    if (want === '') {
      if (row.configurationId !== undefined) return operatorText('configurationRowsPending', { op: op.name, part, configuration: nameOf(project, item, row.configurationId) })
      continue
    }
    const configuration = project.parts?.find(p => p.id === item)?.configurations.find(c => c.id === want)
    if (configuration === undefined) continue
    let key: string | undefined
    try { key = keyOf(item, configuration) } catch { key = undefined }
    if (row.configurationId !== want || key === undefined || row.configurationKey !== key) {
      return operatorText('configurationRowsPending', { op: op.name, part, configuration: configuration.name })
    }
  }
  return undefined
}

function nameOf(project: RowsProject, item: string, configurationId: string): string {
  return project.parts?.find(p => p.id === item)?.configurations.find(c => c.id === configurationId)?.name ?? configurationId
}
