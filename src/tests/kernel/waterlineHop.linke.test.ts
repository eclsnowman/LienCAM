// @vitest-environment node
//
// F1b (owner 11-18 knob finish quality; TOOLPATH-CORE lever 2, one finish stay-down rule): where the
// shared bridge between two Waterline levels is refused, linkFinishProgram takes the same finish
// transition as Parallel and Scallop (src/kernel/linking/finishHop.ts): the bare cutter rides the
// part to the next level's nearest vertex (or microhops over real stock), fed at cutting feed; the
// level is then cut whole from there. A refused transition keeps the planner's route.
import { describe, expect, it } from 'vitest'
import { linkWaterlinePasses, linkWaterlinePassesBridged, linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import type { WaterlinePass } from '../../kernel/linking/waterlineLinker'
import type { FinishBridgeOutcome } from '../../kernel/linking/linkProgram'

type Move = { x: number; y: number; z: number; t: string; role?: string; f?: number }
const C = { x: 40, y: 40 }, BALL = { kind: 'ball' as const, diameter: 6 }
const TOP = 20, R0 = 10, SLOPE = Math.tan(80 * Math.PI / 180), STEPDOWN = 1
const MOTION = { rapidRate: 8000, feedRate: 800, plungeRate: 300 }
const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 80, maxY: 80, maxZ: 22 }
const HEIGHTS = { clearanceZ: 30, retractZ: 27, feedZ: 26, materialTopZ: 22 }

/** A boss of radius R0 at TOP whose wall falls at 80 degrees: levels 1 mm apart sit 0.18 mm apart. */
const surface = (x: number, y: number) => { const r = Math.hypot(x - C.x, y - C.y); return r <= R0 ? TOP : Math.max(0, TOP - (r - R0) * SLOPE) }
function loops(stepdown = STEPDOWN): WaterlinePass[] {
  return Array.from({ length: 6 }, (_, k) => {
    const z = TOP - 1 - k * stepdown, r = R0 + (TOP - z) / SLOPE, n = 240, xy = new Float64Array(2 * n)
    for (let d = 0; d < n; d++) { const a = 2 * Math.PI * d / n; xy[2 * d] = C.x + r * Math.cos(a); xy[2 * d + 1] = C.y + r * Math.sin(a) }
    return { xy, z, closed: true, level: k, materialInside: true, region: 0 }
  })
}
/** Stock the rough left: the part plus `skin` mm, never above the block. */
function linking(skin: number) {
  const remaining = createStockState(BOX, 0.25)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++) {
    const x = BOX.minX + (i + 0.5) * 0.25, y = BOX.minY + (j + 0.5) * 0.25, r = Math.hypot(x - C.x, y - C.y)
    remaining.topZ[j * remaining.nx + i] = Math.min(BOX.maxZ, r <= R0 + skin ? TOP + skin : Math.max(0, TOP - (r - R0 - skin) * SLOPE))
  }
  // Owner 2026-11-10: keep fixtures current with changed proof requirements. This test's
  // synthetic cutter-location sampler stands above a floor; stock/load remain its subject.
  const finishedPart = { positions: Float32Array.of(-100,-100,0, 200,-100,0, -100,200,0), indices: Uint32Array.of(0,1,2) }
  return { remaining, stockBounds: BOX, finishedPart, motion: MOTION }
}
// A 0.5 degree ramp limit refuses most bridges. The ridge limit is the default (the stepdown).
const policy = (skin = 0.6, stepdown = STEPDOWN) => ({ cutter: BALL, linking: linking(skin), stepdown, cutterRadiusMm: 3, rampAngleDeg: 0.5 })
const sampler = async (xy: Float64Array) => Float64Array.from({ length: xy.length / 2 }, (_, k) => surface(xy[2 * k], xy[2 * k + 1]))
const lifts = (moves: Move[]) => moves.filter((m, k) => k > 0 && m.t === 'rapid' && m.z > moves[k - 1].z + 1e-6).length

describe('a refused Waterline bridge takes the shared finish transition (F1b)', () => {
  it('rides the part (or microhops) fed at cutting feed, never below it, every level still cut whole', async () => {
    const passes = loops()
    const before = linkWaterlinePasses(passes, HEIGHTS, policy()) as Move[]
    const outcomes: FinishBridgeOutcome[] = []
    const after = await linkWaterlinePassesBridged(passes, HEIGHTS, policy(), { surface: sampler, onStep: o => outcomes.push(o) }) as Move[]
    const taken = outcomes.filter(o => !o.bridged && o.hop?.ok)
    expect(taken.length, JSON.stringify(outcomes.map(o => o.bridged || [o.refusal, o.hop]))).toBeGreaterThan(0)
    expect(lifts(after)).toBeLessThanOrEqual(lifts(before) - taken.length)
    // Every transition move: fed at cutting feed, a cutting role, never below the part (S1).
    expect(after.some(m => m.role === 'lead_out')).toBe(true)
    for (let k = 1; k < after.length; k++) {
      const a = after[k - 1], b = after[k]
      // A transition's moves: lead_out off a cut, then lead_in onto the next level (the family's own
      // ramp lead_in follows a rapid and is not one).
      if (b.role !== 'lead_out' && !(b.role === 'lead_in' && a.role === 'lead_out')) continue
      expect(b.t).not.toBe('rapid')
      expect(b.f).toBe(MOTION.feedRate)
      expect(linkRuntime().isCutting(b.role as never)).toBe(true)
      // (Bridge arcs are proved in waterlineBridge.linke; the ride and microhop are straight.)
      if (b.t !== 'arc') for (let s = 0; s <= 20; s++) {
        const x = a.x + (b.x - a.x) * s / 20, y = a.y + (b.y - a.y) * s / 20, z = a.z + (b.z - a.z) * s / 20
        expect(z, `move ${k}`).toBeGreaterThanOrEqual(surface(x, y) - 0.005)
      }
    }
    // Every cut vertex of every level is still cut.
    const key = (m: Move) => `${m.x.toFixed(9)},${m.y.toFixed(9)},${m.z.toFixed(9)}`
    const cut = new Set(after.filter(m => m.role === 'cut').map(key))
    for (const m of before.filter(m => m.role === 'cut')) expect(cut.has(key(m)), key(m)).toBe(true)
  })

  it('a ride is held to the joined level\'s load per mm: steep 0.3 mm steps through the skin are refused by name', async () => {
    // Without the joined level's stretch handed to finishHop.ts these rides were taken (the guard off).
    const outcomes: FinishBridgeOutcome[] = []
    await linkWaterlinePassesBridged(loops(0.3), HEIGHTS, policy(0.6, 0.3), { surface: sampler, onStep: o => outcomes.push(o) })
    const offered = outcomes.filter(o => !o.bridged)
    expect(offered.length).toBeGreaterThan(0)
    for (const o of offered) if (!o.bridged) expect(o.hop).toEqual({ ok: false, refusal: 'bite' })
  })
})
