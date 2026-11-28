// @vitest-environment node
//
// Architect 11-18 (coordinator relay 19:05Z, "Next, yes: do the shallow raster half of Steep and
// Shallow, with the same shared bridge"): between two OPEN finishing passes (raster rows), where
// the planner would lift, the step is first the shared stay-down cutting transition: a tangent
// lead-out of the row just cut and lead-in to the start of the next, at cutting feed, held to the
// next row's own bite and load per mm. The next row is then cut whole from its start; a refusal
// keeps the planner's route and is reported by name. Spec L1, L3, L6, ST3, ST5, S1.
import { describe, expect, it } from 'vitest'
import { linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import { buildLinkedPath, type ConnectorSampler, type LinkPolicy, type PathBuildHeights, type RingStepOutcome } from '../../kernel/linking/finishLinker3d'
import type { IrMove } from '../../kernel/linking/ir'

const BALL = { kind: 'ball' as const, diameter: 6 }
const BOX = { minX: 0, minY: 0, minZ: -5, maxX: 60, maxY: 40, maxZ: 0.6 }
const MOTION = { rapidRate: 8000, feedRate: 800, plungeRate: 300 }
const HEIGHTS: PathBuildHeights = { clearanceZ: 15, retractZ: 5, feedZ: 3, materialTopZ: 0.6 }
const STEPOVER = 1.2, ROWS = 6
const floor: ConnectorSampler = xy => Promise.resolve(new Float64Array(xy.length / 2))

/** Rows along X on a flat floor at Z 0, each 0.5 mm sampled (the linker zigzags them). */
function rows(): Float64Array[] {
  return Array.from({ length: ROWS }, (_, r) => {
    const y = 15 + r * STEPOVER, xs = Array.from({ length: 81 }, (_, k) => 15 + k * 0.5)
    return Float64Array.from(xs.flatMap(x => [x, y, 0]))
  })
}
/** Stock the rough left: 0.6 mm over the floor across the rows' span; cleared to the floor past the row ends. */
function policy(onRingStep?: (o: RingStepOutcome) => void): LinkPolicy {
  const remaining = createStockState(BOX, 0.1)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++) {
    const x = BOX.minX + (i + 0.5) * 0.1
    remaining.topZ[j * remaining.nx + i] = x >= 15 && x <= 55 ? 0.6 : 0
  }
  return { stepover: STEPOVER, cutterContactRadiusMm: 3, cutter: BALL, rampAngleDeg: 10,
    linking: { remaining, stockBounds: BOX, motion: MOTION } as never, ...(onRingStep ? { onRingStep } : {}) } as LinkPolicy
}
/** The bridge's moves: they carry their own feed (an entry ramp's lead_in moves take the operation's). */
const isBridge = (m: IrMove) => (m.role === 'lead_out' || m.role === 'lead_in') && m.f !== undefined

describe('raster rows stay down on the shared bridge (Architect 11-18)', () => {
  it('bridges row to row at cutting feed, cuts every row whole, never below the floor', async () => {
    expect(linkRuntime()).toBeDefined()
    const outcomes: RingStepOutcome[] = []
    const passes = rows()
    const moves = await buildLinkedPath(passes, HEIGHTS, policy(o => outcomes.push(o)), floor)
    const bridged = outcomes.filter(o => o.bridged)
    expect(bridged.length, JSON.stringify(outcomes)).toBeGreaterThan(0)
    // Bridge moves: fed lead_out then lead_in, at no more than the cutting feed, true arcs among them.
    const bridge = moves.filter(isBridge)
    expect(bridge.length).toBeGreaterThan(0)
    expect(bridge.every(m => m.t !== 'rapid' && (m.f ?? 0) > 0 && m.f! <= MOTION.feedRate)).toBe(true)
    expect(bridge.some(m => m.t === 'arc')).toBe(true)
    // Never below the floor the rows cut.
    expect(Math.min(...moves.map(m => m.z))).toBeGreaterThanOrEqual(-1e-6)
    // Every row sample is still reached at cutting (a row's first sample is where its lead-in ends).
    const cuts = new Set(moves.filter(m => m.role === 'cut' || m.role === 'lead_in').map(m => `${m.x.toFixed(4)},${m.y.toFixed(4)}`))
    for (const p of passes) for (let k = 0; k < p.length / 3; k++) expect(cuts.has(`${p[k * 3].toFixed(4)},${p[k * 3 + 1].toFixed(4)}`)).toBe(true)
    // Each bridged step leaves no rapid between the rows it joins.
    const rises = moves.filter((m, k) => k > 0 && m.t === 'rapid' && m.z > moves[k - 1].z + 1e-6).length
    expect(rises).toBeLessThanOrEqual(1 + (ROWS - 1 - bridged.length))
  })

  it('without the machine facts nothing is bridged (geometry-only callers keep their route)', async () => {
    const outcomes: RingStepOutcome[] = []
    const p = policy(o => outcomes.push(o))
    p.linking = { ...p.linking!, motion: undefined } as never
    const moves = await buildLinkedPath(rows(), HEIGHTS, p, floor)
    expect(outcomes.filter(o => o.bridged)).toEqual([])
    expect(moves.some(isBridge)).toBe(false)
  })
})
