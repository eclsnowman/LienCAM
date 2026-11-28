// In-view handles B8: a hole pattern's spacing, bolt radius and start angle as handles beside the
// holes (pure). The grip of each handle must land where the Hole dialog puts the holes
// (computePoints: seed + u*i*spacing for a row; seed + r(u cos a + v sin a) round a bolt circle).
import { describe, expect, it } from 'vitest'
import { arcPoint, handleTip, holePatternHandleSpecs, holeSizeAnchor, type HolePatternHandleInput } from '../../../components/model3d/inview/handleSpec'

const labels = { spacing: 'Spacing', radius: 'Bolt radius', startAngle: 'Start angle' }
// a top face: normal +Z, u = +Y x ... (any right-handed in-face basis with v = n x u)
const face = { seed: [10, 20, 5] as const, normal: [0, 0, 1] as const, u: [0, 1, 0] as const, v: [-1, 0, 0] as const }
const close = (a: readonly number[], b: readonly number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 9))

describe('holePatternHandleSpecs', () => {
  it('a row: one spacing arrow whose grip is the last hole', () => {
    const input: HolePatternHandleInput = { ...face, labels, placement: { kind: 'linear', count: 4, spacing: 7.5 } }
    const [h, ...rest] = holePatternHandleSpecs(input)
    expect(rest).toHaveLength(0)
    expect(h.fieldId).toBe('spacing')
    expect(h.scale).toBe(3)
    close(handleTip(h, 7.5), [10, 20 + 3 * 7.5, 5])
    // dragging the grip by one spacing more spreads the row, not just the last hole
    close(handleTip(h, 10), [10, 50, 5])
    expect(holeSizeAnchor(input)).toEqual(face.seed)
  })
  it('a bolt circle: the radius grip is the first hole, the start-angle arc runs from u to it, and the size handles sit across the circle', () => {
    const input: HolePatternHandleInput = { ...face, labels, placement: { kind: 'circular', count: 6, radius: 12, startAngleDeg: 30 } }
    const [r, a, ...rest] = holePatternHandleSpecs(input)
    expect(rest).toHaveLength(0)
    expect(r.fieldId).toBe('radius')
    const first = [10 + 12 * Math.sin(Math.PI / 6) * -1, 20 + 12 * Math.cos(Math.PI / 6), 5]
    close(handleTip(r, 12), first)
    // diameter and depth sit on the hole across the circle (30 + 180 degrees), clear of these grips
    close(holeSizeAnchor(input), [10 - (first[0] - 10), 20 - (first[1] - 20), 5])
    expect(a.fieldId).toBe('startAngle')
    expect(a.kind).toBe('angular')
    // the arc's grip at 30 degrees lies on the ray to the first hole, outside the circle
    const tip = arcPoint(a, 30)
    const rel = [tip[0] - 10, tip[1] - 20, tip[2] - 5]
    const len = Math.hypot(rel[0], rel[1], rel[2])
    expect(len).toBeCloseTo(12 * 1.3, 9)
    close(rel.map(x => x / len), [first[0] - 10, first[1] - 20, 0].map(x => x / 12))
    expect(a.min).toBe(-360)
    expect(a.max).toBe(360)
  })
  it('no pattern handles for a single hole or a value that is not a number', () => {
    expect(holePatternHandleSpecs({ ...face, labels, placement: { kind: 'single' } })).toEqual([])
    expect(holePatternHandleSpecs({ ...face, labels, placement: { kind: 'linear', count: 3, spacing: Number.NaN } })).toEqual([])
    expect(holePatternHandleSpecs({ ...face, labels, placement: { kind: 'circular', count: 3, radius: 0, startAngleDeg: 0 } })).toEqual([])
  })
})
