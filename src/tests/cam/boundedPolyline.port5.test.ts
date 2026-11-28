import { typedMock } from '../support/typedMock'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BoundedPolyline, packPolyline, PolylinePolicy, selectPolylines } from '../../lib/native/boundedPolyline'
import { simplifyClosedRing, simplifyClosedRings } from '../../cam3d/rough/wallCleanup'
import { douglasPeucker, douglasPeuckerIndexed } from '../../lib/post/arcfit/simplify'

afterEach(() => { vi.restoreAllMocks(); vi.doUnmock('../../lib/native/embeddedWasm') })

describe('bounded polyline production boundary', () => {
  it('retains traversal reversal and strict-threshold breakpoint behavior', () => {
    const reversal = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 }]
    expect(douglasPeuckerIndexed(reversal, .5)).toEqual([0, 1, 2, 3])
    const threshold = [{ x: 0, y: 0 }, { x: 1, y: .5 }, { x: 2, y: 0 }]
    expect(douglasPeuckerIndexed(threshold, .5)).toEqual([0, 2])
    const copied = douglasPeucker(threshold, .5)
    expect(copied).toEqual([threshold[0], threshold[2]])
    expect(copied[0]).not.toBe(threshold[0])
  })
  it('batches independent runs without mixing policies or losing original indices', () => {
    const xy = Float64Array.of(0, 0, 2, 0, 1, 0, 3, 0, 0, 0, 1, .5, 2, 0, 3, 0)
    const owner = BoundedPolyline.create(xy)
    try {
      const selected = owner.select(Uint32Array.of(0, 4, 8), Float64Array.of(.5, .5),
        Uint32Array.of(PolylinePolicy.Ordered, PolylinePolicy.OpenLine))
      expect(Array.from(selected.indices)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
      expect(Array.from(selected.offsets)).toEqual([0, 4, 8])
      expect(Array.from(selected.originals)).toEqual([0, 1])
      expect(() => owner.select(Uint32Array.of(0, 7), Float64Array.of(.5), Uint32Array.of(0))).toThrow(/batch/)
      expect(() => owner.orderedDeviation(-1, 2)).toThrow(/span/)
    } finally { owner.dispose() }
  })
  it('owns immutable uploads and copied results through memory growth and disposal', () => {
    const xy = Float64Array.of(0, 0, 1, .5, 2, 0)
    const owner = BoundedPolyline.create(xy)
    xy.fill(99)
    const result = owner.select(Uint32Array.of(0, 3), Float64Array.of(.5), Uint32Array.of(0))
    const large = new Float64Array(400_000)
    for (let i = 0; i < large.length; i += 2) large[i] = i
    selectPolylines([large], .5, PolylinePolicy.Ordered)
    expect(owner.orderedDeviation(0, 2)).toEqual({ dist: .5, index: 1 })
    owner.dispose(); owner.dispose()
    expect(Array.from(result.indices)).toEqual([0, 2])
    expect(() => owner.orderedDeviation(0, 2)).toThrow(/disposed/)
    expect(() => owner.select(Uint32Array.of(0, 3), Float64Array.of(.5), Uint32Array.of(0))).toThrow(/disposed/)
  })
  it('preserves ring seam, fallback ownership and separate ordinary output buffers', () => {
    const tiny = Float64Array.of(0, 0, 1, 0, 0, 1)
    const ring = Float64Array.of(0, 0, 1, 0, 1, 1, 0, 1)
    expect(simplifyClosedRing(tiny, .01)).toBe(tiny)
    expect(simplifyClosedRing(ring, 0)).toBe(ring)
    expect(simplifyClosedRing(ring, 10)).toBe(ring)
    const result = simplifyClosedRings([tiny, ring], .01)
    expect(result[0]).toBe(tiny)
    expect(result[1]).toEqual(ring)
    expect(result[1]).not.toBe(ring)
    expect(result[1].slice(0, 2)).toEqual(ring.slice(0, 2))
  })
  it('rejects a cancelled upload and remains usable after cancellation', () => {
    const controller = new AbortController()
    controller.abort()
    expect(() => BoundedPolyline.create(new Float64Array(), controller.signal)).toThrow()
    const late = new AbortController()
    const check = vi.spyOn(late.signal, 'throwIfAborted')
    check.mockImplementationOnce(() => {}).mockImplementationOnce(() => {}).mockImplementationOnce(() => {
      late.abort(); throw new DOMException('Cancelled', 'AbortError')
    })
    expect(() => BoundedPolyline.create(new Float64Array(), late.signal)).toThrow(/Cancelled/)
    expect(selectPolylines([], .1, PolylinePolicy.Ordered).offsets).toEqual(Uint32Array.of(0))
    expect(() => BoundedPolyline.create(Float64Array.of(0))).toThrow(/XY/)
  })
  it('retries failed native initialization rather than caching failure', async () => {
    vi.resetModules()
    vi.doMock('../../lib/native/embeddedWasm', async importOriginal => {
      const actual = await importOriginal<typeof import('../../lib/native/embeddedWasm')>()
      let failed = false
      return typedMock<typeof import('../../lib/native/embeddedWasm')>({ ...actual, instantiateEmbeddedWasmSync: (...args: Parameters<typeof actual.instantiateEmbeddedWasmSync>) => {
        if (!failed) { failed = true; throw new Error('Initialization failed') }
        return actual.instantiateEmbeddedWasmSync(...args)
      } })
    })
    const fresh = await import('../../lib/native/boundedPolyline')
    expect(() => fresh.BoundedPolyline.create(packPolyline([]))).toThrow(/Initialization failed/)
    const owner = fresh.BoundedPolyline.create(packPolyline([]))
    owner.dispose()
  })
})
