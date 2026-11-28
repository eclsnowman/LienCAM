// Ribbon drop-downs (10-31): every group drop-down of the ribbon is the kit menu (the right-click
// menu's card: icon, name, shortcut, rules between bands), opened under the button that opens it. It
// is sized to its rows and never scrolls (a list taller than the window splits into columns).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ContextMenu, type ContextMenuItem } from '../../components/kit'
import { useDialogEntry } from '../../commands'

/** The open state of a drop-down and its button: a press on the button while it is open closes it
 *  (the press is outside the menu, which closes it) and must not open it again. */
export function useDropMenu() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const pressedOpen = useRef(false)
  return {
    anchor,
    open: (el: HTMLElement | null) => setAnchor(el),
    close: () => setAnchor(null),
    /** For the button's press: opens under `el` unless that press just closed it. */
    toggle(el: HTMLElement | null) {
      const closing = pressedOpen.current
      pressedOpen.current = false
      if (closing) return
      setAnchor(a => (a !== null ? null : el))
    },
    /** Spread on the element around the button. */
    wrapProps: { onPointerDownCapture: () => { pressedOpen.current = anchor !== null } },
  }
}

export function RibbonDropMenu({ anchor, label, testId, items, onClose }: {
  anchor: HTMLElement
  label: string
  testId: string
  items: readonly ContextMenuItem[]
  onClose(): void
}) {
  const box = anchor.getBoundingClientRect()
  const returnFocus = anchor.querySelector<HTMLElement>('button') ?? anchor
  const close = () => {
    // Restore focus while the menu still blocks tooltips on outside controls. Waiting for
    // the modal's unmount cleanup lets that focus reopen the toolbar button's tooltip.
    returnFocus.focus()
    onClose()
  }
  // into the New UI root, so no band or group can clip it
  return createPortal(
    <ContextMenu
      title={label}
      untitled
      items={items}
      at={{ x: box.left, y: box.bottom + 2 }}
      onClose={close}
      returnFocus={returnFocus}
      testId={testId}
      look="command"
    />,
    anchor.closest<HTMLElement>('[data-ui2]') ?? document.body,
  )
}

/** A ribbon drop-down that holds more than menu rows (the sketch Layers list: rows with an eye, a
 *  lock and properties): the kit menu's card, opened under its button like RibbonDropMenu, closed
 *  by Escape or any press outside it (useDropMenu keeps a press on its button from reopening it). Feature code fills it and never draws its own
 *  popup layer. */
export function RibbonDropPanel({ anchor, label, testId, className, role = 'dialog', align = 'start', onClose, children }: {
  anchor: HTMLElement
  label: string
  testId: string
  className?: string
  /** 'menu' when it holds only menu rows. */
  role?: 'dialog' | 'menu'
  /** 'end': its right edge sits under the button's right edge (a row's or a pane's ⋯ button). */
  align?: 'start' | 'end'
  onClose(): void
  children: ReactNode
}) {
  const panel = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node)) onClose() }
    document.addEventListener('pointerdown', away, true)
    return () => { document.removeEventListener('pointerdown', away, true) }
  }, [anchor, onClose])
  // Escape closes it through the app's one Escape stack, so it closes this card and nothing under it
  useDialogEntry(true, testId, onClose)
  const box = anchor.getBoundingClientRect()
  return createPortal(
    <div
      ref={el => {
        panel.current = el
        if (el === null) return
        // As ContextMenu: DOM rectangles are screen pixels, CSS positions are the panel's
        // pixels. Auto interface scale is 1.5 at 3840; divide exactly once on every route.
        const drawnWidth = el.getBoundingClientRect().width
        const scale = el.offsetWidth > 0 && drawnWidth > 0 ? drawnWidth / el.offsetWidth : 1
        el.style.setProperty('--ui2-drop-x', `${(align === 'end' ? box.right : box.left) / scale}px`)
        el.style.setProperty('--ui2-drop-y', `${(box.bottom + 2) / scale}px`)
        // a button near the window's right edge opens it leftward, so the card never runs off screen
        if (align === 'start' && el.getBoundingClientRect().right > window.innerWidth) {
          el.style.setProperty('--ui2-drop-x', `${box.right / scale}px`)
          el.dataset.align = 'true'
        }
      }}
      className={`kit-ctxmenu ui2-drop-panel${className ? ` ${className}` : ''}`}
      data-align={align === 'end' || undefined}
      role={role} aria-label={label} data-testid={testId}
    >
      {children}
    </div>,
    // inside a kit window it goes into the window's scrim, so it sits above the window, not under it
    anchor.closest<HTMLElement>('.kit-scrim') ?? anchor.closest<HTMLElement>('[data-ui2]') ?? document.body,
  )
}
