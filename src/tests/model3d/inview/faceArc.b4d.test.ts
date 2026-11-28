// In-view handles B4d: a draft's angle arc, placed on the drafted face from the pull direction (pure).
import { describe, expect, it } from 'vitest'
import { arcPoint, faceAngleHandleSpecs, faceArc, planeAngleHandleSpecs, planeArc } from '../../../components/model3d/inview/handleSpec'

const spec = faceAngleHandleSpecs({ fieldId: 'angle', label: 'Angle', value: 10, faceIds: ['wall', 'other'], from: [0, 0, 2], min: 0.1, max: 89.9 })[0]

describe('faceAngleHandleSpecs', () => {
  it('lists one angular handle on the first drafted face, 0 degrees along the pull', () => {
    expect(spec).toMatchObject({ kind: 'angular', faceId: 'wall', quantity: 'angle', value: 10, min: 0.1, max: 89.9 })
    expect(spec.ref).toEqual([0, 0, 1])
  })
  it('lists none before a face is picked or for a value that is not a number', () => {
    expect(faceAngleHandleSpecs({ fieldId: 'angle', label: 'Angle', value: 10, faceIds: [], from: [0, 0, 1], min: 0.1, max: 89.9 })).toEqual([])
    expect(faceAngleHandleSpecs({ fieldId: 'angle', label: 'Angle', value: NaN, faceIds: ['wall'], from: [0, 0, 1], min: 0.1, max: 89.9 })).toEqual([])
  })
})

describe('faceArc', () => {
  // a wall facing +X, its rim side 30 mm long, pulled along +Z
  const frame = { anchor: [10, 0, 0] as const, dir: [0, 0, 1] as const, normal: [1, 0, 0] as const, length: 30 }

  it('turns about a line in the face square to the pull, from the pull, leaning into the part', () => {
    const placed = faceArc(spec, frame)!
    expect(placed.anchor).toEqual([10, 0, 0])
    // the hinge lies in the face (square to its normal) and square to the pull
    expect(Math.abs(placed.dir[1])).toBeCloseTo(1)
    expect(placed.ref).toEqual([0, 0, 1])
    expect(placed.radius).toBeCloseTo(22.5)
    // a positive angle tilts the face's top toward -X: into the part, as a draft narrows it
    const tip = arcPoint(placed, 10)
    expect(tip[0]).toBeLessThan(10)
    expect(tip[2]).toBeGreaterThan(0)
  })

  it('is null on a face square to the pull (nothing to tilt) or without a normal', () => {
    expect(faceArc(spec, { ...frame, normal: [0, 0, 1] })).toBeNull()
    expect(faceArc(spec, { anchor: [0, 0, 0] })).toBeNull()
  })
})

describe('planeArc (a plane at an angle)', () => {
  // the XY plane at z = 5: normal +Z, X along +X
  const frame = { anchor: [0, 0, 5] as const, dir: [0, 0, 1] as const, xDir: [1, 0, 0] as const }
  const of = (hinge: 'x' | 'y', value: number) => planeAngleHandleSpecs({ fieldId: 'angle', label: 'Angle', value, planeId: 'P', hinge })[0]

  it('turns about the plane\'s own X or Y through its origin, from its normal, as makeAngledPlaneFrame does', () => {
    const x = planeArc(of('x', 30), frame)!
    expect(x.dir).toEqual([1, 0, 0])
    expect(x.ref).toEqual([0, 0, 1])
    // right-handed about +X: +Z turns toward -Y
    const tx = arcPoint(x, 90)
    expect(tx[1]).toBeCloseTo(-30)
    const y = planeArc(of('y', 30), frame)!
    expect(y.dir[1]).toBeCloseTo(1)
    // right-handed about +Y: +Z turns toward +X
    expect(arcPoint(y, 90)[0]).toBeCloseTo(30)
  })

  it('lists none before a source, runs both ways, and places none without the plane\'s X', () => {
    expect(planeAngleHandleSpecs({ fieldId: 'angle', label: 'Angle', value: 30, planeId: '', hinge: 'x' })).toEqual([])
    expect(of('x', -30)).toMatchObject({ min: -180, max: 180, planeId: 'P', hinge: 'x' })
    expect(planeArc(of('x', 30), { anchor: [0, 0, 0], dir: [0, 0, 1] })).toBeNull()
  })
})
