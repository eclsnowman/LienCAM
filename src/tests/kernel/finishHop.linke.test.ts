// @vitest-environment node
//
// F1b, the owner 11-18 tryout bar: "the rim staples GONE and the sides even - a continuous drape, not a
// lift-per-ring reclassified as a low hop". Between neighbouring finish passes the bare cutter
// rides the part surface (fed); it goes up, over and down (the microhop, 'finished_surface') only
// where real stock blocks that ride; past the ridge limit or the reach it is refused by name.
import { describe, expect, it } from 'vitest'
import { linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import { finishFloorHop, finishFloorHopSync, finishHopSamples, type FinishHopInput } from '../../kernel/linking/finishHop'
import { standoffMm } from '../../kernel/linking/standoffs'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { fitFinishFeedRuns } from '../../cam3d/rough/smoothPath'

const BALL = { kind: 'ball' as const, diameter: 1 }
const MOTION = { rapidRate: 8000, feedRate: 800, plungeRate: 300 }
const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 20, maxY: 20, maxZ: 5 }
const FLOOR = { positions: Float32Array.of(-100, -100, 0, 100, -100, 0, 0, 100, 0), indices: Uint32Array.of(0, 1, 2) }

/** Stock cleared to the floor (the bump is the part's own, finished), with an optional block of standing stock `tall` high. */
function stockWith(block?: { x0: number; x1: number; y0: number; y1: number; tall: number }) {
  const stock = createStockState(BOX, 0.1)
  for (let j = 0; j < stock.ny; j++) for (let i = 0; i < stock.nx; i++) {
    const x = (i + 0.5) * 0.1, y = (j + 0.5) * 0.1
    stock.topZ[j * stock.nx + i] = block && x >= block.x0 && x <= block.x1 && y >= block.y0 && y <= block.y1 ? block.tall : 0
  }
  return linkRuntime().stock({ remaining: stock, stockBounds: BOX }, BALL)!
}
/** A gentle bump between y 8 and 9 (0.2 mm) on a floor at Z 0. */
const surfaceZ = (_x: number, y: number) => (y > 8.2 && y < 8.8 ? 0.2 * Math.sin(Math.PI * (y - 8.2) / 0.6) : 0)
const sampler = (xy: Float64Array) => Promise.resolve(Float64Array.from({ length: xy.length / 2 }, (_, k) => surfaceZ(xy[2 * k], xy[2 * k + 1])))

const input = (stock: ReturnType<typeof stockWith>, over: Partial<FinishHopInput> = {}): FinishHopInput => ({
  from: { x: 10, y: 8, z: 0 }, to: { x: 10, y: 9, z: 0 }, next: { x: 11, y: 9, z: 0 },
  cutter: BALL, stock, part: FLOOR, motion: MOTION, stepover: 1, maxDeviationZ: 1, ...over,
})

describe('the finish transition rides the surface; a microhop only over real stock (F1b)', () => {
  it('explicitly refuses a finish ride when its caller omits the immutable part', async () => {
    const missing = input(stockWith(), { part: undefined })
    const xy = finishHopSamples(missing)!
    expect(finishFloorHopSync(missing, xy, await sampler(xy))).toEqual({ ok: false, refusal: 'no-part' })
    expect(await finishFloorHop(missing, sampler)).toEqual({ ok: false, refusal: 'no-part' })
  })

  it('certifies the medallion move 38303 continuously, retaining the proof after finish fitting', async () => {
    // #1424 production Generate: the five part triangles met by the 3 mm flat's old chord.
    // Both ends are clear; the interior gouges 0.063498 mm. No remaining stock can prove the part.
    const positions = Float32Array.of(
      65,35,8, 47.01988983154297,47,8, 47.01988983154297,22.999998092651367,8,
      47.010433197021484,30.626049041748047,7.48858642578125, 47.010433197021484,24.626049041748047,7.48858642578125, 47.01988983154297,22.999998092651367,8,
      47.010433197021484,30.626049041748047,7.48858642578125, 47.01988983154297,22.999998092651367,8, 47.01988983154297,47,8,
      47.010433197021484,30.626049041748047,7.48858642578125, 47.000980377197266,26.252099990844727,7.07275390625, 47.010433197021484,24.626049041748047,7.48858642578125,
      47.000980377197266,29.252099990844727,7.07275390625, 47.000980377197266,26.252099990844727,7.07275390625, 47.010433197021484,30.626049041748047,7.48858642578125,
    )
    const part = { positions, indices: Uint32Array.from({ length: 15 }, (_, i) => i), bounds: { min: [0,0,0] as [number,number,number], max: [100,100,50] as [number,number,number] }, source: 'fixture' as const }
    const from = { x:45.589799696054214, y:29.249945869445803, z:8 }, to = { x:45.49370959553963, y:29.273945869445804, z:7.046946086067917 }
    const cutter = { kind:'flat' as const, diameter:3 }, kernel = new BvhKernel(), mesh = kernel.uploadMesh(part), tool = kernel.makeCutter(cutter)
    // Independent drop-cutter oracle: radial and axial erosion of 0.001 mm bounds the flat dip.
    const proofTool = kernel.makeCutter({ ...cutter, diameter:2.998 })
    const sample = (xy: Float64Array) => kernel.dropPoints(mesh, tool, xy, -100)
    try {
      const hop = await finishFloorHop(input(stockWith(), { from, to, cutter, part, stepover:1.2 }), sample)
      expect(hop.ok && hop.kind).toBe('ride')
      if (!hop.ok) return
      const moves = await fitFinishFeedRuns([{ ...from, t:'feed' as const, role:'cut' as const }, ...hop.moves], 0.05, sample)
      const points = [from]
      for (let i = 1; i < moves.length; i++) {
        const a = moves[i - 1], b = moves[i], n = Math.ceil(Math.hypot(b.x-a.x,b.y-a.y,b.z-a.z)/0.001)
        for (let j = 1; j <= n; j++) points.push({ x:a.x+(b.x-a.x)*j/n, y:a.y+(b.y-a.y)*j/n, z:a.z+(b.z-a.z)*j/n })
      }
      const heights = await kernel.dropPoints(mesh, proofTool, Float64Array.from(points.flatMap(p => [p.x,p.y])), -100)
      expect(Math.max(...points.map((p, i) => heights[i] - p.z))).toBeLessThanOrEqual(0.001001)
      expect(hop.moves.at(-1)).toMatchObject({ ...to, preserveLinkGeometry:true })
    } finally { kernel.releaseCutter(proofTool); kernel.releaseCutter(tool); kernel.releaseMesh(mesh) }
  })

  it('rides the part between neighbouring passes: fed, following the bump, never straight up', async () => {
    const hop = await finishFloorHop(input(stockWith()), sampler)
    expect(hop.ok && hop.kind).toBe('ride')
    if (!hop.ok) return
    expect(hop.moves.every(m => m.t === 'feed')).toBe(true)
    // It follows the part: the highest point is the bump's top, not the bump plus a hop.
    expect(Math.max(...hop.moves.map(m => m.z))).toBeCloseTo(0.2, 2)
    // No staple: no move goes straight up off the pass end.
    expect(hop.moves[0].x === 10 && hop.moves[0].y === 8 && hop.moves[0].z > 0).toBe(false)
    expect(hop.moves.at(-1)).toMatchObject({ x: 10, y: 9, z: 0, role: 'lead_in' })
  })

  it('microhops by the finished_surface standoff only where standing stock blocks the ride', async () => {
    const stock = stockWith({ x0: 9, x1: 11, y0: 8.8, y1: 9.2, tall: 0.5 })
    const hop = await finishFloorHop(input(stock, { to: { x: 10, y: 10, z: 0 }, next: { x: 11, y: 10, z: 0 } }), sampler)
    expect(hop.ok && hop.kind).toBe('hop')
    if (!hop.ok) return
    expect(standoffMm('finished_surface')).toBeCloseTo(0.127, 6)
    // Over the block by the standoff, the block measured with the real cutter (its sink on the 0.1 mm grid).
    expect(hop.moves[1].z).toBeCloseTo(0.5 + 0.127, 2)
    // Never higher than the planner's own route: there its lower lift stands.
    const planned = [{ x: 10, y: 8, z: 0.3, t: 'rapid' as const, role: 'rapid' as const }, { x: 10, y: 10, z: 0.3, t: 'rapid' as const, role: 'rapid' as const }, { x: 10, y: 10, z: 0, t: 'feed' as const, role: 'lead_in' as const, f: 800 }]
    expect(await finishFloorHop(input(stock, { to: { x: 10, y: 10, z: 0 }, next: { x: 11, y: 10, z: 0 }, planned }), sampler)).toEqual({ ok: false, refusal: 'higher' })
  })

  it('never rides below the lower pass end: level over a dip or over a gap with no part under it', async () => {
    const dip = (xy: Float64Array) => Promise.resolve(Float64Array.from({ length: xy.length / 2 }, (_, k) => {
      const y = xy[2 * k + 1]
      return Math.abs(y - 8.4) < 0.15 ? -1 : Math.abs(y - 8.7) < 0.1 ? Number.NaN : 0
    }))
    const hop = await finishFloorHop(input(stockWith()), dip)
    expect(hop.ok && hop.kind).toBe('ride')
    if (!hop.ok) return
    expect(Math.min(...hop.moves.map(m => m.z))).toBe(0)
    expect(Math.max(...hop.moves.map(m => m.z))).toBe(0)
  })

  it('names stock, not the ridge, when the stock that blocks the ride stands past the ridge limit', async () => {
    const stock = stockWith({ x0: 9, x1: 11, y0: 8.8, y1: 9.2, tall: 2 })
    expect(await finishFloorHop(input(stock, { to: { x: 10, y: 10, z: 0 }, next: { x: 11, y: 10, z: 0 } }), sampler))
      .toEqual({ ok: false, refusal: 'bite' })
  })

  it('rides between row ends up to two cutter diameters apart, even where a rapid hop prices faster', async () => {
    // Rows of different lengths at a curved edge: the next row starts 5 mm along from the last row's end.
    const big = { kind: 'ball' as const, diameter: 3 }
    const planned = [{ x: 10, y: 8, z: 1, t: 'rapid' as const }, { x: 15, y: 9, z: 1, t: 'rapid' as const }, { x: 15, y: 9, z: 0, t: 'feed' as const, f: 800 }]
    const hop = await finishFloorHop(input(stockWith(), { cutter: big, to: { x: 15, y: 9, z: 0 }, next: { x: 16, y: 9, z: 0 }, planned }), sampler)
    expect(hop.ok && hop.kind).toBe('ride')
    // Past two diameters it is a real link.
    expect(await finishFloorHop(input(stockWith(), { cutter: big, to: { x: 17, y: 9, z: 0 }, next: { x: 18, y: 9, z: 0 } }), sampler))
      .toEqual({ ok: false, refusal: 'far' })
  })

  it('holds the ride to the next pass load per mm, not only its depth (#1363 lane 11-19)', async () => {
    // A 0.1 mm skin; the band beyond y 10.2 is already cut, so the next row (along x at y 10) takes
    // about half a section, while a ride straight across the skin takes a whole one at the same depth.
    const skin = createStockState(BOX, 0.1)
    for (let j = 0; j < skin.ny; j++) for (let i = 0; i < skin.nx; i++) skin.topZ[j * skin.nx + i] = (j + 0.5) * 0.1 > 10.2 ? 0 : 0.1
    const stock = linkRuntime().stock({ remaining: skin, stockBounds: BOX }, BALL)!
    const flat = (xy: Float64Array) => Promise.resolve(new Float64Array(xy.length / 2))
    const at = { to: { x: 10, y: 10, z: 0 }, next: { x: 10.1, y: 10, z: 0 } }
    const nextStretch = Array.from({ length: 21 }, (_, k) => ({ x: 10 + 0.1 * k, y: 10, z: 0 }))
    expect((await finishFloorHop(input(stock, at), flat)) as { kind?: string }).toMatchObject({ ok: true, kind: 'ride' })
    expect((await finishFloorHop(input(stock, { ...at, nextStretch }), flat)) as { kind?: string }).not.toMatchObject({ kind: 'ride' })
  })

  it('never microhops down into stock: a pass that starts in rest is entered by the planner ramp', async () => {
    // Standing stock between the passes forces the microhop; the next pass starts in a 1.2 mm deep
    // band of rest and runs along it. Dropping straight into the band takes far more per mm.
    const big = { kind: 'ball' as const, diameter: 3 }
    const st = createStockState(BOX, 0.1)
    for (let j = 0; j < st.ny; j++) for (let i = 0; i < st.nx; i++) {
      const x = (i + 0.5) * 0.1, y = (j + 0.5) * 0.1
      st.topZ[j * st.nx + i] = x >= 9 && x <= 11 && y >= 7.6 && y <= 7.8 ? 1.5 : y >= 9 && y <= 10.4 ? 1.2 : 0
    }
    const stock = linkRuntime().stock({ remaining: st, stockBounds: BOX }, big)!
    const flat = (xy: Float64Array) => Promise.resolve(new Float64Array(xy.length / 2))
    const at = { cutter: big, stepover: 2.5, maxDeviationZ: 2, from: { x: 10, y: 5.5, z: 0 }, to: { x: 10, y: 10, z: 0 }, next: { x: 10.1, y: 10, z: 0 } }
    const nextStretch = Array.from({ length: 61 }, (_, k) => ({ x: 10 + 0.1 * k, y: 10, z: 0 }))
    expect(await finishFloorHop(input(stock, at), flat)).toEqual({ ok: false, refusal: 'bite' })
    expect(await finishFloorHop(input(stock, { ...at, nextStretch }), flat)).toEqual({ ok: false, refusal: 'bite' })
    // Given the planner's own ramp, the microhop comes down onto its start through air instead, and
    // the ramp follows (Pencil after rough: the planner climbed 3.9 mm over corner rest to cross 1-3 mm).
    const ramp = [{ x: 12, y: 10, z: 0, t: 'feed' as const, role: 'lead_in' as const, f: 800 }]
    const onto = await finishFloorHop(input(stock, { ...at, nextStretch, entry: { start: { x: 10.5, y: 10, z: 1.4 }, ramp } }), flat)
    expect(onto.ok && onto.kind).toBe('hop')
    if (!onto.ok) return
    expect(onto.ramp).toEqual(ramp)
    expect(onto.moves.every(m => m.t === 'feed')).toBe(true)
    // Over the 1.5 mm block by the standoff, then down onto the ramp start, never into the rest band.
    expect(onto.moves.map(m => [m.x, m.y, +m.z.toFixed(3)])).toEqual([[10, 5.5, 1.627], [10.5, 10, 1.627], [10.5, 10, 1.4]])
    // A ramp start inside the rest is no way in.
    expect(await finishFloorHop(input(stock, { ...at, entry: { start: { x: 10.5, y: 10, z: 1 }, ramp } }), flat)).toEqual({ ok: false, refusal: 'bite' })
  })

  it('refuses a ridge past maxStayDownDeviationZ and passes past the reach', async () => {
    const stock = stockWith()
    const ridge = (xy: Float64Array) => Promise.resolve(Float64Array.from({ length: xy.length / 2 }, (_, k) => (Math.abs(xy[2 * k + 1] - 8.5) < 0.2 ? 3 : 0)))
    expect(await finishFloorHop(input(stock), ridge)).toEqual({ ok: false, refusal: 'rise' })
    expect(await finishFloorHop(input(stock, { to: { x: 10, y: 12, z: 0 } }), sampler)).toEqual({ ok: false, refusal: 'far' })
  })
})
