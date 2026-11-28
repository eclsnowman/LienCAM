// @vitest-environment node
//
// Pencil tray lifts (after #1701): on tray 25/40 Pencil's edge-by-edge corner passes (#1580) were
// each linked by the shared linker, and 410 of 427 links lifted (most to clear a step a few mm away).
// A pass that ends within reach of the next one now rides the finished surface to it at cutting feed:
// the cutter-location drop, straight up before a step and straight down after one (never across its
// chord), every segment proved at its midpoint, and held to the load the passes it joins take.
import { describe, expect, it } from 'vitest'
import { chainOrientedPasses, rideFinishedSurface, type CornerRide } from '../../cam3d/strategies/pencil'

// A cutter-location surface with a 3 mm step at x = 5 (the ball's centre jumps where it meets the wall).
const STEP_X = 5, STEP_Z = 3
const stepZ = (x: number) => (x < STEP_X ? 0 : STEP_Z)
const step = async (xy: Float64Array) => Float64Array.from({ length: xy.length / 2 }, (_, k) => stepZ(xy[2 * k]))
const flat = async (xy: Float64Array) => new Float64Array(xy.length / 2)
const ride = (over: Partial<CornerRide> = {}): CornerRide => ({ reachMm: 24, proofMm: 0.0125, clearMm: 0, ...over })
const line = (x0: number, y0: number, x1: number, y1: number, z: number) => Float64Array.of(x0, y0, z, (x0 + x1) / 2, (y0 + y1) / 2, z, x1, y1, z)

describe('Pencil corner ride: passes a few mm apart join on the finished surface', () => {
  it('climbs a step straight up before it and never goes below the surface', async () => {
    const out = await rideFinishedSurface(0, 0, 0, 10, 0, STEP_Z, 0.05, step, -Infinity, ride())
    expect(out).toBeDefined()
    const pts = [[0, 0, 0], ...Array.from({ length: out!.length / 3 }, (_, k) => [out![3 * k], out![3 * k + 1], out![3 * k + 2]]), [10, 0, STEP_Z]]
    for (let k = 1; k < pts.length; k++) {
      const [ax, , az] = pts[k - 1], [bx, , bz] = pts[k]
      // Every segment: at its ends and in between, at or above the surface.
      for (const t of [0, 0.25, 0.5, 0.75, 1]) expect(az + (bz - az) * t).toBeGreaterThanOrEqual(stepZ(ax + (bx - ax) * t) - 1e-9)
    }
    // The climb is one vertical move, before the step.
    const climbs = pts.slice(1).filter((b, k) => b[2] > pts[k][2] + 1e-9)
    expect(climbs).toHaveLength(1)
    expect(climbs[0][0]).toBeLessThan(STEP_X)
  })

  it('goes down a step straight down after it', async () => {
    const out = await rideFinishedSurface(10, 0, STEP_Z, 0, 0, 0, 0.05, step, -Infinity, ride())
    expect(out).toBeDefined()
    const pts = [[10, 0, STEP_Z], ...Array.from({ length: out!.length / 3 }, (_, k) => [out![3 * k], out![3 * k + 1], out![3 * k + 2]]), [0, 0, 0]]
    for (let k = 1; k < pts.length; k++) {
      const [ax, , az] = pts[k - 1], [bx, , bz] = pts[k]
      for (const t of [0, 0.25, 0.5, 0.75, 1]) expect(az + (bz - az) * t).toBeGreaterThanOrEqual(stepZ(ax + (bx - ax) * t) - 1e-9)
    }
  })

  it('sits its own samples the finish fit share above the surface, so the fit cannot chord into it', async () => {
    const out = await rideFinishedSurface(0, 0, 0, 10, 0, 0, 0.05, flat, -Infinity, ride({ clearMm: 0.025 }))
    expect(out).toBeDefined()
    for (let k = 2; k < out!.length; k += 3) expect(out![k]).toBeCloseTo(0.025, 9)
  })

  it('is not taken over a miss, below the finish depth, or over its load hold', async () => {
    const miss = async (xy: Float64Array) => Float64Array.from({ length: xy.length / 2 }, (_, k) => (xy[2 * k] > 4 && xy[2 * k] < 6 ? NaN : 0))
    expect(await rideFinishedSurface(0, 0, 0, 10, 0, 0, 0.05, miss, -Infinity, ride())).toBeUndefined()
    expect(await rideFinishedSurface(0, 0, 0, 10, 0, STEP_Z, 0.05, step, 1, ride())).toBeUndefined()
    expect(await rideFinishedSurface(0, 0, 0, 10, 0, 0, 0.05, flat, -Infinity, ride({ bite: () => false }))).toBeUndefined()
  })

  it('joins passes within reach, tries the next nearest when a ride is refused, and lifts beyond reach', async () => {
    const a = line(0, 0, 10, 0, 0), near = line(13, 0, 20, 0, 0), next = line(10, 4, 0, 4, 0), far = line(60, 0, 70, 0, 0)
    // No ride: three passes 3 mm, 4 mm and 50 mm away each start a new chain.
    expect(await chainOrientedPasses([a, near, next, far], 0.25, 0.05, flat)).toHaveLength(4)
    // Rides: all within reach join; the far one is left to the linker.
    expect(await chainOrientedPasses([a, near, next, far], 0.25, 0.05, flat, -Infinity, ride())).toHaveLength(2)
    // The ride onto the nearest (index 1) is refused: the next nearest (index 2) is joined instead.
    const tried: number[][] = []
    const chained = await chainOrientedPasses([a, near, next], 0.25, 0.05, flat, -Infinity,
      ride({ bite: (_xyz, from, to) => { tried.push([from, to]); return to !== 1 } }))
    expect(tried[0]).toEqual([0, 1])
    expect(tried[1]).toEqual([0, 2])
    expect(chained[0].subarray(-3)).toEqual(Float64Array.of(0, 4, 0))
  })

  it('tells the stock reader each pass and ride in cutting order', async () => {
    const cuts: number[] = []
    await chainOrientedPasses([line(0, 0, 10, 0, 0), line(13, 0, 20, 0, 0)], 0.25, 0.05, flat, -Infinity, ride({ cut: (_xyz, pass) => cuts.push(pass) }))
    expect(cuts).toEqual([0, -1, 1])
  })
})
