// WO-3298: the program bar's own actions (Fit trace, Park + clamp). In a wide window they sit in the
// bar; in a compact one they fold behind one "more" button at the bar's end (M1 c6), one step away,
// and the same buttons open from it. Which applies is CSS (the Run layout's size class).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Glyph } from '../../components/kit/actions/Glyph'
import { useStayInWindow } from '../../components/kit/surfaces/anchored'
import { useText } from '../../i18n'

export function ProgramBarMore({ children }: { children: ReactNode }) {
  const t = useText('ui2-control.wo3298')
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement | null>(null)
  // the open list stays inside the window (kit anchored rule); closed, it is in the bar or hidden
  const items = useRef<HTMLSpanElement | null>(null)
  useStayInWindow(items, open)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', away)
    return () => window.removeEventListener('pointerdown', away)
  }, [open])
  return (
    <span
      className="ui2-bar-more"
      ref={ref}
      data-open={open || undefined}
      onKeyDown={e => { if (open && e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }}
    >
      <button
        type="button"
        className="modal-btn modal-btn-ghost ui2-bar-more-toggle"
        data-testid="ui2-program-more"
        aria-expanded={open}
        aria-label={t('more')}
        data-tooltip={t('more')}
        onClick={() => setOpen(v => !v)}
      >
        <Glyph id="more" size={14} />
      </button>
      <span ref={open ? items : undefined} className="ui2-bar-more-items" onClick={() => setOpen(false)}>{children}</span>
    </span>
  )
}
