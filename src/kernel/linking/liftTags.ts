// Spec L6 (tags only): every rise a shared 3D finish linker emits names why it
// lifts. Tags never change geometry, feeds or G-code, and a reason already set
// by the family is kept.
import type { LiftReason, ToolpathMove } from '../../types'
import type { IrMove } from './ir'
import type { NonCuttingLinkResult } from './nonCuttingLink'

const Z_EPS = 1e-6

/** Spec S1/L6: record on every tagged lift the stock grid cell its link was proved on.
 *  Data for the scorer's own cell-uncertainty margin; never geometry, never a verdict. */
export function stampLiftProofCell<M extends { liftReason?: LiftReason; liftProofCellMm?: number }>(moves: M[], cellMm: number | undefined): M[] {
  if (cellMm === undefined || !(cellMm > 0)) return moves
  for (let k = 0; k < moves.length; k++) {
    const m = moves[k]
    if (m.liftReason && m.liftProofCellMm === undefined) moves[k] = { ...m, liftProofCellMm: cellMm }
  }
  return moves
}

/** Tag every rising travel move (a rapid, or a fed link flight) in moves[start..] that has no reason yet. */
export function tagIrLifts(moves: IrMove[], start: number, reason: LiftReason, detail: string): void {
  for (let k = Math.max(1, start); k < moves.length; k++) {
    const m = moves[k]
    if (m.liftReason || (m.t !== 'rapid' && m.role !== 'link') || !(m.z > moves[k - 1].z + Z_EPS)) continue
    moves[k] = { ...m, liftReason: reason, liftReasonDetail: detail }
  }
}

/** The same tag on emitted toolpath moves (hole and other ToolpathMove linkers). */
export function tagToolpathLifts(moves: ToolpathMove[], start: number, reason: LiftReason, detail: string): void {
  for (let k = Math.max(1, start); k < moves.length; k++) {
    const m = moves[k]
    if (m.liftReason || (m.type !== 'rapid' && m.role !== 'link') || !(m.z > moves[k - 1].z + Z_EPS)) continue
    moves[k] = { ...m, liftReason: reason, liftReasonDetail: detail }
  }
}

/** The planner's own account of why its chosen route lifts. */
export function plannerLiftReason(route: Pick<NonCuttingLinkResult, 'kind' | 'fallbackReason'>): [LiftReason, string] {
  if (route.kind === 'retract') return route.fallbackReason === 'retract-faster'
    ? ['retract-faster', 'a lower route was proved, but the retract is faster on this machine']
    : ['no-proved-stay-down', 'no lower route was proved within the retract time allowance']
  return route.kind === 'floor-hop'
    ? ['no-proved-stay-down', 'floor hop: no stay-down route was proved']
    : ['no-proved-stay-down', 'a stay-down route climbs over standing stock']
}

// ---------------------------------------------------------------------------
// Lift accounting (owner 11-20, tray links plan item 2). Tooling and analysis
// only: nothing here is read by a planner or changes a move.
//
// Every rise of the tool on a non-cutting connector is counted, whatever its
// height, its feed (rapid or fed link) or its slope. A rise is one climb: a
// run of consecutive rising travel moves (a climb split over several moves is
// one rise). The program's first move is the approach, not a rise.
//
// A rise is one of two classes:
// - 'entry-standoff': the connector's last climb, at most ENTRY_STANDOFF_MAX_MM,
//   with no roof above its arrival, handing off straight into a ramp, helix or
//   plunge entry. It is the entry starting just above the remaining material
//   (src/cam3d/rough/emit.ts STOCK_AWARE_RAMP_CLEARANCE_MM), not a lift.
// - 'lift': every other rise.
// ---------------------------------------------------------------------------

/** The tallest entry standoff: src/kernel/entry/gates.ts stock_aware_ramp_clearance_3d (pinned by its test). */
export const ENTRY_STANDOFF_MAX_MM = 0.05

export type RiseClass = 'lift' | 'entry-standoff'

/** The fields the census reads: emitted ToolpathMoves (`type`) and kernel IrMoves (`t`) both fit. */
export type CensusMove = {
  x: number; y: number; z: number
  type?: string; t?: string; role?: string; liftReason?: LiftReason
}

export interface RiseRow {
  /** Connector: moves[first..last] are its travel moves; moves[first-1] is the departure. */
  first: number
  last: number
  /** The climb: moves[climbFirst..climbLast] rise. */
  climbFirst: number
  climbLast: number
  riseMm: number
  /** The connector's highest point. */
  peakZ: number
  class: RiseClass
  /** The first liftReason on the climb's moves, else null. */
  reason: LiftReason | null
}

export interface LiftCensus {
  /** lifts + entryStandoffs. */
  rises: number
  lifts: number
  entryStandoffs: number
  liftMm: number
  entryStandoffMm: number
  /** Lifts by their reason tag ('untagged' when none). Entry standoffs are not in it. */
  liftsByReason: Record<string, number>
  rows: RiseRow[]
}

const TRAVEL_ROLES = new Set(['rapid', 'link', 'retract', 'fast_traverse', 'loop_back'])
const ENTRY_ROLES = new Set(['ramp', 'helix', 'plunge'])

/** A non-cutting move: a rapid, or a link / retract / fast traverse / loop-back role (tools/golden's link rule). */
export const isCensusTravel = (m: CensusMove): boolean =>
  (m.type ?? m.t) === 'rapid' || (!!m.role && TRAVEL_ROLES.has(m.role))

/** Count every rise on the non-cutting connectors of `moves`. `isTravel` lets a scorer pass its own travel rule. */
export function liftCensus<M extends CensusMove>(moves: readonly M[], isTravel: (m: M) => boolean = isCensusTravel): LiftCensus {
  const out: LiftCensus = { rises: 0, lifts: 0, entryStandoffs: 0, liftMm: 0, entryStandoffMm: 0, liftsByReason: {}, rows: [] }
  for (let i = 1; i < moves.length; i++) {
    if (!isTravel(moves[i])) continue
    let last = i
    while (last + 1 < moves.length && isTravel(moves[last + 1])) last++
    let peakZ = moves[i - 1].z
    for (let k = i; k <= last; k++) peakZ = Math.max(peakZ, moves[k].z)
    const arrival = moves[last], next = moves[last + 1]
    const climbs: [number, number][] = []
    for (let k = i; k <= last; k++) {
      if (!(moves[k].z > moves[k - 1].z + Z_EPS)) continue
      let end = k
      while (end + 1 <= last && moves[end + 1].z > moves[end].z + Z_EPS) end++
      climbs.push([k, end]); k = end
    }
    climbs.forEach(([a, b], n) => {
      const riseMm = moves[b].z - moves[a - 1].z
      const standoff = n === climbs.length - 1 && riseMm <= ENTRY_STANDOFF_MAX_MM + Z_EPS
        && peakZ <= arrival.z + Z_EPS && !!next && !!next.role && ENTRY_ROLES.has(next.role)
      let reason: LiftReason | null = null
      for (let k = a; k <= b && !reason; k++) reason = moves[k].liftReason ?? null
      const row: RiseRow = { first: i, last, climbFirst: a, climbLast: b, riseMm, peakZ, class: standoff ? 'entry-standoff' : 'lift', reason }
      out.rows.push(row)
      if (standoff) { out.entryStandoffs++; out.entryStandoffMm += riseMm }
      else { out.lifts++; out.liftMm += riseMm; const key = reason ?? 'untagged'; out.liftsByReason[key] = (out.liftsByReason[key] ?? 0) + 1 }
    })
    i = last
  }
  out.rises = out.lifts + out.entryStandoffs
  return out
}

export interface LiftLevers {
  /** Every rise that is not an entry standoff (liftCensus lifts). */
  lifts: number
  /** Lifts whose connector reaches the program's highest Z. */
  liftsToTop: number
  /** Lifts that rise no more than the low-hop height above their departure (Owner 11-07): a subset of lifts, reported. */
  lowHops: number
  entryStandoffs: number
  rises: number
}

/** The acceptance oracle's lift levers, from the one census. */
export function liftLevers<M extends CensusMove>(moves: readonly M[], lowHopMm: number): LiftLevers {
  const census = liftCensus(moves)
  let topZ = -Infinity
  for (const m of moves) if (m.z > topZ) topZ = m.z
  let liftsToTop = 0, lowHops = 0
  for (const r of census.rows) {
    if (r.class !== 'lift') continue
    if (r.peakZ >= topZ - Z_EPS) liftsToTop++
    if (r.peakZ - moves[r.climbFirst - 1].z <= lowHopMm) lowHops++
  }
  return { lifts: census.lifts, liftsToTop, lowHops, entryStandoffs: census.entryStandoffs, rises: census.rises }
}
