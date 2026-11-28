// Design parts lane D5: the outline of a 3D part seen from above.
// The module this lane adds loads through a caught dynamic import, so before the lane every test
// fails at an assertion, not at load.
import { describe, expect, it } from 'vitest'

type OutlineModule = typeof import('../../lib/geometry/outlineFromAbove')
const OUTLINE = '../../lib/geometry/outlineFromAbove'
const mod = await import(/* @vite-ignore */ OUTLINE).catch(() => ({}) as Partial<OutlineModule>) as OutlineModule
const outlineFromAbove: OutlineModule['outlineFromAbove'] = (...args) => {
  expect(typeof mod.outlineFromAbove, 'outlineFromAbove').toBe('function')
  return mod.outlineFromAbove(...args)
}

type Box = { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }

/** Twelve triangles of a closed box, non-indexed. */
function boxTris(b: Box): number[] {
  const c = [
    [b.x0, b.y0, b.z0], [b.x1, b.y0, b.z0], [b.x1, b.y1, b.z0], [b.x0, b.y1, b.z0],
    [b.x0, b.y0, b.z1], [b.x1, b.y0, b.z1], [b.x1, b.y1, b.z1], [b.x0, b.y1, b.z1],
  ]
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
  return faces.flatMap(f => f.flatMap(i => c[i]))
}

function bounds(points: { x: number; y: number }[]) {
  return {
    minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)),
    minY: Math.min(...points.map(p => p.y)), maxY: Math.max(...points.map(p => p.y)),
  }
}

function inside(points: { x: number; y: number }[], x: number, y: number): boolean {
  let hit = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j]
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

describe('outlineFromAbove (D5: nest 3D parts by their outline from above)', () => {
  it('a block gives one outline just outside its top, and its height', () => {
    const out = outlineFromAbove(new Float32Array(boxTris({ x0: 0, y0: 0, z0: 2, x1: 40, y1: 20, z1: 12 })))
    expect(out.loops.map(l => l.type)).toEqual(['contour'])
    expect(out.heightMm).toBeCloseTo(10, 6)
    expect(out.minZ).toBeCloseTo(2, 6)
    const b = bounds(out.loops[0].points)
    // Never inside the part, never more than three cells outside it.
    const slack = 3 * out.cellMm
    expect(b.minX).toBeLessThanOrEqual(0)
    expect(b.minX).toBeGreaterThan(-slack)
    expect(b.maxX).toBeGreaterThanOrEqual(40)
    expect(b.maxX).toBeLessThan(40 + slack)
    expect(b.minY).toBeLessThanOrEqual(0)
    expect(b.maxY).toBeGreaterThanOrEqual(20)
    expect(out.loops[0].area).toBeGreaterThan(800)
    expect(out.loops[0].area).toBeLessThan((40 + 2 * slack) * (20 + 2 * slack))
  })

  it('an overhang counts: a wide top on a narrow foot nests by the top', () => {
    const tris = [
      ...boxTris({ x0: 15, y0: 15, z0: 0, x1: 25, y1: 25, z1: 30 }), // foot 10 x 10
      ...boxTris({ x0: 0, y0: 0, z0: 30, x1: 40, y1: 40, z1: 35 }), // top 40 x 40
    ]
    const out = outlineFromAbove(new Float32Array(tris))
    expect(out.loops).toHaveLength(1)
    const b = bounds(out.loops[0].points)
    expect(b.minX).toBeLessThanOrEqual(0)
    expect(b.maxX).toBeGreaterThanOrEqual(40)
    expect(b.maxY).toBeGreaterThanOrEqual(40)
    expect(out.heightMm).toBeCloseTo(35, 6)
  })

  it('a hole all the way through stays a hole; a blind pocket does not', () => {
    // A frame 60 x 60 with a 20 x 20 opening, made of four bars.
    const frame = [
      ...boxTris({ x0: 0, y0: 0, z0: 0, x1: 60, y1: 20, z1: 5 }),
      ...boxTris({ x0: 0, y0: 40, z0: 0, x1: 60, y1: 60, z1: 5 }),
      ...boxTris({ x0: 0, y0: 20, z0: 0, x1: 20, y1: 40, z1: 5 }),
      ...boxTris({ x0: 40, y0: 20, z0: 0, x1: 60, y1: 40, z1: 5 }),
    ]
    const through = outlineFromAbove(new Float32Array(frame))
    expect(through.loops.map(l => l.type)).toEqual(['contour', 'hole'])
    const hole = through.loops[1].points
    expect(inside(hole, 30, 30)).toBe(true)
    // The hole never takes in any of the part: it stays inside the 20 x 20 opening.
    const hb = bounds(hole)
    expect(hb.minX).toBeGreaterThanOrEqual(20)
    expect(hb.maxX).toBeLessThanOrEqual(40)

    // The same frame with a floor under the opening: seen from above it is solid.
    const blind = outlineFromAbove(new Float32Array([...frame, ...boxTris({ x0: 20, y0: 20, z0: 0, x1: 40, y1: 40, z1: 1 })]))
    expect(blind.loops.map(l => l.type)).toEqual(['contour'])
  })

  it('a file with two separate bodies stays one part: the hull round both', () => {
    const out = outlineFromAbove(new Float32Array([
      ...boxTris({ x0: 0, y0: 0, z0: 0, x1: 10, y1: 10, z1: 5 }),
      ...boxTris({ x0: 30, y0: 0, z0: 0, x1: 40, y1: 10, z1: 5 }),
    ]))
    expect(out.loops).toHaveLength(1)
    expect(inside(out.loops[0].points, 20, 5)).toBe(true)
  })

  it('reads indexed triangles and leaves out nothing it cannot read', () => {
    const pos = new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 4])
    const out = outlineFromAbove(pos, new Uint32Array([0, 1, 2, 0, 1, 3]))
    expect(out.loops).toHaveLength(1)
    expect(out.heightMm).toBeCloseTo(4, 6)
    expect(inside(out.loops[0].points, 2, 2)).toBe(true)
    expect(outlineFromAbove(new Float32Array(0)).loops).toEqual([])
  })
})
