// @vitest-environment jsdom
// LATER-13 row B: the heightmap stock is coloured stock left / at part / gouge while it is cut,
// from the part map (row A). These drive the production viewport methods (initStockSim,
// setLiveDeviation, updateStockSimHeights with the simulator's dirty boxes) on a minimal harness,
// as leftoverStockBase.wo2509 does, and read what the viewport hands to Three.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import { HeightmapSimulator } from '../../lib/simulation/HeightmapSimulator'
import { triangleTarget } from '../../lib/simulation/deviationTarget'
import { buildLivePartMap, liveDeviationKind, type LivePartMap } from '../../lib/simulation/livePartMap'
import { getLiveDeviation, resetLiveDeviation, type LiveDeviationStyle } from '../../lib/simulation/liveDeviation'
import { LIVE_PALE_STEPS, liveColourTable } from '../../lib/viewport/liveDeviationColours'
import { DEVIATION_COLORS } from '../../lib/viewport/deviationOverlay'
import { world } from '../fixtures/WO-2947/fixtures'

interface SimViewport {
  initStockSim: CNCViewport['initStockSim']
  updateStockSimHeights: CNCViewport['updateStockSimHeights']
  setLiveDeviation: CNCViewport['setLiveDeviation']
  takeLiveGouge: CNCViewport['takeLiveGouge']
  stockSimGeometry: THREE.BufferGeometry | null
  stockSimTopVertCount: number
}
// Stock 40 x 40 x 30, bottom Z 0. The part: a 20 x 20 block to Z 20 in the middle (10..30).
const CELL = 0.5, N = 80, PART_TOP = 20
function makeViewport(): SimViewport {
  const viewport = Object.create(CNCViewport.prototype)
  const scene = new THREE.Scene()
  Object.assign(viewport, {
    scene, stockGroup: new THREE.Group(), fixedStockBoxes: new Map(), carvedStockGroups: new Map(),
    _stockBounds: { min: new THREE.Vector3(0, 0, 0), max: new THREE.Vector3(40, 40, 30) },
    stockSimGroup: null, stockSimGeometry: null, stockSimNx: 0, stockSimNy: 0, stockSimLayout: null,
    stockSimThreshold: 0, stockSimTopVertCount: 0, voxelSimGroup: null, voxelSimTexture: null,
    voxelSimMaterial: null, voxelSimMesh: null, liveDeviation: null,
  })
  return viewport as SimViewport
}
const STYLE: LiveDeviationStyle = { colours: { gouge: DEVIATION_COLORS.gouge, residual: DEVIATION_COLORS.residual, match: DEVIATION_COLORS.match }, scaleMm: 2 }
async function partMap(): Promise<LivePartMap> {
  const block = new THREE.BoxGeometry(20, 20, PART_TOP); block.translate(20, 20, PART_TOP / 2)
  const target = triangleTarget([block.toNonIndexed()], world)
  const map = await buildLivePartMap(target, { x0: 0, y0: 0, cellMm: CELL, nx: N, ny: N, stockBottomZ: 0 }, { toleranceMm: 0.1 })
  target.dispose()
  return map
}
function newSim(v: SimViewport) {
  const b = v.initStockSim(CELL)!
  expect([b.nx, b.ny, b.cellSize]).toEqual([N, N, CELL])
  return new HeightmapSimulator(b.x0, b.y0, b.nx * b.cellSize, b.ny * b.cellSize, b.stockTop, b.stockBot, b.cellSize)
}
/** A roughing pass to Z 22 over the whole stock, a finish to the part top on its left half, and a
 *  plunge 1 mm into the part at (15, 15): each move synced with its own dirty box, as playback does. */
function play(v: SimViewport, sim: HeightmapSimulator, after?: (step: number) => void): void {
  const moves: Array<[number, number, number]> = []
  for (let y = 0; y <= 40; y += 2) for (let x = 0; x <= 40; x += 4) moves.push([x, y, 22])
  for (let y = 10; y <= 30; y += 2) for (let x = 10; x <= 20; x += 2) moves.push([x, y, PART_TOP])
  moves.push([15, 15, PART_TOP - 1])
  moves.forEach(([x, y, z], step) => { sim.carve(x, y, z, 3); v.updateStockSimHeights(sim.heights, sim.takeDirty()); after?.(step) })
}
const colourOf = (geo: THREE.BufferGeometry, cell: number) => Array.from((geo.getAttribute('color').array as Float32Array).subarray(cell * 12, cell * 12 + 3))
const at = (x: number, y: number) => Math.floor(y / CELL) * N + Math.floor(x / CELL)

describe('LATER-13 live deviation colours on the heightmap stock', () => {
  it('Deviation off leaves the mesh buffers byte-identical, and on never touches them', async () => {
    const map = await partMap()
    const runs = [undefined, 'on', 'on-then-off'] as const
    const out = runs.map(mode => {
      resetLiveDeviation()
      const v = makeViewport(), sim = newSim(v)
      if (mode) v.setLiveDeviation({ map, style: STYLE })
      play(v, sim, step => { if (mode === 'on-then-off' && step === 40) v.setLiveDeviation(null) })
      const geo = v.stockSimGeometry!
      return { pos: Buffer.from((geo.getAttribute('position').array as Float32Array).buffer), nrm: Buffer.from((geo.getAttribute('normal').array as Float32Array).buffer),
        colour: !!geo.getAttribute('color') }
    })
    expect(out.map(o => o.colour)).toEqual([false, true, false])
    for (const o of out.slice(1)) { expect(o.pos.equals(out[0].pos)).toBe(true); expect(o.nrm.equals(out[0].nrm)).toBe(true) }
  }, 60_000)

  it('each cell takes its class colour as it is cut, the same as a whole recolour, and the first gouge is reported', async () => {
    const map = await partMap()
    resetLiveDeviation()
    const v = makeViewport(), sim = newSim(v)
    v.setLiveDeviation({ map, style: STYLE })
    const gougeSteps: number[] = []
    play(v, sim, step => { if (v.takeLiveGouge()) gougeSteps.push(step) })
    const geo = v.stockSimGeometry!
    const table = liveColourTable(STYLE, 0)
    const triple = (t: Float32Array, i = 0) => Array.from(t.subarray(i * 3, i * 3 + 3))
    // The plunge is the only move into the part, and it is reported on that move alone.
    expect(gougeSteps).toEqual([21 * 11 + 11 * 6])
    expect(colourOf(geo, at(15, 15))).toEqual(triple(table.gouge, Math.round(1 * LIVE_PALE_STEPS / 2)))
    expect(colourOf(geo, at(12, 25))).toEqual(triple(table.match)) // finished to the part top
    expect(colourOf(geo, at(25, 25))).toEqual(triple(table.residual, Math.round(2 * LIVE_PALE_STEPS / 2))) // 2 mm left
    expect(colourOf(geo, at(2, 2))).toEqual(triple(table.residual, LIVE_PALE_STEPS)) // 22 mm above the stock bottom: vivid
    // Every top cell agrees with the map's class, the threshold form of the end check (row A).
    const colours = geo.getAttribute('color').array as Float32Array
    const tableOf = { gouge: table.gouge, residual: table.residual, match: table.match }
    for (let k = 0; k < N * N; k++) {
      const kind = liveDeviationKind(map, k, sim.heights[k])
      const c = Array.from(colours.subarray(k * 12, k * 12 + 3))
      const t = tableOf[kind], options = Array.from({ length: t.length / 3 }, (_, i) => triple(t, i).join())
      expect(options).toContain(c.join())
    }
    // Partial updates end where a whole recolour does; walls keep the stock colour.
    const partial = Float32Array.from(colours)
    v.setLiveDeviation(null)
    v.setLiveDeviation({ map, style: STYLE })
    expect(Buffer.from((geo.getAttribute('color').array as Float32Array).buffer).equals(Buffer.from(partial.buffer))).toBe(true)
    const wall = v.stockSimTopVertCount * 3
    expect(Array.from(partial.subarray(wall, wall + 3))).toEqual(Array.from(Float32Array.from(new THREE.Color(getComputedStyleNumber()).toArray())))
    expect(getLiveDeviation().grid?.nx).toBe(N)
  }, 60_000)

  it('a map built on another grid colours nothing', async () => {
    const map = await partMap()
    resetLiveDeviation()
    const v = makeViewport()
    const b = v.initStockSim(1)!
    expect(b.nx).toBe(40)
    v.setLiveDeviation({ map, style: STYLE })
    expect(v.stockSimGeometry!.getAttribute('color')).toBeUndefined()
  })
})

/** The stock colour the viewport reads from the theme (same call as initStockSim). */
function getComputedStyleNumber(): number {
  const v = makeViewport()
  v.initStockSim(CELL)
  return (v as unknown as { stockSimBaseColour: number }).stockSimBaseColour
}
