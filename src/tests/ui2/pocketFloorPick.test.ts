// Shop-job QA 11-27 finding 7: on the bracket, Pick on part for a Pocket took the top face when the
// person clicked the pocket floor seen through the rim. The click's ray meets the rim first, leaves
// through the pocket wall and meets the floor; the floor is what the person meant.
import { describe, expect, it } from 'vitest'
import { recessedFloorHit, type RayFaceHit } from '../../lib/viewport/pickStack'

const top: RayFaceHit = { front: true, normalZ: 1, z: 20 }
const wallFromInside: RayFaceHit = { front: false, normalZ: 0, z: 16 }
const floor: RayFaceHit = { front: true, normalZ: 1, z: 12 }
const farWall: RayFaceHit = { front: true, normalZ: 0, z: 14 }
const bottom: RayFaceHit = { front: false, normalZ: -1, z: 0 }

describe('Pick on part prefers the recessed floor (pocket)', () => {
  it('a ray through the rim that reaches the pocket floor takes the floor', () => {
    expect(recessedFloorHit([top, wallFromInside, floor, bottom])).toBe(2)
  })
  it('the floor is taken even when the ray meets the far pocket wall first', () => {
    expect(recessedFloorHit([top, wallFromInside, farWall, floor])).toBe(3)
  })
  it('a ray that only meets the top face (straight down on the rim) keeps the top face', () => {
    expect(recessedFloorHit([top, bottom])).toBe(0)
  })
  it('a ray straight into the pocket meets the floor first and keeps it', () => {
    expect(recessedFloorHit([floor, bottom])).toBe(0)
  })
  it('a nearest hit that is a wall, or a face seen from behind, is left alone', () => {
    expect(recessedFloorHit([farWall, floor])).toBe(0)
    expect(recessedFloorHit([{ ...top, front: false }, floor])).toBe(0)
  })
  it('a second level face at the same height is not a recessed floor', () => {
    expect(recessedFloorHit([top, wallFromInside, { ...top }])).toBe(0)
  })
  it('no hits keeps index 0', () => {
    expect(recessedFloorHit([])).toBe(0)
  })
})
