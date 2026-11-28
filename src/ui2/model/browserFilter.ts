// WO-3310: the Browser header's search, shared by the header's search button, the field under the
// header and the Browser sections of Model, so the one search filters every list.
import { useSyncExternalStore } from 'react'

let query = ''
let searching = false
const listeners = new Set<() => void>()
const tell = () => { for (const l of [...listeners]) l() }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function setBrowserFilter(next: string): void {
  if (next === query) return
  query = next
  tell()
}

/** Open or close the search field; closing it clears the search. */
export function setBrowserSearching(on: boolean): void {
  if (on === searching && (on || query === '')) return
  searching = on
  if (!on) query = ''
  tell()
}

export function useBrowserFilter(): string {
  return useSyncExternalStore(subscribe, () => query)
}

export function useBrowserSearching(): boolean {
  return useSyncExternalStore(subscribe, () => searching)
}

export const matchesFilter = (name: string, filter: string): boolean => {
  const q = filter.trim().toLowerCase()
  return q === '' || name.toLowerCase().includes(q)
}
