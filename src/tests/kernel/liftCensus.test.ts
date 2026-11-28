// Lift accounting (owner 11-20, tray links plan item 2): every rise on a non-cutting connector is
// counted, whatever its height, feed or slope; an entry standoff (the 0.05 mm handoff into a ramp)
// is its own class. The old counters (a vertical rapid rising more than 0.35 mm) missed fed rises.
import { describe, expect, it } from 'vitest'
import { ENTRY_STANDOFF_MAX_MM, liftCensus, liftLevers } from '../../kernel/linking/liftTags'
import { ENTRY_GATES } from '../../kernel/entry/gates'
import type { IrMove } from '../../kernel/linking/ir'
import type { ToolpathMove } from '../../types'
import { scoreToolpath, type QualityInput } from '../../lib/analysis/toolpathQuality'
import { ZDexelField } from '../../cam3d/stock'
import { riseCounts } from '../../../tools/golden/lib/golden.mjs'
import type { Tool } from '../../types'

const cut = (x: number, y: number, z: number): ToolpathMove => ({ type: 'feed', role: 'cut', x, y, z, feed: 600 })
const link = (x: number, y: number, z: number): ToolpathMove => ({ type: 'feed', role: 'link', x, y, z, feed: 3000 })
const rapid = (x: number, y: number, z: number): ToolpathMove => ({ type: 'rapid', role: 'rapid', x, y, z })
const ramp = (x: number, y: number, z: number): ToolpathMove => ({ type: 'feed', role: 'ramp', x, y, z, feed: 300 })

/** The tray's four shapes of rise, one connector each, plus the approach and the final lift. */
const TRAY_SHAPES: ToolpathMove[] = [
  rapid(0, 0, 40), ramp(0, 0, 10), cut(20, 0, 10),
  // 1. Wall step-off: vertical rapid 2.8 mm, across, down (the old counter saw it).
  rapid(20, 0, 12.8), rapid(40, 0, 12.8), rapid(40, 0, 10), cut(60, 0, 10),
  // 2. Entry standoff: a fed 0.05 mm rise, sloped, straight into a ramp (its own class, not a lift).
  link(70, 5, 10.05), ramp(75, 5, 9), cut(90, 5, 9),
  // 3. A small vertical rapid rise of 0.2 mm (under the old 0.35 mm floor).
  rapid(90, 5, 9.2), rapid(95, 5, 9.2), rapid(95, 5, 9), cut(100, 5, 9),
  // 4. A fed 0.05 mm rise into a CUT, not an entry: a lift.
  link(105, 5, 9.05), cut(110, 5, 9.05),
  // 5. Roof: up 3 mm in two moves (one climb), down, then up 0.05 into a ramp. The last climb
  //    sits under the roof, so it is a second lift, not a standoff.
  rapid(110, 5, 10), rapid(110, 5, 12.05), rapid(120, 5, 12.05), rapid(120, 5, 9), link(121, 5, 9.05), ramp(122, 5, 8),
  // final lift
  rapid(122, 5, 40),
]

const legacy = (moves: readonly ToolpathMove[]) => moves.filter((m, i) => i > 0 && m.type === 'rapid'
  && m.z > moves[i - 1].z + 0.35 && m.x === moves[i - 1].x && m.y === moves[i - 1].y).length

describe('liftCensus: every rise counted, entry standoffs apart', () => {
  it('counts the rises the old 0.35 mm vertical-rapid counter missed', () => {
    const c = liftCensus(TRAY_SHAPES)
    // The old counter: step-off, the roof's two vertical moves (one climb, counted twice), final lift.
    expect(legacy(TRAY_SHAPES)).toBe(4)
    expect([c.rises, c.lifts, c.entryStandoffs]).toEqual([7, 6, 1])
    expect(c.rows.map(r => r.class)).toEqual(['lift', 'entry-standoff', 'lift', 'lift', 'lift', 'lift', 'lift'])
    expect(c.rows[1]).toMatchObject({ first: 7, last: 7, climbFirst: 7, riseMm: expect.closeTo(0.05, 9) })
    expect(c.entryStandoffMm).toBeCloseTo(0.05, 9)
    // The roof climb split over two moves is one rise.
    expect(c.rows[4]).toMatchObject({ climbFirst: 16, climbLast: 17, riseMm: expect.closeTo(3, 9) })
    expect(c.liftsByReason).toEqual({ untagged: 6 })
  })

  it('reads kernel IR moves the same way and keeps each lift\'s reason tag', () => {
    const ir: IrMove[] = TRAY_SHAPES.map(m => ({ t: m.type === 'rapid' ? 'rapid' : 'feed', x: m.x, y: m.y, z: m.z,
      role: m.role === 'rapid' ? 'rapid' : (m.role as IrMove['role']) }))
    ir[ir.length - 1] = { ...ir[ir.length - 1], liftReason: 'end-of-op' }
    const c = liftCensus(ir)
    expect([c.lifts, c.entryStandoffs]).toEqual([6, 1])
    expect(c.liftsByReason).toEqual({ untagged: 5, 'end-of-op': 1 })
  })

  it('is the entry gate\'s own standoff, and the golden scorecard counts the same', () => {
    expect(ENTRY_STANDOFF_MAX_MM).toBe(ENTRY_GATES.stock_aware_ramp_clearance_3d.value)
    const c = liftCensus(TRAY_SHAPES)
    expect(riseCounts(TRAY_SHAPES)).toEqual({ lifts: c.lifts, entryStandoffs: c.entryStandoffs })
    // A standoff taller than the gate is a lift on both.
    const tall = TRAY_SHAPES.map((m, i) => (i === 7 ? { ...m, z: 10.06 } : m))
    expect(liftCensus(tall).entryStandoffs).toBe(0)
    expect(riseCounts(tall)).toEqual({ lifts: 7, entryStandoffs: 0 })
  })

  it('reports the classes in the quality scorer, standoffs outside the floor hops', () => {
    const stock = ZDexelField.fromBox({ minX: -5, minY: -5, minZ: 0, maxX: 130, maxY: 10, maxZ: 15 }, 0.5)
    const model = ZDexelField.fromColumnTops(stock, new Float32Array(stock.top.length).fill(1), 0)
    const input: QualityInput = { moves: TRAY_SHAPES, stock, model, tool: { type: 'flat_end_mill', diameter: 2 } as Tool,
      radialLimitMm: 0.8, requestedStepoverMm: 0.8, requestedScallopMm: null, radialLeaveMm: 0, axialLeaveMm: 0,
      motion: { axisAccelerations: { x: 100, y: 100, z: 100 } }, rapidRate: 3000, fastTraverseRate: 1800, finishRate: 600, context: {} }
    const score = scoreToolpath(input)
    expect([score.metrics.liftCount, score.metrics.entryStandoffs]).toEqual([6, 1])
    expect(score.lifts?.filter(l => l.kind === 'STANDOFF').map(l => l.move)).toEqual([7])
    // Rises per move: 2.8, 0.2, 0.05 (to a cut), 0.95 + 2.05 (one climb), 0.05 under the roof, 28; the standoff is not a hop.
    expect(score.metrics.retractCount + score.metrics.floorHops).toBe(7)
    expect(score.rules.find(r => r.id === 'L6')?.numbers).toMatchObject({ liftCount: 6, entryStandoffs: 1 })
  })

  it('gives the acceptance oracle its levers: every lift, the low hops among them, standoffs apart', () => {
    // Rises: 2.8, 0.2 (hop), 0.05 to a cut (hop), 3 (roof), 0.05 under the roof (peak 3 above it), 31 final.
    expect(liftLevers(TRAY_SHAPES, 0.35)).toEqual({ lifts: 6, liftsToTop: 1, lowHops: 2, entryStandoffs: 1, rises: 7 })
  })
})
