// WO-3302: the property rows of the Tool card and the Holder card (a label and one kit control),
// and the items of the cards' menus.
import { NumberField, PropRow, Select, TextField, type SelectOption } from '../../components/kit'
import { WarnSign } from '../../components/kit/inputs/WarnSign'
import type { Quantity } from '../../lib/units/types'

export function NumRow(p: {
  id: string
  testId?: string
  label: string
  value: number | null
  quantity: Quantity
  onChange(value: number | null): void
  min?: number
  step?: number
  precision?: number
  diameter?: boolean
  optional?: boolean
  /** What the field means: the help glyph's tooltip beside the label (no prose under rows). */
  help?: string
}) {
  return (
    <PropRow label={p.label} help={p.help === undefined ? undefined : { text: p.help, label: p.label }}>
      <NumberField
        testId={p.testId ?? `tl-f-${p.id}`} ariaLabel={p.label} value={p.value} quantity={p.quantity} onChange={p.onChange}
        min={p.min} step={p.step} precision={p.precision} diameter={p.diameter} optional={p.optional}
      />
    </PropRow>
  )
}

export function TextRow(p: { id: string; testId?: string; label: string; value: string; placeholder?: string; onChange(value: string): void }) {
  return (
    <PropRow label={p.label}>
      <TextField testId={p.testId ?? `tl-f-${p.id}`} ariaLabel={p.label} value={p.value} placeholder={p.placeholder} onChange={p.onChange} />
    </PropRow>
  )
}

export function SelectRow<T extends string>(p: { id: string; label: string; value: T; options: readonly SelectOption<T>[]; onChange(value: T): void; help?: string; warning?: string }) {
  return (
    <PropRow label={p.label} help={p.help === undefined ? undefined : { text: p.help, label: p.label }}>
      <Select testId={`tl-f-${p.id}`} ariaLabel={p.label} value={p.value} options={p.options} onChange={p.onChange} />
      {p.warning !== undefined && <WarnSign testId={`tl-f-${p.id}-warning`} text={p.warning} />}
    </PropRow>
  )
}

export function MenuItem({ id, label, onPress }: { id: string; label: string; onPress(): void }) {
  return <button type="button" role="menuitem" className="tl-menuitem kit-menuitem" data-testid={`tl-menu-${id}`} onClick={onPress}>{label}</button>
}
