// WO-3332: the Stock boundary clears the stock that is not the part. At a level,
// the part at and above it is an island; free cells it encloses there (a pocket,
// a through hole) are open from above and cleared; the outline never crosses
// into the part. Fix round 1: the depth is cut in runs split at the part's flat
// faces, so the top skin, an open pocket and the ring around the part are all cleared.
import { describe, expect, it } from 'vitest'
import {
  compileStockOutlineTarget,
  stockClearRunIslandsHeld,
  stockClearRuns,
  stockFreeRegion,
  stockPartFloorLevels,
  type StockOutlineMesh,
} from '../../lib/cam/smartHeights/planarRoughStockOutline'

function box(min: [number, number, number], max: [number, number, number]): StockOutlineMesh {
  const positions: number[] = []
  for (const z of [min[2], max[2]]) for (const y of [min[1], max[1]]) for (const x of [min[0], max[0]]) positions.push(x, y, z)
  return {
    positions,
    indices: [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5],
  }
}

function area(points: Array<{ x: number; y: number }>): number {
  let twice = 0
  points.forEach((a, index) => {
    const b = points[(index + 1) % points.length]
    twice += a.x * b.y - b.x * a.y
  })
  return twice / 2
}

function inside(point: { x: number; y: number }, polygon: Array<{ x: number; y: number }>): boolean {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j]
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

const stock = { minX: 0, minY: 0, maxX: 100, maxY: 60 }

describe('WO-3332: stock free region around the part', () => {
  it('a block in the middle of the stock is one island inside one outer', () => {
    const region = stockFreeRegion({ stock, meshes: [box([20, 10, 0], [80, 50, 20])], bottomZ: 0, cellMm: 0.5 })
    const outers = region.loops.filter(loop => loop.kind === 'outer')
    const islands = region.loops.filter(loop => loop.kind === 'island')
    expect(outers).toHaveLength(1)
    expect(islands).toHaveLength(1)
    expect(area(outers[0].points)).toBeCloseTo(6000, 6)
    expect(area(islands[0].points)).toBeLessThan(0)
    // Conservative: the island holds the whole part and at most one cell more on each side.
    const xs = islands[0].points.map(point => point.x)
    const ys = islands[0].points.map(point => point.y)
    expect(Math.min(...xs)).toBeLessThanOrEqual(20)
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(19.5)
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(80)
    expect(Math.max(...xs)).toBeLessThanOrEqual(80.5)
    expect(Math.min(...ys)).toBeLessThanOrEqual(10)
    expect(Math.max(...ys)).toBeGreaterThanOrEqual(50)
    expect(region.freeAreaMm2).toBeCloseTo(6000 + area(islands[0].points), 6)
    expect(region.freeAreaMm2).toBeGreaterThan(6000 - 2400 - 200)
  })

  it('a block flush with one stock side leaves one outer that wraps it, no island', () => {
    const region = stockFreeRegion({ stock, meshes: [box([0, 0, 0], [80, 60, 20])], bottomZ: 0, cellMm: 0.5 })
    expect(region.loops).toHaveLength(1)
    expect(region.loops[0].kind).toBe('outer')
    const xs = region.loops[0].points.map(point => point.x)
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(80)
    expect(Math.max(...xs)).toBe(100)
  })

  it('with a margin the outer reaches past the stock edge, and only stock area counts as free', () => {
    // A 5 mm ring of stock around the part: narrower than a 6 mm cutter kept inside the stock.
    const ring = { minX: -5, minY: -5, maxX: 85, maxY: 65 }
    const region = stockFreeRegion({ stock: ring, meshes: [box([0, 0, 0], [80, 60, 20])], bottomZ: 0, outsideMarginMm: 3.1, cellMm: 0.1 })
    const outer = region.loops.find(loop => loop.kind === 'outer')!
    expect(Math.min(...outer.points.map(point => point.x))).toBeCloseTo(-8.1, 6)
    expect(Math.max(...outer.points.map(point => point.y))).toBeCloseTo(68.1, 6)
    const island = region.loops.find(loop => loop.kind === 'island')!
    expect(inside({ x: 40, y: 30 }, island.points)).toBe(true)
    expect(inside({ x: -2, y: 30 }, island.points)).toBe(false)
    // Free material is the ring inside the stock only (90 x 70 - 80 x 60), less at most a cell around the part.
    expect(region.freeAreaMm2).toBeLessThanOrEqual(90 * 70 - 80 * 60 + 1e-6)
    expect(region.freeAreaMm2).toBeGreaterThan(90 * 70 - 80.4 * 60.4)
    // A part that fills its stock still leaves nothing inside it, however wide the margin.
    const full = stockFreeRegion({ stock, meshes: [box([0, 0, 0], [100, 60, 20])], bottomZ: 0, outsideMarginMm: 3.1, cellMm: 0.5 })
    expect(full.freeAreaMm2).toBe(0)
  })

  it('a part that fills the stock leaves nothing to clear', () => {
    const region = stockFreeRegion({ stock, meshes: [box([0, 0, 0], [100, 60, 20])], bottomZ: 0 })
    expect(region.loops).toEqual([])
    expect(region.freeAreaMm2).toBe(0)
  })

  it('a part across the full stock width splits the region into two outers', () => {
    const region = stockFreeRegion({ stock, meshes: [box([40, 0, 0], [60, 60, 20])], bottomZ: 0, cellMm: 0.5 })
    expect(region.loops.map(loop => loop.kind)).toEqual(['outer', 'outer'])
  })

  it('a ring part\'s opening is open from above: it is its own piece, cleared, and the frame stays an island', () => {
    // A square frame: four bars around a 20 x 20 opening at the stock centre.
    // Fix round 1 (architect): every bit of stock that is not the part is cleared;
    // the opening has no part above it, so it is no longer filled.
    const meshes = [
      box([30, 10, 0], [70, 20, 20]), box([30, 40, 0], [70, 50, 20]),
      box([30, 10, 0], [40, 50, 20]), box([60, 10, 0], [70, 50, 20]),
    ]
    const region = stockFreeRegion({ stock, meshes, bottomZ: 0, cellMm: 0.5 })
    const outers = region.loops.filter(loop => loop.kind === 'outer')
    expect(outers).toHaveLength(2)
    const opening = outers.find(loop => Math.abs(area(loop.points)) < 1000)!
    expect(inside({ x: 50, y: 30 }, opening.points)).toBe(true)
    expect(inside({ x: 35, y: 30 }, opening.points)).toBe(false)
    expect(area(opening.points)).toBeGreaterThanOrEqual(19 * 19)
    expect(area(opening.points)).toBeLessThanOrEqual(20 * 20)
    const island = region.loops.find(loop => loop.kind === 'island')!
    expect(island.component).not.toBe(opening.component)
    expect(inside({ x: 35, y: 30 }, island.points)).toBe(true)
  })

  it('part below the Bottom of cut is not in the way; a boss above it is', () => {
    // A 100 x 60 x 5 base filling the stock with a 20 x 20 boss to Z 15.
    const meshes = [box([0, 0, 0], [100, 60, 5]), box([40, 20, 5], [60, 40, 15])]
    const atBase = stockFreeRegion({ stock, meshes, bottomZ: 0, cellMm: 0.5 })
    expect(atBase.freeAreaMm2).toBe(0)
    const onBase = stockFreeRegion({ stock, meshes, bottomZ: 5, cellMm: 0.5 })
    const island = onBase.loops.find(loop => loop.kind === 'island')!
    expect(inside({ x: 50, y: 30 }, island.points)).toBe(true)
    expect(onBase.freeAreaMm2).toBeGreaterThan(6000 - 400 - 100)
  })

  it('the outline never reaches into a rotated part', () => {
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6)
    const local = box([-15, -10, 0], [15, 10, 20])
    const positions = Array.from(local.positions)
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1]
      positions[i] = 50 + x * c - y * s
      positions[i + 1] = 30 + x * s + y * c
    }
    const region = stockFreeRegion({ stock, meshes: [{ positions, indices: local.indices }], bottomZ: 0, cellMm: 0.25 })
    const island = region.loops.find(loop => loop.kind === 'island')!
    // Every corner of the part is inside or on the island outline.
    for (let i = 0; i < 12; i += 3) {
      const corner = { x: positions[i], y: positions[i + 1] }
      const nudged = { x: corner.x + (50 - corner.x) * 1e-6, y: corner.y + (30 - corner.y) * 1e-6 }
      expect(inside(nudged, island.points)).toBe(true)
    }
  })

  it('compiles a scalar floor over the stock with no keep-out regions', () => {
    const { runs } = stockClearRuns({ stock, meshes: [box([20, 10, 0], [80, 50, 20])], topZ: 20, bottomZ: 0, cellMm: 1 })
    const compiled = compileStockOutlineTarget({
      stock: {
        stockId: 'stock-1', artifactId: 'stock-box:stock-1', fingerprint: 'f',
        boundsMachineMm: { minX: 0, minY: 0, minZ: 0, maxX: 100, maxY: 60, maxZ: 20 },
      },
      materialArtifactId: 'stock-box:stock-1',
      targets: [{ geometryId: 'part-1', fingerprint: 'p', boundsMachineMm: { minX: 20, minY: 10, minZ: -1, maxX: 80, maxY: 50, maxZ: 25 } }],
      floorMachineMm: 0,
      floorSource: 'part_base',
      runs,
    })
    expect(compiled.evidence).toMatchObject({
      stockId: 'stock-1', materialArtifactId: 'stock-box:stock-1', targetGeometryIds: ['part-1'],
      floorMachineMm: 0, keepOutRegions: [], representation: 'prismatic-height-regions-v1',
    })
    // The target evidence is the part's in-stock portion.
    expect(compiled.targets[0].boundsMachineMm).toEqual({ minX: 20, minY: 10, minZ: 0, maxX: 80, maxY: 50, maxZ: 20 })
  })
})

describe('WO-3332 fix round 1: the depth is cut in runs, each on the part at and above its floor', () => {
  // test_fixtures/brep/fix_block_pocket.step's shape, from boxes: an 80 x 60 block
  // with its top at Z 20, a 50 x 30 pocket (x 15..65, y 15..45) to a floor at Z 12,
  // and a 12 x 8 boss in the pocket standing back up to Z 20.
  const blockWithPocket = (top = 20, floor = 12): StockOutlineMesh[] => [
    box([0, 0, 0], [80, 60, floor]),
    box([0, 0, floor], [80, 15, top]), box([0, 45, floor], [80, 60, top]),
    box([0, 15, floor], [15, 45, top]), box([65, 15, floor], [80, 45, top]),
    box([34, 26, floor], [46, 34, top]),
  ]
  const tallStock = { minX: -5, minY: -5, maxX: 85, maxY: 65 }

  /** True when a point of the run's region (inside its outer, outside its islands) lies inside the box. */
  function reaches(loops: Array<{ kind: string; points: Array<{ x: number; y: number }> }>, b: { minX: number; minY: number; maxX: number; maxY: number }): boolean {
    const outer = loops.find(loop => loop.kind === 'outer')!
    const islands = loops.filter(loop => loop.kind === 'island')
    for (let i = 0; i <= 40; i += 1) {
      for (let j = 0; j <= 40; j += 1) {
        const point = { x: b.minX + ((b.maxX - b.minX) * i) / 40, y: b.minY + ((b.maxY - b.minY) * j) / 40 }
        if (inside(point, outer.points) && !islands.some(island => inside(point, island.points))) return true
      }
    }
    return false
  }

  it('the floors are the part\'s flat faces between the Bottom of cut and the stock top', () => {
    expect(stockPartFloorLevels(blockWithPocket(), 0, 25)).toEqual([20, 12])
    // A face at the stock top or at the Bottom of cut is no floor of its own.
    expect(stockPartFloorLevels(blockWithPocket(), 0, 20)).toEqual([12])
    expect(stockPartFloorLevels(blockWithPocket(), 12, 25)).toEqual([20])
  })

  it('a block with a pocket under a taller stock: top skin, then the ring to the base and the pocket to its floor', () => {
    const { runs } = stockClearRuns({
      stock: tallStock, meshes: blockWithPocket(), topZ: 25, bottomZ: 0, floorStockMm: 0.5, cellMm: 0.25,
    })
    expect(runs.map(run => [run.topZ, run.bottomZ])).toEqual([[25, 20], [20.5, 0], [20.5, 12]])
    const [skin, ring, pocket] = runs
    // The top skin: the whole stock, no island - the part's top is cleared down to (floor stock above) Z 20.
    expect(skin.loops.map(loop => loop.kind)).toEqual(['outer'])
    expect(reaches(skin.loops, { minX: 0, minY: 0, maxX: 80, maxY: 60 })).toBe(true)
    // The ring around the block, from the top skin's floor down to the part base: the block is its island.
    expect(ring.loops.map(loop => loop.kind)).toEqual(['outer', 'island'])
    expect(reaches(ring.loops, { minX: 0, minY: 0, maxX: 80, maxY: 60 })).toBe(false)
    expect(reaches(ring.loops, { minX: -4.9, minY: -4.9, maxX: -0.3, maxY: 64.9 })).toBe(true)
    // The pocket, down to its floor: open around the boss, never into a wall or the boss.
    expect(pocket.loops.map(loop => loop.kind)).toEqual(['outer', 'island'])
    expect(reaches(pocket.loops, { minX: 16, minY: 16, maxX: 33, maxY: 44 })).toBe(true)
    for (const solid of [
      { minX: 0, minY: 0, maxX: 80, maxY: 15 }, { minX: 0, minY: 45, maxX: 80, maxY: 60 },
      { minX: 0, minY: 0, maxX: 15, maxY: 60 }, { minX: 65, minY: 0, maxX: 80, maxY: 60 },
      { minX: 34, minY: 26, maxX: 46, maxY: 34 },
    ]) expect(reaches(pocket.loops, solid)).toBe(false)
    expect(runs.every(stockClearRunIslandsHeld)).toBe(true)
  })

  it('a plain block shorter than its stock clears its top skin, then the ring', () => {
    const { runs } = stockClearRuns({
      stock, meshes: [box([20, 10, 0], [80, 50, 15])], topZ: 20, bottomZ: 0, cellMm: 0.5,
    })
    expect(runs.map(run => [run.topZ, run.bottomZ])).toEqual([[20, 15], [15, 0]])
    expect(runs[0].loops.map(loop => loop.kind)).toEqual(['outer'])
    expect(reaches(runs[0].loops, { minX: 20, minY: 10, maxX: 80, maxY: 50 })).toBe(true)
    expect(reaches(runs[1].loops, { minX: 20, minY: 10, maxX: 80, maxY: 50 })).toBe(false)
  })

  it('a part with no floor between its base and the stock top is one run, the ring around it', () => {
    const { runs } = stockClearRuns({ stock, meshes: [box([20, 10, 0], [80, 50, 20])], topZ: 20, bottomZ: 0, cellMm: 0.5 })
    expect(runs.map(run => [run.topZ, run.bottomZ])).toEqual([[20, 0]])
    expect(runs[0].loops.map(loop => loop.kind)).toEqual(['outer', 'island'])
  })

  it('an island whose centre falls outside its concave piece is reported, never sent', () => {
    const square = (x0: number, y0: number, x1: number, y1: number) =>
      [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
    // A C-shaped piece (open to the right) holding a C-shaped island whose centre is in the mouth.
    const cOuter = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 30 }, { x: 0, y: 30 }]
    const cIsland = [{ x: 2, y: 2 }, { x: 2, y: 28 }, { x: 28, y: 28 }, { x: 28, y: 22 }, { x: 8, y: 22 }, { x: 8, y: 8 }, { x: 28, y: 8 }, { x: 28, y: 2 }]
    expect(stockClearRunIslandsHeld({ topZ: 1, bottomZ: 0, loops: [
      { kind: 'outer', points: cOuter, component: 0 }, { kind: 'island', points: cIsland, component: 0 },
    ] })).toBe(false)
    expect(stockClearRunIslandsHeld({ topZ: 1, bottomZ: 0, loops: [
      { kind: 'outer', points: square(0, 0, 30, 30), component: 0 }, { kind: 'island', points: square(10, 10, 20, 20).reverse(), component: 0 },
    ] })).toBe(true)
  })
})
