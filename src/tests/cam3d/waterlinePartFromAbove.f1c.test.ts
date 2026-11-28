// @vitest-environment node
//
// #1410 (owner's Scallop card 11-20; Fable): the Waterline half of a Scallop op finishes only walls
// with part under the cutter centre. The outside wall and the wall of an opening right through the
// part are cut-out work, left to Contour; a blind pocket's wall and a boss on the part are kept.
import { describe, expect, it } from 'vitest'
import { passesOverPart } from '../../cam3d/strategies/waterline/partFromAbove'
import type { WaterlinePass } from '../../cam3d/strategies/waterline/loops'
import type { PartMesh } from '../../cam3d/kernel/types'

/** A 60 x 40 plate from above (top faces only): a 10 x 10 opening through it at x 10..20, and a
 *  10 x 10 blind pocket at x 40..50 whose floor (z 2) is part. */
function plate(): PartMesh {
  const quad = (a: number, b: number, c: number, d: number) => [a, b, c, a, c, d]
  // Plate top as rectangles that leave both cut-outs open.
  const rects: Array<[number, number, number, number]> = [[0, 0, 60, 15], [0, 25, 60, 40], [0, 15, 10, 25], [20, 15, 40, 25], [50, 15, 60, 25]]
  const positions: number[] = [], indices: number[] = []
  for (const [x0, y0, x1, y1] of rects) {
    const n = positions.length / 3
    positions.push(x0, y0, 5, x1, y0, 5, x1, y1, 5, x0, y1, 5)
    indices.push(...quad(n, n + 1, n + 2, n + 3))
  }
  const n = positions.length / 3 // the blind pocket's floor
  positions.push(40, 15, 2, 50, 15, 2, 50, 25, 2, 40, 25, 2)
  indices.push(...quad(n, n + 1, n + 2, n + 3))
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices), bounds: { min: [0, 0, 2], max: [60, 40, 5] }, source: 'fixture' }
}
function square(x0: number, y0: number, x1: number, y1: number, materialInside: boolean): WaterlinePass {
  return { xy: new Float64Array([x0, y0, x1, y0, x1, y1, x0, y1]), z: 3, closed: true, level: 0, materialInside, region: 0 }
}

describe('#1410 owner 11-20: Waterline leaves walls with no part under the cutter to Contour', () => {
  it('drops the outside wall and the opening, keeps the blind pocket and a boss on the plate', () => {
    const outside = square(-1.5, -1.5, 61.5, 41.5, true)
    const opening = square(11.5, 16.5, 18.5, 23.5, false)
    const pocket = square(41.5, 16.5, 48.5, 23.5, false)
    const boss = square(25, 30, 31, 36, true)
    expect(passesOverPart([outside, opening, pocket, boss], plate(), 1.5, 3)).toEqual([pocket, boss])
  })

  it('trims a loop at the part edge instead of keeping or dropping it whole (Fable 11-20)', () => {
    // A loop half over the plate's right edge (x = 60): only the stretch over the part is kept,
    // cut at the edge itself.
    const kept = passesOverPart([square(55, 5, 65, 10, true)], plate(), 1.5, 3)
    expect(kept).toHaveLength(1)
    expect(kept[0].closed).toBe(false)
    const xy = Array.from(kept[0].xy)
    const pts = Array.from({ length: xy.length / 2 }, (_, i) => [xy[2 * i], xy[2 * i + 1]])
    expect(pts[0][0]).toBeCloseTo(60, 5); expect(pts[0][1]).toBe(10)
    expect(pts.slice(1, -1)).toEqual([[55, 10], [55, 5]])
    expect(pts[pts.length - 1][0]).toBeCloseTo(60, 5); expect(pts[pts.length - 1][1]).toBe(5)
    // A stretch shorter than the minimum run is dropped.
    expect(passesOverPart([square(59, 5, 70, 5.5, true)], plate(), 1.5, 3)).toEqual([])
  })
})
