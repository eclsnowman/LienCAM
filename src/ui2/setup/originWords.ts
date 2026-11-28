// Review C-18: the work zero is named by where it is. A stock-corner binding on the middle of the
// 3 x 3 grid is the stock centre, and one on the middle of a side is a side centre, not a corner.
import { originKindOf } from '../../store/slices/setup'
import type { Setup } from '../../types'

export type OriginWordKey = 'originCorner' | 'originCentre' | 'originEdge' | 'originVertex' | 'originHole' | 'originManual'

/** The ui2-setup.wo3294 key that names where this setup's work zero sits. */
export function originWordKey(setup: Setup): OriginWordKey {
  const kind = originKindOf(setup)
  if (kind !== 'corner') return kind === 'vertex' ? 'originVertex' : kind === 'hole' ? 'originHole' : 'originManual'
  const b = setup.wcs.originBinding
  const row = b?.kind === 'stock_corner' ? b.cornerRow : setup.wcs.cornerRow
  const col = b?.kind === 'stock_corner' ? b.cornerCol : setup.wcs.cornerCol
  if (row === 1 && col === 1) return 'originCentre'
  if (row === 1 || col === 1) return 'originEdge'
  return 'originCorner'
}
