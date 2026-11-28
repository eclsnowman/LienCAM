// Pack v4 M4 step 2: the engine itself, old load measure against new, on the same pocket.
// Not a comparison of moves: the two are graded on what they did (coverage, gouge, load held,
// cut length) and on how long planning took.
import { beforeAll, describe, expect, it } from 'vitest'
import { ensureEngineClipperReady, offsetClosed, intersection, difference, totalArea, type Loop, type Loops, type Pt }
  from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { processFeature, bitmapLoadStats, type ProcessParams } from '../../../lib/cam/adaptiveClearing2d/engine/processFeature'
import { createToolGeometry } from '../../../lib/cam/adaptiveClearing2d/engine/toolGeometry'
import { StockBitmap } from '../../../lib/cam/adaptiveClearing2d/engine/stockBitmap'

function circle(cx: number, cy: number, r: number, n = 120): Loop {
  return Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos(2 * Math.PI * i / n), y: cy + r * Math.sin(2 * Math.PI * i / n) }))
}
const boundary: Loop = [{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 90, y: 55 }, { x: 0, y: 55 }]
const island = circle(55, 27, 9).reverse()
const base: ProcessParams = { toolRadius: 3, stepOver: 0.4, tolerance: 0.05, helixDiameter: 5, stockToLeave: 0 }
const percentile = (sorted: number[], f: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))]

/** Independent load replay of the cut passes on a bitmap twice as fine as the engine's. */
function replayLoad(passes: { type: string; points?: Pt[]; jumpType?: number }[], fullSlot: number) {
  const stock = StockBitmap.empty({ minX: 0, minY: 0, maxX: 90, maxY: 55 }, 0.025, 8)
  const loads: number[] = []
  let cutLength = 0
  for (const pass of passes) {
    if (!Array.isArray(pass.points)) continue
    const lifted = pass.type === 'link' && pass.jumpType === 2
    for (let i = 1; i < pass.points.length; i++) {
      const a = pass.points[i - 1], b = pass.points[i], d = Math.hypot(b.x - a.x, b.y - a.y)
      if (!(d > 0)) continue
      if (pass.type === 'cut') {
        // Whole-move load, weighted by length: the same quantity for a short step and a long chord.
        const load = stock.cutArea(a, b, base.toolRadius).areaPerDist / fullSlot
        for (let k = 0; k < Math.max(1, Math.round(d / 0.1)); k++) loads.push(load)
        cutLength += d
      }
      if (!lifted) stock.clearCapsule(a, b, base.toolRadius)
    }
  }
  loads.sort((x, y) => x - y)
  return { cutLength, p50: percentile(loads, 0.5), p95: percentile(loads, 0.95), p99: percentile(loads, 0.99), max: loads.at(-1) ?? 0 }
}

/** Links by the engine's own tag: jumpType 1 = keep-down, 2 = lift. A lift's length is travel in air. */
function linkSplit(passes: { type: string; points?: Pt[]; jumpType?: number; liftReason?: string }[]) {
  let keepDown = 0, lifts = 0, keepDownLengthMm = 0, liftLengthMm = 0
  const liftReasons: string[] = []
  for (const pass of passes) {
    if (pass.type !== 'link' || !Array.isArray(pass.points)) continue
    let length = 0
    for (let i = 1; i < pass.points.length; i++) length += Math.hypot(pass.points[i].x - pass.points[i - 1].x, pass.points[i].y - pass.points[i - 1].y)
    if (pass.jumpType === 2) { lifts++; liftLengthMm += length; liftReasons.push(`${pass.liftReason ?? '?'} from (${pass.points[0].x.toFixed(3)}, ${pass.points[0].y.toFixed(3)}) to (${pass.points[1].x.toFixed(3)}, ${pass.points[1].y.toFixed(3)})`) }
    else { keepDown++; keepDownLengthMm += length }
  }
  return { keepDown, lifts, keepDownLengthMm, liftLengthMm, liftReasons }
}

// Two rooms joined by a neck narrower than the cutter (each room gets its own entry), with eight tight corners.
const dumbbell: Loop = [{ x: 0, y: 0 }, { x: 35, y: 0 }, { x: 35, y: 25 }, { x: 55, y: 25 }, { x: 55, y: 0 }, { x: 90, y: 0 }, { x: 90, y: 55 },
  { x: 55, y: 55 }, { x: 55, y: 29 }, { x: 35, y: 29 }, { x: 35, y: 55 }, { x: 0, y: 55 }]

function run(loadMethod: 'polygon' | 'bitmap', feature: { boundary: Loop; holes?: Loop[] } = { boundary, holes: [island] }) {
  const started = performance.now()
  const res = processFeature(feature, { ...base, loadMethod })
  const ms = performance.now() - started
  const finishStock = base.tolerance / 2
  const target: Loops = offsetClosed([feature.boundary, ...(feature.holes ?? [])], -finishStock)
  const targetArea = totalArea(target)
  const tool = createToolGeometry(base.toolRadius, base.stepOver)
  const load = replayLoad(res.passes as never, tool.fullSlotAreaPerDist)
  tool.release()
  return { loadMethod, ms, passes: res.passes.length, cuts: res.passes.filter(p => p.type === 'cut').length, entries: res.entries.length,
    coverage: totalArea(intersection(res.cleared, target)) / targetArea, gouge: totalArea(difference(res.cleared, target)) / targetArea,
    residualMaxInscribedR: res.stats.residualMaxInscribedR, aborted: res.stats.aborted, ...load, ...linkSplit(res.passes as never),
    passTypes: Object.fromEntries([...new Set(res.passes.map(p => p.type))].map(t => [t, res.passes.filter(p => p.type === t).length])) }
}

describe('adaptive engine: polygon load against bitmap load on one pocket with an island', () => {
  beforeAll(async () => { await ensureEngineClipperReady() })

  it('the bitmap method clears the pocket as well and holds load as well', () => {
    const polygon = run('polygon')
    const bitmap = run('bitmap')
    console.log('ENGINE-AB', JSON.stringify({ polygon, bitmap, bitmapStats: bitmapLoadStats() }))
    expect(bitmap.aborted).toBeUndefined()
    expect(bitmap.coverage).toBeGreaterThanOrEqual(polygon.coverage - 0.002)
    expect(bitmap.gouge).toBeLessThanOrEqual(polygon.gouge + 0.002)
    expect(bitmap.p95).toBeLessThanOrEqual(polygon.p95 * 1.02 + 0.005)
    expect(bitmap.max).toBeLessThanOrEqual(polygon.max * 1.02 + 0.005)
    // Gate (Owner 11-17): lifts and air travel must not rise. More keep-down links are fine.
    expect(bitmap.lifts).toBeLessThanOrEqual(polygon.lifts)
    expect(bitmap.liftLengthMm).toBeLessThanOrEqual(polygon.liftLengthMm + 1e-6)
    // Planning time is printed, not asserted: a wall-clock comparison inside a unit test fails whenever the
    // box is busy. Speed is graded on the tray, by the bench.
  }, 600_000)

  // The fixture that caught a manufactured lift: before the engage-advance rule, the bitmap method lifted
  // once here (a 0.31 mm corner hop) where the polygon method lifts zero times.
  it('two rooms with tight corners: the bitmap method lifts no more than the polygon method and travels no further in air', () => {
    const polygon = run('polygon', { boundary: dumbbell })
    const bitmap = run('bitmap', { boundary: dumbbell })
    console.log('ENGINE-AB-LIFTS', JSON.stringify({ polygon, bitmap }))
    expect(bitmap.aborted).toBeUndefined()
    expect(bitmap.coverage).toBeGreaterThanOrEqual(polygon.coverage - 0.002)
    expect(bitmap.gouge).toBeLessThanOrEqual(polygon.gouge + 0.002)
    expect(bitmap.p95).toBeLessThanOrEqual(polygon.p95 * 1.02 + 0.005)
    expect(bitmap.lifts).toBeLessThanOrEqual(polygon.lifts)
    expect(bitmap.liftLengthMm).toBeLessThanOrEqual(polygon.liftLengthMm + 1e-6)
  }, 600_000)
})
