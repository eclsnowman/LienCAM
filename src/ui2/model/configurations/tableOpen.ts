// Part configurations: which part's configuration table is open (one at a time), or none.
import { useSyncExternalStore } from 'react'

let openFor: string | null = null
const listeners = new Set<() => void>()

export function openConfigTable(partId: string): void {
  openFor = partId
  for (const l of listeners) l()
}

export function closeConfigTable(): void {
  if (openFor === null) return
  openFor = null
  for (const l of listeners) l()
}

export function configTablePart(): string | null {
  return openFor
}

export function useConfigTablePart(): string | null {
  return useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, configTablePart, configTablePart)
}
