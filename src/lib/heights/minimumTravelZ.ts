import type { HeightParams, OperationType, ToolpathMove } from '../../types'
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from './moveRoles'
import type { StockState } from '../cam/stockState'
import type { ToolpathStockBlock } from '../cam/types'
import { landsOnRoughStock, usableStock } from '../cam/moves'
import { standoffMm } from '../../kernel/linking/standoffs'

// WO-3472 retains the original motion class at fed entry boundaries.
// Frontier returns retain their proved chords with preserveLinkGeometry.
// Those new non-cutting Links obey Retract; legacy label-only Links retain
// their original travel-floor motion class.
const preservesTravelDepth = (m: ToolpathMove): boolean => {
  const role = effectiveMoveRole(m)
  return isStockCuttingRole(motionRoleClass(role, m.motionRole))
}

/** Checked/default keeps current stay-downs. Unchecked uses the existing resolved
 * Retract plane, never an additional operator height. resolvedRetractZ is already
 * in the moves' frame for 3D strategies; other callers supply WCS-relative planes. */
export function minimumTravelZInFrame(heights: HeightParams, wcsZ: number, frameZ = 0, resolvedRetractZ?: number): number | undefined {
  if (heights.minimizeZTravel !== false) return undefined
  const value = resolvedRetractZ ?? (heights.retractHeight + wcsZ - frameZ)
  if (!Number.isFinite(value)) throw new Error('Retract must be a finite height.')
  return value
}

/** Raise only non-cutting XY segments. Restore their original endpoint vertically so the
 * following cut/helix/ramp starts at exactly its original position. Never turn a low link
 * into a diagonal climb, lower a clamp detour, or change the first approach/final exit.
 * Checked/default returns the original array, preserving existing programs byte for byte. */
export function enforceMinimumTravelZ(moves: ToolpathMove[], floor: number | undefined): ToolpathMove[] {
  if (floor === undefined || moves.length < 2) return moves
  if (!Number.isFinite(floor)) throw new Error('Minimum travel Z must be a finite WCS height.')
  const out: ToolpathMove[] = [moves[0]]
  const inserted = new Set<ToolpathMove>()
  let changed = false
  for (let i = 1; i < moves.length; i++) {
    const from = moves[i - 1], to = moves[i]
    const xy = Math.hypot(to.x - from.x, to.y - from.y) > 1e-9
    if (!xy || to.floorStayDown || (!(to.role === 'link' && to.preserveLinkGeometry) && preservesTravelDepth(to)) || Math.min(from.z, to.z) >= floor) {
      out.push(to)
      continue
    }
    changed = true
    const z = Math.max(floor, from.z, to.z)
    if (from.z < z) {
      const lift: ToolpathMove = { type: 'rapid', role: 'rapid', x: from.x, y: from.y, z }
      inserted.add(lift); out.push(lift)
    }
    out.push({ ...to, z })
    if (to.z < z) {
      const restore: ToolpathMove = { type: 'rapid', role: 'rapid', x: to.x, y: to.y, z: to.z }
      inserted.add(restore); out.push(restore)
    }
  }
  if (!changed) return moves
  // Adjacent protected return chords share one raised travel plane. A restore
  // followed immediately by another rise adds a Z spike without an intervening
  // cut. Remove only our inserted reversal; retain original moves, higher clamp
  // detours, and the final restore before the next productive move.
  const joined: ToolpathMove[] = []
  for (let i = 0; i < out.length; i++) {
    const m = out[i], middle = joined.at(-1), before = joined.at(-2)
    if (middle && before && inserted.has(middle) && middle.type === 'rapid' && m.type === 'rapid'
      && before.x === middle.x && middle.x === m.x && before.y === middle.y && middle.y === m.y
      && middle.z < Math.min(before.z, m.z) - 1e-9
      && (before.preserveLinkGeometry || out[i + 1]?.preserveLinkGeometry)) {
      joined.pop()
      if (inserted.has(m) && before.z === m.z) continue
    }
    joined.push(m)
  }
  return joined
}

/** Resolved planes in the move frame. One contract at worker, 3D publication,
 * kernel publication and final post expansion.
 *
 * Feed height (TOOLPATH-SPEC H2, L5) is used in exactly one place, in both
 * Minimize Z travel modes: a vertical rapid descent from at or above Feed into
 * the cut that lands on UNCUT rough stock (whose real top is not known) stops
 * at Feed and continues at feed. Landings in open air or on machined material
 * stay stock-aware rapids. Only callers that pass `roughStock` can know the
 * stock; without it no approach is split. Nothing is ever lifted to Feed:
 * stay-downs, hops and stock-aware returns keep their proved heights. Unchecked Minimize Z travel additionally raises
 * XY travel to Retract and the first/last move to Clearance, as its label says. */
export function enforceOperationTravel(
  moves: ToolpathMove[], heights: HeightParams, wcsZ: number, frameZ = 0,
  resolved?: { clearanceZ: number; retractZ: number; feedZ: number },
  operationType?: OperationType,
  roughStock?: { stockBlock?: ToolpathStockBlock; remainingStock?: StockState; toolRadius: number },
): ToolpathMove[] {
  if (moves.length < 2) return moves
  const unchecked = heights.minimizeZTravel === false
  const feedZ = resolved?.feedZ ?? heights.feedHeight + wcsZ - frameZ
  if (!Number.isFinite(feedZ)) {
    if (!unchecked) return moves
    throw new Error('Reference planes must be finite heights.')
  }
  // Landing below the original stock top is inside material already machined.
  const remaining = usableStock(roughStock?.remainingStock)
  const rough = roughStock && (remaining ? { remaining } : roughStock.stockBlock ? { stockBlock: roughStock.stockBlock } : undefined)
  const roughTopZ = remaining?.bounds.maxZ ?? roughStock?.stockBlock?.max.z ?? Infinity
  let clearanceZ = Infinity
  let linked = moves
  if (unchecked) {
    clearanceZ = resolved?.clearanceZ ?? heights.clearanceHeight + wcsZ - frameZ
    if (!Number.isFinite(clearanceZ)) throw new Error('Reference planes must be finite heights.')
    linked = enforceMinimumTravelZ(moves, minimumTravelZInFrame(heights, wcsZ, frameZ, resolved?.retractZ))
  }
  // Unchanged unchecked-only rule: a fed descent from above Feed gains a rapid
  // down to Feed. It adds a NEW, lower rapid, so it stays off the families whose
  // shared contract proved the descent (Feed may sit inside stock above a model
  // Top there). Shortening an authored rapid, above, is safe for every family.
  const provedEntry = operationType === 'waterline_3d' || operationType === 'steep_shallow_3d' || operationType === 'parallel_3d' || operationType === 'scallop_3d' || operationType === 'pencil_3d' || operationType === 'pocket_2d' || operationType === 'engrave' || operationType === 'vcarve' || operationType === 'pattern'
  const cutting = preservesTravelDepth
  let cutFeedMemo: number | undefined | null = null
  const operationCutFeed = (): number | undefined => {
    if (cutFeedMemo !== null) return cutFeedMemo
    let fastest: number | undefined
    for (const c of linked) if (c.type !== 'rapid' && c.role === 'cut' && typeof c.feed === 'number' && (fastest === undefined || c.feed > fastest)) fastest = c.feed
    return cutFeedMemo = fastest
  }
  const out: ToolpathMove[] = []
  let changed = linked !== moves
  for (let i = 0; i < linked.length; i++) {
    const m = linked[i]
    const prev = out.at(-1)
    const next = linked[i + 1]
    if (prev && prev.z >= feedZ - 1e-9 && m.z < feedZ - 1e-9
      && Math.hypot(m.x - prev.x, m.y - prev.y) < 1e-9) {
      // Architect 2026-11-12 (A1, O67 machine-proven): Bore owns its approach. Its
      // rapid lands at material + 1 and its own helix is the fed entry from there;
      // no H2 feed descent is added (#870 regression, boreStayDownProduction).
      // Drill likewise (D14): R is the canned cycle's feed height, and G81/G83
      // rapid to R, so the stream rapids to R too.
      // D12 / H1/E1: the shared linker has already proved a marked axial
      // approach against live stock; the original rough box cannot undo it.
      if (rough && operationType !== 'bore' && operationType !== 'drill' && m.type === 'rapid' && !m.preserveLinkGeometry && next && next.type !== 'rapid'
        && m.z >= roughTopZ - 1e-6 && landsOnRoughStock(rough, m, roughStock!.toolRadius)) {
        // H2 (one shape with roughStockDescent): rapid to Feed, the operation's
        // cutting feed (lead-in rate) down to the stock top + the material
        // standoff, then the plunge rate only into material. The air leg was
        // a plunge-rate feed from Feed (storage-bar chamfers: 4 mm at F150).
        if (prev.z > feedZ + 1e-9) out.push({ type: 'rapid', role: 'rapid', x: m.x, y: m.y, z: feedZ })
        const airZ = Number.isFinite(roughTopZ) ? Math.min(feedZ, Math.max(m.z, roughTopZ + standoffMm('material_top'))) : feedZ
        // The air leg keeps the approach's plunge role (it is the approach, not
        // a cut or a link) but carries the operation's cutting feed, as stamped
        // on its cuts, explicitly. P1-T2: a cut's feed only ever slows below the
        // cutting feed (Slot feed, load feed), so the cutting feed is the fastest
        // cut, not the first one: the air leg never takes a full-slot slowdown.
        const cutFeed = operationCutFeed() ?? next.feed
        if (airZ < feedZ - 1e-9) out.push({ type: 'feed', role: 'plunge', x: m.x, y: m.y, z: airZ, ...(cutFeed !== undefined ? { feed: cutFeed } : {}) })
        if (m.z < airZ - 1e-9) out.push({ type: 'feed', role: 'plunge', x: m.x, y: m.y, z: m.z, ...(next.feed !== undefined ? { feed: next.feed } : {}) })
        changed = true
        continue
      }
      if (unchecked && !provedEntry && m.type !== 'rapid' && !cutting(prev) && cutting(m) && prev.z > feedZ + 1e-9) {
        // A fed descent through air above Feed is rapid down to Feed.
        out.push({ type: 'rapid', role: 'rapid', x: prev.x, y: prev.y, z: feedZ })
        changed = true
      }
    }
    if (unchecked && (i === 0 || i === linked.length - 1) && !cutting(m) && m.z < clearanceZ) {
      out.push({ ...m, z: clearanceZ })
      changed = true
    } else out.push(m)
  }
  return changed ? out : moves
}
