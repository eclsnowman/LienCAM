import type { Operation, Project, Setup } from '../../types'
import { partLinksOf } from './beds'
import { operationReferencedGeometryIds } from '../../store/opModelOriginGuard'
import { effectiveStockIdForCompute, operationStockFootprintId, setupStockConsistency, TRANSFER_GEOMETRY_MISSING_PREFIX as MISSING_GEOMETRY } from '../../store/stockAssignment'
import { conflictingWorkOffsetClaim, FIXTURE_OFFSETS, resolveSetupWorkOffset, setupOwnsFixtureOffset, wcsBoundStockId } from '../post/workOffsets'
import { resolveOwningModelItemId } from '../cam/modelOrigin'

/** Rebind identities, never names or numeric machining settings. */
function rebind<T>(value: T, ids: ReadonlyMap<string, string>, key = ''): T {
  if (typeof value === 'string') {
    return ((/^(id|.*Id|.*Ids|geometrySelections)$/.test(key) ? ids.get(value) : undefined) ?? value) as T
  }
  if (Array.isArray(value)) return value.map(child => rebind(child, ids, key)) as T
  if (value !== null && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).map(([field, child]) => [field, rebind(child, ids, field)]),
  ) as T
  return value
}

function setupGeometry(project: Project, setup: Setup) {
  const links = partLinksOf(project, setup)
  return project.geometry.filter(g => links.some(l => l.partId === g.id || l.partId === g.partItemId
    || l.partId === g.modelItemId || l.partId === resolveOwningModelItemId(g)))
}

/** A manual work origin need not bind stock. Its linked parts and existing operations
 * still identify the destination stock; never carry the source footprint past that proof. */
function transferStockId(project: Project, setup: Setup, exceptOperationId?: string): string | undefined {
  const bound = wcsBoundStockId(setup.wcs)
  if (bound !== undefined) return bound
  const linkedStocks = new Set(setupGeometry(project, setup)
    .map(g => effectiveStockIdForCompute(g, project.nests ?? [], project.stocks))
    .filter((id): id is string => id !== undefined))
  if (setup.partLinks !== undefined && linkedStocks.size === 1) return [...linkedStocks][0]
  const operations = setup.operations.filter(op => op.id !== exceptOperationId
    && !(op.geometryBindingSetupId !== undefined && op.errorMessage?.startsWith(MISSING_GEOMETRY)))
  const stockIds = new Set(setupStockConsistency({ ...setup, operations }, project.geometry,
    project.stocks ?? [], project.nests ?? []).stockIds)
  for (const op of operations) {
    const footprint = operationStockFootprintId(op)
    if (footprint !== undefined) stockIds.add(footprint)
  }
  if (stockIds.size !== 0) return stockIds.size === 1 ? [...stockIds][0] : undefined
  return linkedStocks.size === 1 ? [...linkedStocks][0] : undefined
}

/** Keep the picks intact when another setup cannot resolve them. This same check runs on Generate. */
export function transferredGeometryError(project: Project, setup: Setup, op: Operation): string | undefined {
  if (op.geometryBindingSetupId === undefined) return undefined
  const basis = project.setups.find(candidate => candidate.id === setup.id) ?? setup
  const stockId = transferStockId(project, basis, op.id)
  const eligible = setupGeometry(project, setup)
    .filter(g => stockId === undefined || effectiveStockIdForCompute(g, project.nests ?? [], project.stocks) === stockId)
  const available = new Set(eligible.map(g => g.id))
  const referenced = new Set(operationReferencedGeometryIds(op).filter(id => id !== '__all__' && id !== '__stock__'))
  const readGeometry = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(readGeometry); return }
    if (value === null || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      if ((key === 'geometryId' || key === 'geoId') && typeof child === 'string' && child && child !== '__all__' && child !== '__stock__') referenced.add(child)
      if (key === 'geometryIds' && Array.isArray(child)) child.forEach(id => { if (typeof id === 'string' && id !== '__all__' && id !== '__stock__') referenced.add(id) })
      readGeometry(child)
    }
  }
  readGeometry(op.smartHeight)
  readGeometry(op.params)
  const missing = [...referenced].filter(id => !available.has(id))
  const footprint = operationStockFootprintId(op)
  if (footprint !== undefined && stockId !== undefined && footprint !== stockId) missing.push(`stock:${footprint}`)
  // Typed model subshape picks have their own stable-reference resolver. Flat picks name loops.
  if (!op.modelReferences?.length && op.type !== 'pattern') {
    const loops = new Set(eligible.flatMap(g => (g.loops ?? []).map(l => l.id)))
    const picks = [...op.geometrySelections, ...(Array.isArray(op.params.loopIds) ? op.params.loopIds : [])]
    for (const id of picks) if (typeof id === 'string' && id && id !== '__all__' && id !== '__stock__' && !available.has(id) && !loops.has(id)) missing.push(id)
  }
  if (missing.length) return `${MISSING_GEOMETRY}${setup.name}. Re-pick geometry.`
  const dependencies = [op.params.carveOpId, op.params.sourceOperationId, op.params.sourceOpId]
    .filter((id): id is string => typeof id === 'string' && id !== '')
  const missingOps = dependencies.filter(id => !setup.operations.some(candidate => candidate.id === id))
  return missingOps.length ? `Missing operation in ${setup.name}: ${missingOps.join(', ')}.` : undefined
}

/** Generated results belong to their original setup and are never transported. */
function freshOperation(source: Operation, ids: ReadonlyMap<string, string>, target: Setup, keepFolder: boolean): Operation {
  const { toolpathMoves: _moves, resolvedHeights: _heights, resolvedHeightPlan: _plan,
    generationFingerprint: _fingerprint, computeTimeMs: _compute, estimatedCutTimeMs: _estimate,
    estimatedCutTimeMsError: _estimateError, errorMessage: _error, progress: _progress,
    progressPhase: _phase, diagnostics: _diagnostics, reachShortfall: _reach, cornerLoad: _load,
    contourTabPreview: _tabs, linkingNotes: _notes, outdatedReason: _outdated, ...authored } = source
  return { ...rebind(structuredClone(authored), ids), status: 'pending',
    geometryBindingSetupId: target.id, ...(keepFolder ? {} : { folderId: undefined }) }
}

function checked(project: Project, setup: Setup): Setup {
  return { ...setup, operations: setup.operations.map(op => {
    const errorMessage = transferredGeometryError(project, setup, op)
    return errorMessage ? { ...op, status: 'error', errorMessage } : op
  }) }
}

export function planOperationTransfer(project: Project, fromId: string, operationIds: readonly string[], toId: string,
  mode: 'copy' | 'move', newId: () => string): Project {
  const source = project.setups.find(s => s.id === fromId)
  const target = project.setups.find(s => s.id === toId)
  if (!source || !target || source === target) return project
  const selected = new Set(operationIds)
  // A carve and its owned clearing operation remain one pair, as with Duplicate.
  for (const op of source.operations) if (typeof op.params?.carveOpId === 'string' && selected.has(op.params.carveOpId)) selected.add(op.id)
  const operations = source.operations.filter(op => selected.has(op.id))
  if (!operations.length || (mode === 'move' && operations.some(op => op.status === 'computing'))) return project
  const ids = new Map([[source.id, target.id]])
  const fromStock = transferStockId(project, source), toStock = transferStockId(project, target)
  if (fromStock && toStock) ids.set(fromStock, toStock)
  if (toStock) for (const op of operations) {
    const footprint = operationStockFootprintId(op)
    if (footprint !== undefined) ids.set(footprint, toStock)
  }
  for (const link of partLinksOf(project, source)) {
    const matches = partLinksOf(project, target).filter(l => l.partId === link.partId && l.configurationId === link.configurationId)
    if (matches.length === 1) ids.set(link.id, matches[0].id)
  }
  for (const op of operations) ids.set(op.id, mode === 'copy' ? newId() : op.id)
  const added = operations.map(op => freshOperation(op, ids, target, false))
  const destination = { ...target, operations: [...target.operations, ...added] }
  return { ...project, setups: project.setups.map(s => s === target ? checked(project, destination)
    : s === source && mode === 'move' ? { ...source, operations: source.operations.filter(op => !selected.has(op.id)) } : s),
    ...(mode === 'move' && project.activeOperationId && selected.has(project.activeOperationId)
      ? { activeSetupId: target.id } : {}) }
}

export function setupCopyOffset(project: Project, source: Setup): number {
  if (setupOwnsFixtureOffset(source.wcs)) return source.wcs.fixtureOffset
  try { return resolveSetupWorkOffset(project, source).fixtureOffset } catch { /* incomplete setups remain copyable */ }
  const stock = project.stocks?.find(s => s.id === wcsBoundStockId(source.wcs))
  return stock?.fixtureOffset ?? source.wcs.fixtureOffset
}

export const nextSetupCopyOffset = (project: Project): number | undefined =>
  FIXTURE_OFFSETS.find(offset => !conflictingWorkOffsetClaim(project, offset))

export function planSetupDuplicate(project: Project, setupId: string, offset: 'same' | 'next', name: string,
  newId: () => string): Project {
  const source = project.setups.find(s => s.id === setupId)
  if (!source) return project
  const fixtureOffset = offset === 'same' ? setupCopyOffset(project, source) : nextSetupCopyOffset(project)
  if (fixtureOffset === undefined) return project
  const id = newId()
  const ids = new Map([[source.id, id], [source.wcs.id, newId()]])
  for (const item of [...source.operations, ...(source.operationFolders ?? []), ...(source.machineActions ?? []), ...partLinksOf(project, source)]) ids.set(item.id, newId())
  const clone: Setup = rebind(structuredClone({ ...source, operations: [], partLinks: partLinksOf(project, source) }), ids)
  clone.name = name
  clone.wcs = { ...clone.wcs, fixtureOffset, label: `G${fixtureOffset}`, fixtureOffsetOwner: 'setup' }
  clone.operations = source.operations.map(op => freshOperation(op, ids, clone, true))
  return { ...project, setups: [...project.setups, checked(project, clone)], activeSetupId: id, activeOperationId: null,
    beds: project.beds?.map(b => b.setupIds.includes(source.id) ? { ...b, setupIds: [...b.setupIds, id] } : b),
    workholding: project.workholding ? { ...project.workholding, instances: project.workholding.instances.map(i =>
      i.setupScope.kind === 'setups' && i.setupScope.setupIds.includes(source.id)
        ? { ...i, setupScope: { ...i.setupScope, setupIds: [...i.setupScope.setupIds, id] } } : i) } : project.workholding }
}
