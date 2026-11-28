// In-view handles B12: a Thin extrude's wall thickness gets its own arrow across the wall (audit #6:
// taper is not in the card, the kernel ignores it, so the Thin wall is the extrude's other value).
// Fails on the base: extrudeHandleSpecs gave the distance arrow only.
import { describe, expect, it } from 'vitest'
import type { ProfileRegion } from '../../../geom/geom-service'
import { extrudeHandleSpecs, handleTip } from '../../../components/model3d/inview/handleSpec'

const rect = (clockwise: boolean): ProfileRegion => {
  const pts: [number, number][] = [[0, 0], [20, 0], [20, 10], [0, 10]]
  const loop = clockwise ? [...pts].reverse() : pts
  return {
    sketchId: 'S1',
    plane: { origin: { x: 0, y: 0, z: 5 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } },
    loops: [loop.map((a, i) => ({ kind: 'line' as const, a, b: loop[(i + 1) % loop.length], srcId: `l${i}` }))],
  }
}
const base = { profiles: [rect(false)], distance: 15, direction: 'up' as const, endCondition: 'blind', expressionBound: false, label: 'Distance' }
const wall = (side: string, thickness = 3) => extrudeHandleSpecs({ ...base, thin: { thickness, side, label: 'Wall' } }).find(h => h.fieldId === 'wallThickness')

describe('B12 Thin wall thickness arrow', () => {
  it('none when the extrude is solid', () => {
    expect(extrudeHandleSpecs(base).map(h => h.fieldId)).toEqual(['distance'])
  })
  it('Outside: from the middle of the longest edge, half way up, outward across the wall', () => {
    const h = wall('outside')!
    expect(h.label).toBe('Wall')
    expect(h.value).toBe(3)
    expect(h.anchor).toEqual([10, 0, 12.5])
    expect(h.dir[1]).toBeCloseTo(-1)
    expect(handleTip(h, 3)[1]).toBeCloseTo(-3)
  })
  it('Inside points into the region; Center reaches the outer face at half the thickness', () => {
    expect(wall('inside')!.dir[1]).toBeCloseTo(1)
    const c = wall('center')!
    expect(c.scale).toBe(0.5)
    expect(handleTip(c, 4)[1]).toBeCloseTo(-2)
  })
  it('a clockwise loop still points outward', () => {
    const h = extrudeHandleSpecs({ ...base, profiles: [rect(true)], thin: { thickness: 3, side: 'outside', label: 'Wall' } }).find(x => x.fieldId === 'wallThickness')!
    // the longest edge of the reversed loop is the top one (y = 10): outward is +y there
    expect(h.anchor[1]).toBeCloseTo(10)
    expect(h.dir[1]).toBeCloseTo(1)
  })
  it('none for an open chain side, a bad thickness, or a bound distance', () => {
    expect(wall('left')).toBeUndefined()
    expect(wall('outside', 0)).toBeUndefined()
    expect(extrudeHandleSpecs({ ...base, expressionBound: true, thin: { thickness: 3, side: 'outside', label: 'Wall' } })).toEqual([])
  })
})

describe('B12 on a whole-sketch pick', () => {
  it('sits on the biggest region, not a small island listed first', () => {
    const small: ProfileRegion = { ...rect(false), loops: [[
      { kind: 'line', a: [100, 100], b: [102, 100], srcId: 's1' },
      { kind: 'line', a: [102, 100], b: [102, 102], srcId: 's2' },
      { kind: 'line', a: [102, 102], b: [100, 102], srcId: 's3' },
    ]] }
    const h = extrudeHandleSpecs({ ...base, profiles: [small, rect(false)], thin: { thickness: 3, side: 'outside', label: 'Wall' } }).find(x => x.fieldId === 'wallThickness')!
    expect(h.anchor[0]).toBeCloseTo(10)
    expect(h.anchor[1]).toBeCloseTo(0)
  })
})
