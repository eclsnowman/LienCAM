// P7 (the owner 11-25): a Chamfer's tip offset field warns, as an icon with hover text (P11-10),
// when its last generate held the tip offset lower than asked, or when the typed value stops the
// cut short where a smaller one would cut the whole edge. Nothing is printed on the card.
import { textFor } from '../../i18n'
import { units } from '../../lib/units'
import type { ChamferParams } from '../../lib/cam/types'
import type { Operation } from '../../types'

const say = textFor('chamfer-tip-offset')
const mm = (v: number) => units.format('length', v, { precision: 2 })

/** The field's warning for this operation, or null. Only a report that matches the field as it
 *  stands now speaks: an edit since the generate silences it until the next one. */
export function chamferTipWarning(op: Pick<Operation, 'type' | 'params' | 'chamferTipOffset'>): string | null {
  const report = op.chamferTipOffset
  if (op.type !== 'chamfer' || !report?.limitedBy || report.limitedBy.length === 0) return null
  const params = op.params as unknown as ChamferParams
  const auto = params.tipOffsetAuto === true
  if (report.auto !== auto) return null
  if (!auto && Math.abs(report.usedMm - params.tipOffset) > 1e-6) return null
  const what = report.limitedBy.map(block => say(block)).join(say('and'))
  if (auto) return say('auto', { value: mm(report.usedMm), what })
  if (report.clearMm === undefined) return null
  return say('typed', { what, clear: mm(report.clearMm) })
}
