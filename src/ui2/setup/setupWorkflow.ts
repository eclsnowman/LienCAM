// W1 (workflow plan, decisions 1 and 2): parts first or setup first, and a setup is never empty.
// The first import makes Setup A around the part (auto stock, origin on the stock's top), later
// imports land in the active setup, "New setup from these" makes a setup around picked parts and
// "Add part" puts a part into a setup. Each takes explicit ids, so a script or an MCP drives the
// same steps a click does; selection is only the default. Each is one undo step.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { addAutoStockRow, addFixedStockRow, getViewport, linkPartToSetup, moveSetupToBed, resolveOwningModelItemId, unlinkPart, updatePartLink } from '../../store/slices/setup'
import { derivedStockMembers, stockWorldBounds } from '../../store/stockAssignment'
import { geometryWorldBounds } from '../../store/dispatchGeo'
import { defaultFixtureForStock, defaultStock } from '../../components/modals/useSetupForm'
import { wcsBoundStockId } from '../../lib/post/workOffsets'
import { bedOfSetup, machineOfBed, partLinksOf } from '../../lib/project/beds'
import { partsOf, profileRowOfPart } from '../../lib/project/parts'
import { textFor } from '../../i18n'
import { setupLetter } from './bedTree'
import type { ImportedGeometry, Project, Setup, Vec3, WCS } from '../../types'
import { machineTravel } from '../../types'
import type { PartLink } from '../../types/beds'
import { importStockChoices, importStockOf, NEW_STOCK } from './importWhere'
import { freshStockName, nextSetupPlace } from './stockNames'
import { beginCardCreation } from '../../store/cardCreation'
import { activeBedOf } from '../../lib/project/bedMachines'

export const W1_AREA = 'ui2-setup.w1'

/** A part as a setup links it. */
export interface PartRef {
  readonly partId: string
  readonly partKind: PartLink['partKind']
}

const state = () => useCamStore.getState()

/** Run `steps` as one undo step: the history entries they push fold into the first. */
export function asOneUndoStep<T>(steps: () => T): T {
  const done = beginCardCreation()
  const before = new Set(state().projectHistory)
  try {
    return steps()
  } finally {
    const s = state()
    const pushed = s.projectHistory.filter(h => !before.has(h)).length
    if (pushed > 1) {
      const drop = pushed - 1
      useCamStore.setState(st => ({
        projectHistory: st.projectHistory.slice(0, -drop),
        sketchHistory: st.sketchHistory.slice(0, -drop),
        toolSlicesHistory: st.toolSlicesHistory.slice(0, -drop),
      }))
    }
    done()
  }
}

/** The project's parts as setup links name them (model items, imported files). */
export function partRefsOf(project: Pick<Project, 'geometry' | 'modelItems' | 'workholding'>): PartRef[] {
  return partsOf(project).filter(p => p.source !== 'sketch-layer').map(p => ({ partId: p.id, partKind: p.linkKind }))
}

/** A new setup's name: Setup A, B, C ... by its place, skipping a name already used. */
export function nextSetupName(project: Pick<Project, 'setups'>): string {
  const w = textFor(W1_AREA)
  const used = new Set(project.setups.map(s => s.name))
  for (let i = project.setups.length; ; i++) {
    const name = w('setupNamed', { letter: setupLetter(i) })
    if (!used.has(name)) return name
  }
}

/** Front-left corner of the top face (the Setup card's default corner). */
const CORNER = { cornerRow: 2, cornerCol: 0, cornerFace: 'top' as const }

function topFrontLeft(project: Project, stockId: string): Vec3 {
  const stock = (project.stocks ?? []).find(s => s.id === stockId)
  if (!stock) return { x: 0, y: 0, z: 0 }
  const box = stockWorldBounds(stock)
  return { x: box.min.x, y: box.min.y, z: box.max.z }
}

/** Put fresh geometry parts into a derived (auto) stock so it grows around them. A part already
 *  pinned to a stock keeps it unless `move` is set. */
function joinStock(stockId: string, parts: readonly PartRef[], move: boolean): void {
  for (const p of parts) {
    // Review C-21: a flat part made in Design is its 2D row to a stock (a 3D part's body is not
    // joined here, as before)
    const rowId = p.partKind === 'geometry' ? p.partId : profileRowOfPart(state().project, p.partId)?.id
    if (rowId === undefined) continue
    const geo = state().project.geometry.find(g => g.id === rowId)
    if (!geo || (geo.stockId === stockId && geo.stockIdLocked === true)) continue
    if (geo.stockIdLocked === true && !move) continue
    state().setStockMembership(geo.id, stockId)
  }
}

/** The derived (auto) stock a setup's work origin is bound to, if any. */
function autoStockOf(project: Project, setup: Setup): string | null {
  const id = wcsBoundStockId(setup.wcs)
  const stock = id === undefined ? undefined : (project.stocks ?? []).find(s => s.id === id)
  return stock?.mode === 'derived' ? stock.id : null
}

/** An auto stock no setup cuts yet and that holds nothing but `parts` (a new project's own Auto
 *  stock): the new setup takes it rather than leaving it beside a second one. */
function freeAutoStock(project: Project, parts: readonly PartRef[]): string | null {
  const ids = new Set(parts.flatMap(p => [p.partId, ...(p.partKind === 'model-item' ? [profileRowOfPart(project, p.partId)?.id ?? ''] : [])]))
  const stocks = project.stocks ?? []
  const free = stocks.find(st => st.mode === 'derived'
    && !project.setups.some(x => wcsBoundStockId(x.wcs) === st.id)
    && derivedStockMembers(st, project.geometry, stocks).every(g => ids.has(g.id)))
  return free?.id ?? null
}

/** Make a setup around `parts`: a new auto stock wraps them, the work origin sits on the stock's
 *  top (front-left corner) and the setup links each part. It goes on `bedId` (default: the active
 *  setup's bed) and becomes the active setup. Parts pinned to another auto stock move into the new
 *  one and leave the setups that cut that stock. Returns the new setup's id, or null with no parts. */
export function newSetupAroundParts(parts: readonly PartRef[], options: { bedId?: string; name?: string } = {}): string | null {
  if (parts.length === 0) return null
  return asOneUndoStep(() => {
    const words = textFor('ui2-setup.wo3294')
    const stockId = freeAutoStock(state().project, parts) ?? addAutoStockRow(freshStockName(n => words('autoStockName', { n }), nextSetupPlace()))
    return setupOnStock(stockId, parts, options)
  })
}

/** Owner 11-05: "you can always create a stock". A setup on a new stock with no part in it yet: a
 *  fixed block (the default size, front-left corner at the bed's origin) or an auto stock that
 *  starts blank and takes its size from the first part put in it. Path B: stock (or a vise) first,
 *  parts after. Returns the new setup's id. */
export function newSetupWithStock(kind: 'fixed' | 'auto', options: { bedId?: string; name?: string } = {}): string | null {
  return asOneUndoStep(() => {
    const words = textFor('ui2-setup.wo3294')
    const m3 = textFor('ui2-setup.m3b8')
    const stockId = kind === 'fixed'
      ? addFixedStockRow(freshStockName(n => m3('stockNewFixed', { n }), nextSetupPlace()))
      : addAutoStockRow(freshStockName(n => words('autoStockName', { n }), nextSetupPlace()))
    if (kind === 'fixed') placeNewFixedStock(stockId)
    return setupOnStock(stockId, [], options)
  })
}

/** A new fixed block lands 10 mm right of the stocks already on the bed (never on top of one), its
 *  front-left corner level with theirs. */
export function placeNewFixedStock(stockId: string): void {
  const project = state().project
  const boxes = (project.stocks ?? []).filter(st => st.id !== stockId).map(st => stockWorldBounds(st))
    .filter(b => Number.isFinite(b.min.x) && Number.isFinite(b.max.x) && b.max.x > b.min.x)
  if (boxes.length === 0) return
  const fixed = (project.sceneStock.fixedStocks ?? []).find(f => f.id === stockId)
  if (!fixed) return
  const x = Math.max(...boxes.map(b => b.max.x)) + IMPORT_GAP_MM
  const y = Math.min(...boxes.map(b => b.min.y))
  state().updateFixedStock(stockId, { position: { ...fixed.position, x, y } }, { rideFixture: false })
  // the view draws the block where it now is before anything reads its corner
  ;(getViewport() as { rebuildStock?: (scene: Project['sceneStock']) => void } | null)?.rebuildStock?.(state().project.sceneStock)
  frameView()
}

/** New setup > Stock > Part: an auto stock around `part` alone (the part leaves the stock it
 *  was in). Returns the stock's id. */
export function autoStockAroundPart(part: PartRef): string {
  return asOneUndoStep(() => {
    const words = textFor('ui2-setup.wo3294')
    const stockId = addAutoStockRow(freshStockName(n => words('autoStockName', { n }), nextSetupPlace()))
    joinStock(stockId, [part], true)
    return stockId
  })
}

/** The setup newSetupAroundParts and newSetupWithStock make: on `stockId`, its work origin on the
 *  stock's top front-left corner, linking `parts` (joined to the stock). */
function setupOnStock(stockId: string, parts: readonly PartRef[], options: { bedId?: string; name?: string }): string | null {
  const before = state().project
  const bedId = options.bedId ?? activeBedOf(before).id
  joinStock(stockId, parts, true)
  // the parts leave setups whose stock no longer holds them (a part never sits outside its setup's stock)
  for (const setup of state().project.setups) {
    const now = state().project
    const bound = wcsBoundStockId(setup.wcs)
    const stock = bound === undefined ? undefined : (now.stocks ?? []).find(st => st.id === bound)
    if (stock?.mode !== 'derived' || setup.partLinks === undefined) continue
    const held = new Set(derivedStockMembers(stock, now.geometry, now.stocks).map(g => g.id))
    for (const link of setup.partLinks) {
      if (link.partKind === 'geometry' && !held.has(link.partId) && parts.some(p => p.partId === link.partId)) unlinkPart(setup.id, link.id)
    }
  }
  const project = state().project
  const fixtureOffset = defaultFixtureForStock(project, stockId)
  // the same work origin the Setup card saves for a stock corner (the setup owns its offset)
  const wcs: WCS & { fixtureOffsetOwner: 'setup' } = {
    id: crypto.randomUUID(),
    label: `G${fixtureOffset}`,
    fixtureOffset,
    fixtureOffsetOwner: 'setup',
    origin: topFrontLeft(project, stockId),
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    stockId, ...CORNER,
    originBinding: { kind: 'stock_corner', stockId, ...CORNER },
  }
  const setup: Setup = {
    id: crypto.randomUUID(),
    name: options.name ?? nextSetupName(project),
    wcs,
    stock: defaultStock(),
    fixtureStack: [],
    supportPlane: { mode: 'machine_table', offset: 0 },
    operations: [],
    notes: '',
    partLinks: [],
  }
  state().addSetup(setup)
  if (!state().project.setups.some(s => s.id === setup.id)) return null
  for (const p of parts) linkPartToSetup(setup.id, p)
  if (bedId !== undefined && (state().project.beds ?? []).length > 0) moveSetupToBed(setup.id, bedId)
  state().setActiveSetup(setup.id)
  return setup.id
}

/** Put `parts` into a setup ("Add part"). Parts it already links are skipped. A fresh part joins
 *  the setup's auto stock, which grows to fit, and lands beside the setup's parts, not on top of
 *  them (placeBesideSetupParts). Returns the ids of the new links. */
export function addPartsToSetup(setupId: string, parts: readonly PartRef[]): string[] {
  return addAndPlace(setupId, parts, false).ids
}

/** Link `parts` into the setup and place them. `newToProject`: they just came into the project (an
 *  import), so each is placed even when the setup already counts it: a setup without its own part
 *  list holds every part of its stock, the import's included, from the moment it joins it. */
function addAndPlace(setupId: string, parts: readonly PartRef[], newToProject: boolean): { ids: string[]; placement: Placement } {
  const setup = state().project.setups.find(s => s.id === setupId)
  if (!setup) return { ids: [], placement: NO_PLACEMENT }
  const linked = new Set(partLinksOf(state().project, setup).map(l => l.partId))
  const fresh = parts.filter(p => !linked.has(p.partId))
  const placed = newToProject ? parts : fresh
  if (placed.length === 0) return { ids: [], placement: NO_PLACEMENT }
  return asOneUndoStep(() => {
    // a fresh import goes into the stock the setup cuts, whatever the import routed it to first
    const stockId = newToProject ? importStockOf(state().project, setup) : autoStockOf(state().project, setup)
    if (stockId !== null && fresh.length > 0) joinStock(stockId, fresh, newToProject)
    const ids: string[] = []
    for (const p of fresh) { const id = linkPartToSetup(setupId, p); if (id !== null) ids.push(id) }
    return { ids, placement: placeBesideSetupParts(setupId, placed) }
  })
}

/** Where an import lands: the active setup; with setups but none active, the first one on the
 *  first bed (made active); with none, null (the import makes Setup A). */
export function importTargetSetup(project: Project): string | null {
  if (project.activeSetupId !== null && project.setups.some(s => s.id === project.activeSetupId)) return project.activeSetupId
  const bed = activeBedOf(project)
  for (const id of bed.setupIds) if (project.setups.some(s => s.id === id)) return id
  return project.setups[0]?.id ?? null
}

/** Put parts that just came into the project on the bed: into the active setup, or, with no
 *  setup yet, into a new Setup A made around them. Returns the setup they went into. */
export function placeImportedParts(parts: readonly PartRef[]): string | null {
  if (parts.length === 0) return null
  const target = importTargetSetup(state().project)
  let placement = NO_PLACEMENT
  let setupId: string | null = target
  if (target === null) {
    setupId = newSetupAroundParts(parts)
    // a file of several parts: the first stays where it is, the rest line up beside it
    if (setupId !== null && parts.length > 1) placement = asOneUndoStep(() => placeBesideSetupParts(setupId as string, parts))
  } else {
    if (state().project.activeSetupId !== target) state().setActiveSetup(target)
    renameRepeats(parts)
    placement = addAndPlace(target, parts, true).placement
  }
  // rule 11: a part with no room left is still placed, past the edge, and the console says so
  reportOutside(placement)
  frameView()
  return setupId
}

/** A new stock made for an import lands 10 mm right of the other stocks, its front level with
 *  theirs, never on top of one: its parts slide together. */
function clearOfOtherStocks(setupId: string, parts: readonly PartRef[]): void {
  const project = state().project
  const setup = project.setups.find(s => s.id === setupId)
  const own = setup ? wcsBoundStockId(setup.wcs) : undefined
  const mine = (project.stocks ?? []).find(st => st.id === own)
  const others = (project.stocks ?? []).filter(st => st.id !== own && project.setups.some(s => wcsBoundStockId(s.wcs) === st.id))
    .map(st => stockWorldBounds(st)).filter(b => Number.isFinite(b.min.x) && Number.isFinite(b.max.x) && b.max.x > b.min.x)
  if (!mine || others.length === 0) return
  const box = stockWorldBounds(mine)
  if (!Number.isFinite(box.min.x)) return
  const dx = Math.max(...others.map(b => b.max.x)) + IMPORT_GAP_MM - box.min.x
  const dy = Math.min(...others.map(b => b.min.y)) - box.min.y
  if (dx <= 0) return
  for (const p of parts) slidePart(setupId, p, dx, dy)
}

/** Owner 11-05 (item 4): move a part `fromSetupId` links into another setup's stock (`where`, a setup
 *  id from importStockChoices) or into a new auto stock with its own new setup (NEW_STOCK, placed
 *  10 mm clear of the other stocks). One undo step. Returns the setup it is now in. */
export function movePartToStock(fromSetupId: string, part: PartRef, where: string): string | null {
  if (where === fromSetupId) return fromSetupId
  return asOneUndoStep(() => {
    const from = state().project.setups.find(s => s.id === fromSetupId)
    const link = from ? partLinksOf(state().project, from).find(l => l.partId === part.partId && l.partKind === part.partKind) : undefined
    const bedId = bedOfSetup(state().project, fromSetupId)?.id
    if (link && Array.isArray(from?.partLinks)) unlinkPart(fromSetupId, link.id)
    let to: string | null
    if (where === NEW_STOCK) {
      to = newSetupAroundParts([part], bedId === undefined ? {} : { bedId })
      if (to !== null) clearOfOtherStocks(to, [part])
    } else {
      to = where
      reportOutside(addAndPlace(where, [part], true).placement)
      state().setActiveSetup(where)
    }
    frameView()
    return to
  })
}

/** Frame the view on the bed's setup again, so a part placed beside the others is in sight. */
function frameView(): void {
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return
  // two frames: the bed scene takes the new part's pose on the next one
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const vp = Reflect.get(window, '__cncViewport') as { frameBedScene?: (settleMs?: number) => void } | undefined
    vp?.frameBedScene?.()
  }))
}

/** Review A-14: the gap between an import and the parts already in the setup (mm). */
export const IMPORT_GAP_MM = 10

/** The rows a part takes room with on the bed: a geometry part's own row; a Design part's bodies,
 *  else its flat profile row. */
function roomRowsOf(project: Project, p: PartRef): ImportedGeometry[] {
  if (p.partKind === 'geometry') return project.geometry.filter(g => g.id === p.partId)
  const bodies = project.geometry.filter(g => g.configurationId === undefined && resolveOwningModelItemId(g) === p.partId)
  if (bodies.length > 0) return bodies
  const flat = profileRowOfPart(project, p.partId)
  return flat ? [flat] : []
}

function boxOfRows(project: Project, rows: readonly ImportedGeometry[]): { min: Vec3; max: Vec3 } | null {
  const boxes = rows.map(g => geometryWorldBounds(g, project.modelItemPlacements ?? [])).filter((b): b is NonNullable<typeof b> => b !== null)
  if (boxes.length === 0) return null
  const lo = (k: keyof Vec3) => Math.min(...boxes.map(b => b.min[k]))
  const hi = (k: keyof Vec3) => Math.max(...boxes.map(b => b.max[k]))
  return { min: { x: lo('x'), y: lo('y'), z: lo('z') }, max: { x: hi('x'), y: hi('y'), z: hi('z') } }
}

/** How far a setup draws a part from its own rows: a setup that keeps its own part list draws a
 *  part file at its link's pose (and a Design part at its placement moved by the link's pose); a
 *  setup without one draws the rows where they are. */
function drawnShift(project: Project, setup: Setup, p: PartRef): Vec3 {
  const none = { x: 0, y: 0, z: 0 }
  if (!Array.isArray(setup.partLinks)) return none
  const link = setup.partLinks.find(l => l.partId === p.partId && l.partKind === p.partKind)
  if (!link) return none
  if (p.partKind !== 'geometry') return { ...link.pose.position }
  const row = project.geometry.find(g => g.id === p.partId)
  return row ? { x: link.pose.position.x - row.position.x, y: link.pose.position.y - row.position.y, z: link.pose.position.z - row.position.z } : none
}

/** The box a part takes on the bed as `setup` draws it. */
function drawnBox(project: Project, setup: Setup, p: PartRef): { min: Vec3; max: Vec3 } | null {
  const box = boxOfRows(project, roomRowsOf(project, p))
  if (box === null) return null
  const d = drawnShift(project, setup, p)
  return { min: { x: box.min.x + d.x, y: box.min.y + d.y, z: box.min.z + d.z }, max: { x: box.max.x + d.x, y: box.max.y + d.y, z: box.max.z + d.z } }
}

/** Slide a part by `dx`, `dy` on the bed: a Design part's bodies through its placement, any other
 *  row by its own transform; a link the setup draws it at moves with it, so it is drawn where its
 *  rows (what the auto stock wraps and the toolpaths cut) now are. */
function slidePart(setupId: string, p: PartRef, dx: number, dy: number): void {
  const project = state().project
  const rows = roomRowsOf(project, p)
  if (p.partKind === 'model-item' && rows.some(g => resolveOwningModelItemId(g) === p.partId)) {
    const record = (project.modelItemPlacements ?? []).find(r => r.modelItemId === p.partId)
    const at = record?.position ?? { x: 0, y: 0, z: 0 }
    state().updateModelItemPlacement(p.partId, record?.bodyId, { ...at, x: at.x + dx, y: at.y + dy }, record?.rotation ?? { x: 0, y: 0, z: 0 })
  } else {
    for (const g of rows) state().updateGeometryTransform(g.id, { ...g.position, x: g.position.x + dx, y: g.position.y + dy }, g.rotation)
  }
  const setup = state().project.setups.find(s => s.id === setupId)
  const link = p.partKind === 'geometry' && Array.isArray(setup?.partLinks) ? setup.partLinks.find(l => l.partId === p.partId && l.partKind === 'geometry') : undefined
  if (setup && link) {
    const at = link.pose.position
    updatePartLink(setup.id, link.id, { pose: { position: { ...at, x: at.x + dx, y: at.y + dy }, rotation: { ...link.pose.rotation } } })
  }
}

/** The bed's +X and +Y edges (the machine's travel, centred on the bed as the view draws it). */
function bedEdges(project: Project, setup: Setup): { x: number; y: number } {
  const bed = bedOfSetup(project, setup.id)
  const travel = machineTravel(bed ? machineOfBed(project, bed) : project.machine)
  return { x: travel.x / 2, y: travel.y / 2 }
}

/** Review A-14, widened (the owner 11-04, 11-05): a part that comes into a setup (an import, "Add
 *  part", or a new part made for the setup) lands 10 mm to the right of the parts already in it,
 *  never on top of them. When the next one would pass the bed's +X edge, a new row starts 10 mm
 *  past the tallest part of the row so far, back at the row's left edge (a grid, not nesting). A
 *  part with no room left on the bed is still placed, past the edge; the result says so. Rough
 *  placement only: nesting or moving it by hand is the next step. With `onlyIfOverlapping`, a part
 *  moves only when its box overlaps another part's in X and Y (a part the user placed by hand stays
 *  put). A setup that cuts a fixed block lays its parts out inside the block (its +X and +Y edges);
 *  one that cuts an auto stock, on the bed (the stock grows to wrap them). A new row starts only
 *  when it fits; else the row goes on past the edge. Returns which parts went past it. */
export function placeBesideSetupParts(setupId: string, parts: readonly PartRef[], options: { onlyIfOverlapping?: boolean } = {}): Placement {
  const project = state().project
  const setup = project.setups.find(x => x.id === setupId)
  if (!setup) return NO_PLACEMENT
  const fresh = new Set(parts.map(p => p.partId))
  const boxes = partLinksOf(project, setup).filter(l => !fresh.has(l.partId))
    .map(l => drawnBox(project, setup, { partId: l.partId, partKind: l.partKind }))
    .filter((b): b is NonNullable<typeof b> => b !== null)
  const block = fixedBlockOf(project, setup)
  const edge = block === null ? bedEdges(project, setup) : { x: block.box.max.x, y: block.box.max.y }
  let row = boxes.length === 0 ? null : {
    left: Math.min(...boxes.map(b => b.min.x)),
    right: Math.max(...boxes.map(b => b.max.x)),
    top: Math.max(...boxes.map(b => b.max.y)),
  }
  const outside: PartRef[] = []
  for (const p of parts) {
    const now = state().project
    const nowSetup = now.setups.find(x => x.id === setupId) ?? setup
    const box = drawnBox(now, nowSetup, p)
    if (box === null) continue
    if (row === null) { row = { left: box.min.x, right: box.max.x, top: box.max.y }; continue }
    if (options.onlyIfOverlapping === true && !boxes.some(b => b.min.x < box.max.x && box.min.x < b.max.x && b.min.y < box.max.y && box.min.y < b.max.y)) continue
    let dx = row.right + IMPORT_GAP_MM - box.min.x
    let dy = 0
    if (dx <= 0) { row = { ...row, right: box.max.x, top: Math.max(row.top, box.max.y) }; continue }
    // (a row that already starts past the edge, a stock placed off the bed, stays a line)
    const fitsNewRow = row.left + (box.max.x - box.min.x) <= edge.x && row.top + IMPORT_GAP_MM + (box.max.y - box.min.y) <= edge.y
    if (box.max.x + dx > edge.x && fitsNewRow) {
      // a new row: back to the row's left edge, 10 mm past the tallest part so far
      dx = row.left - box.min.x
      dy = row.top + IMPORT_GAP_MM - box.min.y
      row = { left: row.left, right: box.max.x + dx, top: box.max.y + dy }
    } else {
      row = { ...row, right: box.max.x + dx, top: Math.max(row.top, box.max.y + dy) }
    }
    if (box.max.x + dx > edge.x || box.max.y + dy > edge.y) outside.push(p)
    slidePart(setupId, p, dx, dy)
  }
  return { pastEdge: outside.length > 0, outside, stockName: block?.name ?? null }
}

/** Where parts were laid out: the ones past the edge, and the fixed block's name when the edge was
 *  a block's (null: the bed's). */
export interface Placement {
  readonly pastEdge: boolean
  readonly outside: readonly PartRef[]
  readonly stockName: string | null
}
const NO_PLACEMENT: Placement = { pastEdge: false, outside: [], stockName: null }

/** The fixed block a setup cuts, with its box on the bed, or null for an auto stock (or none). */
function fixedBlockOf(project: Project, setup: Setup): { name: string; box: { min: Vec3; max: Vec3 } } | null {
  const id = importStockOf(project, setup)
  const stock = id === null ? undefined : (project.stocks ?? []).find(s => s.id === id)
  if (!stock || stock.mode !== 'explicit') return null
  const box = stockWorldBounds(stock)
  return Number.isFinite(box.min.x) && Number.isFinite(box.max.x) ? { name: stock.name, box } : null
}

/** Rule 11: ONE console line for parts placed past the edge: the block's name and the parts, or
 *  the bed's. */
function reportOutside(placement: Placement): void {
  if (!placement.pastEdge) return
  const project = state().project
  const names = placement.outside.map(p => partsOf(project).find(x => x.id === p.partId)?.name ?? '').filter(n => n !== '').join(', ')
  const words = textFor(W1_AREA)
  const message = placement.stockName === null ? words('importPastBedEdge') : words('importPastStockEdge', { stock: placement.stockName, parts: names })
  state().addConsoleEvent({ source: 'import', severity: 'warning', message })
}

/** Review A-14: an import that has a name the project already has gets " (2)", " (3)" ... */
function renameRepeats(parts: readonly PartRef[]): void {
  const fresh = new Set(parts.map(p => p.partId))
  const names = new Set(state().project.geometry.filter(g => !fresh.has(g.id)).map(g => g.name))
  for (const p of parts) {
    if (p.partKind !== 'geometry') continue
    const g = state().project.geometry.find(x => x.id === p.partId)
    if (!g) continue
    if (names.has(g.name)) {
      let n = 2
      while (names.has(`${g.name} (${n})`)) n++
      state().updateGeometryName(g.id, `${g.name} (${n})`)
    }
    names.add(state().project.geometry.find(x => x.id === p.partId)?.name ?? g.name)
  }
}

/** Run an import and put the parts it adds on the bed (see placeImportedParts). The import's
 *  "which stock?" question is answered by where the part lands: the target setup's stock, or
 *  Auto when the import is about to make Setup A around it. */
export async function importIntoSetup(run: () => Promise<void>): Promise<string | null> {
  const done = beginCardCreation()
  const known = new Set(partRefsOf(state().project).map(p => p.partId))
  const answer = () => {
    const asked = state().importStockChoice
    if (asked === null) return
    const project = state().project
    const target = importTargetSetup(project)
    const setup = target === null ? undefined : project.setups.find(x => x.id === target)
    const stockId = setup === undefined ? undefined : wcsBoundStockId(setup.wcs)
    state().resolveImportStockChoice(stockId !== undefined && asked.stocks.some(o => o.id === stockId) ? { kind: 'stock', stockId } : { kind: 'auto' })
  }
  // the question is put before its promise is made: answer it a microtask later (before any paint)
  const stop = useCamStore.subscribe(() => { if (state().importStockChoice !== null) queueMicrotask(answer) })
  const top = () => state().projectHistory[state().projectHistory.length - 1]
  const before = top()
  try {
    await run()
  } finally {
    stop()
  }
  const fresh = partRefsOf(state().project).filter(p => !known.has(p.partId))
  const hadSetup = importStockChoices(state().project, importTargetSetup(state().project)).length > 0
  const placed = placeImportedParts(fresh)
  // Owner 11-05 (item 4): the import goes into the active setup's stock; its card, shown now, offers
  // the other stocks and New stock in place (never a blocking question)
  const shown = fresh.find(p => p.partKind === 'geometry')
  if (hadSetup && shown) {
    state().setSelectedGeometry(shown.partId)
    if (typeof window !== 'undefined') getViewport()?.setSelectedPart?.(shown.partId)
  }
  oneUndoStep(before)
  done()
  return placed
}

/** Review A-32: an import and the setup and stock made around it are one undo step. The history
 *  entries pushed after the import's own first one are dropped (newest first, each only while it is
 *  still on top), so one Undo goes back to before the import. */
function oneUndoStep(before: unknown): void {
  for (;;) {
    const history = state().projectHistory
    const first = before === undefined ? 0 : history.lastIndexOf(before as (typeof history)[number]) + 1
    if (first <= 0 && before !== undefined) return
    if (history.length - first <= 1) return
    const last = history[history.length - 1]
    state().discardPendingHistory(last)
    if (state().projectHistory[state().projectHistory.length - 1] === last) return
  }
}

// ---------------------------------------------------------------- picked parts (Ctrl/Shift-click)

let picks: readonly string[] = []
const listeners = new Set<() => void>()
const changed = () => { for (const l of [...listeners]) l() }

/** The parts picked in the Parts list. Ctrl- or Shift-click adds or drops one; a plain click picks
 *  just that one. A pick list that no longer holds the selected part reads as that part alone. */
export const partPicks = {
  get(): readonly string[] {
    const selected = state().viewer.selectedGeometryId
    if (selected !== null && picks.includes(selected)) return picks
    return selected === null ? [] : [selected]
  },
  /** A click on a part row: `add` toggles it in the picks. Returns what is picked now. */
  click(partId: string, add: boolean): readonly string[] {
    const now = partPicks.get()
    picks = !add ? [partId] : now.includes(partId) ? now.filter(id => id !== partId) : [...now, partId]
    changed()
    return picks
  },
  clear(): void { if (picks.length > 0) { picks = []; changed() } },
  subscribe(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } },
}

let snapshot: readonly string[] = []
function pickSnapshot(): readonly string[] {
  const next = partPicks.get()
  if (next.length !== snapshot.length || next.some((id, i) => id !== snapshot[i])) snapshot = next
  return snapshot
}

export function usePartPicks(): readonly string[] {
  return useSyncExternalStore(
    l => { const a = partPicks.subscribe(l); const b = useCamStore.subscribe(l); return () => { a(); b() } },
    pickSnapshot,
  )
}

/** The parts "New setup from these" acts on for a right-clicked part: the picks when they hold it,
 *  else that part alone. */
export function partsForNewSetup(target: PartRef): PartRef[] {
  const picked = partPicks.get()
  if (!picked.includes(target.partId) || picked.length < 2) return [target]
  const refs = partRefsOf(state().project)
  return picked.map(id => refs.find(r => r.partId === id) ?? { partId: id, partKind: 'geometry' as const })
}
