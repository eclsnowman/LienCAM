// P11-10 (WO-3492): drag a number field's row label to change its value. Dragging right raises it,
// left lowers it: one step per few pixels, Shift for a tenth of a step, Ctrl (or Cmd) for ten
// steps. The field shows the value as it moves and keeps it on release; Escape puts the old value
// back. The value kept is the one the field shows, so a drag never sets more decimals than the
// field has. A press without a drag puts the caret in the field.
import { useEffect, useRef, type RefObject } from 'react'

/** Pixels of pointer travel per step. */
export const SCRUB_PX_PER_STEP = 4
/** Travel before a press becomes a drag (a smaller move is a click on the label). */
export const SCRUB_START_PX = 3
export const SCRUB_FINE = 0.1
export const SCRUB_COARSE = 10

/** The step multiplier for the keys held: Shift fine, Ctrl or Cmd coarse. */
export function scrubFactor(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): number {
  if (e.shiftKey) return SCRUB_FINE
  if (e.ctrlKey || e.metaKey) return SCRUB_COARSE
  return 1
}

export interface ScrubTarget {
  /** False while the field cannot be scrubbed (unavailable, or a formula drives it). */
  readonly enabled: boolean
  /** The value a drag starts from, in stored units. */
  start(): number
  readonly step: number
  clamp(v: number): number
  /** Show a value while the drag moves (not yet kept). */
  show(v: number): void
  /** Keep what is shown (release). */
  keep(): void
  /** Drop what is shown (Escape). */
  cancel(): void
  /** A press with no drag. */
  focus(): void
}

const ROW = '.kit-proprow'
const LABEL = '.kit-proprow-label'
const SCRUBBING = 'data-kit-scrubbing'

/** The row whose label scrubs this field: its property row when the field is the row's only number. */
export function scrubRowOf(field: HTMLElement | null): HTMLElement | null {
  const row = field?.closest<HTMLElement>(ROW) ?? null
  if (row === null) return null
  return row.querySelectorAll('.kit-number').length === 1 ? row : null
}

/** Wire the label of the field's property row; `field` is the field's root element. */
export function useLabelScrub(field: RefObject<HTMLElement | null>, target: ScrubTarget): void {
  const latest = useRef(target)
  latest.current = target
  // mark the row so its label shows the drag cursor; read on every render (the row's fields change)
  useEffect(() => {
    const row = scrubRowOf(field.current)
    if (row === null) return
    if (target.enabled) row.setAttribute('data-scrub', '')
    else row.removeAttribute('data-scrub')
  })
  useEffect(() => {
    const row = field.current?.closest<HTMLElement>(ROW)
    if (row == null) return
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary) return
      const label = e.target instanceof Element ? e.target.closest<HTMLElement>(LABEL) : null
      // the label itself, not its help glyph
      if (label === null || label.parentElement !== row) return
      if (e.target instanceof Element && e.target.closest('button, a, [role="button"]') !== null) return
      if (scrubRowOf(field.current) !== row || !latest.current.enabled) return
      e.preventDefault()
      const t = latest.current
      const startX = e.clientX
      let lastX = e.clientX
      // the drag moves in whole steps of the speed held, counted from where that speed began, so the
      // value never jumps to a round number: Shift or Ctrl pressed mid-drag starts counting again
      let anchor = t.start()
      let raw = anchor
      let shown = anchor
      let factor = 1
      let dragging = false
      const id = e.pointerId
      try { label.setPointerCapture(id) } catch { /* jsdom, or the pointer is gone */ }
      const move = (m: PointerEvent) => {
        if (m.pointerId !== id) return
        if (!dragging) {
          if (Math.abs(m.clientX - startX) < SCRUB_START_PX) return
          dragging = true
          lastX = startX
          factor = scrubFactor(m)
          document.documentElement.setAttribute(SCRUBBING, '')
        }
        const s = latest.current
        const now = scrubFactor(m)
        if (now !== factor) { factor = now; anchor = shown; raw = shown }
        const unit = s.step * factor
        raw = s.clamp(raw + ((m.clientX - lastX) / SCRUB_PX_PER_STEP) * unit)
        lastX = m.clientX
        shown = s.clamp(anchor + Math.round((raw - anchor) / unit) * unit)
        s.show(shown)
      }
      const end = (keep: boolean) => {
        label.removeEventListener('pointermove', move)
        label.removeEventListener('pointerup', up)
        label.removeEventListener('pointercancel', lost)
        window.removeEventListener('keydown', key, true)
        document.documentElement.removeAttribute(SCRUBBING)
        try { label.releasePointerCapture(id) } catch { /* already released */ }
        if (!dragging) { if (keep) latest.current.focus(); return }
        if (keep) latest.current.keep()
        else latest.current.cancel()
      }
      const up = (u: PointerEvent) => { if (u.pointerId === id) end(true) }
      const lost = (u: PointerEvent) => { if (u.pointerId === id) end(false) }
      const key = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); end(false) } }
      label.addEventListener('pointermove', move)
      label.addEventListener('pointerup', up)
      label.addEventListener('pointercancel', lost)
      window.addEventListener('keydown', key, true)
    }
    row.addEventListener('pointerdown', onDown)
    return () => row.removeEventListener('pointerdown', onDown)
  }, [field])
}
