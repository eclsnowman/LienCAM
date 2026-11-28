// @vitest-environment node
//
// P1-64 (after #1752): a ride joined the next Pencil pass at full depth, where the shared linker's
// entry ramp used to come down along the pass and take the corner rest first (tray 25: steps at
// 25 mm2 and over 370 -> 680). A pass whose first cuts are heavy is now led into: straight up at its
// start, along its first stretch at that height, and back down it at 5 degrees onto the start.
import { describe, expect, it } from 'vitest'
import { chainOrientedPasses, cornerLead, type CornerRide } from '../../cam3d/strategies/pencil'

const flat = async (xy: Float64Array) => new Float64Array(xy.length / 2)
// A pass along x at z (samples every 0.5 mm), its Z falling 0.1 mm per mm so the lead must follow it.
const pass = (x0: number, len: number, z0 = 0, fall = 0.1) =>
  Float64Array.from({ length: (Math.round(len / 0.5) + 1) * 3 }, (_, i) => { const k = Math.floor(i / 3), x = x0 + k * 0.5; return [x, 0, z0 - fall * k * 0.5][i % 3] })
const pts = (xyz: Float64Array) => Array.from({ length: xyz.length / 3 }, (_, k) => [xyz[3 * k], xyz[3 * k + 1], xyz[3 * k + 2]])
const ride = (over: Partial<CornerRide> = {}): CornerRide => ({ reachMm: 24, proofMm: 0.0125, clearMm: 0, ...over })

describe('Pencil corner ride: lead into the joined corner', () => {
  it('rises at the start, runs along the pass at the rise and comes down it at 5 degrees, never below it', () => {
    const p = pass(0, 60), rise = 3, reach = rise / Math.tan(5 * Math.PI / 180)
    const lead = pts(cornerLead(p, rise))
    // Straight up at the start.
    expect(lead[0]).toEqual([0, 0, 0 + rise])
    const far = Math.max(...lead.map(q => q[0]))
    expect(far).toBeGreaterThanOrEqual(reach - 1e-9)
    expect(far).toBeLessThan(reach + 0.5 + 1e-9)
    // Every lead point sits at or above the pass sample under it, and no more than the rise above it.
    for (const [x, , z] of lead) {
      const under = -0.1 * x
      expect(z).toBeGreaterThanOrEqual(under - 1e-9)
      expect(z).toBeLessThanOrEqual(under + rise + 1e-9)
    }
    // Coming back: height above the pass falls with the distance left to the start, at the lead angle.
    const back = lead.slice(lead.findIndex(q => q[0] === far) + 1)
    for (const [x, , z] of back) expect(z - -0.1 * x).toBeCloseTo(rise * x / far, 9)
    // It ends one sample short of the start (the pass's own first sample follows).
    expect(back.at(-1)![0]).toBeCloseTo(0.5, 9)
  })

  it('leads along a pass shorter than the lead, and not at all with no rise or no stretch', () => {
    const short = pts(cornerLead(pass(0, 10), 3))
    expect(Math.max(...short.map(q => q[0]))).toBe(10)
    expect(cornerLead(pass(0, 60), 0)).toHaveLength(0)
    expect(cornerLead(Float64Array.of(0, 0, 0), 3)).toHaveLength(0)
  })

  it('a ride onto a heavy pass carries the lead before the pass, and the stock reader is told it in order', async () => {
    const a = pass(-10, 10, 1, 0), b = pass(3, 30, 1, 0)
    const cuts: Float64Array[] = []
    const plain = await chainOrientedPasses([a, b], 0.25, 0.5, flat, -Infinity, ride())
    const led = await chainOrientedPasses([a, b], 0.25, 0.5, flat, -Infinity,
      ride({ leadRiseMm: to => (to === 1 ? 2 : 0), cut: (xyz, i) => { if (i === -1) cuts.push(xyz) } }))
    expect(plain).toHaveLength(1)
    expect(led).toHaveLength(1)
    const lead = cornerLead(b, 2)
    expect(led[0].length - plain[0].length).toBe(3 + lead.length)
    // The ride's cut ends with the lead, so the pass after it reads the stock the lead left.
    expect(Array.from(cuts[0].subarray(-lead.length))).toEqual(Array.from(lead))
    // After the lead, the pass from its start.
    const at = pts(led[0]), start = at.findIndex((q, k) => k > 0 && q[2] > 1.5)
    expect(at[start - 1]).toEqual([3, 0, 1])
    expect(at[start]).toEqual([3, 0, 3])
  })
})
