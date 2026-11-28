// WO-3304: the drop-down the app bar uses for File and Help: an icon button that opens the kit's one
// menu card (the right-click menu's: icon, label, shortcut, a rule between bands, arrow keys, Escape
// and a press outside close it). It opens under the button.
import { useRef, useState } from 'react'
import { Button, ContextMenu, Tooltip, type ContextMenuItem } from '../../components/kit'
import './home.css'

export function PopMenu({ testId, label, icon, items, dot, onOpen }: {
  testId: string
  label: string
  /** The button is an icon alone (its label is the tooltip and the accessible name). */
  icon: string
  /** The rows; a different `band` from the row above draws a rule between them. */
  items: (close: () => void) => readonly ContextMenuItem[]
  /** A dot on the button: the update offer, or (tone alert, red) a problem to read. A new `id`
   *  draws the dot afresh, so an alert's one pulse plays again for the next problem. */
  dot?: { readonly testId: string; readonly label: string; readonly tone?: 'alert'; readonly id?: string } | false
  /** Called as the menu opens (the File menu refreshes its recent projects). */
  onOpen?: () => void
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const root = useRef<HTMLSpanElement>(null)
  /** A press on the button while the menu is open closes it (the press is outside the card) and then
   *  clicks: that click must not reopen it. */
  const pressedOpen = useRef(false)
  const close = () => setAt(null)
  const toggle = () => {
    const closing = pressedOpen.current
    pressedOpen.current = false
    if (at !== null || closing) return
    const box = root.current?.getBoundingClientRect()
    onOpen?.()
    setAt({ x: box?.left ?? 0, y: (box?.bottom ?? 0) + 2 })
  }
  return (
    <span className="ui2-popmenu" ref={root} onPointerDownCapture={() => { pressedOpen.current = at !== null }}>
      <Tooltip text={label}><Button kind="momentary" form="icon" emphasis="ghost" icon={icon} testId={testId} label={label} onPress={toggle} /></Tooltip>
      {dot && <span key={dot.id} className="ui2-popmenu-dot" data-tone={dot.tone} data-testid={dot.testId} role="img" aria-label={dot.label} />}
      {at !== null && (
        <ContextMenu title={label} untitled items={items(close)} at={at} onClose={close} returnFocus={root.current?.querySelector('button')} testId={`${testId}-list`} />
      )}
    </span>
  )
}
