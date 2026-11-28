// @vitest-environment node
//
// The owner 2026-11-18 (Architect work order 12:43Z to 12:50Z): the step from one finish ring to
// the next is a lead-out of one ring and a tangent lead-in to the next, at cutting feed,
// staying down, "like how pocket does them", in three dimensions on a slope, and without a
// spike in engagement where the rough left stair steps.
// From docs/evidence/scallop-skip-rough-finished/RED-LINES.md (tray Scallop, group D): the
// pocket floor at Z 1 is cut ring by ring, each ring 0.98 mm from the last, and every step
// was a hop: move 31847 lifted 19.3 mm and dropped 19.05 mm for a 1.02 mm step, 33089
// lifted 18.7 mm, and the rest hopped 0.3 mm with a rapid between. All carried "floor hop:
// no stay-down route was proved". 227 such hops on the tray, 50 of them more than 2 mm high
// for less than 3 mm across.
// Spec L1, L3, L6, ST3, ST5, S1, I2, I4; The owner 11-13: a link that cuts is a cut at cut feed.
import { describe, expect, it } from 'vitest'
import { buildLinkedPath, linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import { ZDexelField, removeSweep } from '../../cam3d/stock'
import { maxTraverseIntrusion } from '../../cam3d/stock/traverseClearance'

type P = { x: number; y: number; z: number }
type Move = P & { t: string; role?: string; f?: number }
const CENTRE = { x: 30, y: 30 }, PITCH = 0.98, CUTTER = { kind: 'ball' as const, diameter: 6 }
const MOTION = { rapidRate: 8000, feedRate: 800, plungeRate: 300 }
const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 60, maxY: 60, maxZ: 24 }

/** Closed rings about the centre, outside in, each starting where the last one ended (angle 0). */
function rings(count: number, outer: number, surface: (x: number, y: number) => number, inward = true): Float64Array[] {
  return Array.from({ length: count }, (_, k) => {
    const r = inward ? outer - k * PITCH : outer - (count - 1 - k) * PITCH
    const out = new Float64Array(361 * 3)
    for (let d = 0; d <= 360; d++) {
      const a = (d % 360) * Math.PI / 180, x = CENTRE.x + r * Math.cos(a), y = CENTRE.y + r * Math.sin(a)
      out.set([x, y, surface(x, y)], d * 3)
    }
    return out
  })
}

async function link(passes: Float64Array[], surface: (x: number, y: number) => number, stockTop: (x: number, y: number) => number) {
  const remaining = createStockState(BOX, 0.25)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++)
    remaining.topZ[j * remaining.nx + i] = stockTop(BOX.minX + (i + 0.5) * 0.25, BOX.minY + (j + 0.5) * 0.25)
  const linking = { remaining, motion: MOTION }
  const moves = await buildLinkedPath(passes, { clearanceZ: 30, retractZ: 27, feedZ: 26, materialTopZ: 24 },
    { stepover: PITCH, cutterContactRadiusMm: 3, cutter: CUTTER, linking, zigzag: false } as never,
    async xy => Float64Array.from({ length: xy.length / 2 }, (_, k) => surface(xy[2 * k], xy[2 * k + 1]))) as Move[]
  return { moves, remaining }
}

/** The moves between the last cut of one ring and the first cut of the next. */
function steps(moves: Move[], passes: Float64Array[]): Array<{ from: Move; moves: Move[] }> {
  const radius = (m: P) => Math.hypot(m.x - CENTRE.x, m.y - CENTRE.y)
  const ringOf = (m: Move) => m.role === 'cut' ? passes.findIndex(p => Math.abs(radius({ x: p[0], y: p[1], z: 0 }) - radius(m)) < 1e-6) : -1
  const out: Array<{ from: Move; moves: Move[] }> = []
  let last = -1, lastRing = -1
  for (let i = 0; i < moves.length; i++) {
    const ring = ringOf(moves[i])
    if (ring < 0) continue
    if (lastRing >= 0 && ring !== lastRing) out.push({ from: moves[last], moves: moves.slice(last + 1, i) })
    last = i; lastRing = ring
  }
  return out
}

const cutting = (m: Move) => m.t !== 'rapid' && !!m.role && linkRuntime().isCutting(m.role as never)
const headingChangeDeg = (a: P, b: P, c: P) => {
  const u = { x: b.x - a.x, y: b.y - a.y }, v = { x: c.x - b.x, y: c.y - b.y }, n = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)
  return n < 1e-12 ? 0 : Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / n))) * 180 / Math.PI
}

function expectStayDownSteps(moves: Move[], passes: Float64Array[], surface: (x: number, y: number) => number) {
  const found = steps(moves, passes)
  expect(found.length, 'steps between rings').toBe(passes.length - 1)
  for (const [k, step] of found.entries()) {
    const label = `step ${k + 1}`, to = step.moves.at(-1) ?? step.from
    expect(step.moves.filter(m => m.t === 'rapid').length, `${label}: rapid moves`).toBe(0)
    expect(step.moves.every(cutting), `${label}: every move is a cutting move`).toBe(true)
    for (const m of step.moves) expect(m.f ?? MOTION.feedRate, `${label}: feed`).toBeLessThanOrEqual(MOTION.feedRate)
    // Stays down: never higher than the higher of the two rings it joins (the slope included).
    const peak = Math.max(...step.moves.map(m => m.z)), lowest = Math.min(...step.moves.map(m => m.z))
    const zs = [step.from.z, to.z, ...passes.flatMap(p => [p[2]])]
    expect(peak, `${label}: peak Z`).toBeLessThanOrEqual(Math.max(...zs) + 0.05)
    expect(lowest, `${label}: lowest Z`).toBeGreaterThanOrEqual(Math.min(...zs) - 1e-6)
    // I2: the whole curve is at or above the surface the cutter may ride on.
    for (const m of step.moves) expect(m.z, `${label}: under the surface at (${m.x.toFixed(2)}, ${m.y.toFixed(2)})`).toBeGreaterThanOrEqual(surface(m.x, m.y) - 1e-6)
    // Tangent: no corner along the step, nor where it leaves and joins the rings.
    const at = moves.indexOf(step.moves[0]), chain = moves.slice(at - 2, at + step.moves.length + 2)
    for (let i = 2; i < chain.length; i++) expect(headingChangeDeg(chain[i - 2], chain[i - 1], chain[i]), `${label}: corner at (${chain[i - 1].x.toFixed(2)}, ${chain[i - 1].y.toFixed(2)})`).toBeLessThanOrEqual(12)
  }
  // Every ring is still cut all the way round: each of its points is a cut point.
  const cutKeys = new Set(moves.filter(m => m.role === 'cut' || m.role === 'stepover').map(m => `${m.x.toFixed(6)},${m.y.toFixed(6)},${m.z.toFixed(6)}`))
  for (const [k, p] of passes.entries()) for (let j = 0; j < p.length / 3; j++)
    expect(cutKeys.has(`${p[j * 3].toFixed(6)},${p[j * 3 + 1].toFixed(6)},${p[j * 3 + 2].toFixed(6)}`), `ring ${k} point ${j} is cut`).toBe(true)
}

describe('3D finish: the step from one ring to the next stays down (owner 11-18; L1, ST5, I2)', () => {
  it('on a level floor (tray pocket floor, RED-LINES group D): no hop, no rapid, tangent, at cutting feed', async () => {
    const floor = () => 1
    const passes = rings(6, 20, floor)
    const { moves } = await link(passes, floor, () => 1.3)
    expectStayDownSteps(moves, passes, floor)
    // The whole floor is one stay-down path: one approach, one final lift.
    expect(moves.filter(m => m.t === 'rapid' && m.z > 2).length, 'rapids above the floor').toBeLessThanOrEqual(3)
  })

  it('on a slope, climbing: X, Y and Z change together and the curve follows or clears the surface', async () => {
    const dome = (x: number, y: number) => 1 + 0.5 * (20 - Math.hypot(x - CENTRE.x, y - CENTRE.y))
    const passes = rings(6, 20, dome)
    const { moves } = await link(passes, dome, (x, y) => dome(x, y) + 0.3)
    expectStayDownSteps(moves, passes, dome)
    for (const step of steps(moves, passes)) {
      const to = step.moves.at(-1)!
      expect(to.z - step.from.z, 'each step climbs to the next ring').toBeGreaterThan(0.3)
      for (let i = 1; i < step.moves.length; i++) expect(step.moves[i].z, 'Z does not dip on the way up').toBeGreaterThanOrEqual(step.moves[i - 1].z - 1e-6)
    }
  })

  it('on a slope, descending: goes down within the ramp angle, never straight down', async () => {
    const bowl = (x: number, y: number) => 1 + 0.15 * Math.hypot(x - CENTRE.x, y - CENTRE.y)
    const passes = rings(6, 20, bowl)
    const { moves } = await link(passes, bowl, (x, y) => bowl(x, y) + 0.3)
    expectStayDownSteps(moves, passes, bowl)
    for (const step of steps(moves, passes)) {
      let prev: P = step.from
      for (const m of step.moves) {
        const run = Math.hypot(m.x - prev.x, m.y - prev.y), drop = prev.z - m.z
        if (drop > 1e-6) expect(Math.atan2(drop, run) * 180 / Math.PI, 'descent angle').toBeLessThanOrEqual(10 + 1e-6)
        prev = m
      }
    }
  })
})

describe('3D finish: a ring step takes no bigger bite than the rings it joins (owner 11-18, stock aware)', () => {
  it('through the stair steps a rough left on a slope, the worst step load is at or under the worst ring load', async () => {
    const dome = (x: number, y: number) => 1 + 0.5 * (20 - Math.hypot(x - CENTRE.x, y - CENTRE.y))
    // A 2 mm step-down rough: terraces standing 0.3 mm to 2.3 mm over the surface.
    const terraces = (x: number, y: number) => Math.ceil((dome(x, y) + 0.3) / 2) * 2
    const passes = rings(8, 21, dome)
    const { moves } = await link(passes, dome, terraces)
    // Independent replay: remove every fed move in order; before each, read how deep the
    // standing material reaches into the cutter along it.
    const field = ZDexelField.fromBox(BOX, 0.25, 4_000_000)
    for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) field.top[field.colIndex(i, j)] = terraces(field.centerX(i), field.centerY(j))
    const found = steps(moves, passes), inStep = new Set(found.flatMap(s => s.moves))
    let worstRing = 0, worstStep = { load: 0, index: -1 }
    for (let i = 1; i < moves.length; i++) {
      const a = moves[i - 1], b = moves[i]
      if (b.t === 'rapid') continue
      const sweep = { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }
      const load = Math.max(0, maxTraverseIntrusion(field, sweep, CUTTER).intrusionMm)
      if (inStep.has(b)) { if (load > worstStep.load) worstStep = { load, index: i } }
      else if (b.role === 'cut') worstRing = Math.max(worstRing, load)
      removeSweep(field, sweep, CUTTER)
    }
    expect(found.length, 'steps between rings').toBe(passes.length - 1)
    expect(found.every(s => s.moves.every(m => m.t !== 'rapid')), 'every step stays down').toBe(true)
    expect(worstRing, 'the rings do meet the stair steps').toBeGreaterThan(0.5)
    expect(worstStep.load, `worst step load, at move ${worstStep.index}`).toBeLessThanOrEqual(worstRing + 0.05)
  })
})
