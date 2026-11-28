// Design redo step 2: a screen fills a named slot of the shell (an element with that id, such as the
// ribbon card's top row) with its own bar. Not a popup: the bar sits in the shell's layout, in the
// slot's place. The slot is found again when it mounts later or is replaced.
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** The element with this id while it is in the document (null: none there yet). */
export function useSlotElement(slotId: string): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const find = () => setSlot(prev => {
      const el = document.getElementById(slotId)
      return prev === el ? prev : el
    })
    find()
    const watch = new MutationObserver(find)
    watch.observe(document.body, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [slotId])
  return slot
}

/** Draw `children` in the shell slot `slotId`; nothing while the slot is not there. */
export function SlotFill({ slotId, children }: { slotId: string; children: ReactNode }) {
  const slot = useSlotElement(slotId)
  return slot === null ? null : createPortal(children, slot)
}
