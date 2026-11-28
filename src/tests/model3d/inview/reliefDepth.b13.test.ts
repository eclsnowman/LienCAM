// In-view handles B13 (audit #7): a relief's depth as an arrow on the picked face. Fails on the base:
// there was no relief handle (reliefDepthHandleSpecs did not exist).
import { describe, expect, it } from 'vitest'
import { handleTip, reliefDepthHandleSpecs } from '../../../components/model3d/inview/handleSpec'

const face = { centre: { x: 10, y: 20, z: 5 }, xDir: { x: 1, y: 0, z: 0 }, yDir: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 2 } }
const base = { label: 'Depth', face, offsetXMm: 0, offsetYMm: 0, baseMm: 0, depthMm: 3, cut: false }
const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]))

describe('B13 relief depth arrow', () => {
  it('Raise: from the middle of the picture, out of the part, as long as the depth', () => {
    const [h, ...rest] = reliefDepthHandleSpecs(base)
    expect(rest).toHaveLength(0)
    expect(h.fieldId).toBe('depthMm')
    expect(h.quantity).toBe('length')
    close(h.anchor, [10, 20, 5])
    close(h.dir, [0, 0, 1])
    close(handleTip(h, h.value), [10, 20, 8])
  })
  it('Engrave sinks into the part; the base lifts the start the same way', () => {
    const [h] = reliefDepthHandleSpecs({ ...base, cut: true, baseMm: 1 })
    close(h.dir, [0, 0, -1])
    close(h.anchor, [10, 20, 4])
    close(handleTip(h, 3), [10, 20, 1])
  })
  it('follows the picture when it is moved on the face', () => {
    const [h] = reliefDepthHandleSpecs({ ...base, offsetXMm: 4, offsetYMm: -2 })
    close(h.anchor, [14, 18, 5])
  })
  it('a drag stays within the card field\'s range; none for a depth that is not a number', () => {
    const [h] = reliefDepthHandleSpecs(base)
    expect([h.min, h.max]).toEqual([0.05, 50])
    expect(reliefDepthHandleSpecs({ ...base, depthMm: Number.NaN })).toEqual([])
  })
})
