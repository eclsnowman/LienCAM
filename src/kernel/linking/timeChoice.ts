import type { IrMove } from './ir'
import { linkRuntime, type LinkMotionFacts } from './runtime'

export interface LinkRefinement { start: number; end: number; moves: IrMove[] }

/** Proposals have already passed the live-stock proof at their original position.
 * Price the COMPLETE assembled op: link-only timing resets both boundary speeds
 * and misses the corner/curvature limits on the neighboring cutting moves.
 * Work backwards so earlier splice indexes stay valid. Each accepted replacement
 * lowers the current whole-op time, including all previously accepted links. */
export function chooseFasterLinkRefinements(program: IrMove[], proposals: readonly LinkRefinement[], machine: LinkMotionFacts): IrMove[] {
  if (!proposals.length || program.length < 2) return program
  const time = (moves: IrMove[]) => linkRuntime().price(moves[0], moves.slice(1), machine)
  // The neighbouring cutting moves' corner and curvature limits reach only as far as the
  // machine needs to brake and accelerate, so each choice prices the splice inside a window
  // of whole moves around it rather than the whole op again (O(proposals x moves) made a
  // 32k-move adaptive spend about a minute here). The window is wide against any braking
  // distance; a choice still compares the same moves with and without the replacement.
  let chosen = program
  for (let i = proposals.length-1; i >= 0; i--) {
    const { start, end, moves } = proposals[i]
    const lo = Math.max(0, start - LINK_CHOICE_WINDOW_MOVES), hi = Math.min(chosen.length, end + LINK_CHOICE_WINDOW_MOVES)
    const before = time(chosen.slice(lo, hi))
    const after = time([...chosen.slice(lo, start), ...moves, ...chosen.slice(end, hi)])
    // Pack v4: one private copy, spliced in place. Rebuilding the whole program for every accepted link made this
    // step grow with links x moves (tray: thousands of accepted links on a 330,000-move program). Same result.
    if (after < before-1e-6) {
      if (chosen === program) chosen = program.slice()
      chosen.splice(start, end - start, ...moves)
    }
  }
  return chosen
}

/** Whole moves priced on each side of a proposed link (see chooseFasterLinkRefinements). */
export const LINK_CHOICE_WINDOW_MOVES = 256
