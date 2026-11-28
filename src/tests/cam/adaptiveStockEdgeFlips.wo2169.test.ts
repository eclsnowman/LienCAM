// WO-2169: the clear-all-stock rough WO-2145 gave a part in its own box stock runs
// along the stock edge without the sub-5-degree wobble,
// and keeps WO-2145's cut-time gain.
//
// Through the production toolpath entry: the benchmark's own chain runner plans each
// rough with computeOperationToolpath in a real scene (src/tests/benchmark/chainRunner.ts),
// and the numbers are the benchmark's own collector (pathMetrics). Pre-WO-2145 values
// (baseline.full.json, around-part route) and main 5847cf8f6 values are quoted per row.
import { describe, expect, it } from 'vitest'

import { planChain, type PlannedStep } from '../benchmark/chainRunner'
import { pathMetrics } from '../benchmark/metrics'
import { CHAINS } from '../benchmark/registry'

/** Plan only the first (rough) step of a benchmark chain. */
async function planRough(chainId: string): Promise<PlannedStep> {
  const chain = CHAINS.find((candidate) => candidate.id === chainId)
  if (!chain) throw new Error(`no benchmark chain ${chainId}`)
  const planned = await planChain({ ...chain, steps: chain.steps.slice(0, 1) })
  const rough = planned.steps[0]
  // WO-3471 deliberately prices stock-proven returns; the old 4/6/11
  // retract ceilings predate that safety repair. Keep the independent wobble
  // and cycle-time budgets below, plus WO-2693's final clearance guarantee.
  expect(rough.moves.at(-1)?.type).toBe('rapid')
  expect(rough.moves.at(-1)?.z).toBeCloseTo(Math.max(...rough.moves.map(m => m.z)), 9)
  return rough
}

/**
 * WO-3050 (d8932f37b2cbb96e7e89e8b89a6c5e783d165e71) enables tangent
 * arcs. Read the programmed arc's entry/exit tangents and signed sweep, as
 * WO-3036's benchmark does; endpoint chords invent corners at tangent joins.
 * The architect approved this measure in the attempt-3 assignment.
 * Calibrate limits separately against historical paths and stock-edge captures.
 */
function smallFlips(step: Pick<PlannedStep, 'moves'>): number {
  let count = 0
  let prevSign = 0
  let prev: PlannedStep['moves'][number] | undefined
  let exit: { x: number; y: number } | undefined
  const record = (angle: number) => {
    if (Math.abs(angle) <= 1e-12) return
    const sign = Math.sign(angle)
    if (prevSign !== 0 && sign !== prevSign && Math.abs(angle) < (5 * Math.PI) / 180) count++
    prevSign = sign
  }
  for (const move of step.moves) {
    const lateral = move.type !== 'rapid' && move.role === 'cut' && prev !== undefined && Math.abs(move.z - prev.z) < 1e-6
    if (!lateral || !prev) {
      exit = undefined
      prevSign = 0
      prev = move
      continue
    }
    const arc = (move.type === 'arc_cw' || move.type === 'arc_ccw') &&
      typeof move.cx === 'number' && typeof move.cy === 'number'
    let entry = { x: move.x - prev.x, y: move.y - prev.y }
    let nextExit = entry
    let sweep = 0
    if (arc) {
      const side = move.type === 'arc_cw' ? -1 : 1
      const from = { x: prev.x - move.cx!, y: prev.y - move.cy! }
      const to = { x: move.x - move.cx!, y: move.y - move.cy! }
      entry = { x: -side * from.y, y: side * from.x }
      nextExit = { x: -side * to.y, y: side * to.x }
      const raw = side * (Math.atan2(to.y, to.x) - Math.atan2(from.y, from.x))
      sweep = side * ((raw + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI)
    }
    if (Math.hypot(entry.x, entry.y) > 1e-9 && Math.hypot(nextExit.x, nextExit.y) > 1e-9) {
      if (exit) record(Math.atan2(exit.x * entry.y - exit.y * entry.x, exit.x * entry.x + exit.y * entry.y))
      if (arc) record(sweep)
      exit = nextExit
    }
    prev = move
  }
  return count
}

describe('WO-3405 stock-edge noise oracle controls', () => {
  const point = (x: number, y: number, extra: Partial<PlannedStep['moves'][number]> = {}): PlannedStep['moves'][number] =>
    ({ type: 'feed', role: 'cut', x, y, z: 0, ...extra })
  it('still counts small alternating line turns', () => {
    expect(smallFlips({ moves: [point(0, 0), point(1, 0), point(2, 0.01), point(3, 0), point(4, 0.01)] })).toBe(2)
  })
  it('reads tangent arc-line joins without replacing the arc by its chord', () => {
    // A 90 degree CCW arc leaves upward into a line: no right-hand turn.
    expect(smallFlips({ moves: [point(0, 0), point(1, 0),
      point(2, 1, { type: 'arc_ccw', cx: 1, cy: 1 }), point(2, 2)] })).toBe(0)
  })
  it('counts a real small opposite turn after an arc', () => {
    expect(smallFlips({ moves: [point(0, 0), point(1, 0),
      point(2, 1, { type: 'arc_ccw', cx: 1, cy: 1 }), point(2.01, 2)] })).toBe(1)
  })
  it('resets the sign at a rapid or level break', () => {
    expect(smallFlips({ moves: [point(0, 0), point(1, 0), point(2, 0.01),
      point(3, 0, { type: 'rapid' }), point(4, 0), point(5, -0.01)] })).toBe(0)
  })
})

describe('WO-2169 full-clear rough rides the stock edge straight', () => {
  // P1-A3D (11-21): the edge chords are fixed lines in the FIT=half fit (adaptiveRough.ts smoothForPublish).
  it('stepped-boss: the stock-edge wobble is gone (main 22.4% flips, 53 under 5 deg), cut time gain kept', async () => {
    const rough = await planRough('stepped-boss-rough-finish')
    const m = pathMetrics(rough.moves)
    console.log(`[WO-2169] stepped-boss flipRatePct ${m.flipRatePct.toFixed(2)} flips ${m.flips} small ${smallFlips(rough)} ` +
      `retracts ${m.retracts} cutTimeMs ${rough.cutTimeMs}`)
    expect(m.flipRatePct).toBeLessThanOrEqual(8) // pre-WO-2145 6.6%
    expect(smallFlips(rough)).toBeLessThanOrEqual(15) // main: 53 of its 61 flips
    expect(rough.cutTimeMs).toBeLessThan(79209 * 0.8) // pre-WO-2145 79209 ms; WO-2145 56565 ms
  }, 300_000)

  it('boss-taper-step: the stock-edge wobble is gone (main 29.5% flips, 267 under 5 deg), cut time gain kept', async () => {
    const rough = await planRough('boss-taper-step-rough-finish')
    const m = pathMetrics(rough.moves)
    console.log(`[WO-2169] boss-taper flipRatePct ${m.flipRatePct.toFixed(2)} flips ${m.flips} small ${smallFlips(rough)} ` +
      `retracts ${m.retracts} cutTimeMs ${rough.cutTimeMs}`)
    expect(m.flipRatePct).toBeLessThanOrEqual(10) // pre-WO-2145 2.4%
    // WO-3067 approved whole-stick smoothing ON (card 1793165592795, 10-28).
    // WO-3405 attempt 3: true tangent count 66 + 10%, rounded up; matched
    // parent/child stock-edge views and 6 mm close-ups show no repeated wobble.
    // Evidence: src/tests/evidence/WO-3405/edge-17b55ef3ef.png and edge-21035f9c1c.png.
    expect(smallFlips(rough)).toBeLessThanOrEqual(73)
    expect(rough.cutTimeMs).toBeLessThan(391739 * 0.7) // pre-WO-2145 391739 ms; WO-2145 230658 ms
  }, 300_000)

  it('feature-block mesh and STEP twins: stock-edge wobble stays bounded and cut time gain is kept', async () => {
    for (const [chainId, before] of [['feature-block-mesh-rough-finish', 375375], ['feature-block-step-rough-finish', 376142]] as const) {
      const rough = await planRough(chainId)
      const m = pathMetrics(rough.moves)
      console.log(`[WO-2169] ${chainId} flipRatePct ${m.flipRatePct.toFixed(2)} flips ${m.flips} small ${smallFlips(rough)} ` +
        `retracts ${m.retracts} cutTimeMs ${rough.cutTimeMs}`)
      expect(smallFlips(rough), chainId).toBeLessThanOrEqual(75) // main: 150 (mesh)
      expect(rough.cutTimeMs, chainId).toBeLessThan(before) // WO-2145: 365205 / 362309 ms
    }
  }, 300_000)
})
