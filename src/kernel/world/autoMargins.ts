// P7-20: an auto stock's margin on each side. Sides it does not name take its one Sides margin
// (autoOffsetXY), so a stock saved before per-side margins pads exactly as it always did.
// Pure and type-only so the kernel, the store and the card all read the same rule.
import type { AutoStockSides } from '../../types'

export type AutoSideKey = keyof AutoStockSides
export const AUTO_SIDE_KEYS: readonly AutoSideKey[] = ['left', 'right', 'front', 'back']

export interface AutoMarginSource {
  readonly autoOffsetXY: number
  readonly autoOffsetSides?: AutoStockSides
}

/** left = -X, right = +X, front = -Y, back = +Y; each falls back to the one Sides margin. */
export function autoSideMargins(o: AutoMarginSource): AutoStockSides {
  const s = o.autoOffsetSides
  const pick = (k: AutoSideKey): number => {
    const v = s?.[k]
    return typeof v === 'number' && Number.isFinite(v) ? v : o.autoOffsetXY
  }
  return { left: pick('left'), right: pick('right'), front: pick('front'), back: pick('back') }
}

/** Pad an XY box by the per-side margins (Z untouched). */
export function padXyBySides<T extends { min: { x: number; y: number }; max: { x: number; y: number } }>(
  box: T,
  o: AutoMarginSource,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const m = autoSideMargins(o)
  return { minX: box.min.x - m.left, minY: box.min.y - m.front, maxX: box.max.x + m.right, maxY: box.max.y + m.back }
}

/** The store patch a side edit makes. Four equal sides save as the one Sides margin with no
 *  per-side record, so a stock nobody split keeps the saved shape it always had. */
export function sideMarginsPatch(
  o: AutoMarginSource,
  edit: Partial<AutoStockSides>,
): { autoOffsetXY: number; autoOffsetSides: AutoStockSides | undefined } {
  const next = { ...autoSideMargins(o), ...edit }
  const equal = next.left === next.right && next.left === next.front && next.left === next.back
  return equal ? { autoOffsetXY: next.left, autoOffsetSides: undefined } : { autoOffsetXY: o.autoOffsetXY, autoOffsetSides: next }
}

/** The four margin fields an auto stock carries (named item, else the scene's catch-all). */
export function autoOffsetsOf(o: AutoMarginSource & { readonly autoOffsetZTop: number; readonly autoOffsetZBottom?: number }) {
  return {
    autoOffsetXY: o.autoOffsetXY,
    autoOffsetZTop: o.autoOffsetZTop,
    autoOffsetZBottom: o.autoOffsetZBottom ?? 0,
    ...(o.autoOffsetSides ? { autoOffsetSides: o.autoOffsetSides } : {}),
  }
}
