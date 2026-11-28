// WO-3294: the Setup domain's view-model (M2 standard 10). The New UI's Browser sections and cards
// read these plain rows instead of reaching into CAM internals, and run these actions instead of
// calling the engine. Everything here reads today's store; nothing is stored differently.
// (WO-3284's store slices have not landed; this file is the slice file the order names.)
import type { ImportedGeometry, NestRecord, PhysicalStock, Project, Setup, Vec3 } from '../../types'
import { isWorkholdingGeometry } from '../dispatchGeo'
import { viseInstances } from '../../lib/workholding/vise'
import { clampDefinitions } from '../../lib/workholding/clamps'
import { rowDrawnInstanceIds } from '../../lib/workholding/reuse'
import { nestOwnedGeometryIds } from '../../lib/cam/nesting/seedSelectors'
import { isModelOriginGeometry, isWrappableGeometryRow, resolveOwningModelItemId } from '../../lib/cam/modelOrigin'
import { hasModelBooleanBody, isBooleanResultRow, isMeshBooleanSourceRow } from '../../lib/cam/booleanMeshModel'
import { resolveSetupWorkOffset, wcsBoundStockId } from '../../lib/post/workOffsets'
import { profileRowOfPart } from '../../lib/project/parts'
import { DERIVED_STOCK_ID } from '../migrateHierarchy'
import { geometryDisplayName } from '../../lib/operatorLabels'
import { setupEnabledCutTimeMs } from '../../lib/cam/operationSuppression'
import { machineCutTimeMotion } from '../../lib/simulation/machineCutTimeMotion'
import { formatDurationHMS } from '../../lib/format'

// ---------------------------------------------------------------- rows

export type RowBadge = 'edited' | 'stale' | 'approx' | 'exact' | 'locked' | 'hidden' | 'model' | 'seed'

/** One row of a Setup-domain Browser section. `key` is unique across the whole Browser. */
export interface SetupBrowserRow {
  readonly key: string
  readonly kind:
    | 'setup' | 'setup-stock' | 'setup-origin' | 'setup-holding'
    | 'stock-auto' | 'stock-fixed' | 'stock-default'
    | 'folder' | 'part' | 'layer' | 'mesh-edit'
    | 'vise' | 'clamp' | 'holding-part'
    | 'nest' | 'nest-part'
  /** The record's id (setup id, geometry id, stock id, ...). */
  readonly refId: string
  /** The geometry a layer or mesh edit sits on. */
  readonly parentRefId?: string
  readonly name: string
  readonly meta?: string
  readonly status?: 'ok' | 'warn' | 'err'
  readonly muted: boolean
  readonly badges: readonly RowBadge[]
  readonly children: readonly SetupBrowserRow[]
  /** Facts the row menu and hover actions read. */
  readonly facts: RowFacts
}

export interface RowFacts {
  readonly hidden?: boolean
  readonly locked?: boolean
  readonly canToggleVisibility?: boolean
  readonly canDuplicate?: boolean
  readonly canRemove?: boolean
  readonly canEditAsModel?: boolean
  readonly canEditInSketch?: boolean
  readonly workholding?: boolean
  readonly format?: string
  readonly layerVisible?: boolean
  readonly layerLocked?: boolean
}

export interface SetupBrowserModel {
  readonly setups: readonly SetupBrowserRow[]
  readonly stock: readonly SetupBrowserRow[]
  readonly parts: readonly SetupBrowserRow[]
  readonly workholding: readonly SetupBrowserRow[]
  readonly nests: readonly SetupBrowserRow[]
  /** Counts for the section headers (before any search). */
  readonly counts: { readonly setups: number; readonly stock: number; readonly parts: number; readonly workholding: number; readonly nests: number }
}

const NO_FACTS: RowFacts = {}

function row(partial: Omit<SetupBrowserRow, 'muted' | 'badges' | 'children' | 'facts'> & Partial<Pick<SetupBrowserRow, 'muted' | 'badges' | 'children' | 'facts'>>): SetupBrowserRow {
  return { muted: false, badges: [], children: [], facts: NO_FACTS, ...partial }
}

function wcsLabelFor(project: Project, setup: Setup): string {
  try { return resolveSetupWorkOffset(project, setup).setup.wcs.label } catch { return setup.wcs.label }
}

function sizeText(box: { min: Vec3; max: Vec3 } | undefined, compact = false): string | undefined {
  if (!box) return undefined
  const r = (n: number): number => Math.round(n)
  const size = [r(box.max.x - box.min.x), r(box.max.y - box.min.y), r(box.max.z - box.min.z)]
  // an auto stock with no parts yet has an empty box: no size to show (M3 B8)
  if (size.every(n => !(n > 0))) return undefined
  return size.join(compact ? '×' : ' × ')
}

/** The size of a scene stock (fixed: its box; auto: its physical twin's bounds). */
function stockSize(project: Project, stockId: string | null | undefined): string | undefined {
  if (!stockId) return undefined
  const fixed = (project.sceneStock.fixedStocks ?? []).find(f => f.id === stockId)
  if (fixed) return `${Math.round(fixed.width)} × ${Math.round(fixed.height)} × ${Math.round(fixed.depth)}`
  return sizeText((project.stocks ?? []).find(s => s.id === stockId)?.bounds)
}

/** M3 B8: the stock a setup cuts, by name, with its size (undefined while it has none, an auto
 *  stock with no parts yet); null when the setup names no stock. */
export function stockOfSetup(project: Project, setup: Setup): { id: string; name: string | undefined; size: string | undefined } | null {
  const id = setup.wcs.stockId
  if (!id) return null
  const name = (project.sceneStock.fixedStocks ?? []).find(f => f.id === id)?.name
    ?? (project.sceneStock.autoStocks ?? []).find(a => a.id === id)?.name
    ?? (project.stocks ?? []).find(s => s.id === id)?.name
  return { id, name, size: stockSize(project, id) }
}

/** The origin a setup is bound to, as a short word key the screen translates. */
export type OriginKind = 'corner' | 'vertex' | 'hole' | 'manual'
export function originKindOf(setup: Setup): OriginKind {
  const binding = setup.wcs.originBinding
  if (binding?.kind === 'stock_corner') return 'corner'
  if (binding?.kind === 'part_feature') return binding.featureRef.kind === 'vertex' ? 'vertex' : 'hole'
  if (setup.wcs.cornerRow !== undefined) return 'corner'
  if (setup.wcs.snapGeoId) return 'vertex'
  return 'manual'
}

function layerRows(geo: ImportedGeometry): SetupBrowserRow[] {
  return (geo.layers2d ?? []).map(layer => row({
    key: `layer:${geo.id}:${layer.id}`,
    kind: 'layer',
    refId: layer.id,
    parentRefId: geo.id,
    name: layer.name,
    meta: String((geo.loops ?? []).filter(l => l.layerId === layer.id).length),
    muted: layer.visible === false,
    badges: [
      ...(layer.sectionStale ? ['stale' as const] : []),
      ...(layer.sourceOrigin === 'import' && layer.sourceEdited === true ? ['edited' as const] : []),
    ],
    facts: { layerVisible: layer.visible !== false, layerLocked: layer.locked === true },
  }))
}

function partRow(project: Project, geo: ImportedGeometry): SetupBrowserRow {
  const badges: RowBadge[] = []
  if (geo.projectionStale) badges.push('stale')
  if (geo.booleanProvenance) badges.push(geo.approximate ? 'approx' : 'exact')
  if ((geo.format === 'dxf' || geo.format === 'svg') && geo.layers2d?.some(l => l.sourceOrigin === 'import' && l.sourceEdited === true)) badges.push('edited')
  if (geo.locked) badges.push('locked')
  if (geo.hidden) badges.push('hidden')
  const modelOrigin = isModelOriginGeometry(geo)
  if (modelOrigin) badges.push('model')
  const edits = (geo.meshEdits ?? []).map(edit => row({
    key: `mesh-edit:${geo.id}:${edit.id}`, kind: 'mesh-edit' as const, refId: edit.id, parentRefId: geo.id,
    name: edit.kind,
  }))
  return row({
    key: `part:${geo.id}`,
    kind: 'part',
    refId: geo.id,
    name: geometryDisplayName(geo, project.modelItems, project.geometry),
    // the part's size, as in the M1 picture (the format stays searchable through facts.format)
    // Compact part dimensions leave room for the name and host font variance.
    meta: (geo.boundingBox ? sizeText(geo.boundingBox, true) : undefined) ?? geo.format.toUpperCase(),
    muted: geo.hidden === true,
    badges,
    children: [...layerRows(geo), ...edits],
    facts: {
      hidden: geo.hidden === true,
      locked: geo.locked === true,
      format: geo.format,
      canToggleVisibility: geo.format === 'stl' || geo.format === 'step' || geo.format === 'model',
      canDuplicate: geo.format !== 'model',
      canRemove: geo.format !== 'model',
      canEditAsModel: isWrappableGeometryRow(geo),
      canEditInSketch: geo.format === 'dxf' || geo.format === 'svg' || geo.format === 'sketch',
      workholding: false,
    },
  })
}

function nestRows(project: Project, nest: NestRecord): SetupBrowserRow {
  const seeds = project.geometry.filter(g => g.ownerNestId === nest.id)
  return row({
    key: `nest:${nest.id}`,
    kind: 'nest',
    refId: nest.id,
    name: nest.name,
    meta: `${Math.round(nest.utilization * 100)} %`,
    status: nest.unplaced.some(u => u.count > 0) ? 'warn' : undefined,
    muted: nest.visible === false,
    badges: nest.visible === false ? ['hidden'] : [],
    children: seeds.map(g => row({ key: `nest-part:${nest.id}:${g.id}`, kind: 'nest-part', refId: g.id, parentRefId: nest.id, name: g.name, badges: ['seed'] })),
    facts: { canRemove: true, hidden: nest.visible === false },
  })
}

/** The estimated cut time of each setup that has one, as text, keyed by setup id. A setup holding a
 *  ready operation whose estimate was refused gets none: that refusal belongs to the operation. */
export function setupCutTimeTexts(project: Project): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  const motion = machineCutTimeMotion(project.machine)
  for (const setup of project.setups) {
    if (setup.operations.some(op => op.enabled && op.status === 'ready' && op.estimatedCutTimeMsError)) continue
    const ms = setupEnabledCutTimeMs(setup.operations, { geometry: project.geometry, nests: project.nests ?? [], rapidRate: project.machine.rapidRate, motion, partGrid: { project, setup } })
    if (ms > 0) out.set(setup.id, formatDurationHMS(ms))
  }
  return out
}

/** Every Setup-domain row of the Browser, from the project. Pure: same project, same rows. */
export function buildSetupBrowserModel(project: Project): SetupBrowserModel {
  const ownedSeeds = nestOwnedGeometryIds(project)
  const holdingGeo = project.geometry.filter(g => isWorkholdingGeometry(g) && !ownedSeeds.has(g.id))
  const stocks: readonly PhysicalStock[] = project.stocks ?? []

  const setups = project.setups.map(setup => {
    const stockName = stockOfSetup(project, setup)?.name
    const stockInvalid = !!(setup.wcs.stockId
      && !stocks.some(s => s.id === setup.wcs.stockId)
      && !(project.sceneStock.fixedStocks ?? []).some(f => f.id === setup.wcs.stockId))
    const children: SetupBrowserRow[] = [
      row({ key: `setup-stock:${setup.id}`, kind: 'setup-stock', refId: setup.wcs.stockId ?? '', parentRefId: setup.id, name: stockName ?? '', meta: stockSize(project, setup.wcs.stockId), muted: stockName === undefined }),
      row({ key: `setup-origin:${setup.id}`, kind: 'setup-origin', refId: setup.id, parentRefId: setup.id, name: originKindOf(setup) }),
    ]
    for (const { instance, definition } of viseInstances(project.workholding)) {
      const scope = instance.setupScope
      const inScope = scope.kind === 'all' || scope.setupIds.includes(setup.id)
      if (inScope) children.push(row({ key: `setup-holding:${setup.id}:${instance.id}`, kind: 'setup-holding', refId: instance.id, parentRefId: setup.id, name: definition.name }))
    }
    return row({
      key: `setup:${setup.id}`,
      kind: 'setup',
      refId: setup.id,
      name: setup.name,
      meta: wcsLabelFor(project, setup),
      status: stockInvalid ? 'err' : undefined,
      badges: [],
      children,
      facts: { canRemove: true, canDuplicate: false },
    })
  })

  const stock: SetupBrowserRow[] = []
  for (const as of project.sceneStock.autoStocks ?? []) {
    const twin = stocks.find(s => s.id === as.id)
    stock.push(row({ key: `stock:${as.id}`, kind: 'stock-auto', refId: as.id, name: as.name, meta: sizeText(twin?.bounds), facts: { canRemove: true } }))
  }
  for (const fs of project.sceneStock.fixedStocks ?? []) {
    stock.push(row({
      key: `stock:${fs.id}`, kind: 'stock-fixed', refId: fs.id, name: fs.name,
      meta: `${Math.round(fs.width)} × ${Math.round(fs.height)} × ${Math.round(fs.depth)}`,
      badges: fs.locked ? ['locked'] : [], facts: { canRemove: true, locked: fs.locked === true },
    }))
  }

  const folders = project.geometryFolders ?? []
  const partsOf = (folderId: string | null): SetupBrowserRow[] => project.geometry
    .filter(g => (g.folderId ?? null) === folderId && !ownedSeeds.has(g.id) && !isWorkholdingGeometry(g) && !partProfile(g))
    .map(g => partRow(project, g))
  // W5-2 (rc1): a 2D drawing made in Sketch is listed like an imported DXF/SVG, so its layer rows
  // (Edit in Sketch, Convert to model) are reachable from Setup. A Design part's own flat profile
  // (a sketch row owned by a model item) stays under that part: the part is shown once (C-21).
  const partProfile = (g: ImportedGeometry): boolean => g.format === 'sketch' && !!g.partItemId
  // a folder holds its subfolders, then its parts (M3 B1: subfolders were not drawn)
  const folderRow = (f: (typeof folders)[number], seen: ReadonlySet<string>): SetupBrowserRow => row({
    key: `folder:${f.id}`, kind: 'folder', refId: f.id, name: f.name,
    meta: String(project.geometry.filter(g => g.folderId === f.id).length),
    children: [
      ...folders.filter(c => c.parentId === f.id && !seen.has(c.id)).map(c => folderRow(c, new Set([...seen, c.id]))),
      ...partsOf(f.id),
    ],
  })
  const parts: SetupBrowserRow[] = [
    ...folders.filter(f => f.parentId == null).map(f => folderRow(f, new Set([f.id]))),
    ...partsOf(null),
  ]

  const drawn = rowDrawnInstanceIds(project.workholding)
  const inComponent = new Set<string>()
  const holding: SetupBrowserRow[] = []
  for (const { instance, definition } of viseInstances(project.workholding)) {
    for (const c of definition.components) inComponent.add(c.geometryId)
    holding.push(row({
      key: `vise:${instance.id}`, kind: 'vise', refId: instance.id, name: definition.name,
      children: drawn.has(instance.id)
        ? definition.components.map(c => project.geometry.find(g => g.id === c.geometryId)).filter((g): g is ImportedGeometry => !!g)
          .map(g => row({ key: `holding-part:${instance.id}:${g.id}`, kind: 'holding-part', refId: g.id, parentRefId: instance.id, name: g.name }))
        : [],
      facts: { canRemove: true },
    }))
  }
  for (const { definition, instances } of clampDefinitions(project.workholding)) {
    for (const c of definition.components) inComponent.add(c.geometryId)
    holding.push(row({ key: `clamp:${definition.id}`, kind: 'clamp', refId: definition.id, name: definition.name, meta: String(instances.length), facts: { canRemove: true } }))
  }
  for (const g of holdingGeo.filter(g => !inComponent.has(g.id))) {
    holding.push(row({ key: `holding-part:loose:${g.id}`, kind: 'holding-part', refId: g.id, name: g.name, facts: { workholding: true, canRemove: true, locked: g.locked === true } }))
  }

  const nests = (project.nests ?? []).map(n => nestRows(project, n))

  return {
    setups, stock, parts, workholding: holding, nests,
    counts: { setups: setups.length, stock: stock.length, parts: project.geometry.filter(g => !ownedSeeds.has(g.id) && !isWorkholdingGeometry(g) && !partProfile(g)).length, workholding: holding.length, nests: nests.length },
  }
}

/** The geometry that names the model it belongs to (for a Part card's subtitle). */
export function owningModelItemName(project: Project, geo: ImportedGeometry): string | undefined {
  const id = resolveOwningModelItemId(geo)
  return id === undefined ? undefined : project.modelItems?.find(m => m.id === id)?.name
}

// ---------------------------------------------------------------- search

/** A row, or any row under it, whose name or meta holds the query. Returns the pruned tree. */
export function filterRows(rows: readonly SetupBrowserRow[], matches: (row: SetupBrowserRow) => boolean): SetupBrowserRow[] {
  const out: SetupBrowserRow[] = []
  for (const r of rows) {
    if (matches(r)) { out.push(r); continue }
    const kids = filterRows(r.children, matches)
    if (kids.length > 0) out.push({ ...r, children: kids })
  }
  return out
}

// ---------------------------------------------------------------- actions
// Row actions the Browser runs. Each does what the same action does in the shipped tree.
import { useCamStore, deferGeometryBytePurge, projectWithLinkedStocks } from '../index'
import { beginCardCreation } from '../cardCreation'
import { removeCachedSTL, loadCachedSTL, cacheSTL } from '../../lib/stlCache'
import { removeCachedStep, loadCachedStep, cacheStep } from '../../lib/stepCache'
import { removeCachedModelBodyDisplay } from '../../lib/modelBodyDisplayCache'
import { remove2DGeometry as removeCache2D, load2DGeometry, cache2DGeometry } from '../../lib/geometry2dCache'
import { assignStableLoopIds } from '../../lib/geometry/loopId'
import { remapSketchLayerIds } from '../../lib/sketch/layers'
import { readStep, setBrepPayload, removeBrepPayload } from '../../lib/cam/geometry/occt/model/modelClient'

/** The viewport the Viewport component publishes on window (the shipped panels read the same). */
export interface ViewportHandle {
  setSelectedPart?: (id: string | null) => void
  removeSTL?: (id: string) => void
  remove2DGeometry?: (id: string) => void
  addSTL?: (buf: ArrayBuffer, id: string, name: string, pos: Vec3, rot: Vec3, color?: string) => Promise<unknown> | void
  addBrepModel?: (id: string, payload: unknown, name: string, pos: Vec3, rot: Vec3, color?: string) => void
  add2DGeometry?: (id: string, loops: unknown, layers: unknown, pos: Vec3, rot: Vec3) => void
  setTransformMode?: (mode: 'translate' | 'rotate') => void
  dropPartToFloor?: (id: string) => void
  settleToFloor?: (id: string) => void
  enterLayOnFaceMode?: (onExit: () => void) => void
  exitLayOnFaceMode?: () => void
}
export const getViewport = (): ViewportHandle | null =>
  ((window as unknown as Record<string, unknown>).__cncViewport as ViewportHandle | undefined) ?? null

export function selectPart(id: string | null): void {
  useCamStore.getState().setSelectedGeometry(id)
  getViewport()?.setSelectedPart?.(id)
}

/** Tear down one geometry row's viewport mesh and caches (the byte purge waits until no undo step can
 *  reach the row, as the shipped tree does). */
export function cleanupGeometryResources(geo: ImportedGeometry): void {
  const vp = getViewport()
  if (geo.format === 'stl') {
    vp?.removeSTL?.(geo.id)
    deferGeometryBytePurge(geo.id, () => { removeCachedSTL(geo.id).catch(() => {}) })
  } else if (geo.format === 'step') {
    vp?.removeSTL?.(geo.id)
    removeBrepPayload(geo.id)
    deferGeometryBytePurge(geo.id, () => { removeCachedStep(geo.id).catch(() => {}) })
  } else if (geo.format === 'model') {
    vp?.removeSTL?.(geo.id)
    const projectId = useCamStore.getState().project.id
    deferGeometryBytePurge(geo.id, () => { removeCachedModelBodyDisplay(projectId, geo.id).catch(() => {}) })
  } else {
    vp?.remove2DGeometry?.(geo.id)
    deferGeometryBytePurge(geo.id, () => { removeCache2D(geo.id).catch(() => {}) })
  }
}

/** Remove a geometry folder and the parts in it as ONE undo step: each removed part's viewport mesh and caches
 *  go first (a modelled body is kept and re-parented by the store, so it is left alone), and the selection is
 *  cleared when the selected part is among them. */
export function removeFolderCascade(folderId: string): void {
  const s = useCamStore.getState()
  // the folder and every folder under it (the store's cascade removes their parts too)
  const folders = s.project.geometryFolders ?? []
  const inside = new Set([folderId])
  for (let grew = true; grew;) {
    grew = false
    for (const f of folders) if (f.parentId != null && inside.has(f.parentId) && !inside.has(f.id)) { inside.add(f.id); grew = true }
  }
  const doomed = s.project.geometry.filter(g => g.folderId != null && inside.has(g.folderId) && !isModelOriginGeometry(g))
  for (const geo of doomed) cleanupGeometryResources(geo)
  if (doomed.some(g => g.id === s.viewer.selectedGeometryId)) selectPart(null)
  s.removeGeometryFolder(folderId)
}

/** Remove a part. A model body mirrors a live Model body and is removed in Model, so it is skipped. */
export function removePart(geo: ImportedGeometry): void {
  if (geo.format === 'model') return
  cleanupGeometryResources(geo)
  const s = useCamStore.getState()
  s.removeGeometry(geo.id)
  if (s.viewer.selectedGeometryId === geo.id) selectPart(null)
}

/** Duplicate a part 15 mm along X with its own layer and loop ids, as the shipped tree does. */
export async function duplicatePart(geo: ImportedGeometry): Promise<void> {
  if (geo.format === 'model') return
  const s = useCamStore.getState()
  const newId = crypto.randomUUID()
  const offset = { x: geo.position.x + 15, y: geo.position.y, z: geo.position.z }
  const idMap = new Map<string, string>()
  for (const l of geo.layers2d ?? []) idMap.set(l.id, crypto.randomUUID())
  const remap = (lid: string): string => idMap.get(lid) ?? lid
  const copy: ImportedGeometry = {
    ...geo,
    id: newId,
    name: `${geo.name} (copy)`,
    position: offset,
    layers2d: geo.layers2d?.map(l => ({ ...l, id: remap(l.id) })),
    loops: geo.loops ? assignStableLoopIds(geo.loops.map(l => ({ ...l, layerId: remap(l.layerId) })), newId) : undefined,
    sketches: geo.sketches?.map(sk => remapSketchLayerIds(sk, remap)),
  }
  s.addGeometry(copy)
  const vp = getViewport()
  if (geo.format === 'stl') {
    const buf = await loadCachedSTL(geo.id)
    if (buf) { await cacheSTL(newId, buf); await vp?.addSTL?.(buf, newId, copy.name, offset, geo.rotation, geo.color) }
  } else if (geo.format === 'step') {
    const buf = await loadCachedStep(geo.id)
    if (buf) {
      await cacheStep(newId, buf)
      try {
        const payload = await readStep(newId, buf, copy.filename)
        setBrepPayload(newId, payload)
        vp?.addBrepModel?.(newId, payload, copy.name, offset, geo.rotation, geo.color)
      } catch (err) {
        s.setBrepImportError(err instanceof Error ? err.message : String(err))
      }
    }
  } else if (geo.format === 'svg' || geo.format === 'dxf') {
    const cached = await load2DGeometry(geo.id)
    const srcLoops = cached?.loops ?? geo.loops ?? []
    const srcLayers = cached?.layers ?? geo.layers2d ?? []
    const loops = assignStableLoopIds(srcLoops.map(l => ({ ...l, layerId: remap(l.layerId) })), newId)
    const layers = srcLayers.map(l => ({ ...l, id: remap(l.id) }))
    if (loops.length > 0 && layers.length > 0) {
      await cache2DGeometry(newId, loops, layers)
      vp?.add2DGeometry?.(newId, copy.loops, copy.layers2d, offset, geo.rotation)
    }
  }
}

/** Show or hide a mesh part, as the tree's eye does. */
export function togglePartVisible(geo: ImportedGeometry): void {
  if (geo.format !== 'stl' && geo.format !== 'step' && geo.format !== 'model') return
  const next = !geo.hidden
  useCamStore.getState().patchGeometry(geo.id, { hidden: next })
  ;(getViewport() as { setSTLVisible?: (id: string, visible: boolean) => void } | null)?.setSTLVisible?.(geo.id, !next)
}

// ---------------------------------------------------------------- stock
type StockViewport = { rebuildStock?: (sceneStock: Project['sceneStock']) => void }
const rebuildStock = (): void => {
  ;(getViewport() as StockViewport | null)?.rebuildStock?.(useCamStore.getState().project.sceneStock)
}

/** A named stock that sizes itself to its parts (Setup > Stock > Auto stock). Returns its id. */
export function addAutoStockRow(name: (n: number) => string): string {
  const s = useCamStore.getState()
  const scene = s.project.sceneStock
  const id = crypto.randomUUID()
  s.addAutoStock({
    id,
    name: name((scene.autoStocks?.length ?? 0) + 1),
    autoOffsetXY: scene.autoOffsetXY,
    autoOffsetZTop: scene.autoOffsetZTop,
    autoOffsetZBottom: scene.autoOffsetZBottom ?? 0,
    ...(scene.autoOffsetSides ? { autoOffsetSides: { ...scene.autoOffsetSides } } : {}),
  })
  rebuildStock()
  return id
}

/** A block of a fixed size (Setup > Stock > Fixed size). Returns its id. */
export function addFixedStockRow(name: (n: number) => string): string {
  const s = useCamStore.getState()
  const scene = s.project.sceneStock
  const id = crypto.randomUUID()
  s.addFixedStock({
    id,
    name: name((scene.fixedStocks?.length ?? 0) + 1),
    width: scene.fixedWidth,
    height: scene.fixedHeight,
    depth: scene.fixedDepth,
    position: { x: 0, y: 0, z: 0 },
  })
  rebuildStock()
  return id
}

export function updateAutoStockRow(id: string, patch: Parameters<ReturnType<typeof useCamStore.getState>['updateAutoStock']>[1]): void {
  useCamStore.getState().updateAutoStock(id, patch)
  rebuildStock()
}

export function removeAutoStockRow(id: string): void {
  useCamStore.getState().removeAutoStock(id)
  rebuildStock()
}

export function removeFixedStockRow(id: string): void {
  useCamStore.getState().removeFixedStock(id)
  rebuildStock()
}

// ---------------------------------------------------------------- Part card
/** Whether a geometry row is a body of a part with a solid, and that part's id (ui2 cards read
 *  these here, not from the CAM library). */
export { isModelOriginGeometry, resolveOwningModelItemId }

import { resolveStockMembershipState } from '../stockAssignment'

export const STOCK_NONE = '__none__'
export const STOCK_AUTO = '__auto__'

export interface PartCardModel {
  readonly id: string
  readonly name: string
  readonly format: string
  readonly position: Vec3
  readonly rotation: Vec3
  readonly size: Vec3
  readonly locked: boolean
  readonly workholding: boolean
  /** The stock Select's value: STOCK_NONE, STOCK_AUTO or a named stock's id. */
  readonly stockValue: string
  readonly stockOptions: readonly { readonly value: string; readonly name: string }[]
  /** Named stocks exist, so the Stock row is worth showing. */
  readonly hasStocks: boolean
}

/** The facts the Part card shows, or null when the shipped Properties panel keeps the selection:
 *  a model body (placed by its Model item) or a workholding body (its vise or clamp card). */
export function buildPartCardModel(project: Project, geoId: string | null): PartCardModel | null {
  const geo = geoId === null ? undefined : project.geometry.find(g => g.id === geoId)
  if (!geo || isModelOriginGeometry(geo) || isWorkholdingGeometry(geo) || geo.format === 'sketch') return null
  const stocks = project.stocks ?? []
  const state = resolveStockMembershipState(geo, stocks)
  const named = [...(project.sceneStock.autoStocks ?? []), ...(project.sceneStock.fixedStocks ?? [])]
  return {
    id: geo.id,
    name: geo.name,
    format: geo.format,
    position: geo.position,
    rotation: geo.rotation,
    size: geo.boundingBox.size,
    locked: geo.locked === true,
    workholding: false,
    stockValue: state === 'none' ? STOCK_NONE : state === 'named-stock' ? (geo.stockId as string) : STOCK_AUTO,
    stockOptions: named.map(s => ({ value: s.id, name: s.name })),
    hasStocks: stocks.length > 0,
  }
}

/** A typed Position or Rotation entry: the store action plus the live viewport group, the pair the
 *  gizmo path ends in. A locked part refuses it in the store (updateGeometryTransform). */
export function commitPartTransform(geo: { id: string; position: Vec3; rotation: Vec3 }, kind: 'position' | 'rotation', axis: keyof Vec3, value: number): void {
  const pos = kind === 'position' ? { ...geo.position, [axis]: value } : geo.position
  const rot = kind === 'rotation' ? { ...geo.rotation, [axis]: value } : geo.rotation
  useCamStore.getState().updateGeometryTransform(geo.id, pos, rot)
  ;(getViewport() as { setPartTransform?: (id: string, p: Vec3, r: Vec3) => void } | null)?.setPartTransform?.(geo.id, pos, rot)
}

/** The Stock row of a part: None, Auto (the catch-all) or a named stock. */
export function setPartStock(geoId: string, value: string): void {
  const s = useCamStore.getState()
  if (value === STOCK_NONE) s.setGeometryNoStock(geoId)
  else if (value === STOCK_AUTO) s.setStockMembership(geoId, null)
  else s.setStockMembership(geoId, value)
}

/** Mark or unmark a body as workholding, recolouring it in the viewport at once. */
export function markWorkholding(geoId: string, on: boolean): void {
  const s = useCamStore.getState()
  const geo = s.project.geometry.find(g => g.id === geoId)
  s.setGeometryWorkholding(geoId, on)
  ;(getViewport() as { setPartWorkholding?: (id: string, on: boolean, color?: string) => void } | null)?.setPartWorkholding?.(geoId, on, geo?.color)
}

// ---------------------------------------------------------------- selection card
import type { BrepSelection } from '../../types'
import { getBrepPayload } from '../../lib/cam/geometry/occt/model/modelClient'

/** The model payload of an imported solid (the Selection card reads face and edge facts from it). */
export { getBrepPayload }

export function clearSelection(sel: BrepSelection | null): void {
  const s = useCamStore.getState()
  const next = sel === null ? [] : s.viewer.brepSelections.filter(b => !(b.geoId === sel.geoId && b.kind === sel.kind && b.index === sel.index))
  s.setBrepSelections(next)
  ;(getViewport() as { setPickedBrepSelections?: (sels: BrepSelection[]) => void } | null)?.setPickedBrepSelections?.(next)
}

// ---------------------------------------------------------------- beds and part links (UI M3)
// The tree's bed and link commands. Each is one undo step. Beds and links are project records
// the CAM engine does not read yet, so writing them leaves every toolpath as it is.
import type { MachineConfig } from '../../types'
import type { PartLink, PartLinkPattern, PartTurn, SetObjectHidden } from '../../types/beds'
import {
  withBedAdded, withBedPatched, withBedRemoved, withSetupOnBed, withTableItemOnBed,
} from '../../lib/project/bedEdits'
import {
  nextTurn, withPartLinked, withPartLinkPatched, withPartUnlinked, type PartLinkPatch,
} from '../../lib/project/partLinks'
import { bedsOf, objectKey, partLinksOf } from '../../lib/project/beds'
import { withObjectsHidden, type HideChange } from '../../lib/project/hiding'
import { activeBedOf } from '../../lib/project/bedMachines'
import { bedWorkspace, copyBedWorkspace, projectOnBed, projectWithSetupOnBed, projectWithTableItemOnBed } from '../../lib/project/bedWorkspace'
import { bedSwitchPatch } from '../bedWorkspace'

function writeBeds(beds: import('../../types/beds').Bed[] | null): boolean {
  if (!beds) return false
  useCamStore.getState().pushHistory()
  useCamStore.setState(st => ({ project: { ...st.project, beds, updatedAt: new Date().toISOString() } }))
  return true
}

function writeLinks(setupId: string, links: PartLink[]): void {
  useCamStore.getState().pushHistory()
  // C-22: the auto stock wraps only linked model parts, so it re-sizes with the list
  useCamStore.setState(st => ({ project: projectWithLinkedStocks({ ...st.project, updatedAt: new Date().toISOString(),
    setups: st.project.setups.map(x => x.id === setupId ? { ...x, partLinks: links } : x) }) }))
}

function setupById(setupId: string): Setup | undefined {
  return useCamStore.getState().project.setups.find(x => x.id === setupId)
}

/** Add an empty bed (the project's machine unless one is given). Returns its id. */
export function addBed(init: { name?: string; machine?: MachineConfig } = {}): string {
  const beds = withBedAdded(useCamStore.getState().project, init)
  writeBeds(beds)
  return beds[beds.length - 1].id
}

/** Delete this workspace, never merge its contents into a different machine's bed. */
export function removeBed(bedId: string): boolean {
  const s = useCamStore.getState()
  if (s.project.activeBedId) {
    const beds = s.project.beds ?? []
    if (beds.length < 2 || !beds.some(b => b.id === bedId)) return false
    s.pushHistory()
    const other = beds.find(b => b.id !== bedId)!
    const next = activeBedOf(s.project).id === bedId ? projectOnBed(s.project, other.id)! : s.project
    useCamStore.setState(st => bedSwitchPatch(st, { ...next, beds: next.beds!.filter(b => b.id !== bedId) }))
    return true
  }
  return writeBeds(withBedRemoved(useCamStore.getState().project, bedId))
}

/** Copy a bed's independent workspace, leaving its model source documents shared. */
export async function duplicateBed(bedId: string): Promise<string | null> {
  const s = useCamStore.getState()
  const source = bedsOf(s.project).find(b => b.id === bedId)
  if (!source) return null
  const original = activeBedOf(s.project).id === bedId ? bedWorkspace(s.project) : source.workspace
  if (!original) return null
  const workspace = copyBedWorkspace(original)
  for (let i = 0; i < original.geometry.length; i++) {
    const from = original.geometry[i], to = workspace.geometry[i]
    if (from.format === 'stl') { const bytes = await loadCachedSTL(from.id); if (bytes) await cacheSTL(to.id, bytes) }
    if (from.format === 'step') { const bytes = await loadCachedStep(from.id); if (bytes) await cacheStep(to.id, bytes) }
  }
  if (useCamStore.getState().project !== s.project) return null
  const beds = withBedAdded(s.project, { machine: structuredClone(source.machine ?? s.project.machine) })
  const last = beds[beds.length - 1]
  beds[beds.length - 1] = { ...last, workspace, setupIds: workspace.setups.map(x => x.id),
    tableItemIds: (workspace.workholding?.instances ?? []).filter(x => x.role !== 'hold-down'
      && workspace.workholding?.definitions.find(d => d.id === x.definitionId)?.kind !== 'clamp').map(x => x.id) }
  writeBeds(beds)
  return last.id
}

export function renameBed(bedId: string, name: string): boolean {
  return writeBeds(withBedPatched(useCamStore.getState().project, bedId, { name }))
}

/** The eye on a bed row. */
export function setBedHidden(bedId: string, hidden: boolean): boolean {
  return writeBeds(withBedPatched(useCamStore.getState().project, bedId, { hidden }))
}

/** Give a bed its own machine, or null to run it on the project's machine. */
export function setBedMachine(bedId: string, machine: MachineConfig | null): boolean {
  return writeBeds(withBedPatched(useCamStore.getState().project, bedId, { machine }))
}

/** Move a setup to a bed, at `index` in that bed's run order (the end when absent). */
export function moveSetupToBed(setupId: string, bedId: string, index?: number): boolean {
  const s = useCamStore.getState()
  if (s.project.activeBedId && s.project.activeBedId !== bedId) {
    const project = projectWithSetupOnBed(s.project, setupId, bedId)
    if (!project) return false
    s.pushHistory()
    useCamStore.setState(st => ({ project, viewportRefreshTrigger: st.viewportRefreshTrigger + 1 }))
    return true
  }
  return writeBeds(withSetupOnBed(useCamStore.getState().project, setupId, bedId, index))
}

/** Move a piece of table gear to another bed. */
export function moveTableItemToBed(instanceId: string, bedId: string): boolean {
  const s = useCamStore.getState()
  if (s.project.activeBedId && s.project.activeBedId !== bedId) {
    const project = projectWithTableItemOnBed(s.project, instanceId, bedId)
    if (!project) return false
    s.pushHistory()
    useCamStore.setState(st => ({ project, viewportRefreshTrigger: st.viewportRefreshTrigger + 1 }))
    return true
  }
  return writeBeds(withTableItemOnBed(useCamStore.getState().project, instanceId, bedId))
}

/** Link a part into a setup ("Add to setup"). Returns the new link's id. */
export function linkPartToSetup(setupId: string, part: { partId: string; partKind: PartLink['partKind'] },
  options: { pattern?: PartLinkPattern } = {}): string | null {
  const s = useCamStore.getState()
  const setup = setupById(setupId)
  if (!setup) return null
  const done = beginCardCreation()
  const linkedAll = withPartLinked(s.project, setup, part, options)
  // E2E audit (11-04): a setup that held its stock's parts writes them out as links the first time
  // a part is linked; a part made in Design is then in that stock too, as its body row, so the
  // setup linked it twice (as the row and as the part). Its own rows are the part, never links.
  const own = part.partKind === 'geometry' ? new Set<string>()
    : new Set(s.project.geometry.filter(g => resolveOwningModelItemId(g) === part.partId || g.partItemId === part.partId).map(g => g.id))
  const links = linkedAll.filter(l => !(l.partKind === 'geometry' && own.has(l.partId)))
  writeLinks(setupId, links)
  // Spec S1 (one setup = one stock, ADR 0026): the linked part cuts in this setup's stock. A part
  // modelled before the setup existed sat in no stock (the catch-all), so its operations were
  // refused as "belongs to stock 'stock-derived-migrated'". A part already in another stock stays.
  const join = rowsJoiningSetupStock(useCamStore.getState().project, setup, part)
  if (join) for (const rowId of join.rowIds) useCamStore.getState().setStockMembership(rowId, join.stockId)
  done()
  return links[links.length - 1].id
}

/** The part's stock rows (its bodies, else its flat profile row; an imported row is itself) that
 *  sit in no stock of their own - none, a stock that is gone, or the unlocked catch-all auto
 *  stock - and so join the setup's stock when the part is linked to it. Null when the setup has
 *  no stock of its own (none, or the catch-all). A row locked to a stock, or locked to no stock (the deliberate None), is left. */
export function rowsJoiningSetupStock(project: Pick<Project, 'geometry' | 'stocks'>, setup: Setup,
  part: { partId: string; partKind: PartLink['partKind'] }): { stockId: string; rowIds: string[] } | null {
  const stocks = project.stocks ?? []
  const stockId = setup.wcs.stockId ?? wcsBoundStockId(setup.wcs) ?? null
  // The catch-all is where unplaced rows already cut; locking them into it would only pin them.
  if (stockId === null || stockId === DERIVED_STOCK_ID || !stocks.some(st => st.id === stockId)) return null
  const bodies = part.partKind === 'geometry'
    ? project.geometry.filter(g => g.id === part.partId)
    : project.geometry.filter(g => resolveOwningModelItemId(g) === part.partId)
  const rows = bodies.length > 0 ? bodies : [profileRowOfPart(project, part.partId)].filter(g => g !== undefined)
  const unplaced = (g: ImportedGeometry) => g.stockIdLocked !== true &&
    (g.stockId === undefined || g.stockId === DERIVED_STOCK_ID || !stocks.some(st => st.id === g.stockId))
  return { stockId, rowIds: rows.filter(g => g.stockId !== stockId && unplaced(g)).map(g => g.id) }
}

/** Take a part link out of a setup; the part stays in the project. */
export function unlinkPart(setupId: string, linkId: string): void {
  const setup = setupById(setupId)
  if (setup) writeLinks(setupId, withPartUnlinked(useCamStore.getState().project, setup, linkId))
}

/** Change a link's pose, turn, eye or grid (pattern null removes the grid). */
export function updatePartLink(setupId: string, linkId: string, patch: PartLinkPatch): void {
  const setup = setupById(setupId)
  if (setup) writeLinks(setupId, withPartLinkPatched(useCamStore.getState().project, setup, linkId, patch))
}

/** Turn a linked part over about X or Y in this setup ('none' = as designed). */
export function turnPartLink(setupId: string, linkId: string, turn: PartTurn): void {
  updatePartLink(setupId, linkId, { turn })
}

/** Step a link's turn: as designed, over about X, over about Y. */
export function cyclePartLinkTurn(setupId: string, linkId: string): void {
  const setup = setupById(setupId)
  const link = setup ? partLinksOf(useCamStore.getState().project, setup).find(l => l.id === linkId) : undefined
  if (link) turnPartLink(setupId, linkId, nextTurn(link.turn))
}

/** The eye on a link row. */
export function setPartLinkHidden(setupId: string, linkId: string, hidden: boolean): void {
  updatePartLink(setupId, linkId, { hidden })
}

/** The eye on any tree row. A bed or a part link carries its own flag; every other object is
 *  hidden by its key in project.hiddenObjects (read back with isObjectHidden). */
export const setObjectHidden: SetObjectHidden = (ref, hidden) => {
  if (ref.kind === 'bed') { setBedHidden(ref.bedId, hidden); return }
  if (ref.kind === 'part-link') { setPartLinkHidden(ref.setupId, ref.linkId, hidden); return }
  const key = objectKey(ref)
  const current = useCamStore.getState().project.hiddenObjects ?? []
  if (current.includes(key) === hidden) return
  const next = hidden ? [...current, key] : current.filter(k => k !== key)
  useCamStore.getState().pushHistory()
  useCamStore.setState(st => ({ project: { ...st.project, updatedAt: new Date().toISOString(),
    hiddenObjects: next.length > 0 ? next : undefined } }))
}

/** M3 (B10): show or hide several tree objects as ONE undo step (Show only this). Each object
 *  keeps the flag setObjectHidden uses for it. Returns false when nothing changes. */
export function setObjectsHidden(changes: readonly HideChange[]): boolean {
  const next = withObjectsHidden(useCamStore.getState().project, changes)
  if (next === null) return false
  useCamStore.getState().pushHistory()
  useCamStore.setState(st => ({ project: { ...st.project, ...next, updatedAt: new Date().toISOString() } }))
  return true
}

/** M3 B1: the model a geometry row belongs to (a model's body, or a legacy model row), if any; the
 *  Parts list reads it to draw the empty models and to delete a model with its bodies. */
export function owningModelItemId(geo: ImportedGeometry): string | null | undefined {
  return resolveOwningModelItemId(geo)
}

/** M3 B1: a new 2D layer's starting colour (the classic tree's). */
export const NEW_LAYER_COLOUR = '#4ac3ff'

/** M3-B6: what a part's right-click menu can offer beyond the tree's row facts: Edit as model (a
 *  plain imported STEP or STL), Boolean with model body (an STL while a model body exists to cut it
 *  with) and Edit boolean (a boolean result), by the shipped Setup tree's own predicates. */
export function partMenuFacts(geometry: readonly ImportedGeometry[], geo: ImportedGeometry): {
  readonly canEditAsModel: boolean
  readonly canBooleanWithModel: boolean
  readonly canEditBoolean: boolean
} {
  return {
    canEditAsModel: isWrappableGeometryRow(geo),
    canBooleanWithModel: isMeshBooleanSourceRow(geo) && hasModelBooleanBody(geometry),
    canEditBoolean: isBooleanResultRow(geo),
  }
}
