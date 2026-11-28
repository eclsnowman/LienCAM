// P11-10 (WO-3492): a field warning is an outline in the warning colour plus a warning sign inside
// the field, after the value. Its words are not on screen: they show on hover and while the field
// is selected, and are the field's description for assistive technology (the owner 11-25: "we can have
// the text on hover or selection ... not just take over the UI with warnings").
// Its words never run past the card or the window: when the field is hovered or focused the box is
// measured and slid back inside the nearest card (and the viewport), or flipped above the field when
// there is no room below.
import { useEffect, useRef } from 'react'
import { Icon } from '../actions/icon'

/** Space kept between the words and the card or viewport edge. */
const EDGE = 4
const CARD = '.kit-card, .kit-window, .kit-dialog, [data-ui2-card]'

/** Place `tip` (absolutely positioned under `field`) inside `bounds`. Exported for the layout test. */
export function fitWarningTip(tip: HTMLElement, field: HTMLElement): void {
  tip.style.setProperty('--tip-dx', '0px')
  tip.removeAttribute('data-tip-flip')
  tip.style.removeProperty('--tip-max')
  const card = field.closest<HTMLElement>(CARD)
  const cr = card?.getBoundingClientRect()
  const left = Math.max(EDGE, cr?.left ?? 0) + (cr ? EDGE : 0)
  const right = Math.min(window.innerWidth - EDGE, cr?.right ?? window.innerWidth) - (cr ? EDGE : 0)
  const zoom = (Reflect.get(tip, 'currentCSSZoom') as number | undefined) || 1
  tip.style.setProperty('--tip-max', `${Math.max(0, right - left) / zoom}px`)
  const r = tip.getBoundingClientRect()
  let dx = 0
  if (r.right > right) dx = right - r.right
  if (r.left + dx < left) dx = left - r.left
  tip.style.setProperty('--tip-dx', `${dx / zoom}px`)
  const f = field.getBoundingClientRect()
  const roomBelow = window.innerHeight - EDGE - r.bottom
  const flip = roomBelow < 0 && f.top - EDGE - r.height >= EDGE
  if (flip) tip.setAttribute('data-tip-flip', ''); else tip.removeAttribute('data-tip-flip')
}

export function FieldWarning({ id, text, testId }: { id: string; text: string; testId?: string }) {
  const tipRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const tip = tipRef.current
    const field = tip?.parentElement
    if (!tip || !field) return undefined
    const fit = () => fitWarningTip(tip, field)
    // a warning that appears or changes while the field is already focused shows at once: fit it now
    fit()
    field.addEventListener('mouseenter', fit)
    field.addEventListener('focusin', fit)
    window.addEventListener('resize', fit)
    return () => {
      field.removeEventListener('mouseenter', fit)
      field.removeEventListener('focusin', fit)
      window.removeEventListener('resize', fit)
    }
  }, [text])
  return (
    <>
      <span className="kit-warning-mark" data-testid={testId === undefined ? undefined : `${testId}-mark`} aria-hidden="true"><Icon id="warn" /></span>
      <span ref={tipRef} role="tooltip" id={id} className="kit-warning-tip" data-testid={testId}>{text}</span>
    </>
  )
}
