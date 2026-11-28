// The owner, 11-04: the fillet's drag handle "is parallel along the face. It should be at the midpoint
// along the planes or into the midpoint of the fillet curve." The edge tools' handle now starts at
// the edge's middle and runs along the bisector of the two faces (the negated sum of their outward
// normals), so dragging it moves the grip straight toward the rounded or cut face's middle; at the
// current value the grip sits there: on the fillet arc's middle, or the chamfer face's middle.
import { describe, expect, it } from 'vitest'
import { edgeFrame, edgeToolAxis } from '../../../components/model3d/inview/edgeFrame'
import { handleTip } from '../../../components/model3d/inview/handleSpec'

type V = [number, number, number]
const unit = (v: V): V => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l] }
const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6))
/** The face-normal bisector: into the wedge the two faces close, away from both outward normals. */
const bisector = (n1: V, n2: V): V => unit([-(n1[0] + n2[0]), -(n1[1] + n2[1]), -(n1[2] + n2[2])])

/** Two faces meeting along the edge (0,0,5)-(20,0,5): the top face (z = 5, toward +y) and a second
 *  face leaving the edge at `deg` below the top face's direction. */
function wedgeBody(deg: number) {
  const r = (deg * Math.PI) / 180
  const far: V = [0, 10 * Math.cos(r), 5 - 10 * Math.sin(r)]
  const positions = [
    0, 0, 5, 20, 0, 5, 20, 10, 5, 0, 10, 5, // top
    0, 0, 5, 20, 0, 5, 20, far[1], far[2], 0, far[1], far[2], // the other face
  ]
  return {
    positions,
    index: [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6],
    triFace: [0, 0, 1, 1],
    edgeIds: ['E'],
    edgeOffsets: [0, 2],
    edgePositions: [0, 0, 5, 20, 0, 5],
  }
}

describe('the fillet and chamfer handle runs along the bisector of the two faces', () => {
  it('on a box edge (90 degrees): from the edge middle, along the face-normal bisector', () => {
    const frame = edgeFrame(wedgeBody(90), 'E')!
    close(frame.anchor, [10, 0, 5])
    const fillet = edgeToolAxis(frame, 'fillet')!
    // outward normals: the top face +z, the front face -y
    close(fillet.dir, bisector([0, 0, 1], [0, -1, 0]))
    // the grip at radius 5 sits on the arc's middle: r (1 / sin 45 - 1) from the edge
    const tip = handleTip({ anchor: frame.anchor, dir: fillet.dir, scale: fillet.scale }, 5)
    const arcMid = 5 / Math.sin(Math.PI / 4) - 5
    expect(Math.hypot(tip[0] - 10, tip[1], tip[2] - 5)).toBeCloseTo(arcMid, 6)
    // and the chamfer's grip at 5 on the cut face's middle: 5 cos 45 from the edge
    const chamfer = edgeToolAxis(frame, 'chamfer')!
    close(chamfer.dir, fillet.dir)
    expect(chamfer.scale).toBeCloseTo(Math.cos(Math.PI / 4), 6)
  })

  it('on a 60 degree edge: still the face-normal bisector, and the arc middle at the current radius', () => {
    const frame = edgeFrame(wedgeBody(60), 'E')!
    const fillet = edgeToolAxis(frame, 'fillet')!
    // the second face's outward normal is square to it, away from the top face
    const n2: V = [0, -Math.sin(Math.PI / 3), -Math.cos(Math.PI / 3)]
    close(fillet.dir, bisector([0, 0, 1], n2))
    // the arc's centre is r / sin(30) from the edge along the bisector; its middle r short of that
    expect(fillet.scale).toBeCloseTo(1 / Math.sin(Math.PI / 6) - 1, 6)
    expect(edgeToolAxis(frame, 'chamfer')!.scale).toBeCloseTo(Math.cos(Math.PI / 6), 6)
  })

  it('on a 120 degree edge too', () => {
    const frame = edgeFrame(wedgeBody(120), 'E')!
    const fillet = edgeToolAxis(frame, 'fillet')!
    const n2: V = [0, -Math.sin((2 * Math.PI) / 3), -Math.cos((2 * Math.PI) / 3)]
    close(fillet.dir, bisector([0, 0, 1], n2))
    expect(fillet.scale).toBeCloseTo(1 / Math.sin(Math.PI / 3) - 1, 6)
  })

  it('no axis when only one face meets the edge (the view keeps the old arrow on the face)', () => {
    const one = { ...wedgeBody(90), positions: wedgeBody(90).positions.slice(0, 12), index: [0, 1, 2, 0, 2, 3], triFace: [0, 0] }
    const frame = edgeFrame(one, 'E')!
    expect(edgeToolAxis(frame, 'fillet')).toBeNull()
  })
})
