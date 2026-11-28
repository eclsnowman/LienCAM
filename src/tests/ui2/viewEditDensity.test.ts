import { describe, expect, it } from 'vitest'
import { projectedFeaturePx, visibleViewEdits, type ViewEditCandidate } from '../../ui2/toolpath/viewEditDensity'
const bounds = { x: 0, y: 0, w: 1000, h: 600 }
const item = (id: string, priority: number, px: number, minPx: number, x: number): ViewEditCandidate => ({
  id, priority, px, minPx, rects: [{ x, y: 100, w: 100, h: 25 }],
})
describe('zoom and collision budget for in-view edits', () => {
  it('keeps edit boxes and feature labels out of floating panels and Show (Owner 2026-11-08)', () => {
    const obstacles = [{ x: 0, y: 0, w: 300, h: 400 }, { x: 800, y: 80, w: 200, h: 520 }]
    const edits = [item('under-panel', 1, 100, 14, 10), item('clear', 2, 100, 40, 400), item('under-show', 3, 100, 72, 850)]
    expect([...visibleViewEdits(edits, bounds, obstacles)]).toEqual(['clear'])
    expect([...visibleViewEdits(edits, bounds)]).toEqual(['under-panel', 'clear', 'under-show'])
  })

  it('uses projected physical size, including side views, instead of the minimum grip size', () => {
    expect(projectedFeaturePx(p => ({ x: p.x * 4, y: p.y * 4 }), { x: 0, y: 0, z: 0 }, 2)).toBe(8)
    expect(projectedFeaturePx(p => ({ x: p.z * 10, y: p.y * 10 }), { x: 0, y: 0, z: 0 }, 2)).toBe(20)
  })
  it('reveals successively smaller-priority features as the camera zooms in', () => {
    const edits = [item('key', 1, 10, 14, 10), item('stock', 2, 15, 40, 200), item('gap', 3, 20, 72, 400)]
    expect([...visibleViewEdits(edits, bounds)]).toEqual([])
    expect([...visibleViewEdits(edits.map(i => ({ ...i, px: i.px * 2 })), bounds)]).toEqual(['key'])
    expect([...visibleViewEdits(edits.map(i => ({ ...i, px: i.px * 4 })), bounds)]).toEqual(['key', 'stock', 'gap'])
  })
  it('reserves every floating surface before even the highest-priority edit', () => {
    const edits = [item('key', 0, 100, 14, 10), item('stock', 2, 100, 40, 200), item('gap', 3, 100, 72, 400)]
    const obstacles = [{ x: 10, y: 100, w: 100, h: 25 }, { x: 400, y: 100, w: 100, h: 25 }]
    expect([...visibleViewEdits(edits, bounds, obstacles)]).toEqual(['stock'])
    expect([...visibleViewEdits(edits, bounds, [])]).toEqual(['key', 'stock', 'gap'])
    expect(obstacles).toHaveLength(2)
  })
  it('keeps the same four-pixel clearance from panels as from other edits', () => {
    const edit = item('key', 0, 100, 14, 10)
    expect([...visibleViewEdits([edit], bounds, [{ x: 113, y: 100, w: 100, h: 25 }])]).toEqual([])
    expect([...visibleViewEdits([edit], bounds, [{ x: 114, y: 100, w: 100, h: 25 }])]).toEqual(['key'])
  })
  it('drops the reported Stepdown collision at desktop screen coordinates', () => {
    const stepdown = { ...item('stepdown', 0, 100, 14, 1206), rects: [{ x: 1206, y: 687, w: 186, h: 34 }] }
    expect([...visibleViewEdits([stepdown], { x: 0, y: 136, w: 1920, h: 892 },
      [{ x: 1189, y: 565, w: 343, h: 455 }])]).toEqual([])
  })
  it('drops lower-priority collisions regardless of DOM order and rejects clipped labels', () => {
    expect([...visibleViewEdits([item('gap', 3, 100, 72, 50), item('stock', 2, 100, 40, 40), item('key', 1, 100, 14, 10), item('offscreen', 1, 100, 14, 950)], bounds)]).toEqual(['key'])
  })
})
