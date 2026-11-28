// M3 File/Help: helpers for building ContextMenu entries.
import type { ContextMenuItem } from './ContextMenu'

/** An entry that only opens its submenu (the menu never calls its `run`). */
export function submenuItem(item: Omit<ContextMenuItem, 'run' | 'submenu'> & { readonly submenu: readonly ContextMenuItem[] }): ContextMenuItem {
  return { ...item, run: () => {} }
}
