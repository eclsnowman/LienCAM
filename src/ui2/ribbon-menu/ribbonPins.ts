// Ribbon drop-downs (10-31): the extra tools the operator pinned from a group's drop-down onto
// that group in the ribbon band, per workspace and group, in pin order. Saved on a key of its own; a
// damaged value reads as no pins. Reset pins clears one workspace. The Quick access pins (a ribbon
// button's right-click) are a separate list (../context-menu/quickAccessPins).
import { useSyncExternalStore } from 'react'
import { PERSISTED_USER_DATA_REGISTRY, readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'

export const RIBBON_PINS_KEY = PERSISTED_USER_DATA_REGISTRY.ui2RibbonPins.key

/** scope (a workspace, or 'sketch' for the one Sketch ribbon wherever it shows) -> group -> ids */
type Pins = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>

function load(): Pins {
  try {
    const raw = readRegisteredLocalData('ui2RibbonPins')
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const out: Record<string, Record<string, readonly string[]>> = {}
    for (const [scope, groups] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof groups !== 'object' || groups === null || Array.isArray(groups)) continue
      const g: Record<string, readonly string[]> = {}
      for (const [group, ids] of Object.entries(groups as Record<string, unknown>)) {
        if (Array.isArray(ids)) g[group] = ids.filter((id): id is string => typeof id === 'string')
      }
      out[scope] = g
    }
    return out
  } catch { return {} }
}

let pins: Pins = load()
const listeners = new Set<() => void>()
const EMPTY: readonly string[] = Object.freeze([])

function save(next: Pins): void {
  pins = next
  try { writeRegisteredLocalData('ui2RibbonPins', JSON.stringify(next)) } catch { /* private window: this load only */ }
  for (const l of [...listeners]) l()
}

export const ribbonPins = {
  list: (scope: string, group: string): readonly string[] => pins[scope]?.[group] ?? EMPTY,
  isPinned: (scope: string, group: string, id: string): boolean => ribbonPins.list(scope, group).includes(id),
  /** Whether anything is pinned in the scope (Reset pins shows only then). */
  any: (scope: string): boolean => Object.values(pins[scope] ?? {}).some(ids => ids.length > 0),
  toggle(scope: string, group: string, id: string): void {
    const now = ribbonPins.list(scope, group)
    const ids = now.includes(id) ? now.filter(x => x !== id) : [...now, id]
    save({ ...pins, [scope]: { ...(pins[scope] ?? {}), [group]: ids } })
  },
  /** Unpin every tool of the scope. */
  reset(scope: string): void {
    if (pins[scope] === undefined) return
    const next = { ...pins }
    delete next[scope]
    save(next)
  },
  /** Read the saved pins again (a test, or another window wrote them). */
  reload(): void {
    pins = load()
    for (const l of [...listeners]) l()
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
}

const snapshot = () => pins

/** Re-renders on any pin change; returns the group's pinned ids. */
export function useRibbonPins(scope: string, group: string): readonly string[] {
  useSyncExternalStore(ribbonPins.subscribe, snapshot)
  return ribbonPins.list(scope, group)
}

/** Re-renders on any pin change (a drop-down reads several groups and Reset). */
export function useRibbonPinsVersion(): void {
  useSyncExternalStore(ribbonPins.subscribe, snapshot)
}
