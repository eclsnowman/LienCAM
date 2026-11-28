// LATER-46: a Select whose list is grouped under headings (the material list). The list is drawn by the
// app, not the system: bold group headings, the kit menu row, a height that never passes 320 px
// (it scrolls inside), and placement inside the window by the kit's one rule (anchored.ts).
import { createPortal } from 'react-dom'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { SelectProps } from '../types'
import { useStayInWindow } from '../surfaces/anchored'
import { describedBy, useReason } from './reason'

export function GroupedSelect<T extends string>(p: SelectProps<T>) {
  const reason = useReason(p.availability)
  const [open, setOpen] = useState(false)
  const field = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const listId = useId()
  const current = p.options.find(o => o.value === p.value)
  const groups = [...new Set(p.options.map(o => o.group))]

  useLayoutEffect(() => {
    if (!open || !button.current) return
    const r = button.current.getBoundingClientRect(), el = list.current
    if (!el) return
    // placed from the field before paint; the kit's one window rule (useStayInWindow) then keeps it on screen
    el.style.left = `${r.left}px`; el.style.top = `${r.bottom + 2}px`; el.style.minWidth = `${r.width}px`
  }, [open])
  useStayInWindow(list, open, field)
  useEffect(() => {
    if (!open) return
    const target = list.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list.current?.querySelector<HTMLElement>('[role="option"]')
    // scroll the list itself (never an ancestor) so the chosen row sits mid-list, then focus it
    if (scroller.current && target) scroller.current.scrollTop = Math.max(0, target.offsetTop - scroller.current.clientHeight / 2)
    target?.focus({ preventScroll: true })
    const away = (e: PointerEvent) => { if (!field.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) setOpen(false) }
    const close = () => setOpen(false)
    document.addEventListener('pointerdown', away, true)
    window.addEventListener('resize', close)
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('resize', close) }
  }, [open])

  const pick = (value: T) => { setOpen(false); button.current?.focus(); if (!reason.blocked && value !== p.value) p.onChange(value) }
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled="true"])') ?? [])]
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = rows(), i = all.indexOf(document.activeElement as HTMLElement)
    const go = (to: number) => { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, to))]?.focus() }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(all.length - 1)
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); button.current?.focus() }
    else if (e.key === 'Tab') setOpen(false)
  }
  return (
    <span ref={field} className="kit-field kit-select kit-gselect" data-kit="GroupedSelect" data-testid={p.testId} data-unavailable={reason.blocked || undefined} data-lock={reason.lock || undefined} data-kit-tipped={reason.blocked ? '' : undefined}>
      <button
        ref={button} type="button" role="combobox" data-testid={p.inputTestId}
        aria-label={p.ariaLabel} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-disabled={reason.blocked || undefined} aria-describedby={describedBy(reason.tipId)}
        onClick={() => { if (!reason.blocked) setOpen(o => !o) }}
        onKeyDown={e => { if (!reason.blocked && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setOpen(true) } }}
      >{current?.label ?? ''}</button>
      <span className="kit-chevron" aria-hidden="true" />
      {reason.tip}
      {open && createPortal(
        <div ref={list} id={listId} role="listbox" aria-label={p.ariaLabel} className="kit-gselect-list" onKeyDown={onListKey}>
          <div ref={scroller} className="kit-gselect-scroll">
          {groups.map((group, g) => (
            <div key={group ?? `none-${g}`} role="group" aria-label={group} className="kit-gselect-group">
              {group !== undefined && <div className="kit-menucaption kit-gselect-caption" aria-hidden="true">{group}</div>}
              {p.options.filter(o => o.group === group).map(o => (
                <button key={o.value} type="button" role="option" className="kit-menuitem" aria-selected={o.value === p.value}
                  data-current={o.value === p.value} aria-disabled={o.disabled || undefined}
                  onClick={() => { if (!o.disabled) pick(o.value) }}>{o.label}</button>
              ))}
            </div>
          ))}
          </div>
        </div>,
        // outside the panel the field sits in, so no panel clips or restacks it
        field.current?.closest('[data-ui2]') ?? document.body,
      )}
    </span>
  )
}
