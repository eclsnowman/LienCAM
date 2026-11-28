import type { OperationType } from '../../types'
import type { OperatorPlaneOverrides, SmartHeightIntentOwner } from '../cam/smartHeights/types'

// Design parts D4 (new UI): a 2D part is flat profiles with no height of its own, so an operation
// on one cannot take its heights from the part. It starts at the stock top and cuts through the
// stock bottom, and the person can set each edge to the stock top, a height, or the stock bottom.
// No new height engine: the picks are the operator's Top/Bottom Height rows (plane overrides) the
// Smart Height resolver already applies over any policy. A pure reading the UI calls; the engine
// stays in src/lib/cam.

type FlatReference = 'stock_top' | 'wcs_plane' | 'stock_bottom'

/** Where one edge (top or bottom) of a cut on a 2D part sits. */
export type FlatHeightAt = 'stock_top' | 'height' | 'stock_bottom'

export interface FlatHeightPick {
  readonly at: FlatHeightAt
  /** For a stock face: the offset from it in mm (up is +). For 'height': the WCS Z in mm. */
  readonly valueMm: number
}

export interface FlatPartHeights {
  readonly top: FlatHeightPick
  readonly bottom: FlatHeightPick
  /** The person chose these (else they are the 2D defaults). */
  readonly byUser: boolean
}

/** The operation types that take a 2D part's heights: the profile family (outline, pocket and
 *  2D adaptive), which cut a closed shape down from a top to a bottom. */
export const FLAT_PART_HEIGHT_TYPES: ReadonlySet<string> = new Set<OperationType>([
  'contour_2d', 'pocket_2d', 'adaptive_clearing_2d',
])

/** How far a cut on a 2D part goes past the stock bottom by default, so the part comes free. */
export const FLAT_PART_THROUGH_MM = 0.5

/** A geometry row that is a 2D part: flat curves (a sketch, DXF or SVG), or a part made in Design
 *  that has no body yet. */
export function isFlatPartGeometry(geometry: { readonly type: string; readonly modelBody?: unknown } | undefined): boolean {
  if (!geometry) return false
  return geometry.type === 'curves_2d' || (geometry.type === 'model' && geometry.modelBody === undefined)
}

/** A new operation on a 2D part: from the stock top, through the stock bottom. */
export function flatPartHeightDefaults(): FlatPartHeights {
  return {
    top: { at: 'stock_top', valueMm: 0 },
    bottom: { at: 'stock_bottom', valueMm: -FLAT_PART_THROUGH_MM },
    byUser: false,
  }
}

/** The value an edge takes when its pick changes: a stock face starts on the face (the bottom
 *  starts through it by the default), a height starts where the edge is now (its WCS Z). */
export function flatPickValue(edge: 'top' | 'bottom', at: FlatHeightAt, currentWcsMm: number | undefined): number {
  if (at === 'height') return Number.isFinite(currentWcsMm) ? currentWcsMm! : 0
  return edge === 'bottom' && at === 'stock_bottom' ? -FLAT_PART_THROUGH_MM : 0
}

const FLAT_REFERENCE: Readonly<Record<FlatHeightAt, FlatReference>> = {
  stock_top: 'stock_top', height: 'wcs_plane', stock_bottom: 'stock_bottom',
}

/** The picks as the Smart Height plane overrides (the Top/Bottom Height rows). Defaults belong to
 *  the operation's policy; a person's picks are theirs. */
export function flatPartPlaneOverrides(heights: FlatPartHeights): OperatorPlaneOverrides {
  const owner: SmartHeightIntentOwner = heights.byUser ? { kind: 'user_override' } : { kind: 'operation_policy' }
  const plane = (pick: FlatHeightPick) => ({ reference: FLAT_REFERENCE[pick.at], offsetMm: pick.valueMm, owner })
  return { top: plane(heights.top), bottom: plane(heights.bottom) }
}

/** The picks a stored operation's plane overrides hold, or undefined when they are not a 2D
 *  part's picks (another reference, or one edge missing). */
export function flatPartHeightsFromOverrides(overrides: OperatorPlaneOverrides | undefined): FlatPartHeights | undefined {
  const pick = (plane: OperatorPlaneOverrides['top']): FlatHeightPick | undefined => {
    if (!plane || !Number.isFinite(plane.offsetMm)) return undefined
    const at = (Object.keys(FLAT_REFERENCE) as FlatHeightAt[]).find(key => FLAT_REFERENCE[key] === plane.reference)
    return at ? { at, valueMm: plane.offsetMm } : undefined
  }
  const top = pick(overrides?.top)
  const bottom = pick(overrides?.bottom)
  if (!top || !bottom) return undefined
  const byUser = overrides?.top?.owner.kind === 'user_override' || overrides?.bottom?.owner.kind === 'user_override'
  return { top, bottom, byUser }
}
