// In-view handles B1: Extrude's handle spec, the drag step and the axis math (pure).
import { describe, expect, it } from 'vitest'
import type { ProfileRegion } from '../../../geom/geom-service'
import { extrudeHandleSpecs, handleTip, regionsCentre, loopPolyline } from '../../../components/model3d/inview/handleSpec'
import { snapStep, snapValue } from '../../../components/model3d/inview/snapStep'
import { closestAxisParam } from '../../../components/model3d/inview/axisDrag'

const rect: ProfileRegion = {
  sketchId: 'S1',
  plane: { origin: { x: 0, y: 0, z: 5 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } },
  loops: [[
    { kind: 'line', a: [0, 0], b: [20, 0], srcId: 'l1' },
    { kind: 'line', a: [20, 0], b: [20, 10], srcId: 'l2' },
    { kind: 'line', a: [20, 10], b: [0, 10], srcId: 'l3' },
    { kind: 'line', a: [0, 10], b: [0, 0], srcId: 'l4' },
  ]],
}
const base = { profiles: [rect], distance: 15, direction: 'up' as const, endCondition: 'blind', expressionBound: false, label: 'Distance' }

describe('extrudeHandleSpecs', () => {
  it('puts one distance arrow at the middle of the profile, along the plane normal', () => {
    const [h, ...rest] = extrudeHandleSpecs(base)
    expect(rest).toHaveLength(0)
    expect(h.fieldId).toBe('distance')
    expect(h.anchor).toEqual([10, 5, 5])
    expect(h.dir).toEqual([0, 0, 1])
    expect(h.scale).toBe(1)
    expect(handleTip(h, 15)).toEqual([10, 5, 20])
    expect(h.proxySpan).toBe('one')
  })
  it('points the arrow down for Down and halves it for a symmetric extrude', () => {
    expect(extrudeHandleSpecs({ ...base, direction: 'down' })[0].dir).toEqual([0, 0, -1])
    const sym = extrudeHandleSpecs({ ...base, direction: 'midplane', endCondition: 'symmetric' })[0]
    expect(sym.scale).toBe(0.5)
    expect(sym.proxySpan).toBe('both')
    expect(handleTip(sym, 10)).toEqual([10, 5, 10])
  })
  it('draws no handle when the distance is not what sets the extent', () => {
    expect(extrudeHandleSpecs({ ...base, endCondition: 'throughAll' })).toEqual([])
    expect(extrudeHandleSpecs({ ...base, endCondition: 'upToNext' })).toEqual([])
    expect(extrudeHandleSpecs({ ...base, expressionBound: true })).toEqual([])
    expect(extrudeHandleSpecs({ ...base, profiles: [] })).toEqual([])
  })
  it('centres on the area of an arc profile', () => {
    const circle = loopPolyline([{ kind: 'arc', c: [3, 4], r: 2, a0: 0, a1: Math.PI * 2, ccw: true, srcId: 'c' }])
    const c = regionsCentre([[circle]])!
    expect(c[0]).toBeCloseTo(3, 6)
    expect(c[1]).toBeCloseTo(4, 6)
  })
})

describe('drag step', () => {
  it('follows the zoom: fine close up, coarse far away', () => {
    expect(snapStep(100)).toBe(0.1)
    expect(snapStep(10)).toBe(1)
    expect(snapStep(0.5)).toBe(20)
  })
  it('snaps to the step, or freely with Alt, never below the minimum', () => {
    expect(snapValue(12.34, 0.5, 0.001, false)).toBe(12.5)
    expect(snapValue(0.3, 0.1, 0.001, false)).toBe(0.3)
    expect(snapValue(12.34567, 0.5, 0.001, true)).toBe(12.346)
    expect(snapValue(-4, 1, 0.001, false)).toBe(0.001)
  })
})

describe('closestAxisParam', () => {
  it('reads how far along the axis a ray passes', () => {
    // a ray along -X at height z=7 crosses the Z axis at 7
    expect(closestAxisParam({ x: 10, y: 0, z: 7 }, { x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })).toBeCloseTo(7, 9)
    expect(closestAxisParam({ x: 0, y: 0, z: 9 }, { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })).toBeNull()
  })
})
