// Revolving a profile that TOUCHES the axis (half-disc about its straight side
// -> sphere; quarter-disc -> dome) used to fail with KERNEL_OP_FAILED
// "projectPointOnFace: [object WebAssembly.Exception]": the on-axis segment
// sweeps to nothing, and its representative point (on the axis, the sphere
// centre) has no unique nearest point on the sphere, so the kernel threw.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { GeomEngine } from '../../geom/worker/geom-engine.ts'
import type { ProfileRegion } from '../../geom/geom-service.ts'
import { rectLoop, xyPlane, xzPlane } from './fixtures/profiles.ts'

const Z_AXIS = { origin: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 0, z: 1 } }
const R = 10

function halfDisc(ccw: boolean): ProfileRegion {
  // Arc on the +X side from bottom pole to top pole (or reversed), closed by the on-axis diameter.
  const arc = ccw
    ? { kind: 'arc' as const, c: [0, 0] as [number, number], r: R, a0: -Math.PI / 2, a1: Math.PI / 2, ccw: true, srcId: 'SH.a0' }
    : { kind: 'arc' as const, c: [0, 0] as [number, number], r: R, a0: Math.PI / 2, a1: -Math.PI / 2, ccw: false, srcId: 'SH.a0' }
  const line = ccw
    ? { kind: 'line' as const, a: [0, R] as [number, number], b: [0, -R] as [number, number], srcId: 'SH.e0' }
    : { kind: 'line' as const, a: [0, -R] as [number, number], b: [0, R] as [number, number], srcId: 'SH.e0' }
  return { sketchId: 'SH', plane: xzPlane(), loops: [[arc, line]] }
}

describe('makeRevolve: profile touching the axis (real occt-wasm kernel)', () => {
  let engine: GeomEngine
  beforeAll(async () => { engine = new GeomEngine(); await engine.init() }, 60_000)
  afterAll(async () => { await engine.disposeKernel() })

  for (const ccw of [true, false]) {
    it(`half-disc 360 -> sphere, stable ids (arc ${ccw ? 'ccw' : 'cw'})`, async () => {
      const run = () => engine.makeRevolve({ featureId: 'RV1', profile: halfDisc(ccw), axis: Z_AXIS, angleDeg: 360, op: 'newBody' })
      const r = await run()
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
      expect(r.ok).toBe(true)
      const vol = await engine.measure(r.body!, 'volume')
      const expected = (4 / 3) * Math.PI * R ** 3
      expect(Math.abs(vol.value - expected) / expected).toBeLessThan(1e-6)
      const dm = r.elementMap!
      // the sphere face carries the arc's lineage; the on-axis line sweeps to no face.
      expect(dm.generated.some((id) => id.startsWith('RV1:REV:SH.a0:surf'))).toBe(true)
      expect(dm.generated.some((id) => id.includes('SH.e0'))).toBe(false)
      expect(dm.generated.some((id) => id.includes(':cap'))).toBe(false)
      for (const id of dm.generated) expect(dm.geometry![id]).toBeDefined()
      const again = await run()
      expect([...again.elementMap!.generated].sort()).toEqual([...dm.generated].sort())
      await engine.dispose(r.body!)
      await engine.dispose(again.body!)
    }, 60_000)
  }

  // A partial revolve's two flat ends CONTAIN the on-axis segment, so they
  // take that segment's lineage (`<seg>:surf#0/#1`), the same naming a
  // partial dome (quarter-disc) revolve already had before this fix. Kept so
  // no id an existing revolve saved changes.
  it('half-disc 180 -> half sphere, flat ends named from the on-axis side', async () => {
    const r = await engine.makeRevolve({ featureId: 'RV2', profile: halfDisc(true), axis: Z_AXIS, angleDeg: 180, op: 'newBody' })
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const vol = await engine.measure(r.body!, 'volume')
    const expected = (2 / 3) * Math.PI * R ** 3
    expect(Math.abs(vol.value - expected) / expected).toBeLessThan(1e-6)
    const dm = r.elementMap!
    expect([...dm.generated].sort()).toEqual(['RV2:REV:SH.a0:surf', 'RV2:REV:SH.e0:surf#0', 'RV2:REV:SH.e0:surf#1'])
    expect(dm.geometry!['RV2:REV:SH.e0:surf#0'].surfaceType).toBe('plane')
    expect(dm.geometry!['RV2:REV:SH.e0:surf#1'].surfaceType).toBe('plane')
    await engine.dispose(r.body!)
  }, 60_000)

  it('quarter-disc 360 -> dome (arc + floor + on-axis side)', async () => {
    const profile: ProfileRegion = {
      sketchId: 'SQ',
      plane: xzPlane(),
      loops: [[
        { kind: 'line', a: [0, 0], b: [R, 0], srcId: 'SQ.e0' },
        { kind: 'arc', c: [0, 0], r: R, a0: 0, a1: Math.PI / 2, ccw: true, srcId: 'SQ.a0' },
        { kind: 'line', a: [0, R], b: [0, 0], srcId: 'SQ.e1' },
      ]],
    }
    const r = await engine.makeRevolve({ featureId: 'RV3', profile, axis: Z_AXIS, angleDeg: 360, op: 'newBody' })
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    const vol = await engine.measure(r.body!, 'volume')
    const expected = (2 / 3) * Math.PI * R ** 3
    expect(Math.abs(vol.value - expected) / expected).toBeLessThan(1e-6)
    const dm = r.elementMap!
    expect(dm.generated).toContain('RV3:REV:SQ.a0:surf')
    expect(dm.generated).toContain('RV3:REV:SQ.e0:surf')
    expect(dm.generated.some((id) => id.includes('SQ.e1'))).toBe(false)
    await engine.dispose(r.body!)
  }, 60_000)

  it('quarter-disc 90 -> dome sector keeps the ids it had before the fix', async () => {
    const profile: ProfileRegion = {
      sketchId: 'SQ',
      plane: xzPlane(),
      loops: [[
        { kind: 'line', a: [0, 0], b: [R, 0], srcId: 'SQ.e0' },
        { kind: 'arc', c: [0, 0], r: R, a0: 0, a1: Math.PI / 2, ccw: true, srcId: 'SQ.a0' },
        { kind: 'line', a: [0, R], b: [0, 0], srcId: 'SQ.e1' },
      ]],
    }
    const r = await engine.makeRevolve({ featureId: 'RV', profile, axis: Z_AXIS, angleDeg: 90, op: 'newBody' })
    expect(r.ok).toBe(true)
    // Exactly what main produced before this change (this case never threw).
    expect([...r.elementMap!.generated].sort()).toEqual(['RV:REV:SQ.a0:surf', 'RV:REV:SQ.e0:surf', 'RV:REV:SQ.e1:surf#0', 'RV:REV:SQ.e1:surf#1'])
    await engine.dispose(r.body!)
  }, 60_000)

  for (const angleDeg of [90, 360]) {
    it(`rectangle with one side on the axis, ${angleDeg}deg -> solid cylinder sector`, async () => {
      const r = await engine.makeRevolve({ featureId: 'RV5', profile: { sketchId: 'SR', plane: xzPlane(), loops: [rectLoop('SR', 0, 0, 10, 5)] }, axis: Z_AXIS, angleDeg, op: 'newBody' })
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
      const vol = await engine.measure(r.body!, 'volume')
      const expected = Math.PI * 100 * 5 * (angleDeg / 360)
      expect(Math.abs(vol.value - expected) / expected).toBeLessThan(1e-6)
      const surf = ['RV5:REV:SR.e0:surf', 'RV5:REV:SR.e1:surf', 'RV5:REV:SR.e2:surf']
      expect([...r.elementMap!.generated].sort()).toEqual(angleDeg === 360 ? surf : [...surf, 'RV5:REV:SR.e3:surf#0', 'RV5:REV:SR.e3:surf#1'])
      await engine.dispose(r.body!)
    }, 60_000)
  }

  it('cut a ball out of a block (revolve cut, profile on the axis)', async () => {
    const block = await engine.makeExtrude({
      featureId: 'XB',
      profile: { sketchId: 'SB', plane: xyPlane(-10), loops: [rectLoop('SB', -20, -20, 20, 20)] },
      end: { kind: 'blind', distance: 20 }, op: 'newBody',
    })
    expect(block.ok).toBe(true)
    const r = await engine.makeRevolve({ featureId: 'RV4', profile: halfDisc(true), axis: Z_AXIS, angleDeg: 360, op: 'cut', target: block.body! })
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(r.ok).toBe(true)
    const vol = await engine.measure(r.body!, 'volume')
    const expected = 40 * 40 * 20 - (4 / 3) * Math.PI * R ** 3
    expect(Math.abs(vol.value - expected) / expected).toBeLessThan(1e-6)
    expect(r.elementMap!.generated.some((id) => id.startsWith('RV4:REV:SH.a0:surf'))).toBe(true)
  }, 60_000)
})
