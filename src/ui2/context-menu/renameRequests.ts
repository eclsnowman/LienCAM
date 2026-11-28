// M3 (B3): "Rename…" from a right-click menu. A row that renames in place (its own name field)
// listens for its object's key; the menu's entry asks, and the row opens its field.
import { useEffect, useRef } from 'react'

const listeners = new Map<string, Set<() => void>>()

export const renameRequests = {
  /** Ask the row of `key` to open its name field; false when no row on screen listens. */
  ask(key: string): boolean {
    const set = listeners.get(key)
    if (set === undefined || set.size === 0) return false
    for (const l of [...set]) l()
    return true
  },
  /** Is a row of `key` on screen to rename it? */
  has: (key: string): boolean => (listeners.get(key)?.size ?? 0) > 0,
}

/** A row's rename field opens when its menu's Rename… is pressed. */
export function useRenameRequest(key: string, open: () => void): void {
  const latest = useRef(open)
  useEffect(() => { latest.current = open })
  useEffect(() => {
    const l = () => latest.current()
    const set = listeners.get(key) ?? new Set<() => void>()
    set.add(l)
    listeners.set(key, set)
    return () => { set.delete(l); if (set.size === 0) listeners.delete(key) }
  }, [key])
}
