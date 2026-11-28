// WO-3384, spec 3: the kit's display policy. Conversion, locale marks and rounding stay in
// the units service; saved numbers and typed entries never pass through display rounding.
import { units, type Quantity, type UnitPrefs } from '../../../lib/units'

type DisplayOptions = { precision?: number; withUnit?: boolean; diameter?: boolean; prefs?: UnitPrefs }

export function formatKitQuantity(quantity: Quantity, value: number, options: DisplayOptions = {}): string {
  const inch = units.unitLabel('length', options.prefs) === 'in'
  const lengthPlaces = options.diameter ? (inch ? 4 : 3) : (inch ? 3 : 2)
  const precision = options.precision ?? (quantity === 'length' ? lengthPlaces
    : quantity === 'feed' || quantity === 'speed' ? 0 : undefined)
  return units.format(quantity, value, {
    withUnit: options.withUnit, precision, prefs: options.prefs,
    trim: options.diameter === true || (quantity === 'angle' && options.precision === undefined),
  })
}
