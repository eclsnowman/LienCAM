// Part-open step 2: the next part opens on a spare kernel booted in the background, in its own
// worker. The spare never sees a document, boots once, is handed out once, and goes with the
// project.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GeomClient } from '../../geom'
import { discardSpareKernel, hasSpareKernel, prepareSpareKernel, spareAsClient, takeSpareKernel } from '../../components/model3d/runtime/spareKernel'
import { useCamStore } from '../../store'

const INFO = { backend: 'occt-wasm', occtVersion: 'test' }

function fakeClient(init: () => Promise<unknown> = async () => INFO) {
  const client = { init: vi.fn(init), terminate: vi.fn(async () => {}), makeBox: vi.fn(async () => ({ ok: true })) }
  return client as unknown as GeomClient & { init: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> }
}

afterEach(() => discardSpareKernel())

describe('spare kernel', () => {
  it('boots one spare, hands it out once, and its init is the boot already under way', async () => {
    const made = fakeClient()
    const create = vi.fn(() => made)
    prepareSpareKernel(create, 30_000)
    prepareSpareKernel(create, 30_000)
    expect(create).toHaveBeenCalledTimes(1)
    expect(hasSpareKernel()).toBe(true)
    const taken = takeSpareKernel()
    expect(taken?.client).toBe(made)
    expect(takeSpareKernel()).toBeNull()
    const client = spareAsClient(taken!)
    await expect(client.init()).resolves.toEqual(INFO)
    expect(made.init).toHaveBeenCalledTimes(1)
    // every other call goes straight to the spare's worker
    await client.makeBox('F1', { x: 1, y: 1, z: 1 })
    expect((made as unknown as { makeBox: ReturnType<typeof vi.fn> }).makeBox).toHaveBeenCalledWith('F1', { x: 1, y: 1, z: 1 })
    expect(made.terminate).not.toHaveBeenCalled()
  })

  it('a spare whose boot fails is killed and never handed out', async () => {
    const made = fakeClient(async () => { throw new Error('wasm did not load') })
    prepareSpareKernel(() => made, 30_000)
    await vi.waitFor(() => expect(hasSpareKernel()).toBe(false))
    expect(made.terminate).toHaveBeenCalledTimes(1)
    expect(takeSpareKernel()).toBeNull()
  })

  it('goes when the project closes', async () => {
    const made = fakeClient()
    prepareSpareKernel(() => made, 30_000)
    expect(hasSpareKernel()).toBe(true)
    useCamStore.getState().newProject()
    expect(hasSpareKernel()).toBe(false)
    await vi.waitFor(() => expect(made.terminate).toHaveBeenCalledTimes(1))
  })

  it('stays while the same project goes on (leaving Design keeps it for Edit part)', () => {
    const made = fakeClient()
    prepareSpareKernel(() => made, 30_000)
    useCamStore.getState().setWorkspace('control')
    useCamStore.getState().setWorkspace('cam')
    expect(hasSpareKernel()).toBe(true)
    expect(made.terminate).not.toHaveBeenCalled()
  })
})
