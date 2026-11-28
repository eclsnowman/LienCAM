// W3 (workflow plan decision 3): a setup's one stock, read and edited from the setup card only.
// project.stocks and sceneStock stay the storage and a setup keeps naming its stock by id
// (wcs.stockId / originBinding.stockId); this file is the card's reading of them and the few writes
// the card makes, each through the store action the old stock rows used.
import { useCamStore } from '../../store'
import type { AutoStockItem, AutoStockSides, FixedStockItem, ImportedGeometry, Project, Setup } from '../../types'
import { addAutoStockRow, addFixedStockRow, getViewport, removeAutoStockRow, removeFixedStockRow, resolveOwningModelItemId } from '../../store/slices/setup'
import { profileRowOfPart } from '../../lib/project/parts'
import { partLinksOf } from '../../lib/project/beds'
import { wcsBoundStockId } from '../../lib/post/workOffsets'
import { stockMembersOf } from './stockMembers'
import { isFlatPartGeometry } from '../../lib/project/flatPartHeights'
import { stockGizmo } from './stockGizmo'
import { freshStockName } from './stockNames'
import { deriveStockBounds, linkedPartIds } from '../../store/stockAssignment'
import { geometryWorldBounds } from '../../store/dispatchGeo'
// eslint-disable-next-line liencam-ui/no-engine-import -- beta release lint (P4-7 dry run 11-26); tracked for a view-model hook after beta
import { autoSideMargins, sideMarginsPatch, type AutoSideKey } from '../../kernel/world/autoMargins'

export type SetupStockKind = 'auto' | 'fixed' | 'none'

export interface SetupStockFacts {
  readonly stockId: string | null
  readonly kind: SetupStockKind
  /** The named auto stock; undefined for the project's catch-all auto stock (offsets on sceneStock). */
  readonly auto?: AutoStockItem
  readonly fixed?: FixedStockItem
  readonly name: string | undefined
  readonly offsets?: { readonly xy: number; readonly top: number; readonly bottom: number; readonly sides: Readonly<AutoStockSides> }
  /** The other setups that cut this same stock: an edit here changes theirs too. */
  readonly sharedWith: readonly Setup[]
  /** The parts this setup links, each with whether its stock holds it. */
  readonly parts: readonly { readonly geo: ImportedGeometry; readonly inStock: boolean }[]
  /** C-02 (workflow review): every part the auto stock holds is a flat drawing (DXF, SVG, sketch),
   *  so the stock's thickness is its Top + Bottom margins and the card shows it as one Thickness. */
  readonly flatOnly: boolean
}

/** The stock a setup cuts: its wcs.stockId, else the stock its origin binding names. */
export function stockIdOfSetup(setup: Setup): string | null {
  return setup.wcs.stockId ?? wcsBoundStockId(setup.wcs) ?? null
}

export function setupStockFacts(project: Project, setup: Setup): SetupStockFacts {
  const stockId = stockIdOfSetup(setup)
  const scene = project.sceneStock
  const auto = stockId === null ? undefined : (scene.autoStocks ?? []).find(a => a.id === stockId)
  const fixed = stockId === null ? undefined : (scene.fixedStocks ?? []).find(f => f.id === stockId)
  const physical = stockId === null ? undefined : (project.stocks ?? []).find(s => s.id === stockId)
  const catchAll = auto === undefined && fixed === undefined && physical?.mode === 'derived'
  const kind: SetupStockKind = fixed ? 'fixed' : auto || catchAll ? 'auto' : 'none'
  const offsets = auto
    ? { xy: auto.autoOffsetXY, top: auto.autoOffsetZTop, bottom: auto.autoOffsetZBottom ?? 0, sides: autoSideMargins(auto) }
    : catchAll ? { xy: scene.autoOffsetXY, top: scene.autoOffsetZTop, bottom: scene.autoOffsetZBottom ?? 0, sides: autoSideMargins(scene) } : undefined
  const members = new Set(kind === 'none' ? [] : stockMembersOf(project, stockId).map(g => g.id))
  // a part made in Design is in a stock by its bodies (or its flat 2D row), so it can be ticked in
  // and out here like an import (new part joins a stock, 11-04)
  const parts = partLinksOf(project, setup)
    .flatMap(l => (l.partKind === 'geometry' ? [project.geometry.find(g => g.id === l.partId)] : partStockRows(project, l.partId)))
    .filter((g, i, all): g is ImportedGeometry => g !== undefined && g.workholding !== true && all.indexOf(g) === i)
    .map(geo => ({ geo, inStock: members.has(geo.id) }))
  const sharedWith = stockId === null || kind === 'none' ? [] : project.setups.filter(s => s.id !== setup.id && stockIdOfSetup(s) === stockId)
  const held = parts.filter(p => p.inStock)
  const flatOnly = kind === 'auto' && held.length > 0 && held.every(p => isFlatPartGeometry(p.geo))
  return { stockId, kind, auto, fixed, name: fixed?.name ?? auto?.name ?? physical?.name, offsets, sharedWith, parts, flatOnly }
}

/** The rows a Design part stands for in a stock: its bodies, else its flat profile row. */
export function partStockRows(project: Pick<Project, 'geometry'>, partId: string): ImportedGeometry[] {
  const bodies = project.geometry.filter(g => resolveOwningModelItemId(g) === partId)
  if (bodies.length > 0) return bodies
  const flat = profileRowOfPart(project, partId)
  return flat ? [flat] : []
}

const store = () => useCamStore.getState()
const setupOf = (setupId: string) => store().project.setups.find(s => s.id === setupId)

// Only this running session remembers a fixed block across a kind change. The auto row may be
// replaced by offset edits, so use its id, not object identity. Never serialize this memory.
const fixedBeforeAuto = new Map<string, { projectId: string; fixed: FixedStockItem }>()

/** Auto <-> Fixed (or a first stock for a setup with none). The setup gets a new stock of that kind;
 *  the parts its old stock held go with it (else the parts it links), and every setup that cut the
 *  old stock now cuts the new one, so a shared stock stays shared. The old stock is removed once
 *  no setup cuts it. A new fixed block takes the old stock's box, so a corner origin stays put. */
export function setSetupStockKind(setupId: string, kind: 'auto' | 'fixed', names: { auto(n: number): string; fixed(n: number): string }): void {
  const setup = setupOf(setupId)
  if (!setup) return
  const before = setupStockFacts(store().project, setup)
  if (before.kind === kind) return
  const oldId = before.kind === 'none' ? null : before.stockId
  const project = store().project
  const remembered = oldId === null ? undefined : fixedBeforeAuto.get(oldId)
  const saved = remembered?.projectId === project.id ? remembered.fixed : undefined
  const physical = (project.stocks ?? []).find(s => s.id === oldId)
  // Empty derived stocks carry a placeholder box. Derive from real members so that no part
  // means no box, and current margins are respected even before the viewport has rebuilt.
  const offsets = before.offsets
  const box = physical ? deriveStockBounds(physical, project.geometry, offsets ? {
    ...project.sceneStock, autoOffsetXY: offsets.xy, autoOffsetZTop: offsets.top, autoOffsetZBottom: offsets.bottom, autoOffsetSides: offsets.sides,
  } : project.sceneStock, project.modelItemPlacements ?? [], project.stocks, linkedPartIds(project.setups)) : partsBox(before.parts.map(p => p.geo))
  const moving = oldId === null ? [] : project.geometry.filter(g => g.stockId === oldId).map(g => g.id)
  const members = moving.length > 0 ? moving : before.parts.map(p => p.geo.id)

  let newId: string
  if (kind === 'auto') {
    newId = addAutoStockRow(freshStockName(names.auto))
    if (before.fixed) fixedBeforeAuto.set(newId, { projectId: project.id, fixed: before.fixed })
  } else {
    newId = addFixedStockRow(freshStockName(names.fixed))
    if (saved) {
      store().updateFixedStock(newId, { shape: saved.shape, width: saved.width, height: saved.height, depth: saved.depth, position: { ...saved.position } }, { rideFixture: false })
    } else if (box) {
      store().updateFixedStock(newId, {
        width: Math.max(1, box.max.x - box.min.x), height: Math.max(1, box.max.y - box.min.y), depth: Math.max(1, box.max.z - box.min.z),
        position: { ...box.min },
      }, { rideFixture: false })
    }
  }
  // the setups that cut the old stock now cut the new one (only this setup when it had none)
  const rebind = oldId === null ? [setup] : store().project.setups.filter(s => stockIdOfSetup(s) === oldId)
  for (const s of rebind) {
    const b = s.wcs.originBinding
    const originBinding = b && (b.kind === 'stock_corner' || b.kind === 'part_feature') && (oldId === null || b.stockId === oldId) ? { ...b, stockId: newId } : b
    store().updateSetup(s.id, { wcs: { stockId: newId, ...(originBinding ? { originBinding } : {}) } })
  }
  for (const geoId of members) store().setStockMembership(geoId, newId)
  if (oldId !== null && !store().project.setups.some(s => stockIdOfSetup(s) === oldId)) {
    if (before.fixed) removeFixedStockRow(oldId)
    else if (before.auto) removeAutoStockRow(oldId)
  }
}

/** Put a part the setup links in its stock, or take it out (the part then has no stock). */
export function setPartInSetupStock(setupId: string, geoId: string, inStock: boolean): void {
  const setup = setupOf(setupId)
  const stockId = setup ? setupStockFacts(store().project, setup).stockId : null
  if (stockId === null) return
  if (inStock) store().setStockMembership(geoId, stockId)
  else store().setGeometryNoStock(geoId)
}

/** The auto offsets: a named auto stock's own, or the catch-all's (the scene's). */
export function setSetupStockOffsets(setupId: string, patch: Partial<{ xy: number; top: number; bottom: number }>): void {
  const setup = setupOf(setupId)
  if (!setup) return
  const facts = setupStockFacts(store().project, setup)
  const next = {
    ...(patch.xy !== undefined ? { autoOffsetXY: patch.xy, autoOffsetSides: undefined } : {}),
    ...(patch.top !== undefined ? { autoOffsetZTop: patch.top } : {}),
    ...(patch.bottom !== undefined ? { autoOffsetZBottom: patch.bottom } : {}),
  }
  if (facts.auto) store().updateAutoStock(facts.auto.id, next)
  else if (facts.kind === 'auto') store().updateSceneStock(next)
  rebuildView()
}

/** P7-20: one side's margin (left -X, right +X, front -Y, back +Y). Four equal sides fold back to
 *  the one Sides margin, so a stock nobody split saves exactly as before. */
export function setSetupStockSide(setupId: string, side: AutoSideKey, mm: number): void {
  const setup = setupOf(setupId)
  if (!setup || !Number.isFinite(mm) || mm < 0) return
  const facts = setupStockFacts(store().project, setup)
  if (facts.kind !== 'auto' || !facts.offsets) return
  const patch = sideMarginsPatch({ autoOffsetXY: facts.offsets.xy, autoOffsetSides: facts.offsets.sides }, { [side]: mm })
  if (facts.auto) store().updateAutoStock(facts.auto.id, patch)
  else store().updateSceneStock(patch)
  rebuildView()
}

export type AlignSide = 'left' | 'right' | 'front' | 'back' | 'centre'

/** P7-20: where a fixed stock sits so its parts are flush with one side (left -X, right +X,
 *  front -Y, back +Y) or centred in X and Y. Z is never touched. Null when no part is in it. */
export function alignedStockPosition(
  stock: Pick<FixedStockItem, 'width' | 'height' | 'position'>,
  parts: { min: { x: number; y: number }; max: { x: number; y: number } },
  side: AlignSide,
): FixedStockItem['position'] {
  const p = { ...stock.position }
  if (side === 'left') p.x = parts.min.x
  else if (side === 'right') p.x = parts.max.x - stock.width
  else if (side === 'front') p.y = parts.min.y
  else if (side === 'back') p.y = parts.max.y - stock.height
  else {
    p.x = (parts.min.x + parts.max.x - stock.width) / 2
    p.y = (parts.min.y + parts.max.y - stock.height) / 2
  }
  return p
}

/** The world box of the parts a setup's stock holds (placement-aware), or null. */
export function heldPartsBox(project: Project, setup: Setup): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | null {
  const facts = setupStockFacts(project, setup)
  const boxes = facts.parts.filter(p => p.inStock).map(p => geometryWorldBounds(p.geo, project.modelItemPlacements ?? [])).filter(b => b !== null)
  if (boxes.length === 0) return null
  const lo = (k: 'x' | 'y' | 'z') => Math.min(...boxes.map(b => b.min[k]))
  const hi = (k: 'x' | 'y' | 'z') => Math.max(...boxes.map(b => b.max[k]))
  return { min: { x: lo('x'), y: lo('y'), z: lo('z') }, max: { x: hi('x'), y: hi('y'), z: hi('z') } }
}

/** Align part: slide the fixed stock round its parts. The parts stay where they are; a work
 *  origin on a stock corner follows the corner, so the program follows the part's new place. */
export function alignPartInSetupStock(setupId: string, side: AlignSide): void {
  const setup = setupOf(setupId)
  if (!setup) return
  const project = store().project
  const fixed = setupStockFacts(project, setup).fixed
  if (!fixed || fixed.locked) return
  const box = heldPartsBox(project, setup)
  if (!box) return
  const position = alignedStockPosition(fixed, box, side)
  if (position.x === fixed.position.x && position.y === fixed.position.y) return
  store().updateFixedStock(fixed.id, { position }, { alignPart: true })
}

function rebuildView(): void {
  ;(getViewport() as { rebuildStock?: (scene: Project['sceneStock']) => void } | null)?.rebuildStock?.(store().project.sceneStock)
}

function partsBox(parts: readonly ImportedGeometry[]): { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } | null {
  const boxes = parts.map(p => p.boundingBox).filter(b => b !== undefined)
  if (boxes.length === 0) return null
  const lo = (k: 'x' | 'y' | 'z') => Math.min(...boxes.map(b => b.min[k]))
  const hi = (k: 'x' | 'y' | 'z') => Math.max(...boxes.map(b => b.max[k]))
  return { min: { x: lo('x'), y: lo('y'), z: lo('z') }, max: { x: hi('x'), y: hi('y'), z: hi('z') } }
}

/** Remove the setup's stock (the old stock row's Remove). Every setup that cut it falls back the way
 *  the store's own stock removal repoints them; the catch-all auto stock is not a row and stays. */
export function removeSetupStock(setupId: string): void {
  const setup = setupOf(setupId)
  if (!setup) return
  const facts = setupStockFacts(store().project, setup)
  if (facts.fixed) { if (stockGizmo.active() === facts.fixed.id) stockGizmo.toggle(facts.fixed.id); removeFixedStockRow(facts.fixed.id) }
  else if (facts.auto) removeAutoStockRow(facts.auto.id)
}
