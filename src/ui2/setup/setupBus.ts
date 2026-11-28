// WO-3294: the Setup form has one owner, the Setup host (it runs the same `useSetupForm` the hosted
// Setup window runs). The Work origin card in Properties reaches that one form through this bus
// instead of running a second copy of its state.
import { useSyncExternalStore } from 'react'
import type { useSetupForm } from '../../components/modals/useSetupForm'

export type SetupForm = ReturnType<typeof useSetupForm>

let current: SetupForm | null = null
const listeners = new Set<() => void>()

export const setupBus = {
  get: (): SetupForm | null => current,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  /** The host publishes after every render, so the card always sees its latest closures. */
  publish(form: SetupForm | null): void {
    current = form
    for (const listener of [...listeners]) listener()
  },
}

export function useSetupFormBus(): SetupForm | null {
  return useSyncExternalStore(setupBus.subscribe, setupBus.get, setupBus.get)
}
