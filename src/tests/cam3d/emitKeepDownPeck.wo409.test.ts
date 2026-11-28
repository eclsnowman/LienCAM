// WO-409 part 2: a keep-down link (jumpType 1) the planner believes runs through cleared
// stock is measured against the LIVE carved field by the emitter. Where it would plough
// more than half a slot it is taken as pecked bites (advance <= 0.75 mm, retreat through
// the groove just cut, advance to the next bite, the last running on to the link end), so
// every 2 mm window of the published path holds at most one bite of fresh material. A link
// the live stock shows clear retains its motion (WO-3472: non-cutting feeds are Link).
import { describe, expect, it } from 'vitest'

import type { AdaptivePass } from '../../cam3d/rough/engineEntry'
import { emitLevelPasses, type EmitContext } from '../../cam3d/rough/emit'
import { ZDexelField, removeSweep } from '../../cam3d/stock'
import type { CutterSpec } from '../../cam3d/kernel/types'

const CUTTER: CutterSpec = { kind: 'flat', diameter: 6 }
const BOUNDS = { minX: 0, minY: 0, minZ: 0, maxX: 60, maxY: 60, maxZ: 16 }
const HEIGHTS = { clearanceZ: 20, retractZ: 16.5, feedZ: 16.5 }
const Z = 12

function ctxWith(stock: ZDexelField): EmitContext {
  return {
    cursor: { x: NaN, y: NaN, z: HEIGHTS.clearanceZ },
    toolRadius: CUTTER.diameter / 2,
    stock,
    cutter: CUTTER,
    stockProven: true,
    // Explicit at-depth control; contacting geometry still needs cutting authority.
    floorHopMm: 0,
    millingDirection: 'climb',
  }
}

// entry -> cut to A -> keep-down link A -> B (2 mm) -> cut on from B.
const A = { x: 22, y: 30 }
const B = { x: 24, y: 30 }
const PASSES: AdaptivePass[] = [
  { type: 'entry', point: { x: 15, y: 30 }, radius: 1.5, mode: 'helix' },
  { type: 'cut', points: [{ x: 15, y: 30 }, A] },
  { type: 'link', points: [A, B], jumpType: 1 },
  { type: 'cut', points: [B, { x: 30, y: 30 }] },
]

const stepovers = (moves: ReturnType<typeof emitLevelPasses>) => moves.filter((m) => m.role === 'stepover')

describe('WO-409 keep-down links are pecked where the live stock says they would plough', () => {
  it('a link through standing stock becomes bites with retreats, on the same line', () => {
    const stock = ZDexelField.fromBox(BOUNDS, 0.5) // full block: the link's crescent is all material
    expect(() => emitLevelPasses(PASSES, Z, HEIGHTS, ctxWith(stock))).toThrow(/no stock-clear arrival/)
    // A return never acquires permission to remove stock. Exercise the same
    // historical peck sequence only as an explicitly authorized cutting advance.
    const advancing = PASSES.map(p => p.type === 'link' ? { ...p, cuttingAdvance: true as const } : p)
    const moves = emitLevelPasses(advancing, Z, HEIGHTS, ctxWith(stock))
    const so = stepovers(moves)
    // WO-3472: three cutting bites remain Stepover; the two retreats to A
    // retrace the groove just cut and are Link. Preserve the full motion pin.
    expect(so.length).toBe(3)
    expect(so.map((m) => Number(m.x.toFixed(3)))).toEqual([22.75, 23.5, 24])
    const connection = moves.filter(m => m.role === 'stepover' || m.role === 'link')
    expect(connection.map(m => [Number(m.x.toFixed(3)), m.role])).toEqual([
      [22.75, 'stepover'], [22, 'link'], [23.5, 'stepover'], [22, 'link'], [24, 'stepover'],
    ])
    for (const m of connection) {
      expect(m.t).toBe('feed')
      expect(m.z).toBe(Z)
      expect(m.y).toBe(30)
    }
    // The cut after the link still starts from B.
    const after = moves[moves.indexOf(so[so.length - 1]) + 1]
    expect(after.role).toBe('cut')
    expect(after.x).toBe(30)
  })

  it('a link over stock the live field shows cleared is one plain keep-down feed (unchanged)', () => {
    const stock = ZDexelField.fromBox(BOUNDS, 0.5)
    // Clear the corridor the link runs through, down to Z, before emitting.
    removeSweep(stock, { x0: 10, y0: 30, z0: Z, x1: 35, y1: 30, z1: Z }, CUTTER)
    // Pin the explicit at-depth control; default raised returns have separate coverage.
    const moves = emitLevelPasses(PASSES, Z, HEIGHTS, { ...ctxWith(stock), floorHopMm: 0 })
    const connection = moves.filter(m => m.role === 'stepover' || m.role === 'link')
    expect(connection).toHaveLength(1)
    expect(connection[0]).toMatchObject({ t: 'feed', role: 'link', x: B.x, y: B.y, z: Z })
  })
})
