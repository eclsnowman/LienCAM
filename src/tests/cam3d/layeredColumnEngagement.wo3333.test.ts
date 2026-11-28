// WO-3333: the default Adaptive Rough (3D) on examples/12-tray refused after minutes
// with "path exceeded the sustained engagement cap: peak 133.0% of a full slot". The
// over-cap moves were wall-cleanup contours at Z -15.5 skimming a rim about 0.5 mm wide
// that the upper levels had left standing 17.5 mm tall -- 8% of the 6 mm cutter. The
// published-path gate divided that rim's volume by the 1.5 mm slab between Z -14 and
// Z -15.5, so it read as a slot (src/tests/evidence/WO-3333/repro-main-0a4adf08c2.log).
//
// measurePathEngagement's `layeredColumns` (the final gate's ruler since WO-3333)
// charges material above the slab against its own height, in slab-thick bands, and
// scores the worst band. These are the three things it has to get right:
//   - a narrow tall rim reads its real width, not a slot;
//   - a full-width tall column still reads a full slot (it must still refuse);
//   - a move with nothing above its slab reads exactly what it always did.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { buildFrames } from '../../components/simulation/SimulationPanel'
import { i18n } from '../../i18n'
import { entriesWithoutHelixRoom } from '../../cam3d/rough/entryRegions'
import { emitLevelPasses, type EmitContext } from '../../cam3d/rough/emit'
import { ensureGeom2dReady } from '../../cam3d/geom2d'
import type { AdaptivePass } from '../../cam3d/rough/engineEntry'

import { measurePathEngagement } from '../../cam3d/rough'
import { ZDexelField, type Box3 } from '../../cam3d/stock'
import type { CutterSpec } from '../../cam3d/kernel/types'
import type { IrMove } from '../../cam3d/ir/types'

const STOCK: Box3 = { minX: 0, minY: 0, minZ: 0, maxX: 40, maxY: 30, maxZ: 20 }
const CELL = 0.25
const CAP = 0.75
const FLAT: CutterSpec = { kind: 'flat', diameter: 6 }
const BALL: CutterSpec = { kind: 'ball', diameter: 6 }
const Z = 5
const SLAB = 1.5
const SLABS = new Map([[Z, SLAB]])

/** Columns whose centre lies at y >= wallY stand at `wallTop`; the rest at `floorTop`. */
function field(wallY: number, wallTop: number, floorTop: number): ZDexelField {
  const f = ZDexelField.fromBox(STOCK, CELL)
  for (let j = 0; j < f.ny; j++) {
    for (let i = 0; i < f.nx; i++) f.top[f.colIndex(i, j)] = f.centerY(j) >= wallY ? wallTop : floorTop
  }
  return f
}

/** One straight finishing pass at y, tip at Z, after its positioning. */
function pass(y: number): IrMove[] {
  return [
    { t: 'rapid', x: 5, y, z: Z, role: 'rapid' },
    { t: 'feed', x: 35, y, z: Z, role: 'finish' },
  ]
}

function measure(moves: IrMove[], start: ZDexelField, cutter: CutterSpec, layeredColumns: boolean) {
  return measurePathEngagement(moves, STOCK, CELL, cutter, {
    capFraction: CAP, slabDepthsByZ: SLABS, startingStock: start, ...(layeredColumns ? { layeredColumns } : {}),
  })
}

describe('WO-3333 layered-column engagement (the final gate ruler)', () => {
  it('a 0.5 mm rim standing 15 mm above the slab reads its width, not a slot', () => {
    // Cutter edge at y = 16; the rim is y 15.5..16 standing to Z 20, everything in front
    // of it already down at the level.
    const start = field(15.5, 20, Z)
    // P1-101 / C10a: explicitly open the analytic fixture's positioning disk.
    // Otherwise its first lateral window charges an untouched entry disc to
    // the steady 0.5 mm rim. This is not a generated planner entry permission.
    const moves: IrMove[] = [
      { t: 'rapid', x: 5, y: 13, z: STOCK.maxZ + 1, role: 'rapid' },
      { t: 'feed', x: 5, y: 13, z: Z, role: 'plunge' },
      ...pass(13).slice(1),
    ]
    const slab = measure(moves, start, FLAT, false)
    const layered = measure(moves, start, FLAT, true)
    // The old ruler: 0.5 x 15 mm of rim over a 6 x 1.5 mm slot, about 83%.
    expect(slab.peakFraction).toBeGreaterThan(CAP)
    expect(layered.peakFraction).toBeLessThan(0.15)
    expect(layered.overCapLengthMm).toBe(0)
    expect(layered.longestOverCapRunMm).toBe(0)
    expect(layered.cuttingLengthMm).toBe(slab.cuttingLengthMm)
  })

  it('a full-width column standing above the slab still reads a full slot, flat and ball', () => {
    for (const cutter of [FLAT, BALL]) {
      const start = field(0, 20, 20)
      const layered = measure(pass(15), start, cutter, true)
      expect(layered.peakFraction, cutter.kind).toBeGreaterThanOrEqual(0.95)
      expect(layered.overCapLengthMm, cutter.kind).toBeGreaterThan(25)
    }
  })

  it('a full-width slot band under a thin tall rim still reads the slot', () => {
    // Material stands one slab deep across the whole cutter, plus the rim above it:
    // the slab band is a full slot and the rim must not dilute it.
    const start = field(17.5, 20, Z + SLAB)
    const layered = measure(pass(15), start, FLAT, true)
    expect(layered.peakFraction).toBeGreaterThanOrEqual(0.95)
  })

  it('nothing above the slab: identical to the slab ruler', () => {
    for (const cutter of [FLAT, BALL]) {
      for (const [wallY, wallTop] of [[15.5, Z + SLAB], [0, Z + SLAB], [14, Z + 0.7]] as const) {
        const start = field(wallY, wallTop, Z)
        expect(measure(pass(13), start, cutter, true), `${cutter.kind} ${wallY}`)
          .toEqual(measure(pass(13), start, cutter, false))
      }
    }
  })
})


describe('WO-3333 result landing frame preparation', () => {
  it('does not translate unused refusal text for valid feeds and still names an invalid move', () => {
    const lookup = vi.spyOn(i18n, 't')
    try {
      const moves = Array.from({ length: 10_000 }, (_, x) => ({ x, y: 0, z: 0, type: 'feed', role: 'cut', feed: 1000 }))
      const result = buildFrames(moves, 5000)
      expect(result.frames).toHaveLength(moves.length - 1)
      expect(result.totalMs).toBe((moves.length - 1) * 60)
      const refusalLookups = () => lookup.mock.calls.filter(([key]) => key === 'SimulationPanel.Simulation_frame_build_refused_move')
      expect(refusalLookups()).toHaveLength(0)
      expect(() => buildFrames([{ ...moves[0], type: 'rapid' }, { ...moves[1], feed: 0 }], 5000))
        .toThrow(/move 1.*cut.*finite positive feed/i)
      expect(refusalLookups()).toHaveLength(1)
    } finally {
      lookup.mockRestore()
    }
  })
})


describe('WO-3333 unreachable entry visits', () => {
  beforeAll(async () => { await ensureGeom2dReady() })
  const entry: AdaptivePass = { type: 'entry', mode: 'plunge', point: { x: 10, y: 15 }, radius: 0.025 }
  const cut: AdaptivePass = { type: 'cut', points: [{ x: 10, y: 15 }, { x: 11, y: 15 }] }
  const narrowRegion = [[{ x: 8, y: 14.97 }, { x: 12, y: 14.97 }, { x: 12, y: 15.03 }, { x: 8, y: 15.03 }]]
  const heights = { clearanceZ: 25, retractZ: 22, feedZ: 21 }
  const context = (stock: ZDexelField): EmitContext => ({
    stock, cutter: FLAT, stockProven: true, toolRadius: 3,
    cursor: { x: NaN, y: NaN, z: 25 }, entriesAtMaterial: false,
  })

  it('requires the whole region to reject the exact minimum helix, preserving a real pocket and side entry', () => {
    expect(entriesWithoutHelixRoom({ passes: [entry, cut], cutRegion: narrowRegion })).toEqual([entry])
    const pocket = [[{ x: 5, y: 5 }, { x: 30, y: 5 }, { x: 30, y: 25 }, { x: 5, y: 25 }]]
    expect(entriesWithoutHelixRoom({ passes: [entry, cut], cutRegion: pocket })).toEqual([])
    const side: AdaptivePass = { ...entry, mode: 'side', clearPoint: { x: -5, y: 15 } }
    expect(entriesWithoutHelixRoom({ passes: [side, cut], cutRegion: narrowRegion })).toEqual([])
  })

  it('skips only the unreachable visit, credits no stock and continues with a legal helix', () => {
    const stock = ZDexelField.fromBox(STOCK, CELL)
    const before = stock.top.slice()
    const notice = vi.fn()
    const legal: AdaptivePass = { type: 'entry', mode: 'helix', point: { x: 25, y: 15 }, radius: 1.5 }
    const passes = [entry, cut, legal]
    const moves = emitLevelPasses(passes, Z, heights, {
      ...context(stock), entriesWithoutHelixRoom: new Set([entry]), onUnenterableEntry: notice,
    })
    expect(notice).toHaveBeenCalledExactlyOnceWith(entry, Z)
    // TEST-WRONG re-pin (11-14): #1073 P1-T skips the level's dependent remainder after an
    // unenterable visit (the later helix region was planned on the skipped region's clearing),
    // so nothing after it is cut at this level; nothing touches the skipped region either.
    expect(moves.every(m => m.x > 20)).toBe(true)
    expect(stock.top).toEqual(before)
    // Skipping must not credit even the planner's small seed disk: the same
    // descent immediately afterwards is still stock, not a manufactured shaft.
    // #1073 P1-T: a refused straight descent is skipped with the operator line, never thrown.
    const retry: AdaptivePass = { ...entry }
    const descends = (out: { x: number; z: number }[]) => out.some(m => m.x < 20 && m.z < 21)
    expect(descends(emitLevelPasses([retry, cut], Z, heights, context(stock)))).toBe(false)
    // Classification grants no permission to descend through stock on another entry.
    expect(descends(emitLevelPasses([entry, cut], Z, heights, context(stock)))).toBe(false)
    expect(stock.top).toEqual(before)
  })

  it('preserves byte-identical entry motion when the live stock proves the shaft clear', () => {
    const stock = field(30, 20, Z)
    const baseline = emitLevelPasses([entry, cut], Z, heights, context(stock))
    const notice = vi.fn()
    const classified = emitLevelPasses([entry, cut], Z, heights, {
      ...context(stock), entriesWithoutHelixRoom: new Set([entry]), onUnenterableEntry: notice,
    })
    expect(classified).toEqual(baseline)
    expect(notice).not.toHaveBeenCalled()
  })
})
