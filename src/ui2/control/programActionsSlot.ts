// Owner 11-18 (Control layout round 2: "Live in Macros?"): the loaded program's own actions, Fit trace
// and Park + clamp, are drawn by the Program module (they need its state) but shown in the Macros card,
// beside the operator's macros. The Macros card owns this slot; the Program module portals into it.
import { useSyncExternalStore } from 'react'

let slot: HTMLElement | null = null
const listeners = new Set<() => void>()

/** The Macros card's ref callback for its program-actions row. */
export function setProgramActionsSlot(el: HTMLElement | null): void {
  if (slot === el) return
  slot = el
  for (const l of listeners) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** The element the Program module draws Fit trace and Park + clamp into, or null (Macros hidden or folded). */
export function useProgramActionsSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => slot, () => null)
}
