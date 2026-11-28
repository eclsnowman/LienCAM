import { distancesToPolyBoundary, distToPolyBoundary, pointInPolygon } from '../../lib/cam/geometry'
import { describe, expect, it, vi } from 'vitest'
import { BoundaryPolicy, BoundaryQuery, boundaryBatch, releaseBoundaryRevision, segmentProjection } from '../../lib/native/boundaryQuery'

interface Point { x: number; y: number }
const bytes = (a: Float64Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
function oracle(a: Point, b: Point, p: Point, policy: BoundaryPolicy, clamp = true) {
  const dx = b.x - a.x, dy = b.y - a.y, lengthSq = dx * dx + dy * dy
  const zero = policy === BoundaryPolicy.ExactSquared ? lengthSq === 0 : policy === BoundaryPolicy.HypotProjection ? !(lengthSq > 1e-12) : lengthSq < 1e-12
  if (zero && policy === BoundaryPolicy.ExactSquared) return { clp: a, distSq: (p.x - a.x) ** 2 + (p.y - a.y) ** 2 }
  let t = zero ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq
  if (clamp) t = policy === BoundaryPolicy.ExactSquared ? t < 0 ? 0 : t > 1 ? 1 : t : Math.max(0, Math.min(1, t))
  const clp = { x: a.x + t * dx, y: a.y + t * dy }
  return { clp, distSq: (p.x - clp.x) ** 2 + (p.y - clp.y) ** 2 }
}
function expected(loops: Point[][], points: Point[], policy: BoundaryPolicy) {
  const rows: number[] = [], ids: number[] = []
  for (const p of points) {
    let best = Infinity, foot = p, li = 0xffffffff, edge = 0xffffffff, squared = Infinity
    loops.forEach((loop, l) => {
      for (let k = 0; k < loop.length; k++) {
        const g = policy === BoundaryPolicy.ExactSquared ? (k + loop.length - 1) % loop.length : k
        const h = oracle(loop[g], loop[(g + 1) % loop.length], p, policy)
        const d = policy === BoundaryPolicy.HypotProjection ? Math.hypot(p.x - h.clp.x, p.y - h.clp.y) : h.distSq
        if (d < best) { best = d; foot = h.clp; li = l; edge = g; squared = h.distSq }
      }
    })
    rows.push(policy === BoundaryPolicy.HypotProjection ? best : Math.sqrt(best), foot.x, foot.y, squared)
    ids.push(li, edge)
  }
  return { values: Float64Array.from(rows), ids: Uint32Array.from(ids) }
}

describe('port 1 immutable boundary batches', () => {
  const square = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }]
  it.each([BoundaryPolicy.ExactSquared, BoundaryPolicy.HypotProjection, BoundaryPolicy.PolygonSquared])('preserves complete distances, feet and edge order for policy %s', policy => {
    const circle = Array.from({ length: 80 }, (_, i) => ({ x: Math.cos(i * Math.PI / 40) * 10, y: Math.sin(i * Math.PI / 40) * 10 }))
    const tiny = [{ x: 3, y: 3 }, { x: 3.0000005, y: 3 }, { x: 3, y: 3 }]
    const loops = [[], square, tiny, circle, [...square].reverse()]
    const points = [{ x: 1, y: 1 }, { x: -100, y: 4 }, { x: 0, y: 0 }, { x: 3.0000002, y: 3 }, { x: 10, y: 0 }, { x: NaN, y: 2 }]
    const actual = boundaryBatch(loops, points, policy), reference = expected(loops, points, policy)
    expect(bytes(actual.values)).toEqual(bytes(reference.values))
    expect(actual.ids).toEqual(reference.ids)
  })
  it('publishes every epsilon-tied non-point candidate in closing-edge-first order', () => {
    const loops = [square, square.map(p => ({ x: p.x + 1e-13, y: p.y })), [{ x: 1, y: 1 }]]
    const points = [{ x: 1, y: 1 }, { x: 1, y: 0 }, { x: 2, y: 2 }]
    const batch = boundaryBatch(loops, points, BoundaryPolicy.ExactSquared, true)
    const expectedIds: number[] = [], offsets = [0], values: number[] = []
    for (const p of points) {
      const all = loops.flatMap((loop, li) => loop.map((_, k) => {
        const g = (k + loop.length - 1) % loop.length, a = loop[g], b = loop[(g + 1) % loop.length]
        return { li, g, a, b, ...oracle(a, b, p, BoundaryPolicy.ExactSquared) }
      })).filter(h => Math.hypot(h.b.x - h.a.x, h.b.y - h.a.y) > 1e-9)
      const minimum = Math.min(...all.map(h => h.distSq)), limit = minimum * (1 + 1e-9) + 1e-12
      for (const h of all.filter(h => h.distSq <= limit)) { expectedIds.push(h.li, h.g); values.push(h.clp.x, h.clp.y, h.distSq) }
      offsets.push(expectedIds.length / 2)
    }
    expect(batch.candidateIds).toEqual(Uint32Array.from(expectedIds))
    expect(batch.candidateOffsets).toEqual(Uint32Array.from(offsets))
    expect(bytes(batch.candidateValues)).toEqual(bytes(Float64Array.from(values)))
  })
  it('uploads a packed multi-loop revision with empty spans, stable IDs and complete candidates', () => {
    const loops = [[], square, [], square.map(p => ({ x: p.x + 4, y: p.y })), []]
    const xy = Float64Array.from(loops.flatMap(loop => loop.flatMap(p => [p.x, p.y])))
    const offsets = Uint32Array.from([0, 0, 8, 8, 16, 16])
    const owner = BoundaryQuery.create(xy, offsets)
    xy.fill(99); offsets.fill(0)
    const points = [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 5, y: 1 }]
    const packed = Float64Array.from(points.flatMap(p => [p.x, p.y]))
    try {
      for (const policy of [BoundaryPolicy.ExactSquared, BoundaryPolicy.HypotProjection, BoundaryPolicy.PolygonSquared]) {
        const actual = owner.query(packed, policy), reference = expected(loops, points, policy)
        expect(bytes(actual.values)).toEqual(bytes(reference.values))
        expect(actual.ids).toEqual(reference.ids)
      }
      const actual = owner.query(packed, BoundaryPolicy.ExactSquared, true)
      const reference = boundaryBatch(loops, points, BoundaryPolicy.ExactSquared, true)
      expect(actual.candidateOffsets).toEqual(reference.candidateOffsets)
      expect(actual.candidateIds).toEqual(reference.candidateIds)
      expect(bytes(actual.candidateValues)).toEqual(bytes(reference.candidateValues))
      owner.query(new Float64Array(200_000))
      expect(actual.candidateIds).toEqual(reference.candidateIds)
    } finally { owner.dispose() }
    const empty = BoundaryQuery.create(new Float64Array(), Uint32Array.of(0))
    expect(empty.query(Float64Array.of(1, 2)).ids).toEqual(Uint32Array.of(0xffffffff, 0xffffffff))
    empty.dispose()
  })
  it('preserves signed polygon distances for whole paths, boundaries, tiny edges and empty rings', () => {
    const points = [{ x: 1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 2e-7, y: 0 }, { x: NaN, y: 0 }]
    for (const loop of [square, [], [{ x: 0, y: 0 }, { x: 1e-6, y: 0 }]]) {
      const reference = Float64Array.from(points, p => {
        let distance = Infinity
        for (let i = 0; i < loop.length; i++) {
          const h = oracle(loop[i], loop[(i + 1) % loop.length], p, BoundaryPolicy.PolygonSquared)
          const d = Math.sqrt(h.distSq)
          if (d < distance) distance = d
        }
        return pointInPolygon(p, loop) ? -distance : distance
      })
      expect(bytes(distancesToPolyBoundary(points, loop))).toEqual(bytes(reference))
      points.forEach((p, i) => expect(Object.is(distToPolyBoundary(p, loop), reference[i])).toBe(true))
    }
  })
  it('retains zero-length object ownership and unclamped line projections', () => {
    const a = { x: -0, y: -0 }
    expect(segmentProjection(a, a, { x: 1, y: 2 }).clp).toBe(a)
    const p = { x: 3, y: 1 }, b = { x: 2, y: 0 }
    expect(segmentProjection(a, b, p, false)).toEqual(oracle(a, b, p, BoundaryPolicy.ExactSquared, false))
  })
  it('keeps vertex distance distinct from edge distance', () => {
    const batch = boundaryBatch([square], [{ x: 1, y: 0 }], BoundaryPolicy.VertexSquared)
    expect(batch.values[3]).toBe(1)
    expect(boundaryBatch([square], [{ x: 1, y: 0 }]).values[0]).toBe(0)
  })
  it('preserves the strict versus inclusive cutoff at exactly 1e-12 squared length', () => {
    const loop = [{ x: 0, y: 0 }, { x: 1e-6, y: 0 }], p = [{ x: 2e-7, y: 0 }]
    for (const policy of [BoundaryPolicy.ExactSquared, BoundaryPolicy.HypotProjection, BoundaryPolicy.PolygonSquared]) {
      expect(bytes(boundaryBatch([loop], p, policy).values)).toEqual(bytes(expected([loop], p, policy).values))
    }
    expect(boundaryBatch([loop], p, BoundaryPolicy.HypotProjection).values[0]).toBeGreaterThan(0)
    expect(boundaryBatch([loop], p, BoundaryPolicy.PolygonSquared).values[0]).toBeLessThan(1e-18)
  })
  it('preserves unindexable nonfinite and overflow behavior through the same numerical kernel', () => {
    const loop = Array.from({ length: 80 }, (_, i) => ({ x: i === 0 ? NaN : i, y: i % 3 }))
    const points = [{ x: 2, y: 4 }, { x: Infinity, y: 0 }, { x: 1e308, y: -1e308 }]
    for (const policy of [BoundaryPolicy.ExactSquared, BoundaryPolicy.HypotProjection, BoundaryPolicy.PolygonSquared]) {
      const actual = boundaryBatch([loop], points, policy), reference = expected([loop], points, policy)
      expect(bytes(actual.values)).toEqual(bytes(reference.values))
      expect(actual.ids).toEqual(reference.ids)
    }
    expect(boundaryBatch([loop], points, BoundaryPolicy.VertexSquared).values[3]).toBeNaN()
  })
  it('owns immutable snapshots and published copies across memory growth and disposal', () => {
    const xy = new Float64Array([0, 0, 2, 0, 2, 2, 0, 2])
    const owner = BoundaryQuery.create(xy, Uint32Array.of(0, 8))
    xy.fill(999)
    const first = owner.query(Float64Array.of(1, 1)), saved = first.values.slice()
    const large = Float64Array.from({ length: 100_000 }, (_, i) => i % 2)
    owner.query(large)
    expect(bytes(first.values)).toEqual(bytes(saved))
    owner.dispose(); owner.dispose()
    expect(() => owner.query(Float64Array.of(1, 1))).toThrow('disposed')
    expect(first.values[0]).toBe(1)
    const next = BoundaryQuery.create(new Float64Array([4, 0, 4, 2]), Uint32Array.of(0, 4))
    expect(next.query(Float64Array.of(1, 1)).values[0]).toBe(3)
    next.dispose()
  })
  it('supports explicit revision retirement before editing cached coordinates', () => {
    const loop = square.map(p => ({ ...p }))
    expect(boundaryBatch([loop], [{ x: 1, y: 1 }]).values[0]).toBe(1)
    releaseBoundaryRevision(loop)
    loop.forEach(p => { p.x += 10 })
    expect(boundaryBatch([loop], [{ x: 1, y: 1 }]).values[0]).toBe(9)
  })
  // D21 (Architect 11-12): a cached revision answers for the loop's current coordinates,
  // whatever the policy, so a loop edited in place can never be measured as its old shape.
  it('answers exact-distance queries for a loop edited in place (no stale revision)', () => {
    const loop = square.map(p => ({ ...p }))
    expect(boundaryBatch([loop], [{ x: 1, y: 1 }]).values[0]).toBe(1)
    loop.forEach(p => { p.x += 10 })
    expect(boundaryBatch([loop], [{ x: 1, y: 1 }]).values[0]).toBe(9)
  })
  it('validates polygon and vertex revisions when a public caller edits coordinates in place', () => {
    const loop = square.map(p => ({ ...p }))
    expect(boundaryBatch([loop], [{ x: 1, y: 1 }], BoundaryPolicy.PolygonSquared).values[0]).toBe(1)
    loop.forEach(p => { p.x += 10 })
    expect(boundaryBatch([loop], [{ x: 1, y: 1 }], BoundaryPolicy.PolygonSquared).values[0]).toBe(9)
    expect(boundaryBatch([loop], [{ x: 1, y: 1 }], BoundaryPolicy.VertexSquared).values[3]).toBe(82)
  })
  it('rejects invalid offsets and initialization cancellation, then accepts another owner', () => {
    expect(() => BoundaryQuery.create(new Float64Array(4), Uint32Array.of(0, 3, 4))).toThrow('offsets')
    const controller = new AbortController(); controller.abort()
    expect(() => BoundaryQuery.create(new Float64Array(4), Uint32Array.of(0, 4), controller.signal)).toThrow()
    const signal = { throwIfAborted: vi.fn() } as unknown as AbortSignal
    let checks = 0
    vi.mocked(signal.throwIfAborted).mockImplementation(() => { if (++checks === 3) throw new Error('cancelled during upload') })
    expect(() => BoundaryQuery.create(new Float64Array(8), Uint32Array.of(0, 4, 8), signal)).toThrow('cancelled during upload')
    const owner = BoundaryQuery.create(new Float64Array([0, 0]), Uint32Array.of(0, 2))
    expect(owner.query(Float64Array.of(3, 4)).values[0]).toBe(5)
    owner.dispose()
  })
  it('retries a failed module instance initialization', async () => {
    vi.resetModules()
    const fresh = await import('../../lib/native/boundaryQuery')
    const constructor = vi.spyOn(WebAssembly, 'Instance').mockImplementationOnce(() => { throw new Error('failed instance initialization') })
    try { expect(() => fresh.BoundaryQuery.create(Float64Array.of(0, 0), Uint32Array.of(0, 2))).toThrow('failed instance initialization') }
    finally { constructor.mockRestore() }
    const owner = fresh.BoundaryQuery.create(Float64Array.of(0, 0), Uint32Array.of(0, 2))
    expect(owner.query(Float64Array.of(3, 4)).values[0]).toBe(5)
    owner.dispose()
  })
})
