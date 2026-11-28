// P2-17: two-distance and distance + angle chamfer on the real occt-wasm
// kernel. Old main has neither: its ChamferRequest has no kind, so every case
// below built an EQUAL chamfer there and the setback checks fail.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { GeomEngine } from '../../geom/worker/geom-engine.ts'
import { edgeId } from '../../geom/worker/stable-id.ts'
import { OcctKernel } from 'occt-wasm'
import { angleFromTwoDistances, buildUnevenChamfer, swapDistanceAngle } from '../../geom/worker/unevenChamfer.ts'

const W = 40, H = 20, D = 10
const vertical = edgeId(['F1:BOX:xMin', 'F1:BOX:yMin'], '0')

describe('uneven chamfer triangle math', () => {
  it('90 degree corner: angle = atan(d2/d1); swapping legs gives the complement', () => {
    expect(angleFromTwoDistances(6, 4, 90)).toBeCloseTo(Math.atan(4 / 6) * 180 / Math.PI, 9)
    const s = swapDistanceAngle(3, 30, 90)!
    expect(s.distance).toBeCloseTo(3 * Math.tan(30 * Math.PI / 180), 9)
    expect(s.angleDeg).toBeCloseTo(60, 9)
  })
  it('an angle that leaves no triangle is null', () => {
    expect(swapDistanceAngle(3, 95, 90)).toBeNull()
  })
})

describe('applyChamfer uneven kinds (real occt-wasm kernel)', () => {
  let engine: GeomEngine
  beforeAll(async () => { engine = new GeomEngine(); await engine.init() }, 60_000)
  afterAll(async () => { await engine.disposeKernel() })

  it('two distances 6 x 4: volume d1*d2/2*L, one face set back 6, the other 4; Flip swaps them', async () => {
    const run = async (flip: boolean) => {
      const box = await engine.makeBox('F1', { x: W, y: H, z: D })
      const r = await engine.applyChamfer({ featureId: 'F2', body: box.body!, edges: [vertical], distance: 6, distance2: 4, kind: 'two-distance', flip, propagateTangent: true })
      expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true)
      const removed = W * H * D - (await engine.measure(r.body!, 'volume')).value
      expect(removed).toBeCloseTo((6 * 4) / 2 * D, 6)
      const dm = r.elementMap!
      expect(dm.generated).toContain(`F2:CHM:${vertical}`)
      expect(dm.deleted).toEqual([])
      const g = dm.geometry as unknown as Record<string, { centroid: { x: number; y: number; z: number } }>
      const s = { onXMin: 2 * g['F1:BOX:xMin'].centroid.y - H, onYMin: 2 * g['F1:BOX:yMin'].centroid.x - W }
      await engine.disposeAll()
      return s
    }
    const a = await run(false)
    const b = await run(true)
    const pair = [a.onXMin, a.onYMin].sort((x, y) => x - y)
    expect(pair[0]).toBeCloseTo(4, 6)
    expect(pair[1]).toBeCloseTo(6, 6)
    expect(b.onXMin).toBeCloseTo(a.onYMin, 6)
    expect(b.onYMin).toBeCloseTo(a.onXMin, 6)
  }, 60_000)

  it('distance + angle 3 x 30: 3 on the first face, 3*tan(30) on the other; Flip swaps', async () => {
    const run = async (flip: boolean) => {
      const box = await engine.makeBox('F1', { x: W, y: H, z: D })
      const r = await engine.applyChamfer({ featureId: 'F2', body: box.body!, edges: [vertical], distance: 3, angleDeg: 30, kind: 'distance-angle', flip, propagateTangent: true })
      expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true)
      const g = r.elementMap!.geometry as unknown as Record<string, { centroid: { x: number; y: number; z: number } }>
      const s = { onXMin: 2 * g['F1:BOX:xMin'].centroid.y - H, onYMin: 2 * g['F1:BOX:yMin'].centroid.x - W }
      await engine.disposeAll()
      return s
    }
    const t = 3 * Math.tan(30 * Math.PI / 180)
    const a = await run(false)
    const b = await run(true)
    const pair = [a.onXMin, a.onYMin].sort((x, y) => x - y)
    expect(pair[0]).toBeCloseTo(t, 6)
    expect(pair[1]).toBeCloseTo(3, 6)
    expect(b.onXMin).toBeCloseTo(a.onYMin, 6)
    expect(b.onYMin).toBeCloseTo(a.onXMin, 6)
  }, 60_000)

  it('four top edges 2 x 1: the shared top face takes the first distance on every edge', async () => {
    const box = await engine.makeBox('F1', { x: W, y: H, z: D })
    const edges = ['xMin', 'xMax', 'yMin', 'yMax'].map((s) => edgeId([`F1:BOX:${s}`, 'F1:BOX:zMax'], '0'))
    const r = await engine.applyChamfer({ featureId: 'F2', body: box.body!, edges, distance: 2, distance2: 1, kind: 'two-distance', propagateTangent: true })
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true)
    const dm = r.elementMap!
    const g = dm.geometry as unknown as Record<string, { area: number; centroid: { x: number; y: number; z: number } }>
    expect(g['F1:BOX:zMax'].area).toBeCloseTo((W - 4) * (H - 4), 4)
    // each side keeps D - 1 of its height
    expect(2 * g['F1:BOX:yMin'].centroid.z).toBeCloseTo(D - 1, 6)
    for (const e of edges) expect(dm.generated).toContain(`F2:CHM:${e}`)
    expect(dm.deleted).toEqual([])
    await engine.disposeAll()
  }, 60_000)

  it('an angle too steep for the corner is refused by name, body unchanged', async () => {
    const box = await engine.makeBox('F1', { x: W, y: H, z: D })
    const r = await engine.applyChamfer({ featureId: 'F2', body: box.body!, edges: [vertical], distance: 3, angleDeg: 95, kind: 'distance-angle', propagateTangent: true })
    expect(r.ok).toBe(false)
    expect(r.diagnostics[0].code).toBe('CHAMFER_FAILED')
    await engine.disposeAll()
  }, 60_000)

  it('a body made by a cut (a compound holding one solid, like any plate with a hole) takes it too', async () => {
    // Found in the app: the kernel call cast its input to a solid and threw on every boolean result.
    const k = await OcctKernel.init()
    const s = k.cut(k.makeBox(100, 60, 15), k.translate(k.makeCylinder(10, 15), 50, 30, 0))
    const edge = k.getSubShapes(s, 'edge').find((e) => {
      const c = k.curveParameters(e); const a = k.curvePointAtParam(e, c.first), b = k.curvePointAtParam(e, c.last)
      return Math.abs(a.z - 15) < 1e-6 && Math.abs(b.z - 15) < 1e-6 && Math.abs(a.y) < 1e-6 && Math.abs(b.y) < 1e-6
    })!
    const r = buildUnevenChamfer(k, s, [edge], { kind: 'two-distance', distance: 6, distance2: 4 }, 1, 2147483647)
    expect(k.getVolume(r)).toBeCloseTo(100 * 60 * 15 - Math.PI * 100 * 15 - 6 * 4 / 2 * 100, 4)
  }, 60_000)
})
