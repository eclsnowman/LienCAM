import { describe, expect, it } from 'vitest'
import { isClear, placeBox } from '../../../components/model3d/inview/boxPlacement'

const bounds = { w: 1200, h: 800 }

describe('in-view box placement: clear of the other handles, measured', () => {
  it('keeps the preferred spot when nothing is in the way', () => {
    expect(placeBox({ x: 100, y: 100 }, 160, 34, { dx: 1, dy: 0 }, { rects: [], segs: [] }, bounds)).toEqual({ x: 100, y: 100 })
  })

  it('moves a box off another box it would cover (Depth over Diameter, B8)', () => {
    const diameter = { x: 100, y: 100, w: 160, h: 34 }
    const p = placeBox({ x: 120, y: 110 }, 160, 34, { dx: 0.6, dy: 0.8 }, { rects: [diameter], segs: [] }, bounds)
    expect(isClear({ ...p, w: 160, h: 34 }, { rects: [diameter], segs: [] })).toBe(true)
    // it stays near where it wanted to be: within a few steps
    expect(Math.hypot(p.x - 120, p.y - 110)).toBeLessThan(120)
  })

  it('moves a box off a leader line that would run through its label', () => {
    const line = { x1: 50, y1: 117, x2: 400, y2: 117 }
    const p = placeBox({ x: 100, y: 100 }, 160, 34, { dx: 0, dy: -1 }, { rects: [], segs: [line] }, bounds)
    expect(isClear({ ...p, w: 160, h: 34 }, { rects: [], segs: [line] })).toBe(true)
  })

  it('a line beside the box, not through it, does not move it', () => {
    const line = { x1: 50, y1: 200, x2: 400, y2: 200 }
    expect(placeBox({ x: 100, y: 100 }, 160, 34, { dx: 1, dy: 0 }, { rects: [], segs: [line] }, bounds)).toEqual({ x: 100, y: 100 })
  })

  it('stays inside the view', () => {
    const p = placeBox({ x: 1150, y: 790 }, 160, 34, { dx: 1, dy: 1 }, { rects: [], segs: [] }, bounds)
    expect(p.x + 160).toBeLessThanOrEqual(1196)
    expect(p.y + 34).toBeLessThanOrEqual(796)
  })
})
