import type { useCamStore } from '../../store'

// Keep the binding in a leaf with no runtime imports so the store can bind it
// even when the restore module's dependencies initialize the store first.
type RestoreStore = typeof useCamStore
let camStore: RestoreStore | null = null

export function bindRestoreStore(store: RestoreStore): void { camStore = store }

export function restoreStore(): RestoreStore {
  if (!camStore) throw new Error('restoreJobMachines: the store is not bound yet')
  return camStore
}
