// Sim Truth #2/#3 (PR #1287): Simulate checked non-cutting moves only against
// workholding, never against the stock, so a link or rapid driven through
// standing metal played silently while the acceptance oracle (I4) flagged it.
//
// This replays the setup the way the 2.5D Simulate carve does - the cuts before
// the shown operations, then every frame in order - and measures each
// NON-cutting frame (the same isStockCuttingRole split the carve uses) against
// the stock standing at that moment. It never carves a travel move and never
// changes playback: the console is the only surface, like workholding contact.
import { isStockCuttingRole } from '../cam/stockCuttingRoles'
import type { HeightmapSimulator } from './HeightmapSimulator'

/** Contact deeper than this on a non-cutting move is a hit: the acceptance
 *  oracle's own I4 threshold (toolpathAcceptance TRAVEL_CONTACT_MM). */
export const TRAVEL_CONTACT_MM = 0.05

export interface TravelCheckFrame {
  fromX: number; fromY: number; fromZ: number
  toX: number; toY: number; toZ: number
  role: string
  toolRadius: number
  profile: (d: number) => number
  bodyTop?: (d: number) => number
  bodyResume?: (d: number) => number
  sourceOperationId?: string
  sourceMoveIndex?: number
}

export interface TravelContactHit {
  opId: string
  /** Distinct source moves in contact. */
  moves: number
  /** Source move indices, 0-based. */
  firstMove: number
  worstMove: number
  worstMm: number
}

export class TravelStockCheck {
  private readonly hits = new Map<string, TravelContactHit & { seen: Set<number> }>()
  private readonly sim: HeightmapSimulator
  constructor(sim: HeightmapSimulator) { this.sim = sim }

  /** Feed one frame, in playback order. Cutting frames carve; travel frames are measured. */
  step(fr: TravelCheckFrame): void {
    if (isStockCuttingRole(fr.role)) {
      this.sim.sweepMoveWithProfile(fr.fromX, fr.fromY, fr.fromZ, fr.toX, fr.toY, fr.toZ, fr.toolRadius, fr.profile, fr.bodyTop, fr.bodyResume)
      return
    }
    // Synthetic between-section travel carries no source move (and a placeholder
    // tool): it is not a programmed move, so there is nothing to name.
    if (fr.sourceMoveIndex === undefined || fr.sourceOperationId === undefined) return
    // Only a cell the tool covers WHOLE counts (inset = half the cell diagonal):
    // a heightmap cannot tell a tool riding tangent to a wall or to the stock's
    // side face from one rubbing it, and its grid overhangs the stock by up to a
    // cell. Contact narrower than about one cell is not named; deeper and wider
    // contact always is.
    const depth = this.sim.intrusionWithProfile(fr.fromX, fr.fromY, fr.fromZ, fr.toX, fr.toY, fr.toZ, fr.toolRadius, fr.profile, fr.bodyTop, fr.bodyResume, this.sim.cellSize * Math.SQRT1_2)
    if (!(depth > TRAVEL_CONTACT_MM)) return
    const move = fr.sourceMoveIndex
    let hit = this.hits.get(fr.sourceOperationId)
    if (!hit) {
      hit = { opId: fr.sourceOperationId, moves: 0, firstMove: move, worstMove: move, worstMm: 0, seen: new Set() }
      this.hits.set(fr.sourceOperationId, hit)
    }
    if (!hit.seen.has(move)) { hit.seen.add(move); hit.moves++ }
    if (move < hit.firstMove) hit.firstMove = move
    if (depth > hit.worstMm) { hit.worstMm = depth; hit.worstMove = move }
  }

  result(): TravelContactHit[] {
    return [...this.hits.values()].map(({ seen: _seen, ...hit }) => hit)
  }
}

/** One short line per operation (NO UI NOVELS): what, how deep, where to look. */
export function travelContactConsoleLines(hits: readonly TravelContactHit[], opName: (opId: string) => string): string[] {
  return hits.map((hit) => {
    const mm = hit.worstMm.toFixed(1)
    return hit.moves === 1
      ? `${opName(hit.opId)}: 1 travel move goes through stock, ${mm} mm deep (move ${hit.worstMove + 1}).`
      : `${opName(hit.opId)}: ${hit.moves} travel moves go through stock, deepest ${mm} mm (first at move ${hit.firstMove + 1}).`
  })
}
