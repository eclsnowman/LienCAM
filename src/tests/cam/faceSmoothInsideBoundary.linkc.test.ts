// @vitest-environment node
//
// Item (c) addition, the owner 11-17: a Face with a machining boundary (a sketch box). Where the
// containment keeps the tool inside the boundary the Smooth turns are inside the material:
// still arcs, still inside the boundary, never a hop out and back; the arc is a cutting move
// at the cutting feed. Also the teardrop for a small stepover, and a fixture beside the stock.
// Production route: real COMPUTE_FACE requests through the real toolpath worker.
import { beforeAll, describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { faceRequest, faceTurns, facedCells, fixtureBox, FACE_STOCK } from '../helpers/faceTurns'

type Handler = ((event: { data: unknown }) => unknown) | null
type Done = { type: string; moves?: ToolpathMove[]; error?: string; message?: string; notices?: string[] }
let post: (message: unknown) => Promise<Done>

beforeAll(async () => {
  const g = globalThis as unknown as { self: { postMessage: (m: unknown) => void; onmessage: Handler } }
  let resolve: ((value: Done) => void) | null = null
  g.self = { postMessage: message => { const type = (message as { type?: string }).type
    if (type === 'TOOLPATH_COMPLETE' || type === 'TOOLPATH_ERROR') resolve?.(message as Done) }, onmessage: null }
  await import('../../lib/cam/toolpathWorker')
  post = message => new Promise(done => { resolve = done; void g.self.onmessage?.({ data: message }) })
})

const BOX = [{ x: 20, y: 8 }, { x: 60, y: 8 }, { x: 60, y: 32 }, { x: 20, y: 32 }]
const R = 3, PLANE = 15.5, FEED = 800
type Containment = 'inside' | 'center' | 'outside'

function boxed(transition: 'straight' | 'smooth', containment: Containment, edit: (payload: ReturnType<typeof faceRequest>['payload']) => void = () => {}) {
  const request = faceRequest(transition, [])
  request.payload.loops = [{ id: 'sketch-box', closed: true, type: 'contour', points: BOX }]
  Object.assign(request.payload.params, { boundarySource: 'geometry', geometryId: 'sketch', loopIds: ['sketch-box'], boundaryContainment: containment })
  edit(request.payload)
  return request
}

/** Tool-centre positions of every move at the faced plane, arcs sampled. */
function centres(moves: ToolpathMove[]): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = []
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (Math.abs(a.z - PLANE) > 1e-9 || Math.abs(b.z - PLANE) > 1e-9) continue
    if (b.type === 'arc_cw' || b.type === 'arc_ccw') {
      const r = Math.hypot(a.x - b.cx!, a.y - b.cy!), a0 = Math.atan2(a.y - b.cy!, a.x - b.cx!)
      let sweep = Math.atan2(b.y - b.cy!, b.x - b.cx!) - a0
      if (b.type === 'arc_ccw' && sweep <= 0) sweep += 2 * Math.PI
      if (b.type === 'arc_cw' && sweep >= 0) sweep -= 2 * Math.PI
      for (let k = 0; k <= 64; k++) points.push({ x: b.cx! + r * Math.cos(a0 + sweep * k / 64), y: b.cy! + r * Math.sin(a0 + sweep * k / 64) })
    } else points.push({ x: a.x, y: a.y }, { x: b.x, y: b.y })
  }
  return points
}
const bounds = (points: { x: number; y: number }[]) => ({ minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)),
  minY: Math.min(...points.map(p => p.y)), maxY: Math.max(...points.map(p => p.y)) })

describe('Face Smooth inside a machining boundary (ST5)', () => {
  it.each(['inside', 'center', 'outside'] as const)('containment %s: every turn is an arc at the cutting feed, never outside where Straight runs', async (containment) => {
    const straight = await post(boxed('straight', containment)), smooth = await post(boxed('smooth', containment))
    expect(straight.type, straight.error ?? straight.message).toBe('TOOLPATH_COMPLETE')
    expect(smooth.type, smooth.error ?? smooth.message).toBe('TOOLPATH_COMPLETE')
    const turns = faceTurns(smooth.moves!)
    expect(turns.turns).toBeGreaterThan(3)
    expect(turns.hops, 'turns that lift or rapid').toBe(0)
    expect(turns.withoutArc, 'turns with no G2/G3').toBe(0)
    expect(turns.corners).toEqual([])
    // No rapid and no lift anywhere between the first cut and the last.
    const first = smooth.moves!.findIndex(m => m.role === 'cut'), last = smooth.moves!.map(m => m.role).lastIndexOf('cut')
    expect(smooth.moves!.slice(first, last + 1).filter(m => m.type === 'rapid' || m.z !== PLANE)).toEqual([])
    // The arcs are in the material here: cutting moves, at the cutting feed.
    const arcs = smooth.moves!.filter(m => m.type === 'arc_cw' || m.type === 'arc_ccw')
    expect(arcs.length).toBeGreaterThanOrEqual(turns.turns)
    for (const arc of arcs) { expect(arc.role).toBe('stepover'); expect(arc.feed).toBeGreaterThan(0); expect(arc.feed).toBeLessThanOrEqual(FEED) }
    // Never anywhere the Straight program does not go.
    const was = bounds(centres(straight.moves!)), now = bounds(centres(smooth.moves!))
    expect(now.minX).toBeGreaterThanOrEqual(was.minX - 1e-6); expect(now.maxX).toBeLessThanOrEqual(was.maxX + 1e-6)
    expect(now.minY).toBeGreaterThanOrEqual(was.minY - 1e-6); expect(now.maxY).toBeLessThanOrEqual(was.maxY + 1e-6)
    if (containment === 'inside') {
      // The cutter's edge never crosses the boundary.
      expect(now.minX).toBeGreaterThanOrEqual(20 + R - 1e-6); expect(now.maxX).toBeLessThanOrEqual(60 - R + 1e-6)
      expect(now.minY).toBeGreaterThanOrEqual(8 + R - 1e-6); expect(now.maxY).toBeLessThanOrEqual(32 - R + 1e-6)
    }
    // What is faced inside the boundary.
    const want = facedCells(straight.moves!, R, BOX, FACE_STOCK).get(Math.round(PLANE * 1000))!
    const got = facedCells(smooth.moves!, R, BOX, FACE_STOCK).get(Math.round(PLANE * 1000))!
    const missed = [...want].filter(cell => !got.has(cell))
    console.log(`[face boundary] ${containment}: turns ${turns.turns}, Straight faces ${(want.size / 16).toFixed(0)} mm2 inside the boundary, Smooth leaves ${(missed.length / 16).toFixed(2)} mm2 of it`)
    if (containment !== 'inside') expect(missed.length, 'cells Straight faces and Smooth does not').toBe(0)
    else {
      // Inside, the lap along the boundary faces what the turns cannot reach. Its corners are
      // 0.5 mm arcs, so each inside corner keeps 0.5 x (sqrt 2 - 1) = 0.21 mm more on its
      // diagonal than a sharp corner would (a round cutter never fills a square corner anyway).
      // Nothing else is left: only cells in the corners, each within the grid's 0.25 mm of that.
      const nx = Math.ceil((FACE_STOCK.max.x - FACE_STOCK.min.x) / 0.25)
      const depth = (cell: number) => { const x = FACE_STOCK.min.x + (cell % nx + 0.5) * 0.25, y = FACE_STOCK.min.y + (Math.floor(cell / nx) + 0.5) * 0.25
        return Math.min(x - 20, 60 - x, y - 8, 32 - y) }
      console.log(`[face boundary] inside: Smooth's deepest unfaced cell is ${Math.max(0, ...missed.map(depth)).toFixed(2)} mm from the wall`)
      expect(Math.max(0, ...missed.map(depth))).toBeLessThanOrEqual(1.25)
      for (const cell of missed) { const x = FACE_STOCK.min.x + (cell % nx + 0.5) * 0.25, y = FACE_STOCK.min.y + (Math.floor(cell / nx) + 0.5) * 0.25
        expect(Math.max(Math.min(x - 20, 60 - x), Math.min(y - 8, 32 - y)), 'an unfaced cell away from a corner').toBeLessThanOrEqual(R) }
      expect(missed.length / 16).toBeLessThan(2)
    }
  }, 300_000)

  it('a stepover tighter than the machine holds at the cutting feed turns in a teardrop', async () => {
    const fast = (transition: 'straight' | 'smooth') => { const request = faceRequest(transition, [])
      request.payload.passes.stepover = 1
      Object.assign(request.payload.feedrateOverride, { enabled: true, feedRate: 3000, finishFeedrate: 3000 })
      return request }
    const smooth = await post(fast('smooth'))
    expect(smooth.type, smooth.error ?? smooth.message).toBe('TOOLPATH_COMPLETE')
    const turns = faceTurns(smooth.moves!)
    expect(turns.turns).toBeGreaterThan(10)
    expect(turns.hops).toBe(0); expect(turns.withoutArc).toBe(0); expect(turns.corners).toEqual([])
    // 3000 mm/min on 1000 mm/s2 holds a 2.5 mm radius; the overrun (3 mm) fits a 1.09 mm teardrop.
    const radii = smooth.moves!.flatMap((m, i) => m.type === 'arc_cw' || m.type === 'arc_ccw' ? [Math.hypot(smooth.moves![i - 1].x - m.cx!, smooth.moves![i - 1].y - m.cy!)] : [])
    expect(radii.length).toBe(turns.turns * 3)
    for (const radius of radii) expect(radius).toBeCloseTo(3 / 2.75, 6)
    // Still facing the whole top.
    const straight = await post(fast('straight'))
    const want = facedCells(straight.moves!, R, FACE_STOCK_LOOP, FACE_STOCK).get(Math.round(PLANE * 1000))!
    const got = facedCells(smooth.moves!, R, FACE_STOCK_LOOP, FACE_STOCK).get(Math.round(PLANE * 1000))!
    expect([...want].filter(cell => !got.has(cell)).length).toBe(0)
  }, 300_000)

  it('a fixture beside the stock: no move comes within the allowance of it, and the turns away from it are still arcs', async () => {
    // 2 mm off the +X edge of the stock, 9 mm above the faced plane.
    const block = { minX: 82, maxX: 92, minY: 14, maxY: 26, minZ: 0, maxZ: 25 }
    const smooth = await post(faceRequest('smooth', [fixtureBox(block)]))
    expect(smooth.type, smooth.error ?? smooth.message).toBe('TOOLPATH_COMPLETE')
    const moves = smooth.moves!
    const near: string[] = []
    for (let i = 1; i < moves.length; i++) {
      const a = moves[i - 1], b = moves[i], arc = b.type === 'arc_cw' || b.type === 'arc_ccw'
      const r = arc ? Math.hypot(a.x - b.cx!, a.y - b.cy!) : 0, a0 = arc ? Math.atan2(a.y - b.cy!, a.x - b.cx!) : 0
      let sweep = arc ? Math.atan2(b.y - b.cy!, b.x - b.cx!) - a0 : 0
      if (b.type === 'arc_ccw' && sweep <= 0) sweep += 2 * Math.PI
      if (b.type === 'arc_cw' && sweep >= 0) sweep -= 2 * Math.PI
      const steps = Math.max(1, Math.ceil((arc ? Math.abs(sweep) * r : Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)) / 0.05))
      for (let k = 0; k <= steps; k++) {
        const t = k / steps, z = a.z + (b.z - a.z) * t
        const x = arc ? b.cx! + r * Math.cos(a0 + sweep * t) : a.x + (b.x - a.x) * t, y = arc ? b.cy! + r * Math.sin(a0 + sweep * t) : a.y + (b.y - a.y) * t
        const gap = Math.hypot(Math.max(block.minX - x, 0, x - block.maxX), Math.max(block.minY - y, 0, y - block.maxY))
        if (z < block.maxZ && gap < R + 0.25 - 1e-6) { near.push(`${b.type} to (${b.x.toFixed(1)}, ${b.y.toFixed(1)}, z ${b.z.toFixed(1)}) is ${gap.toFixed(2)} mm from the block`); break }
      }
    }
    expect(near).toEqual([])
    // Every turn at the -X end (no fixture there) is an arc.
    const arcsAtMinusX = moves.filter(m => (m.type === 'arc_cw' || m.type === 'arc_ccw') && m.x < 0)
    expect(arcsAtMinusX.length).toBeGreaterThanOrEqual(4)
    expect(moves.some((m, i) => i > 0 && m.type === 'rapid' && m.x < 0 && moves[i - 1].x < 0 && m.z < 16 && m.y !== moves[i - 1].y)).toBe(false)
  }, 300_000)
})

const FACE_STOCK_LOOP = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 40 }, { x: 0, y: 40 }]
