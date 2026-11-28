import { stockClearRuns } from '../../lib/cam/smartHeights/planarRoughStockOutline'
import { isClosedStockMesh, stockVolumeInFrame } from '../../lib/geometry/stockShape'
import { expect, it } from 'vitest'
import { ExtrudeGeometry, Shape } from 'three'
import type { FixedStockItem, Project, Setup, StockShape } from '../../types'
import { stockBounds, stockVolume } from '../../kernel/world/stock'
import { syncFixedStocksToPhysical } from '../../store/dispatchSeam'
import { buildOperationStockInputs } from '../../store/operationStockInputs'
import { createConservativeStockColumns } from '../../lib/cam/stockState'
import { HeightmapSimulator } from '../../lib/simulation/HeightmapSimulator'
import { VoxelSimulator } from '../../lib/simulation/VoxelSimulator'
import { replayDetail } from '../../lib/simulation/simDetail'
import { ZDexelField } from '../../cam3d/stock'
import { cutRegionAt } from '../../cam3d/rough/cutRegion'
import { ensureGeom2dReady } from '../../cam3d/geom2d'
import { buildStockSimTopology } from '../../lib/viewport/stockSimMesh'

// The same 20 x 20 x 10 envelope: the low half of this captured blank is 5 mm high.
function stepped(): StockShape {
  const outline = new Shape()
  outline.moveTo(0, 0); outline.lineTo(20, 0); outline.lineTo(20, 10)
  outline.lineTo(10, 10); outline.lineTo(10, 5); outline.lineTo(0, 5); outline.closePath()
  const mesh = new ExtrudeGeometry(outline, { depth: 20, bevelEnabled: false })
  const positions = Array.from(mesh.attributes.position.array)
  // Extrude's XY section becomes XZ, with extrusion along Y.
  for (let k = 0; k < positions.length; k += 3) [positions[k + 1], positions[k + 2]] = [positions[k + 2], positions[k + 1]]
  return { kind: 'mesh', positions, indices: positions.map((_, i) => i).slice(0, positions.length / 3), sourceName: 'Stepped blank' }
}

it('uses the selected blank for material, roughing regions, both playback engines and rewind', async () => {
  await ensureGeom2dReady()
  const min = { x: 30, y: -15, z: 2 }, max = { x: 50, y: 5, z: 12 }
  const bounds = { minX: min.x, minY: min.y, minZ: min.z, maxX: max.x, maxY: max.y, maxZ: max.z }
  const setup = { id: 'setup', wcs: { stockId: 'blank' }, stock: { type: 'rectangular' }, operations: [] } as unknown as Setup
  const cases: { shape?: StockShape; volume: number }[] = [
    { shape: { kind: 'cylinder' }, volume: Math.PI * 1000 },
    { shape: { kind: 'cylinder', innerDiameter: 10 }, volume: Math.PI * 750 },
    { shape: stepped(), volume: 3000 },
  ]
  for (const sample of cases) {
    const fixed: FixedStockItem = { id: 'blank', name: 'Blank', width: 20, height: 20, depth: 10, position: min, shape: sample.shape }
    const stocks = syncFixedStocksToPhysical([], [fixed])!
    const project = { id: 'shape-project', stocks, sceneStock: { mode: 'fixed', fixedStocks: [fixed] }, geometry: [], setups: [setup] } as unknown as Project
    // Material belongs to the operation domain even when the WCS names another fixture.
    const initial = buildOperationStockInputs({ epoch: 'shape-test', project, setup: { ...setup, wcs: { ...setup.wcs, stockId: 'wcs-fixture' } }, toolLibrary: [], stockId: 'blank', stockBounds: { min, max }, stockIdOf: () => 'blank', resultIsCurrent: () => true }).initial
    const volume = stockVolume(project, setup)
    expect(initial.volume).toEqual(volume)
    const local = stockVolumeInFrame(volume, min, 0)
    if (local) expect(local.min).toEqual({ x: 0, y: 0, z: 0 })
    if (sample.shape?.kind === 'mesh') expect(isClosedStockMesh(sample.shape.positions, sample.shape.indices)).toBe(true)
    const runs = stockClearRuns({ stock: bounds, volume, meshes: [], topZ: max.z, bottomZ: min.z, cellMm: 0.25 })
    expect(runs.runs.length).toBeGreaterThan(0)
    if (sample.shape?.kind === 'cylinder') expect(runs.freeAreaMm2).toBeLessThan(350)
    if (sample.shape?.kind === 'mesh') expect(runs.runs.some(run => run.bottomZ === min.z + 5)).toBe(true)
    expect(stockBounds(project, setup)).not.toHaveProperty('line')
    const cell = 0.25
    const proof = createConservativeStockColumns(bounds, cell, 100_000, initial.volume)
    const rough = ZDexelField.fromStock(bounds, cell, volume)
    const sim = new HeightmapSimulator(min.x, min.y, 20, 20, max.z, min.z, cell, volume)
    const measured = [...sim.heights].reduce((sum, z) => sum + (z - min.z) * cell * cell, 0)
    expect(Math.abs(measured - sample.volume) / sample.volume).toBeLessThan(0.06)
    expect([...rough.top]).toEqual([...sim.heights])
    expect([...proof.topZ]).toEqual([...sim.heights])
    const baseline = sim.snapshot()
    sim.sweepMove(min.x + 10, min.y + 10, min.z + 4, min.x + 10, min.y + 10, min.z + 4, 20)
    const removed = measured - [...sim.heights].reduce((sum, z) => sum + (z - min.z) * cell * cell, 0)
    const expectedRemoved = sample.shape?.kind === 'mesh' ? 1400 : sample.volume * 0.6
    expect(Math.abs(removed - expectedRemoved) / expectedRemoved).toBeLessThan(0.06)
    sim.reset(); expect(sim.snapshot()).toEqual(baseline)
    expect(replayDetail({ x0: min.x, y0: min.y, width: 20, height: 20, cellSize: cell, stockTop: max.z, stockBot: min.z, volume, cuts: [] }).heights).toEqual(baseline)
    const voxel = new VoxelSimulator({ x0: min.x, y0: min.y, z0: min.z, x1: max.x, y1: max.y, z1: max.z }, 0.5, 100_000, [], volume)
    const material = [...voxel.field.data].filter(v => v > 0).length * 0.5 ** 3
    expect(Math.abs(material - sample.volume) / sample.volume).toBeLessThan(0.02)
    const voxBaseline = voxel.snapshot()
    voxel.sweepMove({ x: min.x + 10, y: min.y + 10, z: min.z + 4 }, { x: min.x + 10, y: min.y + 10, z: min.z + 4 }, { type: 'flat_end_mill', diameter: 40 })
    const removedVoxels = material - [...voxel.field.data].filter(v => v > 0).length * 0.5 ** 3
    expect(Math.abs(removedVoxels - expectedRemoved) / expectedRemoved).toBeLessThan(0.02)
    voxel.reset(); expect(voxel.snapshot()).toEqual(voxBaseline)
    if (sample.shape?.kind === 'cylinder') {
      expect(rough.top[0]).toBe(min.z)
      if (sample.shape.innerDiameter) expect(rough.top[rough.colIndex(40, 40)]).toBe(min.z)
      const emptyPart = ZDexelField.fromColumnTops({ originX: min.x, originY: min.y, nx: rough.nx, ny: rough.ny, cell }, new Float32Array(rough.nx * rough.ny).fill(min.z), min.z)
      const rings = await cutRegionAt(rough, emptyPart, min.z + 1)
      const area = rings.reduce((sum, ring) => {
        let a = 0
        for (let k = 0; k < ring.length; k += 2) { const n = (k + 2) % ring.length; a += ring[k] * ring[n + 1] - ring[n] * ring[k + 1] }
        return sum + a / 2
      }, 0)
      expect(area).toBeLessThan(350)
      const layout = buildStockSimTopology(rough.nx, rough.ny, cell, cell, min.x, min.y, min.z, baseline)
      expect(new Set(layout.topIndices.slice(0, 6)).size).toBe(1)
      expect(new Set(layout.wallIndices.slice(0, 6)).size).toBe(1)
    }
  }
})
