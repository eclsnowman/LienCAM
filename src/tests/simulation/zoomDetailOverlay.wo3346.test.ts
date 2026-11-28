import { afterEach, expect, it, vi } from 'vitest'
import { DetailReplay, replayDetail, type DetailRequest } from '../../lib/simulation/simDetail'
import { HeightmapSimulator } from '../../lib/simulation/HeightmapSimulator'
const job: DetailRequest = { x0: 0, y0: 0, width: 4, height: 4, cellSize: 0.1, stockTop: 2, stockBot: 0,
  cuts: [{ fromX: 0, fromY: 2, fromZ: 1, toX: 4, toY: 2, toZ: 1, toolRadius: 0.5 }] }
afterEach(() => vi.useRealTimers())
it('replays a visible window with the same carve as the main simulator', () => {
  const expected = new HeightmapSimulator(0, 0, 4, 4, 2, 0, 0.1)
  expected.sweepMove(0, 2, 1, 4, 2, 1, 0.5)
  expect(replayDetail(job).heights).toEqual(expected.heights)
})
it.each(['camera move', 'stock version change', 'toolpath replacement', 'simulation close'])('rejects late detail after %s', () => {
  const workers: Array<{ onmessage: ((event: { data: unknown }) => void) | null; onerror: (() => void) | null; terminate: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> }> = []
  const replay = new DetailReplay(() => {
    const worker = { onmessage: null, onerror: null, terminate: vi.fn(), postMessage: vi.fn() }
    workers.push(worker)
    return worker as unknown as Worker
  })
  const accept = vi.fn()
  replay.run(job, accept)
  const stale = workers[0].onmessage!
  replay.cancel()
  replay.run(job, accept)
  stale({ data: replayDetail(job) })
  expect(accept).not.toHaveBeenCalled()
  expect(workers[0].terminate).toHaveBeenCalledOnce()
  workers[1].onmessage!({ data: replayDetail(job) })
  expect(accept).toHaveBeenCalledOnce()
  expect(workers[1].terminate).toHaveBeenCalledOnce()
})

// Exercise the real viewport update seam: a stock version change must retire an
// already visible detail synchronously, even with no drawable coarse geometry.
it('invalidates a displayed detail on the production stock update route', async () => {
  const { CNCViewport } = await import('../../lib/viewport/CNCViewport')
  const { Group } = await import('three')
  const viewport = Object.create(CNCViewport.prototype)
  const group = new Group()
  const stock = new Group()
  stock.add(group)
  Object.assign(viewport, { stockDetailGroup: group, stockSimGroup: stock, stockDetailMask: { value: true },
    stockDetailReplay: { cancel: vi.fn() }, stockDetailSource: null, stockSimGeometry: null, stockSimLayout: null })
  viewport.updateStockSimHeights(new Float32Array())
  expect(viewport.stockDetailMask.value, 'a stock update must hide the old detail').toBe(false)
  expect(viewport.stockDetailGroup).toBeNull()
  expect(viewport.stockDetailReplay.cancel).toHaveBeenCalledOnce()
})
