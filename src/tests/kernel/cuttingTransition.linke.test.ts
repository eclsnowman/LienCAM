// @vitest-environment node
//
// The shared stay-down cutting transition (owner 11-18; Architect interface 13:36Z): its three
// proofs and its named refusals, called directly the way every caller (3D finish rings,
// Waterline, Pocket, the adaptive final linker) calls it. Spec L1, L3, I2, I4; The owner 11-13: a link
// that cuts is a cut at cut feed.
import { describe, expect, it } from 'vitest'
import { linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import { covers, cuttingTransition, cuttingTransitionSync, engagementWalk, readLocalStock, resample, sequentialEngagement, type CuttingTransitionInputSync } from '../../kernel/linking/cuttingTransition'
import type { IrMove } from '../../kernel/linking/ir'

const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 40, maxY: 40, maxZ: 10 }
const BALL = { kind: 'ball' as const, diameter: 6 }

function stockOf(top: (x: number, y: number) => number) {
  const remaining = createStockState(BOX, 0.1)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++)
    remaining.topZ[j * remaining.nx + i] = top(BOX.minX + (i + 0.5) * 0.1, BOX.minY + (j + 0.5) * 0.1)
  return linkRuntime().stock({ remaining }, BALL)!
}

/** Two parallel straight cuts 1 mm apart, along +Y: leave the first, join the second 5 mm on. */
const base = (top: (x: number, y: number) => number, over: Partial<CuttingTransitionInputSync> = {}): CuttingTransitionInputSync => ({
  from: { x: 20, y: 10, z: 2, heading: { x: 0, y: 1 } },
  to: { x: 19, y: 15, z: 2, heading: { x: 0, y: 1 } },
  cutter: BALL, stock: stockOf(top), cutFeed: 800, rampAngleDeg: 10, engagementLimitMm: 1, ...over,
})

/** XY + Z points along the moves, arcs walked finely. */
function walk(from: { x: number; y: number; z: number }, moves: readonly IrMove[]) {
  const out = [from]
  let at = from
  for (const m of moves) {
    if (m.t === 'arc') {
      const cx = at.x + m.i!, cy = at.y + m.j!, r = Math.hypot(m.i!, m.j!), sign = m.cw ? -1 : 1
      const a0 = Math.atan2(at.y - cy, at.x - cx)
      let sweep = (Math.atan2(m.y - cy, m.x - cx) - a0) * sign
      while (sweep <= 0) sweep += 2 * Math.PI
      for (let k = 1; k <= 8; k++) out.push({ x: cx + r * Math.cos(a0 + sign * sweep * k / 8), y: cy + r * Math.sin(a0 + sign * sweep * k / 8), z: at.z + (m.z - at.z) * k / 8 })
    } else out.push({ x: m.x, y: m.y, z: m.z })
    at = m
  }
  return out
}

describe('cuttingTransition: the shared stay-down bridge between two cuts', () => {
  it('on a level floor: fed arcs at cutting feed, a lead-out then a lead-in, ending exactly on the next cut', () => {
    const input = base(() => 2.3)
    const result = cuttingTransitionSync(input)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.moves.length).toBeGreaterThan(1)
    expect(result.moves.every(m => m.t !== 'rapid' && (m.role === 'lead_out' || m.role === 'lead_in') && m.f === 800), 'no rapid; every piece fed at cut feed').toBe(true)
    expect(result.moves.some(m => m.t === 'arc'), 'true arcs, not only chords').toBe(true)
    const roles = result.moves.map(m => m.role)
    expect(roles[0]).toBe('lead_out'); expect(roles.at(-1)).toBe('lead_in')
    expect(roles.lastIndexOf('lead_out') + 1, 'one lead-out, then one lead-in').toBe(roles.indexOf('lead_in'))
    expect(result.moves.at(-1)).toMatchObject({ x: 19, y: 15, z: 2 })
    for (const p of walk(input.from, result.moves)) expect(p.z, 'flat floor at the lower end').toBeGreaterThanOrEqual(2 - 1e-9)
    expect(result.worstEngagementMm).toBeLessThanOrEqual(input.engagementLimitMm)
  })

  it('climbs in 3D: Z changes along the arcs and every point stays at or above the surface (I2)', async () => {
    const surface = (_x: number, y: number) => 2 + 0.3 * (y - 10)
    const input = { ...base((x, y) => surface(x, y) + 0.3), to: { x: 19, y: 15, z: surface(19, 15), heading: { x: 0, y: 1 } } }
    const result = await cuttingTransition({ ...input, surface: async xy => Float64Array.from({ length: xy.length / 2 }, (_, k) => surface(xy[2 * k], xy[2 * k + 1])) })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const points = walk(input.from, result.moves)
    for (const p of points) expect(p.z, `under the surface at (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`).toBeGreaterThanOrEqual(surface(p.x, p.y) - 1e-6)
    expect(new Set(result.moves.filter(m => m.t === 'arc').map(m => m.z.toFixed(4))).size, 'Z changes along the arcs').toBeGreaterThan(3)
  })

  it('the sync and async forms are one body: the same answer for the same surface', async () => {
    const surface = (x: number, y: number) => 2 + 0.1 * Math.sin(x) * Math.cos(y)
    const input = { ...base(() => 3), from: { x: 20, y: 10, z: surface(20, 10), heading: { x: 0, y: 1 } }, to: { x: 19, y: 15, z: surface(19, 15), heading: { x: 0, y: 1 } } }
    const sync = cuttingTransitionSync({ ...input, surface: xy => Float64Array.from({ length: xy.length / 2 }, (_, k) => surface(xy[2 * k], xy[2 * k + 1])) })
    const async_ = await cuttingTransition({ ...input, surface: async xy => Float64Array.from({ length: xy.length / 2 }, (_, k) => surface(xy[2 * k], xy[2 * k + 1])) })
    expect(async_).toEqual(sync)
  })

  it('descends no steeper than the ramp angle', () => {
    const input = { ...base(() => 5), from: { x: 20, y: 10, z: 3, heading: { x: 0, y: 1 } } }
    const result = cuttingTransitionSync(input)
    if (result.ok) {
      let prev = walk(input.from, result.moves)[0]
      for (const p of walk(input.from, result.moves).slice(1)) {
        const run = Math.hypot(p.x - prev.x, p.y - prev.y), drop = prev.z - p.z
        if (drop > 1e-9) expect(Math.atan2(drop, run) * 180 / Math.PI).toBeLessThanOrEqual(10 + 1e-3)
        prev = p
      }
    } else expect(result.refusal).toBe('ramp')
    // A 1 mm drop over a 5 mm bridge needs more than 10 degrees in the middle: refused by name.
    expect(cuttingTransitionSync({ ...input, rampAngleDeg: 3 })).toMatchObject({ ok: false, refusal: 'ramp' })
  })

  it('never accepts a bite over the limit: it lifts along the curve, else refuses by name', () => {
    // A 1.5 mm ridge of uncut stock stands across the way, past where the cutter now is.
    const wall = (_x: number, y: number) => y > 12.6 && y < 13 ? 3.5 : 2
    const free = cuttingTransitionSync(base(wall, { engagementLimitMm: 10 }))
    expect(free.ok).toBe(true)
    if (!free.ok) return
    expect(Math.max(...free.moves.map(m => m.z)), 'no lift needed under a loose limit').toBe(2)
    // Held under that bite, it may only pass by riding higher through the ridge (a steep ramp
    // limit leaves room to rise and come back down within 5 mm).
    const held = cuttingTransitionSync(base(wall, { engagementLimitMm: 0.9 * free.worstEngagementMm, rampAngleDeg: 60 }))
    expect(held.ok).toBe(true)
    if (!held.ok) return
    expect(held.worstEngagementMm).toBeLessThanOrEqual(0.9 * free.worstEngagementMm)
    expect(Math.max(...held.moves.map(m => m.z)), 'lifted along the curve to keep the bite').toBeGreaterThan(2)
    expect(held.moves.at(-1)).toMatchObject({ x: 19, y: 15, z: 2 })
    // No curve keeps a bite this small: refused by name, never accepted.
    expect(cuttingTransitionSync(base(wall, { engagementLimitMm: 0.001 }))).toMatchObject({ ok: false, refusal: 'engagement' })
  })

  it('refuses by name: no heading, a cutter the stock proof cannot sweep, too long a bridge', () => {
    expect(cuttingTransitionSync(base(() => 2, { from: { x: 20, y: 10, z: 2, heading: { x: 0, y: 0 } } }))).toMatchObject({ ok: false, refusal: 'no-heading' })
    expect(cuttingTransitionSync(base(() => 2, { cutter: { kind: 'vbit', diameter: 6, angleFromAxisDeg: 45 } }))).toMatchObject({ ok: false, refusal: 'unsupported-cutter' })
    expect(cuttingTransitionSync(base(() => 2, { maxLengthMm: 2 }))).toMatchObject({ ok: false, refusal: 'too-long' })
  })

  it('reads the bite the way the cut takes it and never changes the shared stock', () => {
    const stock = stockOf(() => 2.5)
    const before = linkRuntime().snapshot(stock).topZ.slice()
    const path = Array.from({ length: 51 }, (_, k) => ({ x: 20, y: 10 + k * 0.1, z: 2 }))
    const bite = sequentialEngagement(stock, BALL, path)!
    // Each 0.1 mm step meets only the chip its earlier steps left: more than nothing, less than
    // the whole 0.5 mm layer a cutter dropped into it would meet.
    expect(bite.worstMm).toBeGreaterThan(0.01)
    expect(bite.worstMm).toBeLessThan(0.5)
    expect(linkRuntime().snapshot(stock).topZ).toEqual(before)
  })

  it('reads a corridor along a curved path that bites exactly as the full read, and holds no other path', () => {
    // A ridge field standing to the ball's equator, so every column the cutter can reach matters.
    const stock = stockOf((x, y) => 4 + 0.6 * Math.sin(x * 1.7) * Math.cos(y * 1.3))
    const ring = Array.from({ length: 121 }, (_, k) => ({ x: 20 + 8 * Math.cos(k * Math.PI / 80), y: 20 + 8 * Math.sin(k * Math.PI / 80), z: 2 }))
    const path = resample(ring)
    const full = readLocalStock(stock, BALL, ring)!, corridor = readLocalStock(stock, BALL, ring, true)!
    expect(covers(corridor, path, BALL)).toBe(true)
    expect(sequentialEngagement(stock, BALL, path, 3, corridor)).toEqual(sequentialEngagement(stock, BALL, path, 3, full))
    // Every column a cutter on the ring can reach (its radius plus a cell) is read as the full read reads it.
    expect([corridor.bounds.minX, corridor.bounds.minY, corridor.nx, corridor.ny]).toEqual([full.bounds.minX, full.bounds.minY, full.nx, full.ny])
    let reachable = 0
    for (let j = 0; j < full.ny; j++) for (let i = 0; i < full.nx; i++) {
      const x = full.bounds.minX + (i + 0.5) * 0.1, y = full.bounds.minY + (j + 0.5) * 0.1
      if (Math.min(...path.map(p => Math.hypot(p.x - x, p.y - y))) > BALL.diameter / 2 + 0.1) continue
      reachable++
      expect(corridor.topZ[j * full.nx + i]).toBe(full.topZ[j * full.nx + i])
    }
    expect(reachable).toBeGreaterThan(1000)
    // A path off the ring it was read along is not covered, though it lies inside its box.
    expect(covers(corridor, [{ x: 20, y: 20 }, { x: 20.5, y: 20 }], BALL)).toBe(false)
    expect(covers(full, [{ x: 20, y: 20 }, { x: 20.5, y: 20 }], BALL)).toBe(true)
  })

  it('walks one path once for every stretch of it: each bites as its own read on the same copy', () => {
    const stock = stockOf((x, y) => 2.4 + 0.3 * Math.sin(x * 0.9 + y * 0.4))
    const ring = Array.from({ length: 61 }, (_, k) => ({ x: 20 + 9 * Math.cos(k * Math.PI / 40), y: 20 + 9 * Math.sin(k * Math.PI / 40), z: 2 }))
    const longest = resample(ring), local = readLocalStock(stock, BALL, longest, true)!, walk = engagementWalk(stock, BALL, longest, 5, local)!
    for (const n of [9, 20, 33, 61]) {
      // A stretch of the ring's vertices, resampled alone: the walk's prefix, then its own end.
      const even = resample(ring.slice(0, n)), e = even.length - 1
      const same = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x === b.x && a.y === b.y && a.z === b.z
      const tail = same(longest[e], even[e]) ? undefined : even[e], prefix = tail ? e - 1 : e
      expect(same(longest[prefix], even[prefix])).toBe(true)
      expect(walk(prefix, tail)).toEqual(sequentialEngagement(stock, BALL, even, 5, local))
    }
    expect(() => walk(10)).toThrow(/cannot go back/)
  })

  it('copies the stock on its own column lattice: any two copies hold the same tops where they overlap', () => {
    const stock = stockOf((x, y) => 2.4 + 0.3 * Math.sin(x * 0.9 + y * 0.4))
    const snapshot = linkRuntime().snapshot(stock)
    const a = readLocalStock(stock, BALL, [{ x: 10.03, y: 12.71, z: 2 }, { x: 19.4, y: 15.2, z: 2 }])!
    const b = readLocalStock(stock, BALL, [{ x: 14.96, y: 9.12, z: 2 }, { x: 25.55, y: 21.08, z: 2 }], true)!
    let shared = 0
    for (const copy of [a, b]) for (let j = 0; j < copy.ny; j++) for (let i = 0; i < copy.nx; i++) {
      const x = copy.bounds.minX + (i + 0.5) * copy.resolutionMm, y = copy.bounds.minY + (j + 0.5) * copy.resolutionMm
      const si = Math.round((x - snapshot.bounds.minX) / snapshot.resolutionMm - 0.5), sj = Math.round((y - snapshot.bounds.minY) / snapshot.resolutionMm - 0.5)
      // A copy column is a stock column, centred on it, holding its top (a corridor leaves the rest unread).
      expect(Math.abs(x - (snapshot.bounds.minX + (si + 0.5) * snapshot.resolutionMm))).toBeLessThan(1e-9)
      const top = copy.topZ[j * copy.nx + i]
      if (top > copy.bottomZ) expect(top).toBe(snapshot.topZ[sj * snapshot.nx + si])
    }
    for (let j = 0; j < a.ny; j++) for (let i = 0; i < a.nx; i++) {
      const x = a.bounds.minX + (i + 0.5) * 0.1, y = a.bounds.minY + (j + 0.5) * 0.1
      const bi = Math.round((x - b.bounds.minX) / 0.1 - 0.5), bj = Math.round((y - b.bounds.minY) / 0.1 - 0.5)
      if (bi < 0 || bj < 0 || bi >= b.nx || bj >= b.ny || !(b.topZ[bj * b.nx + bi] > b.bottomZ)) continue
      shared++
      expect(a.topZ[j * a.nx + i]).toBe(b.topZ[bj * b.nx + bi])
    }
    expect(shared).toBeGreaterThan(1000)
  })
  it('refuses a near-straight biarc that runs the long way round, before cutting it into pieces', () => {
    // Nearly parallel headings with the far end off to the side: the biarc is a huge-radius arc
    // swept almost a full turn (about 199 m). Splitting it first built ~660,000 pieces and spread
    // them into one push, which overflowed the call stack (knob Steep and Shallow, lane #1363).
    const from = { x: 20, y: 20, z: 2, heading: { x: -0.9952379116453981, y: 0.09747563400002462 } }
    const to = { x: 20 + 1.9186878478874458, y: 20 + 0.8951038923419663, z: 2, heading: { x: -0.9952322918015443, y: 0.09753299623945659 } }
    const result = cuttingTransitionSync(base(() => 0, { from, to }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.refusal).toBe('too-long')
  })
  it('reads load as the oracle does: removed area per mm over 1 mm, a slot through flat stock is width times depth', () => {
    // A 6 mm flat end mill 1 mm deep through untouched stock: 6 mm2 per mm. A 6 mm ball 1 mm deep: its
    // circular segment, 2 * integral sqrt(R^2 - (R - 1 + h)...) = R^2 acos((R-1)/R) - (R-1) sqrt(2R - 1).
    const flat = { kind: 'flat' as const, diameter: 6 }
    const remaining = createStockState(BOX, 0.1)
    remaining.topZ.fill(3)
    const stock = linkRuntime().stock({ remaining }, flat)!
    const path = resample([{ x: 20, y: 10, z: 2 }, { x: 20, y: 20, z: 2 }])
    const slot = sequentialEngagement(stock, flat, path, 30)!
    expect(slot.worstAreaMm2).toBeGreaterThan(6 * 0.97)
    expect(slot.worstAreaMm2).toBeLessThan(6 * 1.03)
    const ballSlot = sequentialEngagement(stockOf(() => 3), BALL, path, 30)!
    const segment = 9 * Math.acos(2 / 3) - 2 * Math.sqrt(5)
    expect(ballSlot.worstAreaMm2).toBeGreaterThan(segment * 0.97)
    expect(ballSlot.worstAreaMm2).toBeLessThan(segment * 1.03)
  })

  it('holds the bridge to an area limit too: it lifts until the cut per mm fits, else refuses by name', () => {
    // Stock 1 mm over the floor: the bridge crosses it full depth, wider than a ring's stepover.
    const input = base(() => 3, { engagementLimitMm: 10 })
    const free = cuttingTransitionSync(input)
    expect(free.ok).toBe(true)
    if (!free.ok) return
    expect(free.worstAreaMm2).toBeGreaterThan(1)
    const held = cuttingTransitionSync({ ...input, areaLimitMm2: free.worstAreaMm2 * 0.6 })
    if (held.ok) {
      expect(held.worstAreaMm2).toBeLessThanOrEqual(free.worstAreaMm2 * 0.6)
      expect(Math.max(...held.moves.map(m => m.z)), 'it lifted to fit').toBeGreaterThan(2 + 1e-6)
    } else expect(held.refusal).toBe('engagement')
    const none = cuttingTransitionSync({ ...input, areaLimitMm2: 0.01 })
    expect(none.ok).toBe(false)
    if (!none.ok) { expect(none.refusal).toBe('engagement'); expect(none.detail).toContain('mm2') }
  })
  it('a bridge a little over its area limit, with headroom, is cut slower: no more material per minute', () => {
    // On a climb a lift cannot clear the skin the whole way, so the scaled feed is what fits.
    const surface = (_x: number, y: number) => 2 + 0.3 * (y - 10)
    const sampler = (xy: Float64Array) => Float64Array.from({ length: xy.length / 2 }, (_, k) => surface(xy[2 * k], xy[2 * k + 1]))
    const input = { ...base((x, y) => surface(x, y) + 0.3, { engagementLimitMm: 10 }), to: { x: 19, y: 15, z: surface(19, 15), heading: { x: 0, y: 1 } }, surface: sampler }
    const free = cuttingTransitionSync(input)
    expect(free.ok).toBe(true)
    if (!free.ok) return
    expect(free.feed).toBe(input.cutFeed)
    const limit = free.worstAreaMm2 / 1.05
    const strict = cuttingTransitionSync({ ...input, areaLimitMm2: limit })
    if (strict.ok) { expect(strict.feed).toBe(input.cutFeed); expect(strict.worstAreaMm2).toBeLessThanOrEqual(limit) }
    const slowed = cuttingTransitionSync({ ...input, areaLimitMm2: limit, areaFeedHeadroom: 0.1 })
    expect(slowed.ok).toBe(true)
    if (!slowed.ok) return
    expect(slowed.moves.every(m => m.f === slowed.feed), 'one feed on every move').toBe(true)
    expect(slowed.feed, "this climb is the slowed case").toBeLessThan(input.cutFeed)
    if (slowed.feed < input.cutFeed) {
      expect(strict.ok, 'slowed only when no lift fits at full feed').toBe(false)
      expect(slowed.worstAreaMm2).toBeLessThanOrEqual(limit * 1.1)
      expect(slowed.feed * slowed.worstAreaMm2).toBeLessThanOrEqual(input.cutFeed * limit + 1e-9)
    } else expect(slowed.worstAreaMm2).toBeLessThanOrEqual(limit)
    const over = cuttingTransitionSync({ ...input, areaLimitMm2: free.worstAreaMm2 / 1.5, areaFeedHeadroom: 0.1 })
    if (over.ok) expect(over.worstAreaMm2).toBeLessThanOrEqual(free.worstAreaMm2 / 1.5 * 1.1)
  })
})
