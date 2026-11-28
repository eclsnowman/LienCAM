import type { ToolpathMove } from '../../types'

/** IR uses the named coordinate pair for winding; G18 swaps it at emission. */
export function arcAxes(arc: Pick<ToolpathMove, 'arcPlane'>) {
  switch (arc.arcPlane) {
    case 'xz': return { u: 'x', v: 'z', w: 'y', cu: 'cx', cv: 'cz', word: 'G18' } as const
    case 'yz': return { u: 'y', v: 'z', w: 'x', cu: 'cy', cv: 'cz', word: 'G19' } as const
    default: return { u: 'x', v: 'y', w: 'z', cu: 'cx', cv: 'cy', word: 'G17' } as const
  }
}
