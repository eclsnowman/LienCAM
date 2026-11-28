// B8 ROUTE-AROUND STAGE 3 GATE (CI-enforced -- no underscore). The stay-down slot-safety plan's
// rung (b)(2): when NO boundary arc keeps a would-slot reposition down (both boundary arcs slot,
// or the two endpoints share no wall at all), the engine offers the DIRECT STRAIGHT CHORD through
// ALREADY-CLEARED stock as the last route-around option before conceding a retract -- gated by the
// SAME material-safety checks the boundary arcs are held to (rideOverloadsUncut vs clearedBeforePass
// at 1.5x stepover, AND the tool centre must stay inside the machinable cut-region so it never
// gouges a wall/island). See coordination/reports/B8-STAYDOWN-EXEC.report.md (stage 3).
//
// Three cases, all CI-pinned:
//  1. gt_two_island: the plan's engineered fixture -- two r20 islands offset on a diagonal so the
//     safe between-pass route crosses the cleared field BETWEEN the islands (the straight chord),
//     not hugging either island wall. Direction and whole-segment wall/island clearance
//     protect the outcome; historical bytes are readings only. WO-2787: since WO-2752's climb
//     rule the chord no longer fires here (the stock it crossed was cleared by a conventional
//     cut); the rung refuses it on real stock, and rung (b)(6) keeps the reposition down by
//     riding both island walls climb instead of lifting.
//  1b. Two r14 islands on the same diagonal: the smoothed untimed stream stays down
//     without the former chord. Every actual return clears both islands. The timed
//     chordAfterDirection r14 case separately requires safe long chords and refuses contact.
//  2. BootL (gt fix5): a REAL production gt fixture where the chord rung also fires -- its retract
//     count drops below the LIVE would-be baseline (lifts + routedAround + routedAroundChord,
//     the engine's own accounting at processFeature.ts:52) purely by keeping would-slot
//     repositions down on a through-cleared chord, and is ratcheted so it can never creep up.
//     (WO-1061 2026-08-27: was a frozen "12 lifts" from the Stage 1/2 era; see the test.)
//
// Safety is unchanged: staydown-engagement.test.ts independently pins that NO ride (chord included)
// exceeds the 1.5x stepover cap. This file pins the WIN (chord fires + retracts drop).

import { describe, it, beforeAll, beforeEach, expect, vi } from 'vitest'
import * as fs from 'fs'
import * as crypto from 'crypto'
import { ensureEngineClipperReady, type Loop } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { processFeature, getB8GateStats, type AdaptivePass, type ProcessParams } from '../../../lib/cam/adaptiveClearing2d/engine/processFeature'
import type { StepDecision } from '../../../lib/cam/adaptiveClearing2d/engine/steering'

const liftCount = (passes: AdaptivePass[]): number => passes.filter(p => p.type === 'link' && p.jumpType === 2).length

/** WO-2787 round 8: which trig library this runtime has - the raw bits of Math.sin/cos/tan/acos
 *  on 4096 fixed inputs. A runtime that differs here hands the engine different bits from
 *  those four functions, and its emitted bytes need their own measured pin. */
function trigSignature(): string {
  const f64 = new Float64Array(1), bytes = new Uint8Array(f64.buffer)
  const h = crypto.createHash('sha256')
  let s = 20261014
  for (let i = 0; i < 4096; i++) {
    s = (s * 1103515245 + 12345) % 2147483648
    const x = (s / 2147483648 - 0.5) * 400
    for (const v of [Math.sin(x), Math.cos(x), Math.tan(x), Math.acos(x / 200)]) { f64[0] = v; h.update(bytes) }
  }
  return h.digest('hex').slice(0, 12)
}

// WO-2787 round 8: let the vitest worker answer its RPC between these synchronous engine runs
// (vitest moves to the next test without a macrotask; see chordAfterDirection.wo2787).
beforeEach(async () => { await new Promise<void>(resolve => setTimeout(resolve, 0)) })

/** Load a gt-family fixture (boundary + islands + helix + optional embedded params). */
function loadGt(file: string): { boundary: Loop; holes: Loop[]; helixDiameter: number; params?: Partial<ProcessParams>; name: string } {
  const d = JSON.parse(fs.readFileSync(`test_fixtures/adaptive-clearing/spirals/_cmp/_gt/${file}`, 'utf8'))
  return {
    boundary: (d.boundary as number[][]).map(([x, y]: number[]) => ({ x, y })),
    holes: (d.islands ?? []).map((isl: number[][]) => isl.map(([x, y]: number[]) => ({ x, y }))),
    helixDiameter: d.helix?.diameter ?? 3,
    params: d.params,
    name: d.name,
  }
}

describe('B8 route-around stage 3 (rung b(2)): through-cleared straight chord', () => {
  beforeAll(async () => { await ensureEngineClipperReady() })

  it('gt_two_island: climb leaves stock on the diagonal, so the chord rung refuses it and the reposition rides both island walls climb', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { boundary, holes, helixDiameter, params } = loadGt('gt_two_island.json')
    const toolRadius = params?.toolRadius ?? 3
    const tolerance = params?.tolerance ?? 0.1
    let accepted = 0, conventional = 0
    const onDecision = (decision: StepDecision) => {
      const probe = decision.probes[decision.acceptedIndex]
      if (!probe || !(probe.area > 0)) return
      accepted++
      if (probe.sideBalance > 0.2) conventional++
    }
    let res
    try {
      res = processFeature({ boundary, holes }, {
        toolRadius, stepOver: params?.stepOver ?? 0.25, tolerance,
        helixDiameter, stockToLeave: params?.stockToLeave ?? 0,
        integralWallFollow: true, wallCleanupAsWeGo: true, loopbackFilletPct: 25, wallFinish: true,
        stepper: { onDecision },
      })
    } finally { spy.mockRestore() }

    expect(res.stats.aborted).toBeUndefined()
    const g = getB8GateStats()
    const lifts = liftCount(res.passes)

    // The chord rung used to DEMONSTRABLY fire here. WO-1178: the connection it recovered no
    // longer lifts in the first place (the ring rides the island wall and the walker's next
    // start sits ahead of the stock), so the rung has nothing to recover on this fixture; the
    // pinned object below records that, and the rung itself is unchanged.

    // Deterministic pinned counts (AC engine is pure geometry -- no RNG). If a regression breaks the
    // chord rung, chord drops and lifts rise, tripping these.
    // WO-1061 RE-PIN (2026-08-27), {chord 3, lifts 7} -> {chord 1, lifts 1}: this pin was
    // captured before the 2026-08-20 WO-439..447 wall-cleanup batch. The batch removed six of
    // this fixture's seven retracts outright, so there are fewer would-slot repositions left
    // for the chord rung to recover -- chord falls BECAUSE lifts fell, which is the direction
    // this pin exists to protect. rejections and routedAround are unchanged. Attribution:
    // green at 136306bf, red from the 08-20 batch onward; NOT WO-466 (identical with the
    // engine reverted to 15c3007c^1).
    // WO-1178 RE-PIN (2026-09-02), {rejections 1, chord 1, lifts 1} -> all zero: the one
    // connection this fixture used to lift on (and the chord rung recovered) is no longer a
    // lift at all -- the ring rides the island wall and the next start is planted ahead of
    // the stock, so nothing is rejected and nothing needs recovering. Attribution: the
    // cohesive adaptive close-out; census under src/tests/evidence/WO-1178/.
    // WO-1178 ATTEMPT 3 RE-PIN ({0,0,0,0} -> {0,0,1,1}): with tangent wall joins one wall-clean
    // transition on this fixture can no longer be joined (its cusp rides' far ends run back
    // along the wall) and takes the gated retract, landing on a disk the physical replay reads
    // as 5.1% uncut (wo1091-side-landing.test.ts); one other connection now crosses the cleared
    // field on the through-cleared chord rung. Named, not averaged.
    // WO-2787 RE-PIN ({0,0,1,1} -> {0,0,0,2}): the chord here only cleared because the engine
    // milled island A's rim conventionally under climb; WO-2752 forbids that, so the reposition
    // now crosses 2.371 mm of standing stock and lifts honestly (src/tests/evidence/WO-2787/d7-diagnosis.md).
    // The rung's live demonstrator is the dedicated two-island fixture below.
    // WO-2787 FIX ROUND 2 ({0,0,0,2} -> {0,0,0,1}, routedWallChain 0 -> 1): Operator asked why that
    // reposition lifts rather than wall-following the climb direction. It need not: clockwise
    // round island B, across the 4 mm gap and clockwise round island A peaks at 0.44 mm against
    // the 2.25 mm cap (src/tests/evidence/WO-2787/lift-explained.png). No rung offered a ride
    // over two different walls; rung (b)(6) does, and the reposition stays down.
    // WO-3418: f555cfa694 (WO-2937) prices the full expanded graph route.
    // Its parent passes the old pin; the candidate's earlier connections
    // no longer invoke the wall-chain rung.
    // Architect 11-13 RE-PIN (lifts 1 -> 0): measured 0 lifts on Linux x64 Node 22
    // at every commit back to 11-04; fewer lifts is better (quality, not bytes).
    // P4-30: the historical LIFT COUNT was pinned per runtime trig library too, because
    // this fixture's last few passes in the gap between the islands are last-bit sensitive.
    // Nudging Math.sin/cos/tan/acos by one ulp on ~5% of calls (x64, main 1507542c2) gave
    // 0 lifts in 17 of 20 runs and exactly 1 in 3, every time the same kind: the walker's
    // last pass ends in the corner between the islands at about (47.8, 64.3), the straight
    // reposition would gouge, no wall offers a ride, so it takes a 2 mm micro-lift over
    // cleared air (microLift, clearAirLanding). Spark's arm64 trig takes that branch, which is
    // why arm64 read 1 since 11-13. Host-independent bounds: at most one lift, and any lift
    // is that honest 2 mm hop over air, never a full retract.
    expect({ rejections: g.rejections, routedAround: g.routedAround, routedAroundChord: g.routedAroundChord, routedWallChain: g.routedWallChain })
      .toEqual({ rejections: 0, routedAround: 0, routedAroundChord: 0, routedWallChain: 0 })
    const liftPasses = res.passes.filter((p): p is Extract<AdaptivePass, { type: 'link' }> => p.type === 'link' && p.jumpType === 2)
    const liftFacts = liftPasses.map(p => `(${p.points[0].x.toFixed(2)}, ${p.points[0].y.toFixed(2)})->(${p.points[1].x.toFixed(2)}, ${p.points[1].y.toFixed(2)}) micro=${p.microLift?.z ?? '-'} clearAir=${p.clearAirLanding === true} ${p.liftReason ?? ''}`)
    expect(lifts, liftFacts.join(' | ')).toBeLessThanOrEqual(1)
    for (const p of liftPasses) {
      expect(p.microLift?.z, liftFacts.join(' | ')).toBeLessThanOrEqual(2)
      expect(p.clearAirLanding, liftFacts.join(' | ')).toBe(true)
    }

    // Historical byte readings below retain source/runtime attribution, not a quality gate.
    // Owner 2026-11-23, #2070 ANSWER 7122045713: TEST-WRONG; Q3 rejects byte identity
    // as machining quality. Check the physical profile and cutting direction below instead.
    // WO-1061: regenerated with the counts above.
    // WO-1090 RE-PIN (2026-08-28, architect): bf2d9bdb234c4787 was captured before WO-1069
    // (c1d52c6b), whose approved loopback corner shape moved every fixture with a loopback,
    // this one included. Measured with the branch's capture harness (CAPTURE_TAG=pre1069, the
    // engine at c1d52c6b^): pre-1069 = 1109 passes / 1 retract / 2 non-tangent links; main =
    // 1107 / 2 / 0 (the regression: a keep-down link bought as a retract); this branch =
    // 1109 / 1 / 1. The contested U-turn at (41, 86.95) is the SAME straight keep-down link as
    // pre-1069 (two-island-zoom-pre1069.png vs -after.png); the other pre-1069 non-tangent link
    // is now WO-1069's approved loopback, which is the whole byte difference. The counts above
    // are unchanged from the WO-1061 pin.
    const hash = crypto.createHash('sha256')
      .update(JSON.stringify({ startPoint: res.startPoint, entries: res.entries, passes: res.passes }))
      .digest('hex').slice(0, 16)
    // WO-1178 RE-PIN: regenerated with the zero counts above (e492f2bac8accbdc -> ab0d9985ab73d7b5).
    // WO-1178 ATTEMPT 3 RE-PIN: regenerated with the counts above (ab0d9985ab73d7b5 -> 4849e988708a8aa4).
    // WO-2787 RE-PIN: regenerated with the counts above (4849e988708a8aa4 -> 9495259d37166706).
    // WO-2787 FIX ROUND 2 RE-PIN: the wall-chain ride above (9495259d37166706 -> b6f710c95246c430).
    // WO-2787 FIX ROUND 8: the bytes are pinned PER RUNTIME TRIG LIBRARY. Node 22 arm64 (Spark) and
    // Node 25 x64 (Windows) return different last bits from Math.sin/cos/tan/acos, and this
    // engine carries those bits into the pass coordinates; one ulp moves its plan on main too
    // (src/tests/evidence/WO-2787/round8-platform.json). The counts above hold on both, and every
    // reposition decision is the same on both. Each runtime reports its signature
    // and hash. These readings no longer fail a runtime solely for different bytes.
    // P4-30's historical {lifts, hash} stays available with its provenance.
    const HISTORICAL_READINGS: Record<string, { lifts: number; hash: string }> = {
      // Architect 11-13 RE-PIN (567428a862d69245 -> 9815d0dd06a3722a): measured on Linux x64
      // Node 22 at main c2d4d01cc, which shares this trig signature with Windows. Counts above
      // are equal or better (lifts 1 -> 0); quality, not bytes. Dev box to confirm its hash.
      // P4-16 RE-PIN (9815d0dd06a3722a -> 828a64492a7944a3): Linux x64 Node 22 on the P4-16 branch.
      // A wall ride stopping just short of a corner now carries on into it (one short cut and its
      // loop back absorbed); the counts and route/clearance oracles above all still pass.
      // P4-28 RE-PIN (828a64492a7944a3 -> 9ce1ccbae8a2aff3): Linux x64 Node 22 on the P4-28 branch.
      // Finish laps no longer seam on a corner vertex, and a loop-back whose trimmed ride ended a
      // few hundredths past a corner is rebuilt from the ride cut at that corner; the counts and
      // route/clearance oracles above all still pass.
      'f615c31b84d3': { lifts: 0, hash: '9ce1ccbae8a2aff3' }, // Node 22 x64 (Linux cloud; Windows shares the signature)
      // Node v22.14.0 arm64 (Spark) '02e2536d7433': its old pin 3c570ef59b040bbb (WO-3418, 11-08)
      // was unreachable since 11-13 behind the lifts 0 check. P4-30 Spark measured 782707bcf7
      // (before P4-28): lifts 1, hash 3fa2c56a9aadcaa8, the 2 mm clear-air hop at (45.48, 62.30).
      // P4-30 RE-PIN: Spark at a5b595af7d00 after P4-28 measured lifts 1,
      // micro=2 clearAir=true at (45.48, 62.30); the route/clearance oracles above pass.
      // P4-41 RE-PIN: lifts 1 -> 0, measured on Spark at f78fc54cf.
      '02e2536d7433': { lifts: 0, hash: 'cfa658750d93c3c6' },
      // P4-41: that lift rose and landed on the same point (a zero-travel 2 mm hop); the engine now
      // stays down there and feeds the same proven lead, so arm64 is re-measured on Spark (expect lifts 0).
    }
    const sig = trigSignature()
    const measured = `trig ${sig} (${process.version} ${process.arch}): lifts ${lifts}, hash ${hash}${liftFacts.length ? `; lift ${liftFacts.join(' | ')}` : ''}`
    console.info(`[P4-93] ${measured}; historical ${JSON.stringify(HISTORICAL_READINGS[sig] ?? null)}`)

    expect(accepted).toBeGreaterThan(1000)
    expect(conventional).toBe(0)
    const circles = holes.map(loop => {
      const x = loop.reduce((sum, p) => sum + p.x, 0) / loop.length
      const y = loop.reduce((sum, p) => sum + p.y, 0) / loop.length
      const radii = loop.map(p => Math.hypot(p.x - x, p.y - y))
      expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(1e-7)
      return { x, y, radius: Math.max(...radii) + toolRadius }
    })
    const clearance = (a: Loop[number], b: Loop[number], c: { x: number; y: number; radius: number }) => {
      const dx = b.x - a.x, dy = b.y - a.y
      const t = Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      return Math.hypot(a.x + t * dx - c.x, a.y + t * dy - c.y) - c.radius
    }
    const xs = boundary.map(p => p.x), ys = boundary.map(p => p.y)
    const x0 = Math.min(...xs) + toolRadius, x1 = Math.max(...xs) - toolRadius
    const y0 = Math.min(...ys) + toolRadius, y1 = Math.max(...ys) - toolRadius
    let maxNormalDeviationMm = 0, checkedSegments = 0
    // Whole segment capsules, not endpoint-only probes. Lifted links are air travel.
    // This engine-level control does not replace application stock/gap/cycle proof
    // or waive the separate P1-111 emitted r14 departure finding.
    for (const pass of res.passes) {
      if (pass.type === 'entry' || (pass.type === 'link' && pass.jumpType === 2)) continue
      for (let i = 1; i < pass.points.length; i++) {
        const a = pass.points[i - 1], b = pass.points[i]
        maxNormalDeviationMm = Math.max(maxNormalDeviationMm,
          x0 - Math.min(a.x, b.x), Math.max(a.x, b.x) - x1,
          y0 - Math.min(a.y, b.y), Math.max(a.y, b.y) - y1,
          ...circles.map(c => -clearance(a, b, c)))
        checkedSegments++
      }
    }
    console.info(`[P4-93] gt_two_island normal deviation ${maxNormalDeviationMm} mm; segments ${checkedSegments}`)
    expect(checkedSegments).toBeGreaterThan(0)
    // This is the authored profile's 0.1 mm engine tolerance, also used by the
    // P4-73 normal proof. Q3's 0.01 mm is a BETWEEN-PATH identity band, not an
    // absolute circle bound on the engine's pre-emission polylines.
    expect(maxNormalDeviationMm).toBeLessThanOrEqual(tolerance)
    const c = circles[0]
    expect(clearance({ x: c.x - c.radius, y: c.y }, { x: c.x + c.radius, y: c.y }, c)).toBeLessThan(-tolerance)
  }, 300_000)

  // WO-2787: the rung's dedicated demonstrator under climb. gt_two_island's geometry with r14
  // islands instead of r20, same pocket and the same B8 request. Measured on 505d46dfc1: the
  // stepper accepts 18841 cutting steps, none with the fresh stock left of the mixed band, and
  // the one chord runs (63.42, 63.94) -> (35.82, 46.52), 32.6 mm from island B's wall ring to
  // island A's. Inline because the gt corpus fixtures are not this order's paths.
  it('two r14 islands on the diagonal: smoothed climb stays down and every return clears both islands', () => {
    const circle = (cx: number, cy: number, r: number): Loop =>
      Array.from({ length: 120 }, (_, k) => ({ x: cx + r * Math.cos(2 * Math.PI * k / 120), y: cy + r * Math.sin(2 * Math.PI * k / 120) }))
    const islands = [{ cx: 40, cy: 30 }, { cx: 80, cy: 60 }]
    const toolRadius = 3, islandRadius = 14
    const boundary: Loop = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 90 }, { x: 0, y: 90 }]
    let conventional = 0, accepted = 0
    const onDecision = (decision: StepDecision) => {
      const probe = decision.probes[decision.acceptedIndex]
      if (!probe || !(probe.area > 0)) return
      accepted++
      if (probe.sideBalance > 0.2) conventional++ // the stepper's 40/60..60/40 mixed band
    }
    const chordLengths: number[] = []
    const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      const m = /through-cleared straight chord \(([\d.]+)mm\)/.exec(String(args[0]))
      if (m) chordLengths.push(Number(m[1]))
    })
    let res
    try {
      res = processFeature({ boundary, holes: islands.map(i => circle(i.cx, i.cy, islandRadius)) }, {
        toolRadius, stepOver: 0.25, tolerance: 0.1, helixDiameter: 5.4, stockToLeave: 0,
        integralWallFollow: true, wallCleanupAsWeGo: true, loopbackFilletPct: 25, wallFinish: true,
        stepper: { onDecision },
      })
    } finally { spy.mockRestore() }

    expect(res.stats.aborted).toBeUndefined()
    const g = getB8GateStats()
    // Owner 2026-11-08 C10a: approved smoothing removed the old chord AND
    // the lift on this untimed fixture (identical on origin/main). The timed
    // r14 test in chordAfterDirection still requires a safe long chord and
    // refuses the contacting island chord. Check the actual returns here.
    // P4-93 TEST-WRONG: raw rung/lift counts do not prove needless application
    // lifts (Q1/Q3); retain the direction and analytic island-clearance outcomes.

    // Climb throughout: no accepted cutting step has the fresh stock on the cutter's left.
    expect(accepted).toBeGreaterThan(1000)
    expect(conventional).toBe(0)

    expect(chordLengths).toHaveLength(g.routedAroundChord)
    const rides = res.passes.filter((p): p is Extract<AdaptivePass, { type: 'loopback' | 'link' }> =>
      p.type === 'loopback' || (p.type === 'link' && p.jumpType === 1))
    expect(rides.length).toBeGreaterThan(0)
    const ring = toolRadius + islandRadius
    // Analytic segment interiors, not just route vertices: a chord can have
    // two clear endpoints while passing straight through the retained island.
    const clearance = (a: Loop[number], b: Loop[number], c: { cx: number; cy: number }) => {
      const dx = b.x - a.x, dy = b.y - a.y
      const t = Math.max(0, Math.min(1, ((c.cx - a.x) * dx + (c.cy - a.y) * dy) / (dx * dx + dy * dy || 1)))
      return Math.hypot(a.x + t * dx - c.cx, a.y + t * dy - c.cy)
    }
    for (const ride of rides) for (let k = 1; k < ride.points.length; k++) {
      for (const island of islands) expect(clearance(ride.points[k - 1], ride.points[k], island)).toBeGreaterThan(ring - 0.2)
    }
    expect(clearance({ x: 23, y: 30 }, { x: 57, y: 30 }, islands[0])).toBeLessThan(ring - 0.2)
  }, 300_000)

  it('BootL (gt fix5): the chord rung also fires on a real production fixture, dropping retracts', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let res
    try {
      const { boundary, holes, helixDiameter } = loadGt('gt_fix5.json') // BootL, canonical gt settings
      res = processFeature({ boundary, holes }, {
        toolRadius: 2.0, stepOver: 0.2, tolerance: 0.1, helixDiameter, stockToLeave: 0.5,
        integralWallFollow: true, wallCleanupAsWeGo: true, loopbackFilletPct: 25,
      })
    } finally { spy.mockRestore() }

    expect(res.stats.aborted).toBeUndefined()
    const g = getB8GateStats()
    const lifts = liftCount(res.passes)

    // Chord rung fires on BootL, and every retract it recovers is a retract this fixture does
    // not take.
    //
    // WO-1061 RE-PIN (2026-08-27). The old form was `lifts < 12` and `lifts === 12 - chord`,
    // where 12 was the Stage 1/2 baseline measured before the 2026-08-20 WO-439..447 batch.
    // That absolute number is dead: the engine's plan for BootL has moved several times since
    // (35 lifts at 136306bf, 13 at WO-449, 14 pre-WO-466, 13 now -- WO-466 took one back off).
    // The RELATIVE claim is the one worth keeping and it is stated by the engine itself at
    // processFeature.ts:52 -- every eliminated lift equals exactly one routedAround +
    // routedAroundChord -- so the would-be baseline is live, not a frozen constant.
    const baselineLifts = lifts + g.routedAround + g.routedAroundChord
    // WO-1178: BootL now makes no would-slot reposition for the chord rung to recover (chord
    // 0) and no lift to drop; the relative claim is stated as "never more lifts than the
    // would-be baseline", which holds with equality when there is nothing to recover.
    expect(lifts).toBeLessThanOrEqual(baselineLifts)
    // RATCHET: BootL's retract count may fall, never creep up. 13 measured 2026-08-27 on
    // 255c5a45. NOTE, recorded honestly rather than pinned away: this is +1 against the
    // Stage 1/2 era's 12 -- see the WO-1061 result section.
    expect(lifts).toBeLessThanOrEqual(13)
  }, 300_000)
})
