// WO-3278: TextField, Select, Segmented, Toggle and Slider. An unavailable part keeps focus,
// ignores every change and says why (./reason.tsx).
import { useId, useRef, type KeyboardEvent } from 'react'
import { formatKitQuantity } from './formatQuantity'
import type { SegmentedProps, SelectProps, SliderProps, TextFieldProps, ToggleProps } from '../types'
import { describedBy, useReason } from './reason'
import { Tooltip } from '../surfaces/tooltip'
import { Icon } from '../actions/icon'
import { FieldWarning } from './warning'

const flags = (reason: ReturnType<typeof useReason>) => ({
  'data-unavailable': reason.blocked || undefined,
  'data-lock': reason.lock || undefined,
  // an unavailable part shows its own reason; the root tooltip delegate leaves it alone, so a row's
  // data-tooltip around it never opens a second hover on top of the reason (#552)
  'data-kit-tipped': reason.blocked ? '' : undefined,
})

export function TextField(p: TextFieldProps) {
  const reason = useReason(p.availability)
  const warningId = useId()
  const warned = p.warning !== undefined && p.warning !== ''
  return (
    <span className={p.mono ? 'kit-field kit-text kit-mono' : 'kit-field kit-text'} data-kit="TextField" data-testid={p.testId} data-warning={warned || undefined} {...flags(reason)}>
      <input
        type="text"
        aria-label={p.ariaLabel}
        aria-disabled={reason.blocked || undefined}
        aria-describedby={describedBy(warned ? warningId : undefined, reason.tipId)}
        readOnly={reason.blocked}
        placeholder={p.placeholder}
        value={p.value}
        onChange={e => { if (!reason.blocked) p.onChange(e.target.value) }}
      />
      {warned && <FieldWarning id={warningId} text={p.warning ?? ''} testId={p.testId === undefined ? undefined : `${p.testId}-warning`} />}
      {reason.tip}
    </span>
  )
}

export function Select<T extends string>(p: SelectProps<T>) {
  const reason = useReason(p.availability)
  return (
    <span className="kit-field kit-select" data-kit="Select" data-testid={p.testId} {...flags(reason)}>
      <select
        data-testid={p.inputTestId}
        aria-label={p.ariaLabel}
        aria-disabled={reason.blocked || undefined}
        aria-describedby={describedBy(reason.tipId)}
        value={p.value}
        onChange={e => { if (!reason.blocked && p.options.some(o => o.value === e.target.value && !o.disabled)) p.onChange(e.target.value as T) }}
        onMouseDown={e => { if (reason.blocked) e.preventDefault() }}
        onKeyDown={e => { if (reason.blocked && e.key !== 'Tab') e.preventDefault() }}
      >
        {p.options.map(o => (
          // Native option popups cannot render the kit tooltip surface.
          // eslint-disable-next-line liencam-ui/no-title-tooltip -- Native per-option hover hints require the browser tooltip.
          <option key={o.value} value={o.value} disabled={o.disabled} title={o.hint}>{o.label}</option>
        ))}
      </select>
      <span className="kit-chevron" aria-hidden="true" />
      {reason.tip}
    </span>
  )
}

export function Segmented<T extends string>(p: SegmentedProps<T>) {
  const reason = useReason(p.availability)
  const group = useRef<HTMLSpanElement>(null)
  const checked = p.options.findIndex(o => o.value === p.value)
  const tabStop = checked >= 0 ? checked : 0
  const go = (to: number) => {
    if (reason.blocked || p.options.length === 0) return
    const at = (to + p.options.length) % p.options.length
    p.onChange(p.options[at].value)
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[at]?.focus()
  }
  const onKeyDown = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? i - 1
        : e.key === 'Home' ? 0
          : e.key === 'End' ? p.options.length - 1
            : null
    if (to === null) return
    e.preventDefault()
    go(to)
  }
  return (
    <span className="kit-field kit-segmented" data-kit="Segmented" data-testid={p.testId} {...flags(reason)}>
      <span ref={group} role="radiogroup" aria-label={p.ariaLabel} aria-describedby={describedBy(reason.tipId)} className="kit-segments">
        {p.options.map((o, i) => {
          const segment = (
            <button
              key={o.value}
              type="button"
              role="radio"
              className="kit-segment"
              aria-checked={i === checked}
              aria-disabled={reason.blocked || undefined}
              tabIndex={i === tabStop ? 0 : -1}
              data-testid={o.testId}
              onClick={() => { if (!reason.blocked) p.onChange(o.value) }}
              onKeyDown={onKeyDown(i)}
            >
              {o.icon !== undefined && <Icon id={o.icon} />}
              {o.label}
            </button>
          )
          // WO-3384: a segment with a hint shows it as the kit tooltip (every button has one)
          return o.hint === undefined ? segment : <Tooltip key={o.value} text={o.hint}>{segment}</Tooltip>
        })}
      </span>
      {reason.tip}
    </span>
  )
}

export function Toggle(p: ToggleProps) {
  const reason = useReason(p.availability)
  return (
    <span className="kit-field kit-toggle" data-kit="Toggle" data-testid={p.testId} {...flags(reason)}>
      <label className="kit-toggle-label">
        <input
          type="checkbox"
          aria-label={p.ariaLabel === p.label ? undefined : p.ariaLabel /* the visible text already names it */}
          aria-disabled={reason.blocked || undefined}
          aria-describedby={describedBy(reason.tipId)}
          data-testid={p.inputTestId}
          id={p.inputId}
          data-state={p.mixed === undefined ? undefined : p.on ? 'checked' : p.mixed ? 'mixed' : 'unchecked'}
          ref={p.mixed === undefined ? undefined : node => { if (node) node.indeterminate = p.mixed === true && !p.on }}
          value={p.inputValue}
          checked={p.on}
          onChange={e => { if (!reason.blocked) p.onChange(e.target.checked) }}
        />
        <span className="kit-box" aria-hidden="true" />
        <span className="kit-toggle-text">{p.label}</span>
      </label>
      {reason.tip}
    </span>
  )
}

export function Slider(p: SliderProps) {
  const reason = useReason(p.availability)
  const text = p.quantity === undefined ? undefined : formatKitQuantity(p.quantity, p.value)
  return (
    <span className="kit-field kit-slider" data-kit="Slider" data-testid={p.testId} {...flags(reason)}>
      <input
        type="range"
        aria-label={p.ariaLabel}
        aria-valuetext={text}
        aria-disabled={reason.blocked || undefined}
        aria-describedby={describedBy(reason.tipId)}
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        onChange={e => { if (!reason.blocked) p.onChange(e.target.valueAsNumber) }}
        onPointerDown={e => { if (reason.blocked) e.preventDefault() }}
        onKeyDown={e => { if (reason.blocked && e.key !== 'Tab') e.preventDefault() }}
      />
      {text !== undefined && <span className="kit-readout" aria-hidden="true">{text}</span>}
      {reason.tip}
    </span>
  )
}
