// WO-3294: Nest mode has one form, owned by the Nest host (it runs the same `useNestForm` the Nest
// window runs). The Nest card in Properties and the Nest ribbon commands reach that one form through
// this bus instead of running a second copy of its state.
import { useSyncExternalStore } from 'react'
import type { useNestForm } from '../../components/modals/useNestForm'

export type NestForm = ReturnType<typeof useNestForm> & {
  /** Design parts D5: the rows nested by their outline from above (3D parts). */
  parts3d?: ReadonlySet<string>
  /** Design parts D5: names of the included 3D parts that stand taller than the sheet is thick. */
  tallerThanSheet?: readonly string[]
}

let current: NestForm | null = null
const listeners = new Set<() => void>()

export const nestBus = {
  get: (): NestForm | null => current,
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  /** The host publishes after every render, so the card and the commands always see its latest closures. */
  publish(form: NestForm | null): void {
    current = form
    for (const listener of [...listeners]) listener()
  },
}

export function useNestFormBus(): NestForm | null {
  return useSyncExternalStore(nestBus.subscribe, nestBus.get, nestBus.get)
}
