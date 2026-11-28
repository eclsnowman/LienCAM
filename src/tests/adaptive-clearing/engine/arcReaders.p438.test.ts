// P4-38: since P4-29 (#1685) 2D Adaptive writes its non-cutting loop-back fillets as native arcs
// (role fast_traverse / loop_back / link, radius ~0.5 mm). Every product reader of those moves
// must walk the arc, not the chord between its ends: on a quarter turn of r 0.5 the chord is
// 0.707 mm against an arc of 0.785 mm, and it passes 0.146 mm inside the arc's middle. Each test
// below fails if its reader takes the arc as its chord.
import { describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../../types'
import { estimateRuntimeMs, plannedMoveDurationsMs } from '../../../kernel/estimators/time/runtime'
import { moveSweeps } from '../../../kernel/material/replay'
import { forEachSegment } from '../../../kernel/estimators/segments'
import { toolpathMovesToLinearSweeps } from '../../../cam3d/rough/replayStock'
import { sampleArcMovesForLinearConsumers } from '../../../lib/cam/toolpathArcSampling'

const R = 0.5, Z = -2
// From (0, -0.5) a quarter turn ccw about (0, 0) to (0.5, 0): the fillet shape P4-29 writes.
const start: ToolpathMove = { type: 'feed', x: 0, y: -R, z: Z, role: 'fast_traverse' }
const fillet: ToolpathMove = { type: 'arc_ccw', x: R, y: 0, z: Z, cx: 0, cy: 0, role: 'fast_traverse' }
const loopBack: ToolpathMove = { ...fillet, role: 'loop_back', feed: 1000 }
const ARC = Math.PI / 2 * R, CHORD = Math.SQRT2 * R
// The arc's middle, and how far the chord passes inside it.
const MID = { x: R * Math.SQRT1_2, y: -R * Math.SQRT1_2 }
const CHORD_INSIDE = R * (1 - Math.SQRT1_2)

/** Farthest any listed point sits off the circle, and the closest any comes to the arc's middle. */
function onArc(points: readonly { x: number; y: number }[]): { offCircle: number; nearMid: number } {
  let offCircle = 0, nearMid = Infinity
  for (const p of points) {
    offCircle = Math.max(offCircle, Math.abs(Math.hypot(p.x, p.y) - R))
    nearMid = Math.min(nearMid, Math.hypot(p.x - MID.x, p.y - MID.y))
  }
  return { offCircle, nearMid }
}

describe('P4-38 readers of a 2D Adaptive fillet arc walk the arc', () => {
  it('cycle estimate (distance / feed): the arc length, not the chord', () => {
    const ms = estimateRuntimeMs([start, loopBack], 8000, 8000, 1000, null)
    expect(ms).toBeCloseTo(ARC / 1000 * 60000, 6)
    expect(ms).toBeGreaterThan(CHORD / 1000 * 60000 * 1.05)
  })

  it('cycle estimate (machine motion): no faster than the arc length at full feed', () => {
    const motion = { axisAccelerations: { x: 500, y: 500, z: 500 }, maxVelocityMmMin: { x: 9000, y: 10000, z: 8000 }, stopAtAngleDeg: 89 }
    const durations = plannedMoveDurationsMs([start, fillet], (_m, i) => (i ? 8000 : 0), motion)!
    expect(durations[1]).toBeGreaterThanOrEqual(ARC / 8000 * 60000)
    // The centripetal limit on r 0.5 at 500 mm/s^2 is sqrt(500 x 0.5) = 15.8 mm/s, so the arc
    // takes at least its length at that speed; a chord read as a straight line would not.
    expect(durations[1]).toBeGreaterThanOrEqual(ARC / Math.sqrt(500 * R) * 1000 * 0.99)
  })

  it('remaining-stock replay (kernel material moveSweeps): sweeps lie on the arc', () => {
    const points: { x: number; y: number }[] = []
    moveSweeps(start, loopBack, 0.005, s => points.push({ x: s.x1, y: s.y1 }))
    const { offCircle, nearMid } = onArc(points)
    expect(points.length).toBeGreaterThan(1)
    expect(offCircle).toBeLessThan(1e-9)
    expect(nearMid).toBeLessThan(CHORD_INSIDE / 2)
  })

  it('stock replay of cuts (toolpathMovesToLinearSweeps): an arc cut is swept along the arc; travel removes nothing', () => {
    const sweeps = toolpathMovesToLinearSweeps([start, { ...fillet, role: 'cut', feed: 1000 }], 0.005)
    const { offCircle, nearMid } = onArc(sweeps.map(s => ({ x: s.x1, y: s.y1 })))
    expect(sweeps.length).toBeGreaterThan(1)
    expect(offCircle).toBeLessThan(1e-9)
    expect(nearMid).toBeLessThan(CHORD_INSIDE / 2)
    // Cutting roles only, by design: a reader that must check TRAVEL against stock cannot use it
    // (wo3471's return check did after #1685 and measured nothing; it now uses moveSweeps).
    expect(toolpathMovesToLinearSweeps([start, fillet], 0.005)).toEqual([])
  })

  it('estimator segments (forEachSegment): the arc in chords within its sag', () => {
    const points: { x: number; y: number }[] = []
    forEachSegment([start, fillet], 0.005, s => points.push({ x: s.x1, y: s.y1 }))
    expect(points.length).toBeGreaterThan(1)
    expect(onArc(points).nearMid).toBeLessThan(CHORD_INSIDE / 2)
  })

  it('viewport, simulator, holder check and quality (sampleArcMovesForLinearConsumers): points on the arc, role kept', () => {
    const sampled = sampleArcMovesForLinearConsumers([start, loopBack], { maxChordMm: 0.25, maxAngleDeg: 2, maxSegmentsPerArc: 65536 })
    const { offCircle, nearMid } = onArc(sampled.slice(1))
    expect(sampled.length).toBeGreaterThan(2)
    expect(offCircle).toBeLessThan(1e-9)
    expect(nearMid).toBeLessThan(CHORD_INSIDE / 2)
    expect(sampled.slice(1).every(m => m.role === 'loop_back' && m.feed === 1000)).toBe(true)
  })
})
