// In-view handles B2: an edge tool's handle sits at the middle of the picked edge, on the face that
// faces up, pointing away from the edge; and Fillet/Chamfer list it only once an edge is picked.
import { describe, expect, it } from 'vitest'
import { edgeFrame, faceRimFrame } from '../../../components/model3d/inview/edgeFrame'
import { edgeHandleSpecs } from '../../../components/model3d/inview/handleSpec'

// a 20 x 10 x 5 box: top face (z=5, face 0) and front face (y=0, face 1), two triangles each
const positions = [
  0, 0, 5, 20, 0, 5, 20, 10, 5, 0, 10, 5, // top
  0, 0, 0, 20, 0, 0, 20, 0, 5, 0, 0, 5, // front
]
const index = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]
const triFace = [0, 0, 1, 1]
const body = {
  positions, index, triFace,
  edgeIds: ['E-front-top'],
  edgeOffsets: [0, 2],
  edgePositions: [0, 0, 5, 20, 0, 5],
}

describe('edgeFrame', () => {
  it('anchors at the edge middle and points across the upward face, away from the edge', () => {
    const f = edgeFrame(body, 'E-front-top')!
    expect(f.anchor).toEqual([10, 0, 5])
    expect(f.dir[0]).toBeCloseTo(0, 9)
    expect(f.dir[1]).toBeCloseTo(1, 9)
    expect(f.dir[2]).toBeCloseTo(0, 9)
  })
  it('uses the other face when that one faces the given up', () => {
    const f = edgeFrame(body, 'E-front-top', [0, -1, 0])!
    expect(f.dir[2]).toBeCloseTo(-1, 9)
  })
  it('finds nothing for an edge the body does not have', () => {
    expect(edgeFrame(body, 'E-missing')).toBeNull()
  })
})

describe('edgeHandleSpecs', () => {
  it('lists one handle on the first picked edge', () => {
    const [h] = edgeHandleSpecs({ fieldId: 'radius', label: 'Radius', value: 3, edgeIds: ['E1', 'E2'] })
    expect(h.edgeId).toBe('E1')
    expect(h.value).toBe(3)
  })
  it('lists none before an edge is picked or for an unreadable value', () => {
    expect(edgeHandleSpecs({ fieldId: 'radius', label: 'Radius', value: 3, edgeIds: [] })).toEqual([])
    expect(edgeHandleSpecs({ fieldId: 'radius', label: 'Radius', value: Number.NaN, edgeIds: ['E1'] })).toEqual([])
  })
})

describe('faceRimFrame (B3)', () => {
  // a 40 x 20 top face at z = 5 with a 4 x 4 hole in its middle, as 8 triangles around the hole
  const P = [
    [-20, -10], [20, -10], [20, 10], [-20, 10], // outer 0..3
    [-2, -2], [2, -2], [2, 2], [-2, 2], // hole 4..7
  ]
  const positions = P.flatMap(([x, y]) => [x, y, 5])
  const index = [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
  const body = { positions, index, triFace: new Array(8).fill(0), faceIds: ['top'] }

  it('sits on a long outer side, not on the hole, and points across the face', () => {
    const f = faceRimFrame(body, 'top')
    expect(f).not.toBeNull()
    // the long sides are y = -10 and y = 10, middle x = 0
    expect(Math.abs(f!.anchor[1])).toBeCloseTo(10)
    expect(f!.anchor[0]).toBeCloseTo(0)
    expect(f!.anchor[2]).toBeCloseTo(5)
    // inward: toward y = 0, in the face's plane
    expect(f!.dir[1] * Math.sign(-f!.anchor[1])).toBeCloseTo(1)
    expect(f!.dir[2]).toBeCloseTo(0)
  })

  it('carries the face normal and the rim side length (B4d, for a draft arc)', () => {
    const f = faceRimFrame(body, 'top')!
    expect(Math.abs(f.normal![2])).toBeCloseTo(1)
    expect(f.length).toBeCloseTo(40)
  })

  it('is null for a face not in the body', () => {
    expect(faceRimFrame(body, 'other')).toBeNull()
  })
})
