// Spec S1 / L7: modelled workholding is part of every link proof.
// The kernel holds no fixture model. The caller that owns the request resolves its clamps,
// vises and fixtures once (today's assembly reach check in holderClearanceGate) and hands
// the linker this one port. A link the port rejects is never published.

type Point = { x: number; y: number; z: number }

export interface LinkWorkholdingProof {
  /** True only when the whole tool assembly, moving from `from` through `route` in straight
   *  lines, keeps the operation's allowance from every modelled clamp, vise and fixture. */
  clear(from: Point, route: readonly Point[]): boolean
}

/** One answer for a route, with or without a port. No port means no workholding is modelled. */
export function workholdingClear(proof: LinkWorkholdingProof | undefined, from: Point, route: readonly Point[]): boolean {
  return !proof || route.length === 0 || proof.clear(from, route)
}
