// Main Home's shared libraries on this computer: the Block library, Project templates and Machining
// recipes (each a registered local-storage list), and which library window is open.
import { useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { readRegisteredLocalData, writeRegisteredLocalData } from '../../store/persistedKeys'
import { isRecipeLibraryEntry, type RecipeLibraryEntry } from '../../lib/recipes/recipeLibrary'
import { isLibraryBlock, isProjectTemplate, type LibraryBlock, type ProjectTemplate } from './libraryModel'

export type LibraryWindow = 'blocks' | 'templates' | 'recipes' | 'recover'

/** Which library window is open (opened from Main Home's rail). */
export const useLibraryWindow = create<{ open: LibraryWindow | null; show(w: LibraryWindow): void; hide(): void }>(set => ({
  open: null,
  show: open => set({ open }),
  hide: () => set({ open: null }),
}))

/** A list kept under one registered key: read once, written whole, newest first. */
function keptList<T extends { id: string; name: string }>(key: 'ui2BlockLibrary' | 'ui2ProjectTemplates' | 'ui2MachiningRecipes', valid: (v: unknown) => v is T) {
  let rows: readonly T[] | null = null
  const listeners = new Set<() => void>()
  const read = (): readonly T[] => {
    if (rows !== null) return rows
    try {
      const raw = readRegisteredLocalData(key)
      const parsed: unknown = raw === null ? [] : JSON.parse(raw)
      rows = Array.isArray(parsed) ? parsed.filter(valid) : []
    } catch { rows = [] }
    return rows
  }
  /** Writes the list; false when this computer would not keep it (rows stay for this run). */
  const write = (next: readonly T[]): boolean => {
    rows = next
    let kept = true
    try { writeRegisteredLocalData(key, JSON.stringify(next)) } catch { kept = false }
    for (const l of [...listeners]) l()
    return kept
  }
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
  return {
    read,
    use: (): readonly T[] => useSyncExternalStore(subscribe, read, read),
    /** Adds `row` at the top (a row with the same name is replaced). */
    add: (row: T): boolean => write([row, ...read().filter(r => r.name !== row.name)]),
    remove: (id: string): boolean => write(read().filter(r => r.id !== id)),
    resetForTest: () => { rows = null },
  }
}

export const blockLibrary = keptList<LibraryBlock>('ui2BlockLibrary', isLibraryBlock)
export const projectTemplates = keptList<ProjectTemplate>('ui2ProjectTemplates', isProjectTemplate)
export const machiningRecipes = keptList<RecipeLibraryEntry>('ui2MachiningRecipes', isRecipeLibraryEntry)
