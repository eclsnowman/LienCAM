// M3 (B3): the ribbon tools pinned to each workspace's Quick access group, by ribbon action id.
// A ribbon button's right-click menu pins and unpins (./objectCommands); the Quick access group
// (lane B5) reads the list. Saved per workspace on a key of its own; a damaged value reads as no
// pins.
import { useSyncExternalStore } from 'react'
import type { Workspace } from '../registry/types'
import { PERSISTED_USER_DATA_REGISTRY, readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'

export const QUICK_ACCESS_KEY = PERSISTED_USER_DATA_REGISTRY.ui2QuickAccessPins.key

type Pins = Readonly<Partial<Record<Workspace, readonly string[]>>>

function load(): Pins {
  try {
    const raw = readRegisteredLocalData('ui2QuickAccessPins')
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const out: Partial<Record<Workspace, readonly string[]>> = {}
    for (const [w, ids] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(ids)) out[w as Workspace] = ids.filter((id): id is string => typeof id === 'string')
    }
    return out
  } catch { return {} }
}

let pins: Pins = load()
const listeners = new Set<() => void>()
const EMPTY: readonly string[] = Object.freeze([])

function save(next: Pins): void {
  pins = next
  try { writeRegisteredLocalData('ui2QuickAccessPins', JSON.stringify(next)) } catch { /* private window: this load only */ }
  for (const l of [...listeners]) l()
}

export const quickAccessPins = {
  /** The pinned ribbon action ids of a workspace, in the order they were pinned. */
  list: (workspace: Workspace): readonly string[] => pins[workspace] ?? EMPTY,
  isPinned: (workspace: Workspace, actionId: string): boolean => (pins[workspace] ?? EMPTY).includes(actionId),
  pin(workspace: Workspace, actionId: string): void {
    if (quickAccessPins.isPinned(workspace, actionId)) return
    save({ ...pins, [workspace]: [...(pins[workspace] ?? EMPTY), actionId] })
  },
  unpin(workspace: Workspace, actionId: string): void {
    if (!quickAccessPins.isPinned(workspace, actionId)) return
    save({ ...pins, [workspace]: (pins[workspace] ?? EMPTY).filter(id => id !== actionId) })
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

export function useQuickAccessPins(workspace: Workspace): readonly string[] {
  return useSyncExternalStore(quickAccessPins.subscribe, () => quickAccessPins.list(workspace))
}
