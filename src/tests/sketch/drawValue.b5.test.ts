// In-view handles B5: typed values for polygon (radius), slot (length, then width) and the offset tool's distance.
import { describe, expect, it } from 'vitest'
import { commitDrawValue, drawValueScalar } from '../../lib/sketch/tools/drawValue'
import type { ToolState } from '../../lib/sketch/tools/toolMachine'

const newIds = () => { let n = 0; return () => `id${n++}` }

describe('polygon', () => {
  const st = { tool: 'polygon', chain: { kind: 'polygon', center: { x: 10, y: 0 } } } as ToolState
  it('shows the radius from the center', () => {
    expect(drawValueScalar(st, { x: 13, y: 4 })).toEqual({ kind: 'radius', value: 5, anchor: { x: 10, y: 0 } })
  })
  it('commits the polygon at the typed radius with a driving radius on its reference circle', () => {
    const r = commitDrawValue(st, { x: 13, y: 4 }, 8, newIds(), false, { polygonSides: 5 })!
    const lines = r.commit.entities.filter((e) => e.kind === 'line')
    expect(lines).toHaveLength(5)
    const circle = r.commit.entities.find((e) => e.kind === 'circle')!
    expect(circle.kind === 'circle' && circle.radius).toBeCloseTo(8)
    // vertex 0 along the cursor direction, at the typed radius
    const v0 = lines[0].kind === 'line' ? lines[0].start : null
    expect(v0!.x).toBeCloseTo(10 + 8 * 0.6)
    expect(v0!.y).toBeCloseTo(8 * 0.8)
    expect(r.commit.dimensions).toEqual([expect.objectContaining({ kind: 'radius', entityId: circle.id, value: 8, driving: true })])
    expect(r.nextChain).toBeNull()
  })
})

describe('slot', () => {
  it('shows the length from cap A, and a typed length moves on to the width without geometry', () => {
    const st = { tool: 'slot', chain: { kind: 'slot', a: { x: 0, y: 0 }, b: null } } as ToolState
    expect(drawValueScalar(st, { x: 3, y: 4 })).toEqual({ kind: 'length', value: 5, anchor: { x: 0, y: 0 } })
    const r = commitDrawValue(st, { x: 3, y: 4 }, 20, newIds())!
    expect(r.commit.entities).toEqual([])
    expect(r.nextChain).toEqual({ kind: 'slot', a: { x: 0, y: 0 }, b: { x: 12, y: 16 } })
  })
  it('shows the width across the axis and commits the slot at it with a driving width', () => {
    const st = { tool: 'slot', chain: { kind: 'slot', a: { x: 0, y: 0 }, b: { x: 20, y: 0 } } } as ToolState
    expect(drawValueScalar(st, { x: 5, y: 3 })!.value).toBeCloseTo(6)
    const r = commitDrawValue(st, { x: 5, y: 3 }, 8, newIds())!
    const arcs = r.commit.entities.filter((e) => e.kind === 'arc')
    expect(arcs.every((e) => e.kind === 'arc' && Math.abs(e.radius - 4) < 1e-9)).toBe(true)
    expect(r.commit.dimensions).toEqual([expect.objectContaining({ kind: 'distancePL', value: 8, driving: true })])
    expect(r.nextChain).toBeNull()
  })
  it('refuses a typed length with no direction (cursor on cap A)', () => {
    const st = { tool: 'slot', chain: { kind: 'slot', a: { x: 0, y: 0 }, b: null } } as ToolState
    expect(commitDrawValue(st, { x: 0, y: 0 }, 20, newIds())).toBeNull()
  })
})

describe('offset', () => {
  it('shows the armed distance near the cursor, none without one', () => {
    const st = { tool: 'offset', chain: null } as ToolState
    expect(drawValueScalar(st, { x: 1, y: 2 }, { offsetDistance: 3 })).toEqual({ kind: 'length', value: 3, anchor: { x: 1, y: 2 } })
    expect(drawValueScalar(st, { x: 1, y: 2 })).toBeNull()
  })
})
