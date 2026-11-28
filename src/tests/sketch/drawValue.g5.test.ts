// G5 (edit-in-view audit): Arc values while drawing. The center-point arc
// takes its radius (placing the start) then its sweep in degrees; the
// 3-point arc takes its chord length (placing the end) then its radius.
// Each committed value is baked EXACTLY and locked by a driving dimension.

import { describe, it, expect } from 'vitest'
import { commitDrawValue, commitDrawAngle, drawValueScalar } from '../../lib/sketch/tools/drawValue'
import type { ToolState } from '../../lib/sketch/tools/toolMachine'
import type { Vec2 } from '../../lib/sketch/types'

const newIds = () => { let n = 0; return () => `id${n++}` }
const center = (c: Vec2, start: Vec2 | null): ToolState =>
  ({ tool: 'arc-center', chain: { kind: 'arc', mode: 'center', center: c, start } })
const threePt = (start: Vec2, end: Vec2 | null): ToolState =>
  ({ tool: 'arc-3pt', chain: { kind: 'arc', mode: '3pt', start, end } })
const at = (a: { center: Vec2; radius: number }, ang: number) =>
  ({ x: a.center.x + a.radius * Math.cos(ang), y: a.center.y + a.radius * Math.sin(ang) })

describe('G5 center-point arc', () => {
  it('shows the radius while placing the start, and a typed radius places it along the cursor', () => {
    const st = center({ x: 0, y: 0 }, null)
    expect(drawValueScalar(st, { x: 0, y: 7 })).toEqual({ kind: 'radius', value: 7, anchor: { x: 0, y: 0 } })
    const r = commitDrawValue(st, { x: 0, y: 7 }, 12, newIds())!
    expect(r.commit.entities).toHaveLength(0)
    const next = r.nextChain as { start: Vec2 }
    expect(next.start.x).toBeCloseTo(0, 9)
    expect(next.start.y).toBeCloseTo(12, 9)
  })

  it('shows the CCW sweep in degrees, as the click would commit it', () => {
    const st = center({ x: 0, y: 0 }, { x: 10, y: 0 })
    expect(drawValueScalar(st, { x: -5, y: 0.0001 })!.value).toBeCloseTo(180, 2)
    expect(drawValueScalar(st, { x: 0, y: -3 })!.value).toBeCloseTo(270, 9)
  })

  it('commits the arc at exactly the typed sweep with a driving included-angle dimension', () => {
    const st = center({ x: 1, y: 2 }, { x: 11, y: 2 })
    const r = commitDrawAngle(st, 135, newIds())!
    const arc = r.commit.entities[0]
    if (arc.kind !== 'arc') throw new Error('not an arc')
    expect(arc.radius).toBeCloseTo(10, 9)
    expect(arc.startAngle).toBeCloseTo(0, 9)
    expect(arc.endAngle - arc.startAngle).toBeCloseTo(135 * Math.PI / 180, 12)
    const dim = r.commit.dimensions![0]
    expect(dim).toMatchObject({ kind: 'angle3', driving: true, ccw: true,
      vertex: { entityId: arc.id, site: 'center' }, a: { entityId: arc.id, site: 'start' }, b: { entityId: arc.id, site: 'end' } })
    expect(dim.value).toBe(135 * Math.PI / 180)
    expect(r.nextChain).toBeNull()
  })

  it('refuses a sweep outside (0, 360) and steps that are not the sweep', () => {
    const st = center({ x: 0, y: 0 }, { x: 10, y: 0 })
    for (const v of [0, -10, 360, 400, NaN]) expect(commitDrawAngle(st, v, newIds())).toBeNull()
    expect(commitDrawAngle(center({ x: 0, y: 0 }, null), 90, newIds())).toBeNull()
    expect(commitDrawAngle(threePt({ x: 0, y: 0 }, { x: 1, y: 0 }), 90, newIds())).toBeNull()
  })
})

describe('G5 3-point arc', () => {
  it('shows the chord length while placing the end, and a typed length places it along the cursor', () => {
    const st = threePt({ x: 0, y: 0 }, null)
    expect(drawValueScalar(st, { x: 3, y: 4 })).toEqual({ kind: 'length', value: 5, anchor: { x: 0, y: 0 } })
    const r = commitDrawValue(st, { x: 3, y: 4 }, 20, newIds())!
    expect(r.commit.entities).toHaveLength(0)
    const next = r.nextChain as { end: Vec2 }
    expect(next.end.x).toBeCloseTo(12, 9)
    expect(next.end.y).toBeCloseTo(16, 9)
  })

  it('shows the radius of the arc through the cursor', () => {
    const st = threePt({ x: -10, y: 0 }, { x: 10, y: 0 })
    expect(drawValueScalar(st, { x: 0, y: 10 })!.value).toBeCloseTo(10, 9)
  })

  it('commits the arc through both ends at exactly the typed radius, bulging to the cursor side', () => {
    const st = threePt({ x: -10, y: 0 }, { x: 10, y: 0 })
    const r = commitDrawValue(st, { x: 0, y: 4 }, 25, newIds())!
    const arc = r.commit.entities[0]
    if (arc.kind !== 'arc') throw new Error('not an arc')
    expect(arc.radius).toBeCloseTo(25, 9)
    const ends = [at(arc, arc.startAngle), at(arc, arc.endAngle)].sort((p, q) => p.x - q.x)
    expect(ends[0].x).toBeCloseTo(-10, 9); expect(ends[0].y).toBeCloseTo(0, 9)
    expect(ends[1].x).toBeCloseTo(10, 9); expect(ends[1].y).toBeCloseTo(0, 9)
    // minor arc bulging up (cursor side): centre below the chord
    expect(arc.center.y).toBeLessThan(0)
    expect(r.commit.dimensions![0]).toMatchObject({ kind: 'radius', entityId: arc.id, driving: true, value: 25 })
    expect(r.nextChain).toBeNull()
  })

  it('keeps a major arc major when the cursor drew one', () => {
    const st = threePt({ x: -10, y: 0 }, { x: 10, y: 0 })
    // cursor far above: the live arc is the major arc (centre above the chord)
    const r = commitDrawValue(st, { x: 0, y: 18 }, 12, newIds())!
    const arc = r.commit.entities[0]
    if (arc.kind !== 'arc') throw new Error('not an arc')
    expect(arc.center.y).toBeGreaterThan(0)
    const sweep = ((arc.endAngle - arc.startAngle) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
    expect(sweep).toBeGreaterThan(Math.PI)
  })

  it('refuses a radius shorter than half the chord', () => {
    const st = threePt({ x: -10, y: 0 }, { x: 10, y: 0 })
    expect(commitDrawValue(st, { x: 0, y: 4 }, 9, newIds())).toBeNull()
  })
})
