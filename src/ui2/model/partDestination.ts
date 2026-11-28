// A new part joins a stock (the owner 11-04, 12:15 PM CT; the Architect's five rules; design approved on
// #468). Every new part gets a destination: a setup and that setup's stock ("New auto stock" when it
// has none, or the user picks it), or no setup. It waits here, in memory only, until the part first
// holds rows; then the part is linked into the setup and its rows join the stock:
//   - an auto stock grows around it, and only the setups that cut that stock go out of date, with a
//     reason that names the part;
//   - a fixed stock gets the part placed inside it (centred, on the stock's bottom), and the status
//     line says plainly when it does not fit. The fit check only informs; it never refuses.
// Nobody is asked when the part was made from a setup (rule 1), when the project has one setup with
// its stock (rule 5) or no setups. Otherwise the part bar shows a "Goes into" chip, preselected to
// the active setup's stock, that the user may change while the part is still empty (rule 4).
import { useSyncExternalStore } from 'react'
import { textFor } from '../../i18n'
import { useCamStore } from '../../store'
import { addAutoStockRow, linkPartToSetup, resolveOwningModelItemId } from '../../store/slices/setup'
import { stockWorldBounds } from '../../store/stockAssignment'
import { geometryWorldBounds } from '../../store/dispatchGeo'
import { profileRowOfPart } from '../../lib/project/parts'
import { units } from '../../lib/units'
import type { Project, Setup, Vec3 } from '../../types'
import { partStockRows, stockIdOfSetup } from '../setup/setupStock'
import { placeBesideSetupParts } from '../setup/setupWorkflow'
import { freshStockName } from '../setup/stockNames'

const text = textFor('ui2-design.s2')
const stockWords = textFor('ui2-setup.m3b8')

/** Where a new part goes: a setup and its stock ('new-auto': a new auto stock for that setup). */
export interface Destination { readonly setupId: string; readonly stockId: string | 'new-auto' }
interface Pending {
  readonly dest: Destination | null
  readonly ask: boolean
  /** Convert to model: the new part only takes the stock its source row was in (no link, no move). */
  readonly stockOnly?: string
}

const pending = new Map<string, Pending>()
const listeners = new Set<() => void>()
let version = 0
const changed = () => { version++; for (const l of listeners) l() }

type DestProject = Pick<Project, 'setups' | 'stocks' | 'sceneStock' | 'geometry' | 'activeSetupId' | 'nests'>

/** The setups a part can go into: every setup but a turned-over side (it cuts its first side's stock). */
function placeable(project: DestProject): Setup[] {
  return project.setups.filter(s => s.flipOf === undefined)
}

/** The stock a setup cuts, when that stock exists. */
export function stockOfSetup(project: DestProject, setup: Setup): string | null {
  const id = stockIdOfSetup(setup)
  return id !== null && (project.stocks ?? []).some(s => s.id === id) ? id : null
}

function toSetup(project: DestProject, setup: Setup): Destination {
  return { setupId: setup.id, stockId: stockOfSetup(project, setup) ?? 'new-auto' }
}

/** The destination a new part starts with, and whether the part bar asks. `fromSetupId`: the part
 *  was made from that setup (rule 1); null: made anywhere else. */
export function defaultDestination(project: DestProject, fromSetupId: string | null): Pending {
  const setups = placeable(project)
  const from = fromSetupId === null ? undefined : project.setups.find(s => s.id === fromSetupId)
  if (from !== undefined) return { dest: toSetup(project, from), ask: false }
  if (setups.length === 0) return { dest: null, ask: false }
  const stocks = new Set(setups.map(s => stockOfSetup(project, s)))
  // rule 5: one setup with its stock (or several setups all cutting the one stock)
  if (setups.length === 1 || (stocks.size === 1 && !stocks.has(null))) {
    const active = setups.find(s => s.id === project.activeSetupId) ?? setups[0]
    return { dest: toSetup(project, active), ask: false }
  }
  const active = setups.find(s => s.id === project.activeSetupId) ?? setups[0]
  return { dest: toSetup(project, active), ask: true }
}

/** Give part `partId` its starting destination (every New part route calls this). */
export function planDestination(partId: string, fromSetupId: string | null): void {
  pending.set(partId, defaultDestination(useCamStore.getState().project, fromSetupId))
  changed()
}

/** Convert to model (route 9): the part made from a placed drawing keeps that drawing's stock. Its
 *  bodies join it once they exist; nothing is linked, moved or put out of date. */
export function planStockOnly(partId: string, stockId: string): void {
  pending.set(partId, { dest: null, ask: false, stockOnly: stockId })
  changed()
}

/** The user's pick on the "Goes into" chip (null: no setup yet). */
export function chooseDestination(partId: string, dest: Destination | null, ask?: boolean): void {
  const p = pending.get(partId)
  if (p === undefined) return
  pending.set(partId, { dest, ask: ask ?? p.ask })
  changed()
}

/** Forget a part's destination (Discard of a part made in this visit). */
export function forgetDestination(partId: string): void {
  if (pending.delete(partId)) changed()
}

/** The destination a part is waiting with, or undefined once it settled (or never had one). */
export function pendingDestination(partId: string): Pending | undefined {
  return pending.get(partId)
}

export function usePendingDestination(partId: string | null): Pending | undefined {
  useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => version)
  return partId === null ? undefined : pending.get(partId)
}

/** The chip's choices: each setup's stock, then a new auto stock for the active setup, then none. */
export function destinationChoices(project: DestProject): { id: string; label: string; dest: Destination | null }[] {
  const setups = placeable(project)
  const named = setups.map(s => {
    const stockId = stockOfSetup(project, s)
    const dest: Destination = { setupId: s.id, stockId: stockId ?? 'new-auto' }
    return { id: `setup-${s.id}`, label: destinationLabel(project, dest), dest }
  })
  const active = setups.find(s => s.id === project.activeSetupId) ?? setups[0]
  const fresh = active === undefined || stockOfSetup(project, active) === null ? [] : [{ id: 'new-auto', label: text('goesIntoNewAuto', { setup: active.name }), dest: { setupId: active.id, stockId: 'new-auto' } as Destination }]
  return [...named, ...fresh, { id: 'none', label: text('goesIntoNone'), dest: null }]
}

/** The chip's words for a destination. */
export function destinationLabel(project: DestProject, dest: Destination | null): string {
  if (dest === null) return text('goesIntoNone')
  const setup = project.setups.find(s => s.id === dest.setupId)
  if (setup === undefined) return text('goesIntoNone')
  if (dest.stockId === 'new-auto') return text('goesIntoNewAuto', { setup: setup.name })
  return text('goesIntoChoice', { setup: setup.name, stock: stockNameOf(project, dest.stockId) })
}

// ---------------------------------------------------------------- settling

/** The rows that stand for a part in a stock: its bodies, else its flat profile row. */
export const stockRowsOfPart = partStockRows

const store = () => useCamStore.getState()

/** Settle each waiting part that now holds rows: link it, then join its stock. A part that is gone
 *  (or whose setup is gone) is forgotten. */
export function settleDestinations(project: Project = store().project): void {
  for (const [partId, p] of [...pending]) {
    if (!(project.modelItems ?? []).some(m => m.id === partId)) { pending.delete(partId); changed(); continue }
    if (!project.geometry.some(g => g.modelItemId === partId || g.partItemId === partId)) continue
    if (p.stockOnly !== undefined) {
      if (!project.geometry.some(g => resolveOwningModelItemId(g) === partId)) continue
      pending.delete(partId)
      changed()
      if (!(store().project.stocks ?? []).some(s => s.id === p.stockOnly)) continue
      for (const row of stockRowsOfPart(store().project, partId)) if (row.stockId !== p.stockOnly) store().setStockMembership(row.id, p.stockOnly)
      continue
    }
    pending.delete(partId)
    changed()
    const dest = p.dest
    if (dest === null || !store().project.setups.some(s => s.id === dest.setupId)) continue
    linkPartToSetup(dest.setupId, { partId, partKind: 'model-item' })
    joinStock(partId, dest)
  }
}

/** Parts that joined a setup's stock since their part editor opened: at their first Done they move
 *  beside the setup's parts if they grew onto one (a part starts as a small sketch). */
const joinedFresh = new Map<string, string>()

/** Put the part's rows in the destination's stock (a new auto stock first for 'new-auto'). */
function joinStock(partId: string, dest: Destination): void {
  let stockId = dest.stockId
  if (stockId === 'new-auto') {
    stockId = addAutoStockRow(freshStockName(n => stockWords('stockNewAuto', { n })))
    const setup = store().project.setups.find(s => s.id === dest.setupId)
    if (setup) {
      const b = setup.wcs.originBinding
      const originBinding = b && (b.kind === 'stock_corner' || b.kind === 'part_feature') ? { ...b, stockId } : b
      store().updateSetup(setup.id, { wcs: { stockId, ...(originBinding ? { originBinding } : {}) } })
    }
  }
  if (!(store().project.stocks ?? []).some(s => s.id === stockId)) return
  for (const row of stockRowsOfPart(store().project, partId)) {
    if (row.stockId === stockId && row.stockIdLocked === true) continue
    store().setStockMembership(row.id, stockId)
  }
  const stock = (store().project.stocks ?? []).find(s => s.id === stockId)
  if (stock?.mode === 'explicit') placeInside(partId, stockId)
  // The owner 11-04: rough placement, never on top of the setup's other parts
  placeBesideSetupParts(dest.setupId, [{ partId, partKind: 'model-item' }])
  joinedFresh.set(partId, dest.setupId)
  outdateStockSetups(partId, stockId)
  fitCheck(partId)
}

/** The part's world box (all its stock rows). */
function partBox(project: Project, partId: string): { min: Vec3; max: Vec3 } | null {
  const boxes = stockRowsOfPart(project, partId).map(g => geometryWorldBounds(g, project.modelItemPlacements ?? [])).filter(b => b !== null)
  if (boxes.length === 0) return null
  const lo = (k: keyof Vec3) => Math.min(...boxes.map(b => b.min[k]))
  const hi = (k: keyof Vec3) => Math.max(...boxes.map(b => b.max[k]))
  return { min: { x: lo('x'), y: lo('y'), z: lo('z') }, max: { x: hi('x'), y: hi('y'), z: hi('z') } }
}

function stockBox(project: Project, stockId: string): { min: Vec3; max: Vec3 } | null {
  const stock = (project.stocks ?? []).find(s => s.id === stockId)
  return stock ? stockWorldBounds(stock) : null
}

/** Rule 3: a part joining a fixed stock sits inside it, centred in X and Y on the stock's bottom. */
function placeInside(partId: string, stockId: string): void {
  const project = store().project
  const part = partBox(project, partId)
  const box = stockBox(project, stockId)
  if (part === null || box === null) return
  const d = {
    x: (box.min.x + box.max.x) / 2 - (part.min.x + part.max.x) / 2,
    y: (box.min.y + box.max.y) / 2 - (part.min.y + part.max.y) / 2,
    z: box.min.z - part.min.z,
  }
  if (Math.abs(d.x) < 1e-6 && Math.abs(d.y) < 1e-6 && Math.abs(d.z) < 1e-6) return
  const rows = stockRowsOfPart(project, partId)
  const body = rows.find(g => resolveOwningModelItemId(g) === partId)
  if (body !== undefined) {
    const record = (project.modelItemPlacements ?? []).find(r => r.modelItemId === partId)
    const position = record?.position ?? { x: 0, y: 0, z: 0 }
    const rotation = record?.rotation ?? { x: 0, y: 0, z: 0 }
    store().updateModelItemPlacement(partId, record?.bodyId, { x: position.x + d.x, y: position.y + d.y, z: position.z + d.z }, rotation)
    return
  }
  for (const row of rows) {
    const p = row.position ?? { x: 0, y: 0, z: 0 }
    store().updateGeometryTransform(row.id, { x: p.x + d.x, y: p.y + d.y, z: p.z + d.z }, row.rotation ?? { x: 0, y: 0, z: 0 })
  }
}

/** Rule 2: only the setups that cut the stock go out of date, and the reason names the part. */
function outdateStockSetups(partId: string, stockId: string): void {
  const project = store().project
  const part = (project.modelItems ?? []).find(m => m.id === partId)?.name ?? partId
  const stock = stockNameOf(project, stockId)
  const cuts = (s: Setup) => stockIdOfSetup(s) === stockId
  if (!project.setups.some(cuts)) return
  useCamStore.setState(st => ({
    project: {
      ...st.project,
      setups: st.project.setups.map(s => (cuts(s)
        ? { ...s, operations: s.operations.map(op => (op.status === 'ready' || op.status === 'outdated'
          ? { ...op, status: 'outdated' as const, toolpathMoves: undefined, outdatedReason: { kind: 'part-joined' as const, partName: part, stockName: stock } }
          : op)) }
        : s)),
    },
  }))
}

function stockNameOf(project: Pick<Project, 'sceneStock' | 'stocks'>, stockId: string): string {
  const scene = project.sceneStock
  return (scene.fixedStocks ?? []).find(f => f.id === stockId)?.name
    ?? (scene.autoStocks ?? []).find(a => a.id === stockId)?.name
    ?? (project.stocks ?? []).find(s => s.id === stockId)?.name
    ?? stockId
}

const size = (b: { min: Vec3; max: Vec3 }) => (['x', 'y', 'z'] as const)
  .map(k => units.formatLength(b.max[k] - b.min[k], { withUnit: false, trim: true })).join(' x ') + ` ${units.unitLabel('length')}`

/** The fit check: on a fixed stock, say plainly when the part is larger than the stock. It only
 *  informs (the owner: no safety nanny); the part stays where it is. Returns whether it fits. */
export function fitCheck(partId: string): boolean {
  const project = store().project
  const rows = stockRowsOfPart(project, partId)
  const stockId = rows.find(r => r.stockId !== undefined)?.stockId
  const stock = stockId === undefined ? undefined : (project.stocks ?? []).find(s => s.id === stockId)
  if (stock === undefined || stock.mode !== 'explicit') return true
  const part = partBox(project, partId)
  const box = stockWorldBounds(stock)
  if (part === null) return true
  const eps = 1e-6
  const fits = (['x', 'y', 'z'] as const).every(k => part.max[k] - part.min[k] <= box.max[k] - box.min[k] + eps)
  if (!fits) {
    const name = (project.modelItems ?? []).find(m => m.id === partId)?.name ?? partId
    store().addConsoleEvent({ severity: 'warning', source: 'workbench',
      message: text('doesNotFit', { name, size: size(part), stock: stockNameOf(project, stock.id), stockSize: size(box) }) })
  }
  return fits
}

/** At Done: bodies made after the part settled join the stock its first row is in, then the fit
 *  check runs again (the part can grow while it is edited). */
export function refreshPartStock(partId: string): void {
  const project = store().project
  const rows = stockRowsOfPart(project, partId)
  // the stock the part is in: any of its rows (a flat part's 2D row before its first body)
  const all = [...rows, ...[profileRowOfPart(project, partId)].filter(g => g !== undefined)]
  const stockId = all.find(r => r.stockId !== undefined && r.stockIdLocked === true)?.stockId
  if (stockId === undefined) return
  for (const row of rows) if (row.stockId !== stockId) store().setStockMembership(row.id, stockId)
  const setupId = joinedFresh.get(partId)
  if (setupId !== undefined) {
    joinedFresh.delete(partId)
    placeBesideSetupParts(setupId, [{ partId, partKind: 'model-item' }], { onlyIfOverlapping: true })
  }
  fitCheck(partId)
}

let lastGeometry: unknown = null
useCamStore.subscribe(s => {
  if (pending.size === 0 || s.project.geometry === lastGeometry) return
  lastGeometry = s.project.geometry
  settleDestinations(s.project)
})
