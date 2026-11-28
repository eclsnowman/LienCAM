// @vitest-environment jsdom
// In-view handles B14 (audit #8): Resize hole's new diameter as an arrow across the hole. The anchored
// entry beside the hole stays the one typed box, so the arrow draws none. Fails on the base: no
// resizeHoleHandleSpecs, and an armed resize published no handle.
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { handleTip, resizeHoleHandleSpecs } from '../../../components/model3d/inview/handleSpec'
import { ResizeHoleHandle } from '../../../components/model3d/runtime/view/ResizeHoleHandle'
import { getRunningCard } from '../../../components/model3d/runtime/runningCard'

afterEach(cleanup)
const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]))
// a vertical hole through (10, 20), its key measured from z = 0 pointing down
const KEY = 'hole:10:20:0:0:0:-1:3'

describe('B14 resize hole diameter arrow', () => {
  it('from the axis level with the picked wall, across the hole at half scale: the grip sits on a wall', () => {
    const [h, ...rest] = resizeHoleHandleSpecs({ label: 'Resize hole', featureKey: KEY, anchorPoint: { x: 10, y: 20, z: 4 }, diameter: 6 })
    expect(rest).toHaveLength(0)
    expect(h.fieldId).toBe('newDiameter')
    expect(h.box).toBe(false)
    close(h.anchor, [10, 20, 4])
    expect(Math.abs(h.dir[2])).toBeCloseTo(0)
    const tip = handleTip(h, 6)
    expect(Math.hypot(tip[0] - 10, tip[1] - 20)).toBeCloseTo(3)
  })
  it('a picked wall off the axis points the arrow away from it: the entry opens over the picked wall', () => {
    const [h] = resizeHoleHandleSpecs({ label: 'Resize hole', featureKey: KEY, anchorPoint: { x: 10, y: 23, z: 2 }, diameter: 8 })
    close(h.anchor, [10, 20, 2])
    close(h.dir, [0, -1, 0])
    const tip = handleTip(h, 8)
    close(tip, [10, 16, 2])
  })
  it('none for a key that is not a hole\'s, or no diameter', () => {
    expect(resizeHoleHandleSpecs({ label: 'x', featureKey: 'slot:1:2', anchorPoint: { x: 0, y: 0, z: 0 }, diameter: 6 })).toEqual([])
    expect(resizeHoleHandleSpecs({ label: 'x', featureKey: KEY, anchorPoint: { x: 0, y: 0, z: 0 }, diameter: Number.NaN })).toEqual([])
  })
  it('the armed resize publishes it; a drag writes the entry\'s draft; Enter applies that draft', () => {
    const onDraftChange = vi.fn(), onApply = vi.fn(), onCancel = vi.fn()
    const { rerender, unmount } = render(<ResizeHoleHandle label="Resize hole" featureKey={KEY} anchorPoint={{ x: 10, y: 20, z: 4 }}
      currentDiameter={6} draft="" onDraftChange={onDraftChange} onApply={onApply} onCancel={onCancel} />)
    expect(getRunningCard()?.handles?.[0].value).toBe(6)
    act(() => getRunningCard()!.setField('newDiameter', 7.12345))
    expect(onDraftChange).toHaveBeenCalledWith('7.123')
    rerender(<ResizeHoleHandle label="Resize hole" featureKey={KEY} anchorPoint={{ x: 10, y: 20, z: 4 }}
      currentDiameter={6} draft="7.123" onDraftChange={onDraftChange} onApply={onApply} onCancel={onCancel} />)
    expect(getRunningCard()?.handles?.[0].value).toBe(7.123)
    getRunningCard()!.apply()
    expect(onApply).toHaveBeenCalledWith('7.123')
    unmount()
    expect(getRunningCard()).toBeNull()
  })
})
