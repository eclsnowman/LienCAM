// WO-3384 (design W2b, spec v1.1 6.5 and 7.2): the kit parts every card is built from, so two cards
// never draw the same case two ways: the empty state, a read-only value with its action, and notes.
// Looks live in surfaces.css on the token custom properties.
import { useId, useLayoutEffect, useRef } from 'react'
import type { EmptyStateProps, NotesProps, ReadOnlyValueProps } from '../types'
import { Button } from '../actions/Button'
import { Glyph } from '../actions/Glyph'
import { Tooltip } from './tooltip'

/** Spec 7.2: one line in --tx2, then the one command that fills the place, as a secondary button. */
export function EmptyState(p: EmptyStateProps) {
  return (
    <div className="kit-empty" data-kit="EmptyState" data-testid={p.testId}>
      <p className="kit-empty-line">{p.line}</p>
      {p.command !== undefined && (
        <Button
          kind="momentary" form="text" emphasis="secondary" label={p.command.label} onPress={p.command.onPress}
          availability={p.command.availability} commandId={p.command.commandId}
          testId={p.testId === undefined ? undefined : `${p.testId}-command`}
        />
      )}
    </div>
  )
}

/** Spec 6.5: the value as a stat value, and its one action as an icon button right beside it. */
export function ReadOnlyValue(p: ReadOnlyValueProps) {
  return (
    <span className="kit-readonly" data-kit="ReadOnlyValue" data-testid={p.testId}>
      <span className="kit-readonly-value" data-tooltip={p.value}>{p.value}</span>
      {p.action !== undefined && (
        <Tooltip text={p.action.label}>
          <button
            type="button" className="kit-readonly-action" aria-label={p.action.label} onClick={p.action.onPress}
            data-testid={p.testId === undefined ? undefined : `${p.testId}-action`}
          >
            <Glyph id={p.action.glyph} size={14} />
          </button>
        </Tooltip>
      )}
    </span>
  )
}

/** Spec 6.5: notes take the card's width under their label; 3 lines, growing to 8, then scrolling. */
export function Notes(p: NotesProps) {
  const id = useId()
  const area = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const fit = () => {
      // Reset before measuring so removing text can shrink the field too. CSS clamps it to 3-8
      // lines; scrollHeight includes both saved newlines and lines wrapped by the card's width.
      el.style.setProperty('--kit-notes-height', '0px')
      const css = getComputedStyle(el)
      const border = (Number(css.borderTopWidth.replace('px', '')) || 0) + (Number(css.borderBottomWidth.replace('px', '')) || 0)
      el.style.setProperty('--kit-notes-height', `${el.scrollHeight + border}px`)
    }
    fit()
    let width = el.clientWidth
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (el.clientWidth !== width) { width = el.clientWidth; fit() }
    })
    observer?.observe(el)
    let active = true
    void document.fonts?.ready.then(() => { if (active) fit() })
    return () => { active = false; observer?.disconnect() }
  }, [p.value])
  return (
    <div className="kit-notes" data-kit="Notes" data-testid={p.testId}>
      <label className="kit-notes-label" htmlFor={id}>{p.label}</label>
      <textarea
        ref={area} id={id} className="kit-notes-field" value={p.value} placeholder={p.placeholder} rows={3} onChange={e => p.onChange(e.currentTarget.value)}
        data-testid={p.testId === undefined ? undefined : `${p.testId}-field`}
      />
    </div>
  )
}
