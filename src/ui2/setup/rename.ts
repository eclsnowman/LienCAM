// WO-3294: which Browser row is being renamed in place. One row at a time, across every section.
import { useSyncExternalStore } from 'react'

let current: string | null = null
const listeners = new Set<() => void>()
const emit = (): void => { for (const l of [...listeners]) l() }

export const renaming = {
  get: (): string | null => current,
  start(key: string): void { current = key; emit() },
  stop(): void { if (current !== null) { current = null; emit() } },
  subscribe(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } },
}

export function useRenamingKey(): string | null {
  return useSyncExternalStore(renaming.subscribe, renaming.get, renaming.get)
}
