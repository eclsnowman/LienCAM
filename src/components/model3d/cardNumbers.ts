// Order A review: the Form and Relief cards show their numbers trimmed, as the old palettes did
// ("20", "0.5", "360", never "20.00"). Fixed decimals are for DROs only. The kit field takes a
// decimal count, so each field asks for the fewest places that still show its value exactly.
import { units } from '../../lib/units'
import type { Quantity } from '../../lib/units/types'

const MM_PER_INCH = 25.4

/** The fewest decimal places (up to `max`) that show `value` as the field will display it. */
export function trimmedPlaces(quantity: Quantity, value: number | null, max: number): number {
  if (value === null || !Number.isFinite(value)) return max
  const shown = quantity === 'length' && units.unitLabel('length') === 'in' ? value / MM_PER_INCH : value
  for (let places = 0; places < max; places++) {
    const scaled = shown * 10 ** places
    if (Math.abs(scaled - Math.round(scaled)) < 1e-6 * Math.max(1, Math.abs(scaled))) return places
  }
  return max
}

/** A value in a section summary: its unit, no trailing zeros. */
export function trimmedText(quantity: Quantity, value: number, max = 3): string {
  return units.format(quantity, value, { precision: max, trim: true })
}
