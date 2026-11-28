// P5-2: the variable-radius (linear law) fillet through GeomEngine.applyFillet
// on the real P5-1 kernel. The volume oracle is the integral of the
// quarter-circle complement, (1 - pi/4) * r(z)^2, along the edge.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { GeomEngine } from '../../geom/worker/geom-engine.ts'
import { edgeId } from '../../geom/worker/stable-id.ts'
import { filletStartEnd } from '../../geom/worker/variableFillet.ts'
import { filletShapeOf } from '../../geom/filletShape.ts'
import type { BodyHandle } from '../../geom/geom-service.ts'

const W = 30, H = 20, D = 40
const K = 1 - Math.PI / 4
/** removed volume of a linear fillet from r0 to r1 over length L */
const lawRemoved = (r0: number, r1: number, L: number) => K * L * (r0 * r0 + r0 * r1 + r1 * r1) / 3

describe('filletStartEnd (pure)', () => {
  it('starts at the lower end, whatever the edge orientation, and flips', () => {
    const lo = { x: 0, y: 0, z: 0 }, hi = { x: 0, y: 0, z: 40 }
    expect(filletStartEnd(lo, hi, false).start).toEqual(lo)
    expect(filletStartEnd(hi, lo, false).start).toEqual(lo)
    expect(filletStartEnd(hi, lo, true).start).toEqual(hi)
    // level edge: smaller Y, then smaller X
    expect(filletStartEnd({ x: 5, y: 9, z: 1 }, { x: 5, y: 2, z: 1 }, false).start).toEqual({ x: 5, y: 2, z: 1 })
    expect(filletStartEnd({ x: 7, y: 2, z: 1 }, { x: 3, y: 2, z: 1 }, false).start).toEqual({ x: 3, y: 2, z: 1 })
  })

  it('a constant payload carries no variable fields; a variable one carries exactly two', () => {
    expect(filletShapeOf({})).toEqual({})
    expect(filletShapeOf({ flip: true })).toEqual({})
    expect(filletShapeOf({ radiusEnd: 5 })).toEqual({ radiusEnd: 5 })
    expect(filletShapeOf({ radiusEnd: 5, flip: true })).toEqual({ radiusEnd: 5, flip: true })
  })
})

describe('applyFillet with a variable radius (real occt-wasm kernel)', () => {
  let engine: GeomEngine
  beforeAll(async () => {
    engine = new GeomEngine()
    await engine.init()
  }, 60_000)
  afterAll(async () => { await engine.disposeKernel() })

  const vertical = edgeId(['F1:BOX:xMin', 'F1:BOX:yMin'], '0')
  const box = async () => {
    const b = await engine.makeBox('F1', { x: W, y: H, z: D })
    expect(b.ok).toBe(true)
    return b.body!
  }
  const volume = async (body: BodyHandle) => (await engine.measure(body, 'volume')).value
  /** the fillet's radius where the edge meets the end face at height z: on
   *  the x = 0 wall the round starts at y = r */
  const radiusAt = async (body: BodyHandle, z: number) => {
    const t = await engine.tessellate(body, { deflection: 0.01 })
    let r = Infinity
    for (let i = 0; i < t.position.length; i += 3) {
      const [x, y, pz] = [t.position[i], t.position[i + 1], t.position[i + 2]]
      if (Math.abs(x) < 1e-4 && Math.abs(pz - z) < 1e-4 && y > 1e-4) r = Math.min(r, y)
    }
    return r
  }

  it('2 -> 5 mm on a standing edge removes the linear-law volume and names one band', async () => {
    const r = await engine.applyFillet({ featureId: 'F2', body: await box(), edges: [vertical], radius: 2, radiusEnd: 5, propagateTangent: true })
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true)
    const removed = W * H * D - await volume(r.body!)
    expect(Math.abs(removed - lawRemoved(2, 5, D)) / lawRemoved(2, 5, D)).toBeLessThan(1e-4)
    // a constant 3.5 mm fillet (the mean radius) removes a different volume
    expect(Math.abs(removed - K * 3.5 * 3.5 * D)).toBeGreaterThan(1)
    expect(r.elementMap!.generated).toContain(`F2:FIL:${vertical}`)
    // Start is the foot: the lower half holds the small end of the law
    expect(await radiusAt(r.body!, 0)).toBeCloseTo(2, 3)
    expect(await radiusAt(r.body!, D)).toBeCloseTo(5, 3)
    await engine.disposeAll()
  }, 60_000)

  it('Swap ends puts 2 mm at the top and 5 mm at the foot', async () => {
    const r = await engine.applyFillet({ featureId: 'F2', body: await box(), edges: [vertical], radius: 2, radiusEnd: 5, flip: true, propagateTangent: true })
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true)
    expect(await radiusAt(r.body!, 0)).toBeCloseTo(5, 3)
    expect(await radiusAt(r.body!, D)).toBeCloseTo(2, 3)
    await engine.disposeAll()
  }, 60_000)

  it('the same request twice gives the same body and the same names (replay)', async () => {
    const req = { featureId: 'F2', edges: [vertical], radius: 1.5, radiusEnd: 4, propagateTangent: true }
    const a = await engine.applyFillet({ ...req, body: await box() })
    const b = await engine.applyFillet({ ...req, body: await box() })
    expect(a.ok && b.ok).toBe(true)
    expect(await volume(a.body!)).toBeCloseTo(await volume(b.body!), 9)
    expect([...a.elementMap!.generated].sort()).toEqual([...b.elementMap!.generated].sort())
    expect(Object.keys(a.elementMap!.modified).sort()).toEqual(Object.keys(b.elementMap!.modified).sort())
    await engine.disposeAll()
  }, 60_000)

  it('two edges that do not meet: one pass each, both laws, one band per edge', async () => {
    const other = edgeId(['F1:BOX:xMax', 'F1:BOX:yMax'], '0')
    const r = await engine.applyFillet({ featureId: 'F2', body: await box(), edges: [vertical, other], radius: 2, radiusEnd: 5, propagateTangent: true })
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true)
    const removed = W * H * D - await volume(r.body!)
    expect(Math.abs(removed - 2 * lawRemoved(2, 5, D)) / (2 * lawRemoved(2, 5, D))).toBeLessThan(1e-4)
    expect(r.elementMap!.generated).toContain(`F2:FIL:${vertical}`)
    expect(r.elementMap!.generated).toContain(`F2:FIL:${other}`)
    expect(new Set(r.elementMap!.generated).size).toBe(r.elementMap!.generated.length)
    await engine.disposeAll()
  }, 60_000)

  it('refuses in plain words and leaves the body alone', async () => {
    const body = await box()
    const corner = edgeId(['F1:BOX:xMin', 'F1:BOX:zMax'], '0') // meets `vertical` at (0,0,40)
    const cases = [
      { radius: -1, radiusEnd: 3, cause: 'law-radius-negative' },
      { radius: Number.NaN, radiusEnd: 3, cause: 'law-radius-not-finite' },
      { radius: 0, radiusEnd: 0, cause: 'law-radii-zero' },
    ]
    for (const c of cases) {
      const r = await engine.applyFillet({ featureId: 'F2', body, edges: [vertical], radius: c.radius, radiusEnd: c.radiusEnd, propagateTangent: true })
      expect(r.ok).toBe(false)
      expect(r.diagnostics[0].params?.cause).toBe(c.cause)
    }
    const shared = await engine.applyFillet({ featureId: 'F2', body, edges: [vertical, corner], radius: 2, radiusEnd: 3, propagateTangent: true })
    expect(shared.ok).toBe(false)
    expect(shared.diagnostics[0].params?.cause).toBe('law-shared-corner')
    const huge = await engine.applyFillet({ featureId: 'F2', body, edges: [vertical], radius: 50, radiusEnd: 60, propagateTangent: true })
    expect(huge.ok).toBe(false)
    expect(huge.diagnostics[0].params?.largestRadius).toBeUndefined()
    expect(String(huge.diagnostics[0].params?.reason)).toContain('50 -> 60 mm')
    expect(await volume(body)).toBeCloseTo(W * H * D, 6)
    await engine.disposeAll()
  }, 60_000)

  it('no radiusEnd = the constant fillet, exactly as before', async () => {
    const a = await engine.applyFillet({ featureId: 'F2', body: await box(), edges: [vertical], radius: 3, propagateTangent: true })
    expect(a.ok).toBe(true)
    expect(W * H * D - await volume(a.body!)).toBeCloseTo(K * 9 * D, 4)
    await engine.disposeAll()
  }, 60_000)
})

describe('variable fillet on Plate-NEMA17 as Design opens it (its STL made a solid)', () => {
  // The live preview runs the fillet again on every edit. Before P5-2's fix
  // each extra pass projected onto every one of the plate's ~2300 edges, the
  // kernel threw for most of them, and the second 4-edge preview died with
  // "memory access out of bounds".
  it('four top side edges, previewed again and again, each one builds', async () => {
    const { readFileSync } = await import('node:fs')
    const { stlBytesAsStep } = await import('../../components/model3d/runtime/pickModes')
    const engine = new GeomEngine()
    await engine.init()
    try {
      const b = readFileSync('src/tests/fixtures/WO-2935/attempt3/Plate-NEMA17.stl')
      const imp = await engine.importStep(stlBytesAsStep(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), 'Plate-NEMA17'), 'I1')
      const body = imp.bodies[0].handle
      const t = await engine.tessellate(body, { deflection: 0.1 })
      const picks: string[] = []
      for (let i = 0; i < t.edgeIds.length; i++) {
        const a = t.edgeOffsets[i] * 3
        const z = (i + 1 < t.edgeOffsets.length ? t.edgeOffsets[i + 1] : t.edgePositions.length / 3) * 3 - 3
        const p = [t.edgePositions[a], t.edgePositions[a + 1], t.edgePositions[a + 2]]
        const q = [t.edgePositions[z], t.edgePositions[z + 1], t.edgePositions[z + 2]]
        const side = (k: number) => Math.abs(Math.abs(p[k]) - 30) < 1e-3 && Math.abs(p[k] - q[k]) < 1e-3
        if (Math.abs(p[2] - 4) < 1e-3 && Math.abs(q[2] - 4) < 1e-3 && (side(0) || side(1))) picks.push(t.edgeIds[i])
      }
      expect(picks).toHaveLength(4)
      for (const [r0, r1] of [[2, 3], [2, 3], [0.5, 2], [0.5, 3]]) {
        const r = await engine.applyFillet({ featureId: 'F2', body, edges: picks, radius: r0, radiusEnd: r1, propagateTangent: true })
        expect(r.ok, `${r0} -> ${r1}: ${JSON.stringify(r.diagnostics)}`).toBe(true)
        await engine.dispose(r.body!)
      }
    } finally {
      await engine.disposeKernel()
    }
  }, 180_000)
})
