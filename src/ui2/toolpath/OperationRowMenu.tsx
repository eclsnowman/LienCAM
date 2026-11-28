import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useDialogEntry } from '../../commands'

/** A non-modal row popover, outside the scrolling tree and always on its workspace side. */
export function OperationRowMenu({ anchor, label, testId, onClose, children }: {
  anchor: HTMLElement
  label: string
  testId: string
  onClose(): void
  children: ReactNode
}) {
  const menu = useRef<HTMLDivElement>(null)
  useDialogEntry(true, testId, () => {
    anchor.querySelector('button')?.focus({ preventScroll: true })
    onClose()
  })
  useLayoutEffect(() => {
    const panel = anchor.closest<HTMLElement>('[data-ui2-card="browser"]')
    const row = anchor.closest<HTMLElement>('.kit-browserrow') ?? anchor
    const position = () => {
      const el = menu.current
      if (!el) return
      const buttonBox = anchor.getBoundingClientRect()
      if (!anchor.isConnected) { onClose(); return }
      const rowBox = row.getBoundingClientRect()
      const panelBox = panel?.getBoundingClientRect()
      // DOM rectangles include the interface zoom; fixed CSS positions use its unscaled pixels.
      const drawn = el.getBoundingClientRect()
      const scale = el.offsetWidth > 0 && drawn.width > 0 ? drawn.width / el.offsetWidth : 1
      const left = Math.max(buttonBox.right, panelBox?.right ?? buttonBox.right)
      el.style.maxWidth = `${Math.max(0, window.innerWidth - left - 8) / scale}px`
      el.style.maxHeight = `${Math.max(0, window.innerHeight - 16) / scale}px`
      const height = el.getBoundingClientRect().height
      const top = rowBox.top + height > window.innerHeight - 8 ? rowBox.bottom - height : rowBox.top
      el.style.left = `${left / scale}px`
      el.style.top = `${Math.max(8, top) / scale}px`
      // offsetWidth is a whole number, so the scale above is off by a fraction of a pixel for a
      // menu whose width is not whole; correct by what was drawn so the menu never overlaps the tree.
      const off = left - el.getBoundingClientRect().left
      if (Math.abs(off) > 0.01) el.style.left = `${(left + off) / scale}px`
    }
    const away = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose()
    }
    position()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position)
    observer?.observe(row)
    if (panel) observer?.observe(panel)
    if (menu.current) observer?.observe(menu.current)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    document.addEventListener('pointerdown', away, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      document.removeEventListener('pointerdown', away, true)
    }
  }, [anchor, onClose])
  return createPortal(
    <div ref={menu} className="ui2-op-menu" role="dialog" aria-label={label}
      data-view-obstacle="" data-testid={testId} onClick={e => e.stopPropagation()}>
      {children}
    </div>,
    anchor.closest<HTMLElement>('[data-ui2]') ?? document.body,
  )
}
