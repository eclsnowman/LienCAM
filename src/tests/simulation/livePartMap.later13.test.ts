import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
// LATER-13 row A: the live part map classes every cell exactly as the end check does at the
// same stock height (exact stock: no "possible" or "unknown" while playing), so the live
// colours can never show a gouge the end check would not. Each fixture hits one of the end
// check's rules: the chord window (a coarse dome), the sideways rule (a brushed steep flank,
// the knob's flanks), and a sideways probe that misses the part (a cut beside a part edge).
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Matrix4, SphereGeometry } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { useCamStore, setupDisplayPartTurn, setupProvenStockId, smartHeightStockBounds } from '../../store'
import { operationMaterialStockIdOf, operationStockWorldFrame } from '../../store/operationStockInputs'
import { compareDeviation, type ComparisonSurface, type TargetSurface } from '../../lib/simulation/deviationComparison'
import { loadDeviationTarget, triangleTarget } from '../../lib/simulation/deviationTarget'
import { finalStockPlan } from '../../lib/simulation/finalStockPlan'
import { sampleFinalStock } from '../../lib/simulation/finalStockSampler'
import { buildLivePartMap, liveDeviationKind, liveMinRemainingMm, type LivePartMap } from '../../lib/simulation/livePartMap'
import type { Project } from '../../types'
import { world } from '../fixtures/WO-2947/fixtures'

/** WO-3345's coarse dome: a 15 mm sphere cap on an 8 mm block, 24 x 8 facets, and its true top. */
function coarseDome(): BufferGeometry {
  const box = new BoxGeometry(40, 40, 8); box.translate(20, 20, 4)
  const dome = new SphereGeometry(15, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2)
  dome.applyMatrix4(new Matrix4().makeRotationX(Math.PI / 2)); dome.translate(20, 20, 8)
  return mergeGeometries([box, dome].map(g => g.index ? g.toNonIndexed() : g))!
}
const domeTop = (x: number, y: number) => { const r = Math.hypot(x - 20, y - 20); return r < 15 ? 8 + Math.sqrt(225 - r * r) : 8 }

const TOL = 0.1
/** The sim's stock as the end check reads exact stock: bounded, no over-retention. */
function exactStock(x0: number, y0: number, cellMm: number, nx: number, ny: number, minZ: number, topZ: ArrayLike<number>): ComparisonSurface {
  return { frame: world, bounds: { minX: x0, minY: y0, minZ, maxX: x0 + nx * cellMm, maxY: y0 + ny * cellMm, maxZ: 100 },
    cellMm, nx, ny, topZ: Array.from(topZ), quality: { capability: 'point-sample-v1', cellMm, roundingAllowanceMm: 0,
      maxVerticalOverRetentionMm: 0, warnings: [] } }
}
/** Cells whose class differs between the map and compareDeviation at the same stock height. A
 * height within 1e-9 mm of a threshold is skipped: the two forms may round it either way. */
async function mismatches(map: LivePartMap, target: TargetSurface, topZ: ArrayLike<number>) {
  const { x0, y0, cellMm, nx, ny, stockBottomZ } = map.grid
  const end = await compareDeviation(exactStock(x0, y0, cellMm, nx, ny, stockBottomZ, topZ), target,
    { toleranceMm: map.toleranceMm, maxCellMm: cellMm, maxMs: 120_000 })
  expect(end.cells.length).toBe(nx * ny)
  const wrong: { k: number; z: number; end: string; live: string }[] = []
  const kinds = { gouge: 0, residual: 0, match: 0 }
  end.cells.forEach((cell, k) => {
    const z = topZ[k]
    if (Math.abs(z - map.gougeBelowZ[k]) < 1e-9 || Math.abs(z - map.residualAboveZ[k]) < 1e-9) return
    const live = liveDeviationKind(map, k, z)
    kinds[live]++
    if (live !== cell.kind) wrong.push({ k, z, end: cell.kind, live })
  })
  return { wrong, kinds, end }
}

describe('LATER-13 live part map: the end check\'s classes as heights', () => {
  it('a coarse dome (chord window): stock cut true, over, under and noisy classes as the end check does', async () => {
    const target = triangleTarget([coarseDome()], world)
    const grid = { x0: 0, y0: 0, cellMm: 0.5, nx: 80, ny: 80, stockBottomZ: 0 }
    const map = await buildLivePartMap(target, grid, { toleranceMm: TOL })
    let seed = 7
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5)
    const seen = { gouge: 0, residual: 0, match: 0 }
    for (const offset of [0, -0.05, -0.15, -0.6, 0.12, 0.6, 'noise'] as const) {
      const topZ = Array.from({ length: 80 * 80 }, (_, k) => {
        const x = (k % 80 + 0.5) * 0.5, y = (Math.floor(k / 80) + 0.5) * 0.5
        return domeTop(x, y) + (offset === 'noise' ? noise() : offset)
      })
      const { wrong, kinds } = await mismatches(map, target, topZ)
      expect(wrong.slice(0, 5)).toEqual([])
      for (const kind of ['gouge', 'residual', 'match'] as const) seen[kind] += kinds[kind]
    }
    // Every class was exercised, and the window cleared some cells straight-down reads would call red.
    expect(Math.min(seen.gouge, seen.residual, seen.match)).toBeGreaterThan(100)
    target.dispose()
  }, 60_000)

  it('a brushed steep flank is at part (sideways rule); cut 0.2 mm in it is a gouge, as the end check says', async () => {
    // Flank rising 20:1 from (x 10, z 0) to (x 10.5, z 10), flat top beyond (WO-3096 knob waterline fixture).
    const mesh = new BufferGeometry()
    mesh.setAttribute('position', new Float32BufferAttribute([10, 0, 0, 10.5, 0, 10, 10.5, 20, 10, 10, 20, 0,
      10.5, 0, 10, 20, 0, 10, 20, 20, 10, 10.5, 20, 10], 3))
    mesh.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7])
    const target = triangleTarget([mesh], world)
    const map = await buildLivePartMap(target, { x0: 0, y0: 0, cellMm: 0.5, nx: 40, ny: 40, stockBottomZ: 0 }, { toleranceMm: TOL })
    // The cell at x 10.25 (flank z 5): a cutter brushing the flank leaves 4.3 (0.035 mm sideways,
    // 0.7 straight down); one cutting in leaves 1.
    const rim = 20 * 40 + 20
    for (const [z, kind] of [[4.3, 'match'], [1, 'gouge']] as const) {
      const topZ = new Float64Array(40 * 40).fill(10); topZ[rim] = z
      const { wrong, end } = await mismatches(map, target, topZ)
      expect(end.cells[rim].kind).toBe(kind)
      expect(liveDeviationKind(map, rim, z)).toBe(kind)
      expect(wrong).toEqual([])
    }
    target.dispose()
  })

  it('a cut beside the part edge is no gouge where a sideways probe misses the part', async () => {
    // A 10 mm block over x 0..10; tolerance 0.3 reaches past its edge from the last cell (x 9.75).
    const mesh = new BufferGeometry()
    mesh.setAttribute('position', new Float32BufferAttribute([0, 0, 10, 10, 0, 10, 10, 20, 10, 0, 20, 10], 3))
    mesh.setIndex([0, 1, 2, 0, 2, 3])
    const target = triangleTarget([mesh], world)
    const map = await buildLivePartMap(target, { x0: 0, y0: 0, cellMm: 0.5, nx: 30, ny: 40, stockBottomZ: 0 }, { toleranceMm: 0.3 })
    const topZ = new Float64Array(30 * 40).fill(9)
    const { wrong, end } = await mismatches(map, target, topZ)
    const edge = 20 * 30 + 19, inside = 20 * 30 + 10
    expect([end.cells[edge].kind, end.cells[inside].kind]).toEqual(['match', 'gouge'])
    expect(map.gougeBelowZ[edge]).toBe(-Infinity)
    expect(wrong).toEqual([])
    target.dispose()
  })
})

describe('LATER-13 live part map on example 06 knob (production load, end check sampling)', () => {
  it('builds in under 2 s at 0.5 mm, matches the end check on every cell, and reads no false least-left', async () => {
    const text = readFileSync(fixturePath('examples/06-knob-handwheel/knob-handwheel.camproject'), 'utf8')
    const stored = JSON.parse(text) as Project
    await useCamStore.getState().loadProjectFromFile(text)
    // As WO-3096's knob suite: the stored moves and status, never regenerated.
    useCamStore.setState(state => ({ project: { ...state.project, setups: state.project.setups.map(setup => ({
      ...setup, operations: setup.operations.map(op => {
        const saved = stored.setups.find(s => s.id === setup.id)!.operations.find(candidate => candidate.id === op.id)!
        return { ...op, status: saved.status, toolpathMoves: saved.toolpathMoves }
      }) })) } }))
    const project = useCamStore.getState().project
    const setup = project.setups.find(s => s.id === project.activeSetupId)!, stockId = project.stocks![0].id
    const frame = operationStockWorldFrame(project.id)
    const signal = new AbortController().signal
    const target = await loadDeviationTarget(project, stockId, frame, signal, geo => setupDisplayPartTurn(project, setup, geo))
    const b = smartHeightStockBounds(project, stockId)!
    const plan = finalStockPlan(project, setup, useCamStore.getState().toolLibrary, { stockId,
      stockIdOf: op => operationMaterialStockIdOf(project, op, () => setupProvenStockId(setup, project)) })
    expect(plan.waiting).toEqual([])
    const surface = await sampleFinalStock(plan.operations, { frame, cellMm: 0.5,
      bounds: { minX: b.min.x, minY: b.min.y, minZ: b.min.z, maxX: b.max.x, maxY: b.max.y, maxZ: b.max.z } })
    const grid = { x0: b.min.x, y0: b.min.y, cellMm: surface.cellMm, nx: surface.nx, ny: surface.ny, stockBottomZ: b.min.z }
    const map = await buildLivePartMap(target, grid, { toleranceMm: TOL })
    expect(map.elapsedMs).toBeLessThan(2000)

    // The end check on the same stock heights, read as exact stock (as the sim's stock is).
    const end = await compareDeviation({ ...surface, frame: target.frame, quality: { ...surface.quality, maxVerticalOverRetentionMm: 0 } },
      target, { toleranceMm: TOL, maxCellMm: surface.cellMm, maxMs: 120_000 })
    expect(end.cells.length).toBe(grid.nx * grid.ny)
    const wrong: number[] = []
    let flankCleared = 0, endLeast: number | null = null
    end.cells.forEach((cell, k) => {
      // A last partial column/row is centred inside the stock by the sampler, the sim centres it a full cell in.
      if (cell.width < grid.cellMm - 1e-9 || cell.height < grid.cellMm - 1e-9) return
      const z = surface.topZ[k]
      if (liveDeviationKind(map, k, z) !== cell.kind) wrong.push(k)
      // #2513's rule: a non-gouge part cell more than the tolerance below straight down is cleared.
      if (cell.targetZ === null || cell.upperMm === null) return
      if (cell.kind !== 'gouge' && cell.upperMm < -TOL) { flankCleared++; return }
      if (endLeast === null || cell.upperMm < endLeast) endLeast = cell.upperMm
    })
    expect(wrong.slice(0, 5)).toEqual([])
    expect(end.counts.gouge).toBe(0)
    // The knob's steep flanks are what the sideways rule clears: drop it and these read red.
    expect(flankCleared).toBeGreaterThanOrEqual(20)
    const heights = Float64Array.from(surface.topZ)
    for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) {
      const c = end.cells[j * grid.nx + i]
      if (c.width < grid.cellMm - 1e-9 || c.height < grid.cellMm - 1e-9) heights[j * grid.nx + i] = NaN
    }
    const least = liveMinRemainingMm(map, heights)
    expect(least).toBeCloseTo(endLeast!, 9)
    // Main read -10.99 mm here with no gouge; cleared flank cells are not stock left.
    expect(least!).toBeGreaterThan(-0.1)
    target.dispose()
  }, 180_000)
})
