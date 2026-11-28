// WO-3278: the number field. Stored units in and out; the units service shows and reads them
// (user unit, locale decimal mark, a typed unit suffix converts). An entry that cannot be read
// keeps the old value and shows the service's catalogue reason (LIENCAM.md rule 11).
// P11-10: its row label drags the value (./scrub.ts); a warning is an outline plus a sign, its words on hover.
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { units } from '../../../lib/units'
import { commitEntryParameter, parseNumberEntry } from '../../../lib/units/numberEntry'
import { formatKitQuantity } from './formatQuantity'
import type { Quantity } from '../../../lib/units/types'
import { resolveMessage } from '../../../notices'
import type { MessageKey } from '../../../notices/types'
import type { NumberFieldProps } from '../types'
import { describedBy, useReason } from './reason'
import { useLabelScrub } from './scrub'
import { FieldWarning } from './warning'
import { Icon } from '../actions/icon'

/** Arrow-key step in stored units when the screen gives none. */
const DEFAULT_STEP: Readonly<Record<Quantity, number>> = {
  length: 1, angle: 1, feed: 10, speed: 100, count: 1, percent: 1, time: 1, none: 1,
}
const round = (v: number) => Math.round(v * 1e9) / 1e9

export function NumberField(p: NumberFieldProps) {
  const reason = useReason(p.availability)
  const firstMouseUp = useRef(false)
  const cancelBlur = useRef(false)
  const pendingEntry = useRef(false)
  const errorId = useId()
  const warningId = useId()
  const root = useRef<HTMLSpanElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  // B-04: a formula the part cannot work out, in the caller's own sentence (rule 11)
  const [formulaError, setFormulaError] = useState<string | null>(null)
  const takesFormula = p.onFormula !== undefined
  const formula = takesFormula && p.formula !== undefined && p.formula !== '' ? p.formula : undefined
  const valueText = p.value === null ? '' : formatKitQuantity(p.quantity, p.value, { withUnit: false, precision: p.precision, diameter: p.diameter, prefs: p.unitPrefs })
  const shown = formula ?? valueText
  const invalid = error !== null || formulaError !== null
  // P11-10: a warning is a sign after the value with its words on hover and focus, shown while the
  // entry can be read. P11-14 (owner 11-25 "do the rest the same way"): an entry that cannot be
  // read, or a formula refusal (B-04), is the red outline plus an error sign; its words float under
  // the field on hover and while it is selected, never printed into the row.
  const refusalShown = error === null && formulaError !== null
  const warningShown = !invalid && p.warning !== undefined && p.warning !== ''
  const clamp = (v: number) => Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v))

  /** True when the draft is settled (committed, empty, or none); false when it could not be read. */
  const commit = (): boolean => {
    if (draft === null || pendingEntry.current) return true
    if (reason.blocked) { setDraft(null); setError(null); setFormulaError(null); return true }
    const text = draft.trim()
    if (text === '') {
      setDraft(null)
      setError(null)
      setFormulaError(null)
      // clearing a formula keeps its last value as a plain number
      if (formula !== undefined) p.onFormula?.(null)
      else if (p.optional && p.value !== null) p.onChange(null)
      return true
    }
    if (formula !== undefined && text === formula) { setDraft(null); setFormulaError(null); return true }
    const parsed = parseNumberEntry(p.quantity, text, { prefs: p.unitPrefs })
    if (!parsed.ok) {
      if (!takesFormula) { setError(parsed.reason); return false }
      const refusal = p.onFormula?.(text) ?? null
      if (refusal !== null) { setFormulaError(refusal); return false }
      setDraft(null)
      setError(null)
      setFormulaError(null)
      return true
    }
    const apply = () => {
      setDraft(null)
      setError(null)
      setFormulaError(null)
      if (formula !== undefined) p.onFormula?.(null)
      p.onChange(clamp(parsed.value))
    }
    if (parsed.parameter !== undefined) {
      pendingEntry.current = true
      void commitEntryParameter(parsed).then(refusal => {
        if (refusal === null) apply()
        else setFormulaError(refusal)
      }).catch(error => setFormulaError(String(error))).finally(() => { pendingEntry.current = false })
    } else apply()
    return true
  }

  const nudge = (direction: 1 | -1, factor: number) => {
    // a formula owns the value: arrows do not step it
    if (formula !== undefined && draft === null) return
    const typed = draft === null ? null : parseNumberEntry(p.quantity, draft.trim(), { prefs: p.unitPrefs })
    if (typed?.parameter !== undefined) { commit(); return }
    if (typed && !typed.ok) { setError(typed.reason); return }
    const base = typed?.ok ? typed.value : p.value ?? 0
    setDraft(null)
    setError(null)
    p.onChange(clamp(round(base + direction * (p.step ?? DEFAULT_STEP[p.quantity]) * factor)))
  }

  // P11-10: drag the row's label to change the value (./scrub.ts)
  const scrubText = useRef<string | null>(null)
  const format = (v: number) => formatKitQuantity(p.quantity, v, { withUnit: false, precision: p.precision, diameter: p.diameter, prefs: p.unitPrefs })
  useLabelScrub(root, {
    enabled: !reason.blocked && formula === undefined,
    step: p.step ?? DEFAULT_STEP[p.quantity],
    clamp,
    start: () => {
      const typed = draft === null ? null : units.parse(p.quantity, draft.trim(), { prefs: p.unitPrefs })
      return typed?.ok ? typed.value : p.value ?? 0
    },
    show: v => { const text = format(v); scrubText.current = text; setDraft(text); setError(null) },
    keep: () => {
      const text = scrubText.current
      scrubText.current = null
      setDraft(null)
      if (text === null) return
      // the value kept is the one shown, so it carries the field's own decimals
      const read = units.parse(p.quantity, text, { prefs: p.unitPrefs })
      if (read.ok && read.value !== p.value) p.onChange(clamp(read.value))
    },
    cancel: () => { scrubText.current = null; setDraft(null) },
    focus: () => input.current?.focus(),
  })

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (reason.blocked) return
    switch (e.key) {
      case 'Enter': e.preventDefault(); commit(); break
      case 'Escape':
        e.preventDefault(); e.stopPropagation()
        setDraft(null); setError(null); setFormulaError(null)
        // blur fires synchronously, before React applies the draft reset.
        cancelBlur.current = true
        e.currentTarget.blur()
        cancelBlur.current = false
        break
      case 'ArrowUp': e.preventDefault(); nudge(1, e.shiftKey ? 10 : 1); break
      case 'ArrowDown': e.preventDefault(); nudge(-1, e.shiftKey ? 10 : 1); break
      case 'PageUp': e.preventDefault(); nudge(1, 10); break
      case 'PageDown': e.preventDefault(); nudge(-1, 10); break
    }
  }

  return (
    <span
      ref={root}
      className="kit-field kit-number"
      data-kit="NumberField"
      data-testid={p.testId}
      data-unavailable={reason.blocked || undefined}
      data-lock={reason.lock || undefined}
      data-invalid={invalid || undefined}
      data-formula={formula !== undefined || undefined}
      data-warning={warningShown || undefined}
      data-tooltip={takesFormula ? p.formulaHint : undefined}
    >
      {formula !== undefined && draft === null && <span className="kit-fx" data-testid={p.testId === undefined ? undefined : `${p.testId}-fx`} aria-hidden="true" />}
      <input
        ref={input}
        type="text"
        inputMode={takesFormula ? 'text' : 'decimal'}
        autoComplete="off"
        spellCheck={false}
        aria-label={p.ariaLabel}
        aria-invalid={invalid || undefined}
        aria-disabled={reason.blocked || undefined}
        aria-describedby={describedBy(invalid ? errorId : warningShown ? warningId : undefined, reason.tipId)}
        readOnly={reason.blocked}
        placeholder={p.placeholder}
        value={draft ?? shown}
        onChange={e => { if (reason.blocked) return; setDraft(e.target.value); setError(null); setFormulaError(null) }}
        onFocus={e => { e.currentTarget.select(); firstMouseUp.current = true }}
        onMouseUp={e => {
          if (!firstMouseUp.current) return
          firstMouseUp.current = false
          e.preventDefault()
        }}
        // a formula the part cannot work out keeps the typed text and its reason on screen
        onBlur={() => { firstMouseUp.current = false; if (cancelBlur.current) return; if (!commit() && !takesFormula) setDraft(null) }}
        onKeyDown={onKeyDown}
      />
      {formula !== undefined && draft === null && valueText !== '' && (
        <span className="kit-formula-value" data-testid={p.testId === undefined ? undefined : `${p.testId}-value`}>= {valueText}</span>
      )}
      {warningShown && <FieldWarning id={warningId} text={p.warning ?? ''} testId={p.testId === undefined ? undefined : `${p.testId}-warning`} />}
      <span className="kit-unit" aria-hidden="true">{units.unitLabel(p.quantity, p.unitPrefs)}</span>
      {invalid && <span className="kit-warning-mark" data-tone="error" data-testid={p.testId === undefined ? undefined : `${p.testId}-error-mark`} aria-hidden="true"><Icon id="warn" /></span>}
      {error !== null && <span role="alert" id={errorId} className="kit-error">{resolveMessage(error)}</span>}
      {refusalShown && <span role="alert" id={errorId} className="kit-error" data-formula="" data-testid={p.testId === undefined ? undefined : `${p.testId}-refusal`}>{formulaError}</span>}
      {reason.tip}
    </span>
  )
}
