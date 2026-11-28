// M3 (B3): the one open right-click menu. A tree row, the 3D view or a ribbon button opens it on an
// object; the menu host (./ContextMenuHost) draws it. Only one is open at a time.
import { useSyncExternalStore } from 'react'
import type { MenuTarget } from '../registry/types'

export interface OpenMenu {
  readonly target: MenuTarget
  readonly at: { readonly x: number; readonly y: number }
  /** The row or view it opened from: focus goes back there when it closes. */
  readonly opener?: HTMLElement
}

let open: OpenMenu | null = null
const listeners = new Set<() => void>()
const changed = () => { for (const l of [...listeners]) l() }

export const contextMenu = {
  /** Open the menu for `target` at a window point; replaces any menu already open. */
  open(target: MenuTarget, at: { x: number; y: number }, opener?: HTMLElement): void {
    open = { target, at: { x: at.x, y: at.y }, opener }
    changed()
  },
  close(): void {
    if (open === null) return
    open = null
    changed()
  },
  get: (): OpenMenu | null => open,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
}

export function useOpenMenu(): OpenMenu | null {
  return useSyncExternalStore(contextMenu.subscribe, contextMenu.get)
}
