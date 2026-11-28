import type { IrMove } from './ir'
import type { LinkMotionFacts } from './runtime'
type Point = { x: number; y: number; z: number }

/** G1 travel is vector feed: each moving axis must fit its machine velocity.
 * Cutting feeds remain owned by the cutting planner. Round down to whole mm/min
 * so a post rounding F to zero or more metric decimals cannot exceed the cap. */
export function clampLinkFeeds(from: Point, moves: readonly IrMove[], machine: LinkMotionFacts): IrMove[] {
  const caps = machine.maxVelocityMmMin ?? machine.motion?.maxVelocityMmMin
  let a = from
  return moves.map(move => {
    let result = move
    if (caps && move.t === 'feed' && (move.role === 'link' || move.role === 'rapid')) {
      const length = Math.hypot(move.x-a.x, move.y-a.y, move.z-a.z)
      const feed = move.f ?? machine.feeds?.feedRate ?? machine.feedRate
      let limited = feed
      for (const axis of ['x', 'y', 'z'] as const) {
        const delta = Math.abs(move[axis]-a[axis]), cap = caps[axis]
        if (delta > 1e-12 && cap !== undefined && Number.isFinite(cap) && cap > 0)
          limited = Math.min(limited, cap*length/delta)
      }
      if (limited < feed) result = { ...move, f: Math.floor(limited) || limited }
    }
    a = move
    return result
  })
}
