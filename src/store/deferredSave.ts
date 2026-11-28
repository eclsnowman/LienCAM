// UI stall (card edit): the project save serialized the whole project on every
// store write, so every keystroke paid for it. The save now keeps only the
// latest snapshot and writes it when the page is idle (at most MAX_DELAY_MS
// later): many keystrokes become one write. Nothing is dropped on the way out:
// the pending snapshot is written when the page is hidden or closed, before a
// read, and before a user-data restore seals the storage.
import type { PersistStorage, StorageValue } from 'zustand/middleware'

const MAX_DELAY_MS = 1000

export interface SaveScheduler {
  /** Run `flush` once the page is idle, at most MAX_DELAY_MS from now. Returns a cancel. */
  schedule(flush: () => void): () => void
  /** Run `flush` whenever the page is about to be hidden or unloaded. */
  onLeave(flush: () => void): void
}

const live = new Set<() => void>()

/** Write every deferred save now (a restore calls this before it seals storage). */
export function flushDeferredSaves(): void {
  for (const flush of [...live]) flush()
}

/** The browser's idle callback with a deadline; hidden and pagehide flush. */
export function browserSaveScheduler(): SaveScheduler | undefined {
  if (typeof window === 'undefined' || typeof window.requestIdleCallback !== 'function') return undefined
  return {
    schedule(flush) {
      const id = window.requestIdleCallback(() => flush(), { timeout: MAX_DELAY_MS })
      return () => window.cancelIdleCallback(id)
    },
    onLeave(flush) {
      window.addEventListener('pagehide', flush)
      window.addEventListener('beforeunload', flush)
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush() })
    },
  }
}

/**
 * The persist storage with its writes deferred to idle time. Without a
 * scheduler (tests, hosts with no idle callback) it is the storage unchanged.
 */
export function deferredSaveStorage<S>(
  storage: PersistStorage<S> | undefined,
  scheduler: SaveScheduler | undefined = browserSaveScheduler(),
): PersistStorage<S> | undefined {
  if (!storage || !scheduler) return storage
  let pending: { name: string; value: StorageValue<S> } | null = null
  let cancel: (() => void) | null = null
  const flush = () => {
    cancel?.()
    cancel = null
    const write = pending
    pending = null
    if (write) storage.setItem(write.name, write.value)
  }
  live.add(flush)
  scheduler.onLeave(flush)
  return {
    setItem: (name, value) => {
      if (pending && pending.name !== name) flush()
      pending = { name, value }
      cancel ??= scheduler.schedule(flush)
    },
    removeItem: (name) => {
      if (pending?.name === name) { pending = null; cancel?.(); cancel = null }
      return storage.removeItem(name)
    },
    getItem: (name) => {
      flush()
      const read = storage.getItem(name)
      if (!(read instanceof Promise)) return read
      // A save asked for while this read is out carries the state from BEFORE
      // the read: hydration replaces that state with what was stored (a raw
      // set, which asks for no save). Written after the write barrier opens,
      // it would put the defaults - an empty machine library - over the
      // stored data ("where are my machines?", 11-14). Drop it; the next
      // store write saves the hydrated state.
      return read.finally(() => {
        if (pending?.name === name) {
          pending = null
          cancel?.()
          cancel = null
        }
      })
    },
  }
}
