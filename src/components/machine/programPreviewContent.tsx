import { useSyncExternalStore, type ReactNode } from 'react'

export type PreviewContentFields = { holdCard?: ReactNode; loadControls?: ReactNode; notesControls?: ReactNode;
  programReadouts?: ReactNode; programControls?: ReactNode; programError?: ReactNode }

/** Keep changing program controls in their own boundary. The viewport and its
 * furniture receive one stable reference throughout the loaded program. */
export function createPreviewContent() {
  let current: PreviewContentFields = {}
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (next: PreviewContentFields) => {
      current = next
      for (const listener of listeners) listener()
    },
  }
}
export type PreviewContentStore = ReturnType<typeof createPreviewContent>
export function PreviewContent({ store, field }: { store: PreviewContentStore; field: keyof PreviewContentFields }) {
  return useSyncExternalStore(store.subscribe, () => store.get()[field], () => null)
}
