// Pack v4 M4, first proof inside our own engine's terms: the bitmap load measure against the
// polygon `cutArea` it replaces, on the same cleared set, the same crescents and the engine's
// own range of step lengths. Agreement is graded as a fraction of a full slot, which is the
// unit the steering rule's targets and limits are written in.
import { beforeAll, describe, expect, it } from 'vitest'
import { ensureEngineClipperReady, diskPath, offsetOpenRound, union, totalArea, difference, type Loops, type Pt }
  from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { createToolGeometry } from '../../../lib/cam/adaptiveClearing2d/engine/toolGeometry'
import { StockBitmap } from '../../../lib/cam/adaptiveClearing2d/engine/stockBitmap'

const R = 3, STEPOVER = 0.4
// A serpentine cut with tight turns plus a helix-sized hole: the shapes a pass leaves behind.
const path: Pt[] = []
for (let k = 0; k <= 400; k++) {
  const t = k / 400
  path.push({ x: 10 + 60 * t + 4 * Math.sin(t * 40), y: 20 + 14 * Math.sin(t * 9) + 3 * Math.cos(t * 23) })
}
const hole: Pt = { x: 30, y: 52 }
const bounds = { minX: 0, minY: 0, maxX: 80, maxY: 60 }

/** Deterministic pseudo-random numbers (the test must not depend on Math.random). */
function lcg(seed: number) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296 }
const percentile = (sorted: number[], f: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))]

describe('StockBitmap load against the polygon load it replaces', () => {
  let cleared: Loops, bitmap: StockBitmap
  beforeAll(async () => {
    await ensureEngineClipperReady()
    cleared = union(offsetOpenRound(path, R), diskPath(hole, R + 1.5))
    bitmap = StockBitmap.empty(bounds, 0.05, R + 2)
    bitmap.clearPolyline(path, R)
    bitmap.clearCapsule(hole, hole, R + 1.5)
  })

  it('counts the same material as the polygons under a disk', () => {
    const random = lcg(7)
    const errors: number[] = []
    for (let n = 0; n < 300; n++) {
      const c = { x: 5 + 70 * random(), y: 5 + 50 * random() }
      const exact = totalArea(difference(diskPath(c, R, 0.002), cleared))
      errors.push(Math.abs(bitmap.diskMaterial(c, R) - exact) / (Math.PI * R * R))
    }
    errors.sort((a, b) => a - b)
    // The polygon side is itself chorded (arc tolerance 0.02 mm on the cleared set).
    expect(percentile(errors, 0.95)).toBeLessThan(0.01)
    expect(errors.at(-1)!).toBeLessThan(0.02)
  })

  it('rasterises a polygon cleared set to the same bitmap as sweeping the path', () => {
    const fromPolygons = StockBitmap.empty(bounds, 0.05, R + 2)
    fromPolygons.clearLoops(cleared)
    const random = lcg(11)
    let worst = 0
    for (let n = 0; n < 300; n++) {
      const c = { x: 5 + 70 * random(), y: 5 + 50 * random() }
      worst = Math.max(worst, Math.abs(fromPolygons.diskMaterial(c, R) - bitmap.diskMaterial(c, R)) / (Math.PI * R * R))
    }
    expect(worst).toBeLessThan(0.01)
  })

  it('measures step load closer to the true crescent than the shipping polygon measure, and faster', () => {
    // The reference: the same polygon method with arcs chorded 40 times finer than the engine ships (0.0005 mm).
    // The shipping measure chords its disks and the cleared set at 0.02 mm, so it carries its own error.
    const shipping = createToolGeometry(R, STEPOVER), reference = createToolGeometry(R, STEPOVER, 0.0005)
    const clearedFine = union(offsetOpenRound(path, R, 0.0005), diskPath(hole, R + 1.5, 0.0005))
    const random = lcg(3)
    const probes: { from: Pt; to: Pt }[] = []
    for (let n = 0; n < 4000; n++) {
      // From a point the cutter has been (so its own disk is cleared), any heading, 0.02 to 1.5 mm.
      const from = path[Math.floor(random() * path.length)]
      const angle = random() * 2 * Math.PI, step = 0.02 + random() * random() * 1.48
      probes.push({ from, to: { x: from.x + step * Math.cos(angle), y: from.y + step * Math.sin(angle) } })
    }
    let started = performance.now()
    const polygon = probes.map(p => shipping.cutArea(p.from, p.to, cleared))
    const polygonMs = performance.now() - started
    started = performance.now()
    const pixel = probes.map(p => bitmap.cutArea(p.from, p.to, R))
    const bitmapMs = performance.now() - started
    const truth = probes.map(p => reference.cutArea(p.from, p.to, clearedFine))

    const slot = reference.fullSlotAreaPerDist
    const polygonError: number[] = [], bitmapError: number[] = [], balanceError: number[] = []
    for (let n = 0; n < probes.length; n++) {
      polygonError.push(Math.abs(polygon[n].areaPerDist - truth[n].areaPerDist) / slot)
      bitmapError.push(Math.abs(pixel[n].areaPerDist - truth[n].areaPerDist) / slot)
      // The side split only matters where there is a real cut to split.
      if (truth[n].areaPerDist > 0.2 * reference.optimalCutAreaPerDist) balanceError.push(Math.abs(pixel[n].sideBalance - truth[n].sideBalance))
    }
    for (const list of [polygonError, bitmapError, balanceError]) list.sort((x, y) => x - y)
    const report = { probes: probes.length, polygonUsPerProbe: polygonMs * 1000 / probes.length, bitmapUsPerProbe: bitmapMs * 1000 / probes.length,
      speedup: polygonMs / bitmapMs, polygonErrorP95: percentile(polygonError, 0.95), bitmapErrorP50: percentile(bitmapError, 0.5),
      bitmapErrorP95: percentile(bitmapError, 0.95), balanceErrorP95: percentile(balanceError, 0.95), cutsCompared: balanceError.length }
    console.log('BITMAP-VS-POLYGON', JSON.stringify(report))
    // The steering rule accepts a heading within 5% of its target; the measure must sit well inside that,
    // and must not be a worse measure than the one it replaces.
    expect(report.bitmapErrorP95).toBeLessThan(0.02)
    expect(report.bitmapErrorP95).toBeLessThan(report.polygonErrorP95)
    expect(report.balanceErrorP95).toBeLessThan(0.1)
    expect(report.speedup).toBeGreaterThan(5)
  })

  it('a derived snapshot does not change its parent, and the parent does not change it', () => {
    const parent = StockBitmap.empty(bounds, 0.05, R + 2)
    parent.clearCapsule({ x: 20, y: 20 }, { x: 30, y: 20 }, R)
    const c = { x: 40, y: 20 }
    const before = parent.diskMaterial(c, R)
    const child = parent.derive()
    child.clearCapsule({ x: 30, y: 20 }, { x: 45, y: 20 }, R)
    expect(parent.diskMaterial(c, R)).toBe(before)
    expect(child.diskMaterial(c, R)).toBeLessThan(0.01)
    parent.clearCapsule({ x: 20, y: 40 }, { x: 30, y: 40 }, R)
    expect(child.diskMaterial({ x: 25, y: 40 }, R)).toBeCloseTo(Math.PI * R * R, 1)
  })
})
