// P1-17 (DI4): Pencil cuts each skeleton edge once, each run turned by its own wall side.
import { describe, expect, it } from 'vitest'
import { chainOrientedPasses, dropSnapSpikes, orientWallRuns, skeletonEdges } from '../../cam3d/strategies/pencil'

describe('P1-17 pencil edges', () => {
  it('splits a T-shaped skeleton into three edges and walks no step twice', () => {
    // 7 x 5 grid: a bar along row 1 (x 1..5) and a stem down column 3 (rows 2..3).
    const nx = 7, ny = 5, sk = new Uint8Array(nx * ny)
    for (let x = 1; x <= 5; x++) sk[1 * nx + x] = 1
    for (let y = 2; y <= 3; y++) sk[y * nx + 3] = 1
    const edges = skeletonEdges(sk, nx, ny)
    expect(edges).toHaveLength(3)
    const steps = edges.flatMap(e => e.slice(1).map((c, i) => [Math.min(c, e[i]), Math.max(c, e[i])].join(',')))
    expect(new Set(steps).size).toBe(steps.length)
    expect(edges.every(e => e.includes(1 * nx + 3))).toBe(true)
  })

  it('turns each wall side on its own: an L with the wall on its right, then on its left', () => {
    // Along +x the wall is on the right (side > 0); along +y it is on the left (side < 0).
    const pass = new Float64Array([0, 0, 0, 5, 0, 0, 10, 0, 0, 10, 5, 0, 10, 10, 0])
    const side = (ax: number, ay: number, bx: number, by: number) => (by === ay ? 1 : -1) * Math.hypot(bx - ax, by - ay)
    const climb = orientWallRuns(pass, side, true, 1)
    expect(climb.map(r => Array.from(r))).toEqual([[0, 0, 0, 5, 0, 0, 10, 0, 0], [10, 10, 0, 10, 5, 0, 10, 0, 0]])
    const conventional = orientWallRuns(pass, side, false, 1)
    expect(conventional.map(r => Array.from(r))).toEqual([[10, 0, 0, 5, 0, 0, 0, 0, 0], [10, 0, 0, 10, 5, 0, 10, 10, 0]])
    // A run shorter than the minimum is the snap's wobble and goes with its neighbour.
    expect(orientWallRuns(pass, side, true, 20)).toHaveLength(1)
  })

  it('drops a snap that steps back on itself', () => {
    const path = new Float64Array([0, 0, 0, 1, 0, 0, 0.9, 0, 0, 2, 0, 0])
    expect(Array.from(dropSnapSpikes(path, 0.2))).toEqual([0, 0, 0, 0.9, 0, 0, 2, 0, 0])
  })

  it('joins edges through a short junction gap on the surface, never below the finish depth', async () => {
    const a = new Float64Array([0, 0, 1, 1, 0, 1]), b = new Float64Array([1.2, 0, 1, 3, 0, 1])
    const flat = async (xy: Float64Array) => new Float64Array(xy.length / 2).fill(1)
    expect(await chainOrientedPasses([a, b], 0.5, 0.05, flat)).toHaveLength(1)
    expect(await chainOrientedPasses([a, b], 0.1, 0.05, flat)).toHaveLength(2)
    const dip = async (xy: Float64Array) => new Float64Array(xy.length / 2).fill(0)
    expect(await chainOrientedPasses([a, b], 0.5, 0.05, dip, 0.5)).toHaveLength(2)
  })
})
