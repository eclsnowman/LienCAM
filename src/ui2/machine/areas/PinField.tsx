// WO-3390 (design W3-3): one wired pin of the machine definition (port, pin and polarity) from the
// kit, for every definition area that states a pin (outputs, charge pump, e-stop, drive faults,
// probe inputs). The same record the classic port/pin/negate boxes edited: port and pin 0 mean
// unassigned (shown empty), and a polarity nobody stated (negate null) selects neither choice until
// one is picked; it is never written back as a guess. An unassigned pin whose polarity is owned by
// a generic settings box (polarityBox) shows that polarity read-only, with the box named in its
// reason; a validation problem is shown under the pin, in the pin's own place, never as a banner.
import { useText } from '../../../i18n'
import { NumberField, Segmented, WarnSign } from '../../../components/kit'
import type { PinRef } from '../../../types'

export function PinField({ name, testId, value, onChange, problem, polarityBox, compact = false }: {
  name: string
  testId: string
  value: PinRef
  onChange(pin: PinRef): void
  /** A validation complaint about this pin, shown under it. */
  problem?: string
  /** The key of the generic settings box that owns this pin's polarity while it is unassigned. */
  polarityBox?: string
  /** In a table cell: no captions, the column head names the parts. */
  compact?: boolean
}) {
  const t = useText('ui2-machine-areas.wo3390')
  const polarity = value.negate === null ? 'unstated' : value.negate ? 'low' : 'high'
  const elsewhere = polarityBox !== undefined
  const pin = (
    <span
      className="ui2-machine-pin" data-compact={compact ? '' : undefined} data-testid={testId} data-wired="" data-polarity={polarity}
      data-pin-problem={problem === undefined ? undefined : ''} data-negate-elsewhere={elsewhere ? '' : undefined}
    >
      <span className="ui2-machine-pin-part">
        {!compact && <span className="ui2-machine-pin-cap">{t('port')}</span>}
        <NumberField
          testId={`${testId}-port`} ariaLabel={t('portOf', { name })} quantity="count" precision={0} optional min={0} placeholder={t('notSet')}
          value={value.port === 0 ? null : value.port} onChange={v => onChange({ ...value, port: v === null ? 0 : Math.round(v) })}
        />
      </span>
      <span className="ui2-machine-pin-part">
        {!compact && <span className="ui2-machine-pin-cap">{t('pin')}</span>}
        <NumberField
          testId={`${testId}-pin`} ariaLabel={t('pinOf', { name })} quantity="count" precision={0} optional min={0} placeholder={t('notSet')}
          value={value.pin === 0 ? null : value.pin} onChange={v => onChange({ ...value, pin: v === null ? 0 : Math.round(v) })}
        />
      </span>
      <span className="ui2-machine-pin-part">
        {!compact && <span className="ui2-machine-pin-cap">{t('active')}</span>}
        <Segmented
          testId={`${testId}-polarity`} ariaLabel={t('polarityOf', { name })} value={polarity}
          options={[{ value: 'high', label: t('activeHigh') }, { value: 'low', label: t('activeLow') }]}
          availability={elsewhere ? { ready: false, reason: 'ui2-machine-areas.wo3390:polarityElsewhere', params: { box: polarityBox } } : undefined}
          onChange={v => { if (!elsewhere) onChange({ ...value, negate: v === 'low' }) }}
        />
      </span>
    </span>
  )
  if (problem === undefined) return pin
  return (
    <span className="ui2-machine-pin-wrap">
      {pin}
      {/* P11-14 (owner 11-25): a pin clash is a sign after the pin, its words on hover */}
      <WarnSign tone="error" className="ui2-machine-pin-problem" testId={`${testId}-problem`} text={problem} />
    </span>
  )
}
