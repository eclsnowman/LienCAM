import type { ToolpathMove } from '../../types'
import { expect, it } from 'vitest'
import { buildTangentLandingLead } from '../../kernel/linking/adaptive/arc'
import { adaptiveFlightHeight, emitKeepDownLink, emitLoopbackLink, landingStockWindow, provenFloorHop, splitProvedLandingRoute } from '../../kernel/linking/adaptive'
import { ZDexelField, maxTraverseIntrusion, removeSweep } from '../../cam3d/stock'

it('keeps the last cut feed on a short return after a slower entry', () => {
  const moves: ToolpathMove[] = [
    { type: 'feed', x: 0, y: 0, z: -2, feed: 1000, role: 'cut' },
    { type: 'feed', x: 0.1, y: 0, z: -2, feed: 200, role: 'lead_in' },
  ]
  emitKeepDownLink(moves, [{ x: 0.1, y: 0 }, { x: 0.5, y: 0 }], -2, 0, { leadInRate: 200 })
  expect(moves.at(-1)).toMatchObject({ role: 'link', feed: 1000, x: 0.5, z: -2 })
})

it('refuses the backwards arrival circle while preserving the legacy caller', () => {
  // Owner 2026-11-16 screenshot: the clear shaft beside the AC1 wall.
  const start = { x: -3.53796884222351, y: -7.775222972820166 }
  const end = { x: -4.298097480597969, y: -7.227513696619744 }
  const next = { x: -5.819416210112598, y: -8.962746565778879 }
  const legacy = buildTangentLandingLead(start, end, next, 0.04, 0.05, 128)!
  const departureDot = (legacy[1].x-start.x)*(next.x-end.x)+(legacy[1].y-start.y)*(next.y-end.y)
  expect(departureDot).toBeLessThan(0)
  expect(buildTangentLandingLead(start, end, next, 0.04, 0.05, 128, true),
    'a tangent endpoint does not permit an initially reversed loop').toBeNull()
})

it('tries a shaft on a local stock copy without changing the accepted prefix', () => {
  const stock = ZDexelField.fromBox({ minX: -10, maxX: 10, minY: -10, maxY: 10, minZ: -2, maxZ: 2 }, 0.05)
  const point = { x: 0.8, y: 0 }, cutter = { kind: 'flat' as const, diameter: 2 }
  const probe = { x0: point.x, x1: point.x, y0: 0, y1: 0, z0: -1, z1: -1 }
  const window = landingStockWindow(stock, point, 1)
  const local = ZDexelField.fromColumnTops(window, window.tops, -2, 2)
  const ordinary = landingStockWindow({ ...stock, top: Array.from(stock.top) }, point, 1)
  expect(window.tops).toEqual(ordinary.tops)
  const varied = stock.clone()
  for (let i = 0; i < varied.top.length; i++) varied.top[i] = i / varied.top.length
  const edge = landingStockWindow(varied, { x: -9.8, y: 4.8 }, 1)
  const x0 = Math.round((edge.originX - varied.originX) / varied.cell)
  const y0 = Math.round((edge.originY - varied.originY) / varied.cell)
  expect(Array.from(edge.tops)).toEqual(Array.from({ length: edge.nx * edge.ny }, (_, i) =>
    varied.top[(y0 + Math.floor(i / edge.nx)) * varied.nx + x0 + i % edge.nx]))
  edge.tops[0] = -2
  expect(varied.top[y0 * varied.nx + x0], 'a trial copy cannot modify its accepted prefix').not.toBe(-2)
  expect(window.tops.length).toBeLessThan(stock.top.length / 20)
  expect(maxTraverseIntrusion(local, probe, cutter).intrusionMm).toBe(3)
  const whole = stock.clone()
  const exit = { x0: point.x, x1: point.x, y0: -4, y1: 4, z0: -1, z1: -1 }
  removeSweep(local, exit, cutter); removeSweep(whole, exit, cutter)
  expect(maxTraverseIntrusion(local, probe, cutter).intrusionMm).toBe(maxTraverseIntrusion(whole, probe, cutter).intrusionMm)
  expect(maxTraverseIntrusion(local, probe, cutter).intrusionMm).toBe(0)
  expect(maxTraverseIntrusion(stock, probe, cutter).intrusionMm, 'an unchosen exit earns no clearance').toBe(3)
})

it('limits an internal corner flight to the complete obstacle envelope plus clearance', () => {
  expect(adaptiveFlightHeight(20, 5, 0.25, 1, 1)).toBe(6)
  expect(adaptiveFlightHeight(20, undefined, 0.25, 1, 1), 'missing physical facts keep clearance').toBe(20)
  expect(adaptiveFlightHeight(20, 25, 0.25, 1, 1), 'a fixture above clearance cannot grant a lower flight').toBe(20)
})

it('refines a coarse fed tail only while the full corridor stays proved', () => {
  const moves: ToolpathMove[] = [{ type: 'feed', x: 0, y: 0, z: -2, feed: 1000, role: 'cut' }]
  expect(provenFloorHop(moves, [{x:0,y:0},{x:100,y:0}], -2, 0.3, {
    leadInRate: 1000,
    corridorIsClear: (_prefix, route) => route[0].x >= 0.8 && route.at(-1)!.x <= 99.2,
  })).toBe(true)
  const rapids=moves.filter(m=>m.type==='rapid')
  expect(rapids.every(m=>m.x>=0.8 && m.x<=99.2), 'the larger hopped span is still proved').toBe(true)
  expect(100-rapids.at(-1)!.x, 'a coarse 10 mm band must not become a 10 mm fed tail').toBeLessThan(1)
  expect(moves.at(-1)).toMatchObject({x:100,z:-2,feed:1000,role:'loop_back'})
})

it('keeps a landing prefix down only as far as the physical cutter proves clear', () => {
  const stock = ZDexelField.fromBox({ minX: -8, maxX: 8, minY: -5, maxY: 5, minZ: -3, maxZ: 0 }, 0.05)
  const cutter = { kind: 'flat' as const, diameter: 4 }
  removeSweep(stock, { x0: -4, y0: 0, z0: -2, x1: 2, y1: 0, z1: -2 }, cutter)
  const clear = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    maxTraverseIntrusion(stock, { x0: a.x, y0: a.y, z0: -2, x1: b.x, y1: b.y, z1: -2 }, cutter).intrusionMm <= 0.05
  const approach = splitProvedLandingRoute([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 4, y: 0 }], clear)!
  expect(approach).not.toBeNull()
  expect(approach.travel.at(-1)!.x).toBeGreaterThan(1.9)
  expect(approach.travel.at(-1)!.x).toBeLessThan(2.1)
  expect(approach.travel.slice(1).every((p, i) => clear(approach.travel[i], p))).toBe(true)
  expect(clear(approach.lead[0], approach.lead.at(-1)!)).toBe(false)
})

// P4-13 (Fable review on #1619): a departure that would fold back on its wall ride rises in
// place, but nothing rapids over a stretch the corridor proof did not pass.
const rideEnd = (): ToolpathMove[] => [
  { type: 'feed', x: 0, y: 0, z: -2, feed: 1000, role: 'wall_follow' },
  { type: 'feed', x: 10, y: 0, z: -2, feed: 1000, role: 'wall_follow' },
]
const back = [{ x: 10, y: 0 }, { x: 4, y: 0 }, { x: -10, y: 0 }]
/** Arclength along `back` where each rapid XY move starts and ends. */
const rapidSpans = (moves: ToolpathMove[], from: number) => {
  const spans: [number, number][] = []
  for (let i = from + 1; i < moves.length; i++) {
    const a = moves[i - 1], m = moves[i]
    if (m.type === 'rapid' && Math.hypot(m.x - a.x, m.y - a.y) > 1e-9) spans.push([10 - a.x, 10 - m.x])
  }
  return spans
}

it('a folded departure with a refused frontier band holds it fed and rapids only the proved interior', () => {
  const moves = rideEnd(), first = moves.length
  // Whole route refused; any route starting more than 1 mm from the ride end proves clear.
  const env = { leadInRate: 200, corridorIsClear: (_m: ToolpathMove[], r: readonly { x: number; y: number }[]) => 10 - r[0].x > 1 }
  expect(provenFloorHop(moves, back, -2, 0.3, env)).toBe(true)
  expect(moves[first], 'Z up in place first').toMatchObject({ type: 'rapid', x: 10, y: 0, z: -1.7 })
  const trimStart = Math.min(...rapidSpans(moves, first).map(s => s[0]))
  expect(rapidSpans(moves, first).length).toBeGreaterThan(0)
  expect(trimStart, 'no rapid over the refused band').toBeGreaterThan(1)
  expect(moves.slice(first).some(m => m.type === 'feed' && m.role === 'fast_traverse' && m.z > -2), 'the refused band is fed at the hold height').toBe(true)
})

it('a folded keep-down link with no proved corridor rises in place and feeds the held travel', () => {
  const moves = rideEnd(), first = moves.length
  emitKeepDownLink(moves, [{ x: 10, y: 0 }, { x: -10, y: 0 }], -2, 0.3, { leadInRate: 200, corridorIsClear: () => false })
  expect(moves[first]).toMatchObject({ type: 'rapid', x: 10, y: 0, z: -1.7 })
  expect(rapidSpans(moves, first), 'no rapid XY move over an unproved route').toEqual([])
  expect(moves.at(-1)).toMatchObject({ x: -10, y: 0, z: -2 })
})

it('a folded routed return with no proved hop rises in place and feeds the held travel (P4-16)', () => {
  const moves = rideEnd(), first = moves.length
  emitLoopbackLink(moves, back, -2, 0.3, { leadInRate: 200, corridorIsClear: () => false })
  expect(moves[first]).toMatchObject({ type: 'rapid', x: 10, y: 0, z: -1.7 })
  expect(rapidSpans(moves, first), 'no rapid XY move over an unproved route').toEqual([])
  expect(moves.at(-1)).toMatchObject({ x: -10, y: 0, z: -2 })
})

it('a folded routed return whose departure fillet is load-proved keeps that span at the floor', () => {
  const moves = rideEnd(), first = moves.length
  emitLoopbackLink(moves, back, -2, 0.3, { leadInRate: 200, corridorIsClear: () => false }, 2)
  expect(moves.slice(first).every(m => m.type === 'feed' && m.z === -2)).toBe(true)
})

it('a folded return under 2 mm keeps the LK9 steady feed at the floor', () => {
  const moves = rideEnd()
  emitKeepDownLink(moves, [{ x: 10, y: 0 }, { x: 9, y: 0 }], -2, 0.3, { leadInRate: 200, corridorIsClear: () => false })
  expect(moves.slice(2)).toEqual([expect.objectContaining({ type: 'feed', role: 'link', feed: 1000, x: 9, z: -2 })])
})

it('a folded stop-short travel with no proved corridor rises in place and feeds the held travel', async () => {
  const { emitStopShortApproach } = await import('../../lib/cam/adaptiveClearing2d/engine/emit')
  const moves = rideEnd(), first = moves.length
  const ctx = { heights: { clearanceZ: 5 }, feeds: { leadInRate: 200, plungeRate: 100 }, floorHopMm: 0.3, floorHopIsClear: () => false }
  emitStopShortApproach(moves, undefined, [{ x: 10, y: 0 }, { x: -10, y: 0 }], [{ x: -10, y: 0 }, { x: -11, y: 0 }], -2,
    ctx as unknown as Parameters<typeof emitStopShortApproach>[5])
  expect(moves[first]).toMatchObject({ type: 'rapid', x: 10, y: 0, z: -1.7 })
  expect(rapidSpans(moves, first), 'no rapid XY move over an unproved route').toEqual([])
  expect(moves.at(-1)).toMatchObject({ role: 'lead_in', x: -11, z: -2 })
})
