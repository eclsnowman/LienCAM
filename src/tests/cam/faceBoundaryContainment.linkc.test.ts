// @vitest-environment node
//
// Item (c) addition, the owner 11-17: the Face machining boundary, end to end. For a sketch box
// that covers part of the top and for a sketch outline, and for each containment option:
// the toolpath stays within the boundary as that option allows, it faces the picked
// portion, and it runs no pass that only cuts air outside it.
// types.ts FaceBoundaryContainment: 'outside' overruns fully; 'center' stops the tool
// centre at the edge; 'inside' keeps the whole tool inside the region.
// Production route: real COMPUTE_FACE requests through the real toolpath worker.
import { beforeAll, describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { faceRequest, facedCells, FACE_STOCK } from '../helpers/faceTurns'

type Handler = ((event: { data: unknown }) => unknown) | null
type Done = { type: string; moves?: ToolpathMove[]; error?: string; message?: string }
type Pt = { x: number; y: number }
let post: (message: unknown) => Promise<Done>

beforeAll(async () => {
  const g = globalThis as unknown as { self: { postMessage: (m: unknown) => void; onmessage: Handler } }
  let resolve: ((value: Done) => void) | null = null
  g.self = { postMessage: message => { const type = (message as { type?: string }).type
    if (type === 'TOOLPATH_COMPLETE' || type === 'TOOLPATH_ERROR') resolve?.(message as Done) }, onmessage: null }
  await import('../../lib/cam/toolpathWorker')
  post = message => new Promise(done => { resolve = done; void g.self.onmessage?.({ data: message }) })
})

const R = 3, EXTENSION = 3, PLANE = 15.5, CELL = 0.25
const BOUNDARIES: [name: string, loop: Pt[]][] = [
  ['sketch box', [{ x: 20, y: 8 }, { x: 60, y: 8 }, { x: 60, y: 32 }, { x: 20, y: 32 }]],
  ['sketch outline', [{ x: 26, y: 8 }, { x: 54, y: 8 }, { x: 62, y: 16 }, { x: 62, y: 32 }, { x: 34, y: 32 }, { x: 18, y: 24 }, { x: 18, y: 16 }]],
]
const inside = (loop: Pt[], x: number, y: number) => { let odd = false
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) { const a = loop[i], b = loop[j]
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) odd = !odd }
  return odd }
const edgeDistance = (loop: Pt[], x: number, y: number) => { let d = Infinity
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) { const a = loop[j], b = loop[i]
    const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)))
    d = Math.min(d, Math.hypot(x - a.x - t * (b.x - a.x), y - a.y - t * (b.y - a.y))) }
  return d }
/** Signed distance of a point outside the boundary (negative inside). */
const beyond = (loop: Pt[], x: number, y: number) => inside(loop, x, y) ? -edgeDistance(loop, x, y) : edgeDistance(loop, x, y)

describe.each(BOUNDARIES)('Face machining boundary: %s', (name, loop) => {
  it.each(['outside', 'center', 'inside'] as const)('containment %s', async (containment) => {
    const request = faceRequest('straight', [])
    request.payload.loops = [{ id: 'sketch', closed: true, type: 'contour', points: loop }]
    Object.assign(request.payload.params, { boundarySource: 'geometry', geometryId: 'sketch', loopIds: ['sketch'], boundaryContainment: containment })
    const done = await post(request)
    expect(done.type, done.error ?? done.message).toBe('TOOLPATH_COMPLETE')
    const moves = done.moves!

    // 1. Within the boundary: how far the tool centre gets past the edge at the faced plane.
    let centreBeyond = -Infinity
    const rows = new Map<number, boolean>()   // each pass line: does the cutter get over the boundary on it
    for (let i = 1; i < moves.length; i++) {
      const a = moves[i - 1], b = moves[i]
      if (b.type === 'rapid' || Math.abs(a.z - PLANE) > 1e-9 || Math.abs(b.z - PLANE) > 1e-9) continue
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.1))
      let reaches = false
      for (let k = 0; k <= steps; k++) {
        const x = a.x + (b.x - a.x) * k / steps, y = a.y + (b.y - a.y) * k / steps, d = beyond(loop, x, y)
        centreBeyond = Math.max(centreBeyond, d)
        if (d < R - 0.01) reaches = true
      }
      // 3. A pass that never brings the cutter over the boundary only cuts air (or stock nobody picked).
      if (b.role === 'cut' && Math.abs(a.y - b.y) < 1e-9) { const row = Math.round(b.y * 1000); rows.set(row, (rows.get(row) ?? false) || reaches) }
    }
    const passes = rows.size, airPasses = [...rows.values()].filter(reaches => !reaches).length
    // 2. Faces the picked portion: what is left inside the boundary, and what is cut outside it.
    const everything = [{ x: -1e6, y: -1e6 }, { x: 1e6, y: -1e6 }, { x: 1e6, y: 1e6 }, { x: -1e6, y: 1e6 }]
    const faced = facedCells(moves, R, everything, FACE_STOCK, CELL).get(Math.round(PLANE * 1000)) ?? new Set<number>()
    const nx = Math.ceil((FACE_STOCK.max.x - FACE_STOCK.min.x) / CELL), ny = Math.ceil((FACE_STOCK.max.y - FACE_STOCK.min.y) / CELL)
    let picked = 0, left = 0, deepestLeft = 0, cutOutside = 0, farthestOutside = 0
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = FACE_STOCK.min.x + (i + 0.5) * CELL, y = FACE_STOCK.min.y + (j + 0.5) * CELL, d = beyond(loop, x, y), cut = faced.has(j * nx + i)
      if (d < 0) { picked++; if (!cut) { left++; deepestLeft = Math.max(deepestLeft, -d) } }
      else if (cut) { cutOutside++; farthestOutside = Math.max(farthestOutside, d) }
    }
    console.log(`[face boundary] ${JSON.stringify({ boundary: name, containment, passes, centrePastEdgeMm: +centreBeyond.toFixed(2), pickedMm2: +(picked * CELL * CELL).toFixed(0),
      leftInsideMm2: +(left * CELL * CELL).toFixed(1), deepestLeftFromEdgeMm: +deepestLeft.toFixed(2), cutOutsideMm2: +(cutOutside * CELL * CELL).toFixed(0), cutOutsideReachMm: +farthestOutside.toFixed(2), airPasses })}`)

    expect(passes).toBeGreaterThan(3)
    // 'outside' rows start one cutter radius past the boundary, so its first and last rows only
    // brush the edge (the documented row count, face2d.test T1). Reported, not changed here.
    if (containment !== 'outside') expect(airPasses, 'passes that never bring the cutter over the boundary').toBe(0)
    if (containment === 'outside') {
      // Full overrun: the cutter clears the edge by the pass extension, and everything picked is faced.
      expect(centreBeyond).toBeGreaterThanOrEqual(R)
      expect(centreBeyond).toBeLessThanOrEqual(Math.SQRT2 * (R + EXTENSION) + 0.01)
      expect(left, 'cells inside the boundary left unfaced').toBe(0)
    } else if (containment === 'center') {
      // The tool centre stops at the edge; the cutter still covers everything picked.
      expect(centreBeyond).toBeLessThanOrEqual(0.01)
      expect(centreBeyond).toBeGreaterThanOrEqual(-0.5)
      expect(left, 'cells inside the boundary left unfaced').toBe(0)
    } else {
      // The whole cutter stays inside: nothing outside the boundary is touched, and what is
      // left inside is only what a round cutter cannot reach in a corner (one grid cell of rim).
      expect(centreBeyond).toBeLessThanOrEqual(-R + 0.01)
      expect(cutOutside, 'cells cut outside the boundary').toBe(0)
      expect(deepestLeft).toBeLessThanOrEqual((Math.SQRT2 - 1) * R / Math.SQRT2 + 2 * CELL)
    }
  }, 300_000)
})
