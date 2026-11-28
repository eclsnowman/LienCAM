// LATER-13 row B (plan docs/planning/proposals/LATER-13-LIVE-DEVIATION.md): the one door between
// the deviation check (DeviationPanel builds the part map), the viewport (colours the heightmap
// stock as it is cut) and the playback (the first live gouge on the playbar). No React here; the
// screens subscribe.
import type { LivePartMap, LivePartMapGrid } from './livePartMap'

/** The three live classes' colours (the end check's palette, colour-safe set honoured) and the
 * colour scale they pale over, as the end check's overlay does. */
export interface LiveDeviationStyle {
  readonly colours: Readonly<{ gouge: string; residual: string; match: string }>
  readonly scaleMm: number
}
/** Where the playback first showed a gouge live: program time and the operation then running. */
export interface LiveGouge { readonly atMs: number; readonly opName: string }

export interface LiveDeviationState {
  /** The heightmap engine's grid while it is on screen; null with no heightmap stock. */
  readonly grid: LivePartMapGrid | null
  /** The part map on that grid, with the style to draw it; null = Deviation off (plain stock). */
  readonly live: { readonly map: LivePartMap; readonly style: LiveDeviationStyle } | null
  /** Least stock left over the part on the stock as it now stands (#2513 rule), null when none. */
  readonly minRemainingMm: number | null
  readonly firstGouge: LiveGouge | null
}

const IDLE: LiveDeviationState = Object.freeze({ grid: null, live: null, minRemainingMm: null, firstGouge: null })
let state: LiveDeviationState = IDLE
const listeners = new Set<() => void>()

export function getLiveDeviation(): LiveDeviationState { return state }
export function subscribeLiveDeviation(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
/** Merge a change; nothing is emitted when no field changed identity. */
export function publishLiveDeviation(patch: Partial<LiveDeviationState>): void {
  const next = { ...state, ...patch }
  if ((Object.keys(patch) as (keyof LiveDeviationState)[]).every(key => Object.is(state[key], next[key]))) return
  // A new map (or none) starts a new record of where the first gouge showed.
  if ('live' in patch && patch.live?.map !== state.live?.map && !('firstGouge' in patch)) next.firstGouge = null
  state = Object.freeze(next)
  for (const listener of [...listeners]) listener()
}
export function resetLiveDeviation(): void {
  state = IDLE
  for (const listener of [...listeners]) listener()
}
/** Two grids are the same sim grid: a map built on one colours the other cell for cell. */
export function sameLiveGrid(a: LivePartMapGrid | null, b: LivePartMapGrid | null): boolean {
  return a === b || (!!a && !!b && a.nx === b.nx && a.ny === b.ny && a.x0 === b.x0 && a.y0 === b.y0 &&
    a.cellMm === b.cellMm && a.stockBottomZ === b.stockBottomZ)
}
