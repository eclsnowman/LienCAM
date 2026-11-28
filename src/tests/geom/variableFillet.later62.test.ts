// LATER-62: two picked edges joined by a neighbour shorter than the radius.
// The part: a 30 x 20 x 40 block with its front top edge chamfered 1 mm, then
// a variable round on the front-left standing edge AND on the chamfer's top
// edge. Those two do not meet (the chamfer's 1.4 mm side edge joins them), but
// the standing edge's round eats into the top edge's left end. The second
// pass then sees a shorter edge; the law must still run as asked along what
// is left, not be stretched over the shorter edge.
//
// Oracle: the same top edge rounded on its own (nothing trims it). The round's
// edge on the top face is a straight line whose offset from the chamfer is
// proportional to the radius, so along x in [10, 28] both bodies must put it
// in the same place.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { GeomEngine } from '../../geom/worker/geom-engine.ts'
import { lawOnTrimmed } from '../../geom/worker/variableFillet.ts'
import type { BodyHandle } from '../../geom/geom-service.ts'

const W = 30, H = 20, D = 40, C = 1

describe('lawOnTrimmed (pure)', () => {
  const s = { x: 0, y: 0, z: 0 }, e = { x: 30, y: 0, z: 0 }, mid = { x: 15, y: 0, z: 0 }
  it('an untouched edge keeps the asked radii and Start exactly; trimmed at both ends gives no law', () => {
    expect(lawOnTrimmed(s, e, 30, { a: e, b: s, mid }, 30, 5, 2)).toEqual({ start: s, startRadius: 5, endRadius: 2 })
    expect(lawOnTrimmed(s, e, 30, { a: { x: 1, y: 0, z: 0 }, b: { x: 29, y: 0, z: 0 }, mid }, 28, 5, 2)).toBeNull()
  })
})

describe('variable fillet: an earlier pass trims a later picked edge (real kernel)', () => {
  let engine: GeomEngine
  beforeAll(async () => {
    engine = new GeomEngine()
    await engine.init()
  }, 60_000)
  afterAll(async () => { await engine.disposeKernel() })

  type Poly = { id: string; pts: number[][] }
  const edgesOf = async (body: BodyHandle): Promise<Poly[]> => {
    const t = await engine.tessellate(body, { deflection: 0.01 })
    return t.edgeIds.map((id, i) => {
      const a = t.edgeOffsets[i]
      const z = i + 1 < t.edgeOffsets.length ? t.edgeOffsets[i + 1] : t.edgePositions.length / 3
      const pts: number[][] = []
      for (let j = a; j < z; j++) pts.push([t.edgePositions[3 * j], t.edgePositions[3 * j + 1], t.edgePositions[3 * j + 2]])
      return { id, pts }
    })
  }
  const close = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-3
  const edgeBetween = (all: Poly[], p: number[], q: number[]) => {
    const e = all.find((x) => {
      const [a, b] = [x.pts[0], x.pts[x.pts.length - 1]]
      return (close(a, p) && close(b, q)) || (close(a, q) && close(b, p))
    })
    expect(e, `edge ${p} - ${q}`).toBeDefined()
    return e!.id
  }
  /** where the top edge's round leaves the top face (y at x), read off the
   *  round's straight tangent edge on z = D */
  const tangentY = async (body: BodyHandle, x: number) => {
    const line = (await edgesOf(body)).find((e) => e.pts.every((p) => Math.abs(p[2] - D) < 1e-4 && p[1] > C + 1e-3 && p[1] < C + 4)
      && Math.max(...e.pts.map((p) => p[0])) > 29 && Math.min(...e.pts.map((p) => p[0])) < 10)
    expect(line, 'tangent edge of the top round').toBeDefined()
    const pts = [...line!.pts].sort((p, q) => p[0] - q[0])
    const j = pts.findIndex((p) => p[0] >= x)
    const [p, q] = [pts[j - 1], pts[j]]
    return p[1] + (q[1] - p[1]) * (x - p[0]) / (q[0] - p[0])
  }
  const volume = async (body: BodyHandle) => (await engine.measure(body, 'volume')).value
  const chamfered = async () => {
    const box = await engine.makeBox('F1', { x: W, y: H, z: D })
    const top = edgeBetween(await edgesOf(box.body!), [0, 0, D], [W, 0, D])
    const ch = await engine.applyChamfer({ featureId: 'F2', body: box.body!, edges: [top], distance: C, propagateTangent: true })
    expect(ch.ok, JSON.stringify(ch.diagnostics)).toBe(true)
    const all = await edgesOf(ch.body!)
    return {
      body: ch.body!,
      standing: edgeBetween(all, [0, 0, 0], [0, 0, D - C]),
      topEdge: edgeBetween(all, [0, C, D], [W, C, D]),
    }
  }

  // flip: the top edge's Start is its right end (x = 30), so the trimmed left
  // end is its End; no flip: the trimmed left end is its Start.
  for (const flip of [true, false]) {
    it(`the trimmed ${flip ? 'End' : 'Start'} end keeps the asked law along the rest of the edge`, async () => {
      const part = await chamfered()
      const alone = await engine.applyFillet({ featureId: 'F3', body: part.body, edges: [part.topEdge], radius: 5, radiusEnd: 2, flip, propagateTangent: true })
      expect(alone.ok, JSON.stringify(alone.diagnostics)).toBe(true)
      const both = await engine.applyFillet({ featureId: 'F3', body: part.body, edges: [part.standing, part.topEdge], radius: 5, radiusEnd: 2, flip, propagateTangent: true })
      expect(both.ok, JSON.stringify(both.diagnostics)).toBe(true)
      for (const x of [10, 20, 28]) {
        expect(Math.abs(await tangentY(both.body!, x) - await tangentY(alone.body!, x)), `x = ${x}`).toBeLessThan(1e-3)
      }
      // the law really varies along the edge (5 mm one end, 2 mm the other)
      expect(Math.abs(await tangentY(alone.body!, 10) - await tangentY(alone.body!, 28))).toBeGreaterThan(0.3)
      expect(await volume(both.body!)).toBeLessThan(await volume(alone.body!))
      await engine.disposeAll()
    }, 60_000)
  }
})
