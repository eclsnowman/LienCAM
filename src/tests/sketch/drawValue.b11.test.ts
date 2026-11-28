// In-view handles B11 (audit #5): the ellipse's major then minor radius are typed in the value box
// mid-draw, like the circle's radius. Fails on the base: drawValueScalar / commitDrawValue answered
// null for the ellipse tool, so the box never showed.
import { describe, expect, it } from 'vitest'
import { commitDrawValue, drawValueScalar } from '../../lib/sketch/tools/drawValue'
import { liveDrawLabels } from '../../lib/sketch/tools/liveDims'
import type { ToolState } from '../../lib/sketch/tools/toolMachine'

const newIds = () => { let n = 0; return () => `id${n++}` }

describe('B11 ellipse typed radii', () => {
  it('major step: shows the major radius from the centre; a typed one places the axis end with no geometry', () => {
    const st = { tool: 'ellipse', chain: { kind: 'ellipse', center: { x: 10, y: 0 }, major: null } } as ToolState
    expect(drawValueScalar(st, { x: 13, y: 4 })).toEqual({ kind: 'radius', value: 5, anchor: { x: 10, y: 0 } })
    const r = commitDrawValue(st, { x: 13, y: 4 }, 20, newIds())!
    expect(r.commit.entities).toEqual([])
    expect(r.nextChain).toEqual({ kind: 'ellipse', center: { x: 10, y: 0 }, major: { x: 22, y: 16 } })
  })

  it('minor step: shows the minor radius the next click would make, and commits the ellipse at the typed one', () => {
    const st = { tool: 'ellipse', chain: { kind: 'ellipse', center: { x: 0, y: 0 }, major: { x: 0, y: 30 } } } as ToolState
    // major along +y: the minor radius is the cursor's distance across it
    expect(drawValueScalar(st, { x: -7, y: 12 })!.value).toBeCloseTo(7)
    const r = commitDrawValue(st, { x: -7, y: 12 }, 9, newIds(), true)!
    expect(r.nextChain).toBeNull()
    expect(r.commit.dimensions).toEqual([])
    expect(r.commit.entities).toHaveLength(1)
    const e = r.commit.entities[0]
    expect(e.kind).toBe('ellipse')
    if (e.kind !== 'ellipse') return
    expect(e.majorRadius).toBeCloseTo(30)
    expect(e.minorRadius).toBeCloseTo(9)
    expect(e.rotation).toBeCloseTo(Math.PI / 2)
    expect(e.construction).toBe(true)
  })

  it('the box shows the same numbers as the live labels', () => {
    const st = { tool: 'ellipse', chain: { kind: 'ellipse', center: { x: 0, y: 0 }, major: { x: 20, y: 0 } } } as ToolState
    const cursor = { x: 4, y: 6 }
    const b = liveDrawLabels(st.chain!, cursor, 'mm').find(l => l.key === 'b')!
    expect(Number.parseFloat(b.text)).toBeCloseTo(drawValueScalar(st, cursor)!.value)
  })

  it('refuses a value that is not a positive number and leaves the arc tool alone', () => {
    const st = { tool: 'ellipse', chain: { kind: 'ellipse', center: { x: 0, y: 0 }, major: { x: 20, y: 0 } } } as ToolState
    expect(commitDrawValue(st, { x: 4, y: 6 }, 0, newIds())).toBeNull()
    expect(commitDrawValue(st, { x: 4, y: 6 }, Number.NaN, newIds())).toBeNull()
    const arc = { tool: 'ellipse-arc', chain: { kind: 'ellipse-arc', center: { x: 0, y: 0 }, major: null, minor: null, start: null } } as unknown as ToolState
    expect(drawValueScalar(arc, { x: 4, y: 6 })).toBeNull()
  })
})
