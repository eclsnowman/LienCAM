// Board #16 (11-19, Fable's #1402 follow-up 1): the Pencil dither starts in the snap, not in the walk.
// Fixture: the real Plate-NEMA17 corner at (1.25, -8.20) (ball 6 mm, tolerance 0.05, grid -35..35, BvhKernel),
// cut down to the 9 scaffold points around it and the 584 grid cells the snap reads for them. Along this
// bore foot the cutter-location floor is flat: neighbouring scaffold points tie on it and used to land in
// reverse order, so the trace ran (1.25, -8.2) -> (1.30, -8.2) -> back -> again.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { snapToCutterLocationMinimum } from '../../cam3d/strategies/pencil'

type Fixture = {
  W: number; H: number; minX: number; minY: number; dx: number; dy: number; searchRadius: number
  path: number[]; cells: [number, number, number, number | null][]
}
const f = JSON.parse(readFileSync(new URL('./pencilSnapRetrace.16.fixture.json', import.meta.url), 'utf8')) as Fixture

function snapped(): Float64Array {
  const n = f.W * f.H, band = new Uint8Array(n), skeleton = new Uint8Array(n), rawZ = new Float64Array(n).fill(NaN)
  for (const [i, b, s, z] of f.cells) { band[i] = b; skeleton[i] = s; if (z !== null) rawZ[i] = z }
  return snapToCutterLocationMinimum(new Float64Array(f.path), band, skeleton, rawZ, f.W, f.H, f.minX, f.minY, f.dx, f.dy, f.searchRadius)
}
const same = (t: Float64Array, a: number, b: number) => Math.hypot(t[a * 3] - t[b * 3], t[a * 3 + 1] - t[b * 3 + 1]) <= 1e-9

describe('#16 Pencil snap never steps back onto the cell it just left', () => {
  it('a flat-floor tie on the plate bore foot gives no P -> Q -> P', () => {
    const t = snapped(), n = t.length / 3
    const returns: string[] = []
    for (let k = 2; k < n; k++) if (same(t, k, k - 2)) returns.push(`${t[k * 3].toFixed(3)},${t[k * 3 + 1].toFixed(3)}`)
    expect(returns).toEqual([])
    // The trace still reaches the corner it was snapping to.
    const reached = Array.from({ length: n }, (_, k) => `${t[k * 3].toFixed(2)},${t[k * 3 + 1].toFixed(2)}`)
    expect(reached).toContain('1.25,-8.20')
    expect(reached).toContain('1.30,-8.20')
  })
  it('keeps a real return where the walk itself goes back (a branch of a branching ridge)', () => {
    // The walk visits a one-cell branch at (2, 1) and comes back to (2, 0), as componentWalk emits a branching
    // ridge. The scaffold cells are the lowest cutter-location heights, so each snaps onto itself.
    const nx = 7, ny = 5, walk = [[1, 1], [2, 1], [3, 1], [3, 2], [3, 1], [4, 1], [5, 1]]
    const band = new Uint8Array(nx * ny).fill(1), skeleton = new Uint8Array(nx * ny), rawZ = new Float64Array(nx * ny).fill(1)
    for (const [x, y] of walk) { skeleton[y * nx + x] = 1; rawZ[y * nx + x] = 0 }
    const path = new Float64Array(walk.flatMap(([x, y]) => [x, y, 0]))
    const t = snapToCutterLocationMinimum(path, band, skeleton, rawZ, nx, ny, 0, 0, 1, 1, 1)
    const reached = Array.from({ length: t.length / 3 }, (_, k) => `${t[k * 3]},${t[k * 3 + 1]}`)
    expect(reached).toEqual(['1,1', '2,1', '3,1', '3,2', '3,1', '4,1', '5,1'])
  })
})
