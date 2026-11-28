// @vitest-environment jsdom
// Speed S5 A2: the runtime estimate and the IndexedDB write of a large generated toolpath ran on
// the page, one long task each (tray scallop, 2.5 M moves: 4.3 s and 2.0 s). Now the moves reach a
// worker in slices of at most HOLD_SLICE moves, and the estimate and the write run there. The
// estimate is the page's own number, and the kept entry comes back as the same moves.
import { afterEach, expect, it, vi } from 'vitest'
import { estimateRuntimeMsOrError } from '../../lib/cam/runtime'
import { HOLD_SLICE, holdMovesOffPage, type HoldRequest } from '../../store/toolpathMovesHold'
import { recallToolpathMoves, rememberToolpathMoves } from '../../store/toolpathMovesCache'
import { installFakeIndexedDB } from '../helpers/fakeIndexedDB'
import type { Operation, Project, ToolpathMove } from '../../types'

afterEach(() => { vi.restoreAllMocks() })

it('a 120 000-move toolpath: sliced to the worker, the same estimate, written and recalled from there', async () => {
  const idb = installFakeIndexedDB()
  const moves: ToolpathMove[] = []
  for (let i = 0; i < 120_000; i++) {
    const row = Math.floor(i / 400)
    moves.push(i % 400 === 0
      ? { type: 'rapid', x: 0, y: row * 0.5, z: 2 }
      : { type: 'feed', x: (i % 400) * 0.25, y: row * 0.5, z: -Math.sin(i / 50), feed: 1200 + (i % 7) })
  }
  Object.freeze(moves)

  await import('../../store/toolpathMovesHold.worker')
  const handler = self.onmessage!
  const sent: HoldRequest[] = []
  let deliver: ((data: unknown) => void) | null = null
  vi.spyOn(self, 'postMessage').mockImplementation(((data: unknown) => deliver?.(structuredClone(data))) as typeof self.postMessage)
  let terminated = false
  class InProcessWorker {
    onmessage: ((event: MessageEvent) => void) | null = null
    onerror = null
    postMessage(data: HoldRequest) {
      sent.push(data)
      deliver = reply => this.onmessage?.({ data: reply } as MessageEvent)
      void handler.call(self, { data: structuredClone(data) } as MessageEvent)
    }
    terminate() { terminated = true }
  }
  const start = () => new InProcessWorker() as unknown as Worker

  const held = await holdMovesOffPage(moves, undefined, start)
  expect(held).not.toBeNull()
  const slices = sent.filter(r => r.kind === 'slice')
  expect(slices.length).toBe(Math.ceil(moves.length / HOLD_SLICE))
  for (const slice of slices) expect(slice.kind === 'slice' && slice.moves.length).toBeLessThanOrEqual(HOLD_SLICE)

  const args = { rapidRate: 5000, fastTraverseRate: 4000, finishRate: 1500, motion: null, caps: undefined }
  expect(await held!.estimate(args)).toEqual(estimateRuntimeMsOrError(moves, 5000, 4000, 1500, null, undefined))

  const op = { id: 'op', status: 'ready', toolpathMoves: moves, generationFingerprint: 'fp' } as unknown as Operation
  const project = { id: 'p', setups: [{ id: 's', operations: [op] }] } as unknown as Project
  await rememberToolpathMoves(project)
  held!.release()
  expect(sent.some(r => r.kind === 'remember')).toBe(true)
  await vi.waitFor(() => expect(terminated).toBe(true))

  const awaiting = { ...op, status: 'outdated', toolpathMoves: undefined, outdatedReason: { kind: 'no-toolpath' } } as unknown as Operation
  const recalled = await recallToolpathMoves({ id: 'p', setups: [{ id: 's', operations: [awaiting] }] } as unknown as Project)
  expect(recalled.get('op')).toEqual(moves)
  idb.restore()
})
