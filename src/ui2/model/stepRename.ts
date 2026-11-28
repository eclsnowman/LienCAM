// Feature tree rename (the owner 11-04, 5:24 PM CT: "Yes, add rename, low priority"). Which step's name is
// being edited in the Steps tree (one at a time; F2 on a row or Rename in its menu starts it), and why
// a typed name is refused (rule 11): an empty name, or one another step already shows. A refused name
// keeps the field open with the reason under it, and the step keeps its old name.
import { useSyncExternalStore } from 'react'
import type { FeatureRow } from './modelPort'

let renaming: string | null = null
const listeners = new Set<() => void>()
const tell = () => { for (const l of [...listeners]) l() }

export const stepRename = {
  get: (): string | null => renaming,
  start(id: string): void { renaming = id; tell() },
  stop(): void { if (renaming !== null) { renaming = null; tell() } },
  subscribe(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } },
}

export function useRenamingStep(): string | null {
  return useSyncExternalStore(stepRename.subscribe, stepRename.get, stepRename.get)
}

/** Why `name` cannot be step `id`'s name: 'empty', 'taken' (another step shows it; case and outer
 *  spaces ignored), or null when it may be used. */
export function stepNameRefusal(rows: readonly Pick<FeatureRow, 'id' | 'name'>[], id: string, name: string): 'empty' | 'taken' | null {
  const clean = name.trim()
  if (clean === '') return 'empty'
  const key = clean.toLocaleLowerCase()
  return rows.some(r => r.id !== id && r.name.trim().toLocaleLowerCase() === key) ? 'taken' : null
}
