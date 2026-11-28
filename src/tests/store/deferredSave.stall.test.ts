// UI stall (card edit): the project save waits for idle time, coalesces a burst
// of edits into one write, and never drops the latest edit: leaving the page,
// a read, and a restore's flush all write it first.
import { describe, expect, it } from 'vitest'
import type { PersistStorage, StorageValue } from 'zustand/middleware'
import { deferredSaveStorage, flushDeferredSaves, type SaveScheduler } from '../../store/deferredSave'

function harness() {
  const writes: Array<[string, unknown]> = []
  const stored = new Map<string, StorageValue<{ n: number }>>()
  const inner: PersistStorage<{ n: number }> = {
    setItem: (name, value) => { writes.push([name, value.state.n]); stored.set(name, value) },
    getItem: (name) => stored.get(name) ?? null,
    removeItem: (name) => { stored.delete(name) },
  }
  let idle: (() => void) | null = null
  let leave: (() => void) | null = null
  const scheduler: SaveScheduler = {
    schedule: (flush) => { idle = flush; return () => { idle = null } },
    onLeave: (flush) => { leave = flush },
  }
  const storage = deferredSaveStorage(inner, scheduler)!
  return { writes, storage, idle: () => idle?.(), leave: () => leave?.() }
}
const v = (n: number) => ({ state: { n }, version: 1 })

describe('the project save is off the keystroke', () => {
  it('writes the latest edit once when idle, and on leave, read, remove and restore', async () => {
    const a = harness()
    for (let n = 1; n <= 5; n++) a.storage.setItem('p', v(n))
    expect(a.writes).toEqual([]) // nothing serialized on the keystrokes
    a.idle()
    expect(a.writes).toEqual([['p', 5]])
    a.idle()
    expect(a.writes).toHaveLength(1)

    a.storage.setItem('p', v(6))
    a.leave() // page hidden or closing
    expect(a.writes).toEqual([['p', 5], ['p', 6]])

    a.storage.setItem('p', v(7))
    expect((await a.storage.getItem('p'))?.state.n).toBe(7) // a read sees the edit

    a.storage.setItem('p', v(8))
    flushDeferredSaves() // a user-data restore flushes before it seals
    expect(a.writes.at(-1)).toEqual(['p', 8])

    a.storage.setItem('p', v(9))
    a.storage.removeItem('p')
    a.idle()
    expect(a.writes.at(-1)).toEqual(['p', 8]) // a removed project is not written back
    expect(await a.storage.getItem('p')).toBeNull()
  })
})
