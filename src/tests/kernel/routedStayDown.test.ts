// Architect 11-18: the routed stay-down. When no gapped stay-down exists, the shared linker may take a route at the
// departure floor around standing stock. Each edge is proved by the bare cutter plus the proof margin, and the route
// is emitted as a fed cut (role stepover). The route is at most 1.5x the hop it replaces and never slower than that
// hop (#1363's guard). Fable 11-18: it never emits a Z that no cut has.
import '../../lib/cam/operationManifest'
import { describe, it, expect } from 'vitest'
import { planNonCuttingLink, type NonCuttingLinkInput } from '../../kernel/linking/nonCuttingLink'
import { linkRuntime } from '../../kernel/linking/runtime'
import type { IrMove } from '../../kernel/linking/ir'

const cell = .05, floor = -10, cutter = { kind: 'flat' as const, diameter: 4 }
const machine = { rapidRate: 8000, feedRate: 800, plungeRate: 200, floorHopMm: .3 }
const from = { x: -6, y: 0, z: floor }, to = { x: 6, y: 0, z: floor }, clearanceZ = 15
const rapid = (p: { x: number; y: number; z: number }): IrMove => ({ ...p, t: 'rapid', role: 'rapid', preserveLinkGeometry: true })

/** A pocket cut to Z-10 with one raw island at the stock top, |x| < 2 and |y| < halfY, between from and to. */
function link(halfY: number, fedCorridorFeedMmMin?: number) {
  return plan((x, y) => Math.abs(x) < 2 && Math.abs(y) < halfY, fedCorridorFeedMmMin)
}
/** Raw stock everywhere but a slot 4.2 mm wide (the 4 mm cutter fits, a rapid with its side gap does not): from
 *  (-6, 0) up to y = depth, across to x = 6 and back down to (6, 0). */
function slot(depth: number, fedCorridorFeedMmMin?: number) {
  const half = 2.1, inSlot = (x: number, y: number) =>
    (Math.abs(x + 6) < half || Math.abs(x - 6) < half) && y > -half && y < depth + half || Math.abs(y - depth) < half && Math.abs(x) < 6 + half
  return plan((x, y) => !inSlot(x, y), fedCorridorFeedMmMin)
}
function plan(raw: (x: number, y: number) => boolean, fedCorridorFeedMmMin?: number) {
  const bounds = { minX: -12, minY: -20, minZ: -15, maxX: 12, maxY: 20, maxZ: 0 }
  const nx = Math.round((bounds.maxX - bounds.minX) / cell), ny = Math.round((bounds.maxY - bounds.minY) / cell)
  const topZ = new Float32Array(nx * ny).fill(floor)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = bounds.minX + (i + .5) * cell, y = bounds.minY + (j + .5) * cell
    if (raw(x, y)) topZ[j * nx + i] = 0
  }
  const stock = linkRuntime().stock({ remaining: { bounds, nx, ny, resolutionMm: cell, topZ, bottomZ: bounds.minZ }, proofResolutionMm: cell })!
  const retract: IrMove[] = [rapid({ ...from, z: clearanceZ }), rapid({ ...to, z: clearanceZ }), rapid(to)]
  const input: NonCuttingLinkInput = { from, to, cutter, stock, machine, clearanceZ, materialTopZ: 0, retract, retractTravelCount: 3,
    allowLocalRoof: true, proofMarginMm: cell * Math.SQRT1_2, minimumStockGapMm: .3, fedCorridorFeedMmMin }
  return planNonCuttingLink(input)
}
const length = (moves: readonly IrMove[]) => {
  let a = from as { x: number; y: number }, l = 0
  for (const b of moves) { l += Math.hypot(b.x - a.x, b.y - a.y); a = b }
  return l
}
/** The nearest the cutter centre comes to the island |x| < 2, |y| < halfY along the moves. */
const clearance = (moves: readonly IrMove[], halfY: number) => {
  let a = from as { x: number; y: number }, worst = Infinity
  for (const b of moves) {
    for (let s = 0; s <= 200; s++) {
      const x = a.x + (b.x - a.x) * s / 200, y = a.y + (b.y - a.y) * s / 200
      worst = Math.min(worst, Math.hypot(Math.max(0, Math.abs(x) - 2), Math.max(0, Math.abs(y) - halfY)))
    }
    a = b
  }
  return worst
}

describe('routed stay-down in the shared linker', () => {
  it('goes around a raw island at the floor as a fed cut, within 1.5x the hop', () => {
    const routed = link(2, 3000)
    expect(routed.kind).toBe('stay-down')
    expect(routed.moves.length).toBeGreaterThan(1)
    for (const m of routed.moves) {
      expect(m.role).toBe('stepover')
      expect(m.t).toBe('feed')
      expect(m.f).toBe(3000)
      expect(m.z).toBe(floor) // never a Z no cut has
    }
    const last = routed.moves[routed.moves.length - 1]
    expect([last.x, last.y, last.z]).toEqual([to.x, to.y, to.z])
    expect(clearance(routed.moves, 2)).toBeGreaterThanOrEqual(cutter.diameter / 2 - cell)
    expect(length(routed.moves)).toBeLessThanOrEqual(1.5 * Math.hypot(to.x - from.x, to.y - from.y) + 1e-6)
    // Without the switch the same link rises over the island, and the route is the faster of the two.
    const hop = link(2)
    expect(hop.moves.some(m => m.z > floor)).toBe(true)
    expect(routed.alternativeTimeMs).toBeLessThanOrEqual(hop.alternativeTimeMs)
  })

  it('never takes a route slower than the hop it replaces', () => {
    // At F2000 the route is found and inside the retract budget, but slower than the hop around the island's end.
    const hop = link(2), slow = link(2, 2000)
    expect(slow.moves.some(m => m.role === 'stepover')).toBe(false)
    expect(slow.kind).toBe(hop.kind)
    expect(slow.moves).toEqual(hop.moves)
  })

  it('never takes a route longer than 1.5x the hop', () => {
    // Along a slot 5 mm deep the way round is 22 mm against a 12 mm hop (1.83x), though faster than the hop.
    const hop = slot(5), long = slot(5, 8000)
    expect(hop.moves.some(m => m.role === 'stepover')).toBe(false)
    expect(long.moves.some(m => m.role === 'stepover')).toBe(false)
    expect(long.moves).toEqual(hop.moves)
    // A slot 2 mm deep (16 mm, 1.33x) is routed: the cap is what refuses the deeper one.
    const short = slot(2, 8000)
    expect(short.kind).toBe('stay-down')
    expect(short.moves.every(m => m.role === 'stepover' && m.z === floor)).toBe(true)
    expect(length(short.moves)).toBeLessThanOrEqual(1.5 * 12 + 1e-6)
  })
})
