import { describe, expect, it, vi } from 'vitest'
import '../../lib/cam/operationManifest'
import { ZDexelField } from '../../cam3d/stock/zdexel'
import { coneColumnAllocator, nativeConeSweep } from '../../cam3d/stock/coneWasm'
import { vbitSweep } from '../../cam3d/stock/vbitSweep'
import { removeSweep } from '../../cam3d/stock/removeSweep'
import { linkRuntime } from '../../kernel/linking/runtime'

const bounds = { minX: -5, minY: -4, minZ: -3, maxX: 6, maxY: 5, maxZ: 3 }
const bit = { kind: 'vbit' as const, diameter: 6, angleFromAxisDeg: 30, tipDiameter: .4 }
const move = { x0: -3, y0: -1, z0: -1, x1: 4, y1: 2, z1: 1 }
const nativeField = () => ZDexelField.fromBox(bounds, .15, 4_000_000, coneColumnAllocator)

describe('resident cone production stock', () => {
  it.each([undefined, 3, -4])('matches the independent TS oracle with ceiling %s', maximum => {
    const field = nativeField(), oracle = ZDexelField.fromBox(bounds, .15)
    for (const tipDiameter of [0, .4, 5.9]) for (const angleFromAxisDeg of [5, 30, 80]) {
      field.top.fill(3); oracle.top.fill(3)
      const cutter = { ...bit, tipDiameter, angleFromAxisDeg }
      for (const m of [move, { ...move, z1: move.z0 }, { ...move, z1: -2 },
        { ...move, x1: move.x0, y1: move.y0 }, { ...move, z1: -40 },
        { ...move, x0: 40, x1: 50 }, { ...move, z0: 4, z1: 5 }]) {
        expect(vbitSweep(field, m, cutter, false, maximum)).toEqual(vbitSweep(oracle, m, cutter, false, maximum))
        expect(field.top).toEqual(oracle.top)
        expect(vbitSweep(field, m, cutter, true, maximum)).toEqual(vbitSweep(oracle, m, cutter, true, maximum))
        expect(field.top).toEqual(oracle.top)
      }
    }
    expect(nativeConeSweep(field, move, 3, .2, 1, undefined, false)).not.toBeNull()
    expect(nativeConeSweep(oracle, move, 3, .2, 1, undefined, false)).toBeNull()
  })

  it('publishes stable views after allocation growth; other fields cannot detach them', () => {
    const field = nativeField(), top = field.top, bottom = field.bottom, buffer = top.buffer
    expect(buffer.byteLength).toBeGreaterThan(65536)
    const large = ZDexelField.fromBox(bounds, .02, 4_000_000, coneColumnAllocator)
    expect(large.top.buffer).not.toBe(buffer)
    expect(field.top).toBe(top)
    expect(field.bottom).toBe(bottom)
    const before = vbitSweep(field, move, bit)
    // A prior flat cut and direct writes update the same stock, with no revision
    // upload or stale per-move mirror between a cut and its following query.
    removeSweep(field, { ...move, z0: -2, z1: -2 }, { kind: 'flat', diameter: 6 })
    expect(vbitSweep(field, move, bit).intrusionMm).toBeLessThan(before.intrusionMm)
    top.fill(3)
    expect(vbitSweep(field, move, bit)).toEqual(before)
    const snapshot = top.slice()
    vbitSweep(field, move, bit, true)
    expect(top).not.toEqual(snapshot)
    expect(top.buffer).toBe(buffer)
    expect(top.byteLength).toBe(field.nx * field.ny * 4)
  })

  it('selects native only for cone consumers, including remaining-stock initialization', () => {
    const runtime = linkRuntime()
    const native = runtime.stock({ stockBounds: bounds }, bit, 'vcarve') as ZDexelField
    expect(nativeConeSweep(native, move, 3, .2, 1, 3, false)).not.toBeNull()
    const snapshot = runtime.snapshot(native)
    const resumed = runtime.stock({ remaining: snapshot }, bit, 'vcarve') as ZDexelField
    runtime.remove(resumed, move, bit)
    const oracle = ZDexelField.fromColumnTops({ originX: snapshot.bounds.minX, originY: snapshot.bounds.minY,
      nx: snapshot.nx, ny: snapshot.ny, cell: snapshot.resolutionMm }, snapshot.topZ, snapshot.bottomZ)
    vbitSweep(oracle, move, bit, true, snapshot.bounds.maxZ)
    expect(resumed.top).toEqual(oracle.top)
    expect(snapshot.topZ).not.toEqual(resumed.top)
    for (const kind of ['flat', 'ball'] as const) {
      const field = runtime.stock({ stockBounds: bounds }, { kind, diameter: 6 }) as ZDexelField
      expect(nativeConeSweep(field, move, 3, .2, 1, 3, false)).toBeNull()
    }
    // Owner 2026-11-09: unmeasured/nonwinning production consumers stay TS.
    for (const family of [undefined, 'engrave', 'chamfer', 'pattern', 'parallel_3d']) {
      const field = runtime.stock({ stockBounds: bounds }, bit, family) as ZDexelField
      expect(nativeConeSweep(field, move, 3, .2, 1, 3, false)).toBeNull()
    }
  })

  it('can measure all cone consumers explicitly while keeping flat/ball on TS', () => {
    const runtime = linkRuntime()
    vi.stubEnv('VITE_CONE_STOCK_BACKEND', 'wasm')
    try {
      for (const family of ['engrave', 'chamfer', 'pattern', 'parallel_3d']) {
        const field = runtime.stock({ stockBounds: bounds }, bit, family) as ZDexelField
        expect(nativeConeSweep(field, move, 3, .2, 1, 3, false)).not.toBeNull()
      }
      for (const kind of ['flat', 'ball'] as const) {
        const field = runtime.stock({ stockBounds: bounds }, { kind, diameter: 6 }) as ZDexelField
        expect(nativeConeSweep(field, move, 3, .2, 1, 3, false)).toBeNull()
      }
    } finally { vi.unstubAllEnvs() }
  })

  it('rejects invalid requests before changing stock', () => {
    const field = nativeField(), top = field.top.slice()
    expect(() => vbitSweep(field, { ...move, x0: NaN }, bit, true)).toThrow(/finite/)
    expect(() => vbitSweep(field, move, { ...bit, tipDiameter: 6 }, true)).toThrow(/profile/)
    expect(field.top).toEqual(top)
  })

  it('retains the TS policy for nonfinite ceilings and overflowing derived motion', () => {
    const field = nativeField(), oracle = ZDexelField.fromBox(bounds, .15)
    for (const maximum of [undefined, NaN, Infinity, -Infinity]) for (const m of [move,
      { ...move, x0: -1e308, x1: 1e308 }, { ...move, x1: 1e-310, x0: 0, y0: 0, y1: 0, z1: -1e308 }]) {
      expect(vbitSweep(field, m, bit, true, maximum)).toEqual(vbitSweep(oracle, m, bit, true, maximum))
      expect(field.top).toEqual(oracle.top)
    }
  })

  it('falls back to ordinary storage on failed initialization without a late continuation', async () => {
    vi.resetModules()
    const { coneColumnAllocator: allocate } = await import('../../cam3d/stock/coneWasm')
    const constructor = vi.spyOn(WebAssembly, 'Instance').mockImplementation(() => { throw new Error('test failed init') })
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const field = ZDexelField.fromBox(bounds, .15, 4_000_000, allocate)
      const top = field.top, bytes = top.slice()
      expect(constructor).toHaveBeenCalledOnce()
      await Promise.resolve()
      expect(field.top).toBe(top)
      expect(top).toEqual(bytes)
      expect(warning).toHaveBeenCalledOnce()
    } finally { constructor.mockRestore(); warning.mockRestore() }
  })
})
