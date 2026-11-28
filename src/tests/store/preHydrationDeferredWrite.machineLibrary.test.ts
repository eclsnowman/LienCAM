// "Where are my machines?" (11-14, question 3). The store's save chain is
// deferredSaveStorage(createJSONStorage(userSpaceStateStorage)) (store/index.ts, persist
// options). A store write made while the async hydration read is still pending (the boot
// console note "Previous session ended unexpectedly" is one: diagnostics/index.ts) parks
// the DEFAULT state in the deferred save (deferredSave.ts setItem). Zustand's hydrate
// replaces the state with raw set(), not setState, so it does not refresh that pending
// write; then onRehydrateStorage opens the write barrier (userSpaceStorage.ts
// InitialHydrationWriteBarrier.finishInitialHydration). When the idle flush comes after
// that, the defaults - machineLibrary [defaultMachine] - are written over the stored library.
//
// Real pieces: zustand persist, deferredSaveStorage, createUserSpaceStateStorage (durable,
// with its hydration barrier). The store state is reduced to the two fields that matter.
import { describe, expect, it } from 'vitest'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { deferredSaveStorage, type SaveScheduler } from '../../store/deferredSave'
import { createUserSpaceStateStorage, type UserSpaceStorage } from '../../store/userSpaceStorage'

const KEY = 'cnc-cam-project'

class GatedMemoryStorage implements UserSpaceStorage {
  readonly files = new Map<string, string>()
  gate: Promise<void> | null = null
  async readText(path: string): Promise<string | null> { await this.gate; return this.files.get(path) ?? null }
  async writeText(path: string, value: string): Promise<void> { this.files.set(path, value) }
  async remove(path: string): Promise<void> { this.files.delete(path) }
}

type Shop = { machineLibrary: string[]; consoleNotes: number }
const DEFAULTS: Shop = { machineLibrary: ['generic starter'], consoleNotes: 0 }

async function storedLibrary(files: GatedMemoryStorage): Promise<string[]> {
  files.gate = null
  const reader = createUserSpaceStateStorage({ durableStorage: files, legacyStorage: null })
  const raw = await reader.getItem(KEY)
  return (JSON.parse(raw as string) as { state: Shop }).state.machineLibrary
}

describe('a write made before hydration finishes never saves defaults over the stored machine library', () => {
  it('keeps the stored machines when the idle save runs after hydration', async () => {
    const files = new GatedMemoryStorage()
    // Last session saved two machines.
    const writer = createUserSpaceStateStorage({ durableStorage: files, legacyStorage: null })
    writer.finishInitialHydration()
    await writer.setItem(KEY, JSON.stringify({ state: { machineLibrary: ['LienCNC V2', 'Shop router'], consoleNotes: 0 }, version: 1 }))
    await writer.flushPendingWrites()

    // This boot: the durable read is slow (OPFS), the idle save waits for the page to go idle.
    let release!: () => void
    files.gate = new Promise<void>((resolve) => { release = resolve })
    let idle: (() => void) | null = null
    const scheduler: SaveScheduler = { schedule: (flush) => { idle = flush; return () => { idle = null } }, onLeave: () => {} }
    const userSpace = createUserSpaceStateStorage({ durableStorage: files, legacyStorage: null })
    const useShop = create<Shop>()(persist(() => ({ ...DEFAULTS }), {
      name: KEY,
      version: 1,
      storage: deferredSaveStorage(createJSONStorage<Shop>(() => userSpace), scheduler),
      // as store/index.ts persistMerge: ps?.machineLibrary ?? currentState.machineLibrary
      merge: (persisted, current) => ({ ...current, machineLibrary: (persisted as Partial<Shop> | undefined)?.machineLibrary ?? current.machineLibrary }),
      onRehydrateStorage: () => (_state, error) => {
        if (error === undefined) userSpace.finishInitialHydration()
        else userSpace.failInitialHydration()
      },
    }))

    // Before the read returns, boot code writes to the store (the unclean-exit console note).
    useShop.setState((s) => ({ consoleNotes: s.consoleNotes + 1 }))
    release()
    await new Promise<void>((resolve) => { if (useShop.persist.hasHydrated()) resolve(); else useShop.persist.onFinishHydration(() => resolve()) })
    expect(useShop.getState().machineLibrary).toEqual(['LienCNC V2', 'Shop router'])

    // The page goes idle with no other store write in between.
    ;(idle as (() => void) | null)?.()
    await userSpace.flushPendingWrites()
    expect(await storedLibrary(files)).toEqual(['LienCNC V2', 'Shop router'])
  })
})
