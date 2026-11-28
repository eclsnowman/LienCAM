// C-08 (11-03 workflow review): the reach trim's one fact about an operation, said the way the
// operator reads it. The trim works on the worker's moves, which sit in the setup's world frame,
// so its Z numbers came out offset from the operation's own Heights (a plate's V-carve "reached
// Z 11.25 of Z 11" while its card said bottom -8). And a trim that only cut a stretch of path
// short, with the full depth still reached, was called "Stopped short" too. Pure, no I/O.
import type { OperationReachShortfall } from './holderClearanceGate'

/** A reached depth this close to the asked one is the asked depth (float noise, not a stop). */
export const REACH_DEPTH_TOLERANCE_MM = 0.01

/** The shortfall in the operation's WCS: the frame its Heights are typed in. */
export function reachShortfallInWcs(shortfall: OperationReachShortfall, wcsZ: number): OperationReachShortfall {
  if (!Number.isFinite(wcsZ) || wcsZ === 0) return shortfall
  return { ...shortfall, reachedZ: shortfall.reachedZ - wcsZ, askedZ: shortfall.askedZ - wcsZ }
}

/** True only when the deepest cut kept is above the deepest cut asked for, beyond the tolerance. */
export function isDepthShort(shortfall: OperationReachShortfall): boolean {
  return shortfall.reachedZ - shortfall.askedZ > REACH_DEPTH_TOLERANCE_MM
}
