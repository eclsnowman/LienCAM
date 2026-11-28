// @vitest-environment jsdom
// WO-3332: 2D Adaptive / Pocket with Boundary = Stock just works. On a block
// with a pocket, a plain block smaller than its stock and an STL part, the
// Smart Bottom of cut (the part's base) clears the stock that is not the part,
// the part standing as an island at every depth. Where nothing can be cleared
// the operation says so in two short lines. Driven through the production store
// entry points (preview and compute); the STEP facts come from the real OCCT
// kernel on the committed fixtures.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaticRoughTargetFacts } from '../../lib/cam/geometry/occt/model/types'
import { buildPlanarRoughSmartHeightIntent } from '../../lib/cam/smartHeights'
import type {
  BoundingBox,
  HeightIntentV1,
  ImportedGeometry,
  Operation,
  PhysicalStock,
  Project,
  SceneStock,
  Setup,
  Tool,
  Vec3,
  WCS,
} from '../../types'
import { typedMock } from '../support/typedMock'
import en from '../../i18n/locales/en/stock-boundary.wo3332'
import de from '../../i18n/locales/de/stock-boundary.wo3332'
import es from '../../i18n/locales/es/stock-boundary.wo3332'
import fr from '../../i18n/locales/fr/stock-boundary.wo3332'

const { derivePrismaticRoughTarget, deriveCylinders, readStl, readStep } = vi.hoisted(() => ({
  derivePrismaticRoughTarget: vi.fn<(geoId: string) => Promise<PrismaticRoughTargetFacts>>(),
  deriveCylinders: vi.fn().mockResolvedValue([]),
  readStl: vi.fn(),
  readStep: vi.fn(),
}))

vi.mock('../../lib/cam/geometry/occt/model/modelClient', async (importOriginal) => typedMock<typeof import('../../lib/cam/geometry/occt/model/modelClient')>({
  ...(await importOriginal<typeof import('../../lib/cam/geometry/occt/model/modelClient')>()),
  derivePrismaticRoughTarget,
  deriveCylinders,
}))

// The part's shape as the viewport draws it: an STL is read from its bytes; a
// STEP display mesh is not cached in jsdom, so its box stands in (exact for a
// block) unless a case hands over the display mesh itself.
vi.mock('../../lib/workholding/shapes', async (importOriginal) => typedMock<typeof import('../../lib/workholding/shapes')>({
  ...(await importOriginal<typeof import('../../lib/workholding/shapes')>()),
  cachedWorkholdingShapeReader: { stl: readStl, step: readStep },
}))

import { useCamStore } from '../../store'
import { _resetOcctModelForTest, loadOcctModel } from '../../lib/cam/geometry/occt/model/loader'
import { readStepShape } from '../../lib/cam/geometry/occt/model/core'
import { prismaticRoughTargetFacts } from '../../lib/cam/geometry/occt/model/derive'

const here = dirname(fileURLToPath(import.meta.url))
/* eslint-disable @typescript-eslint/no-explicit-any */
;(globalThis as any).require ??= createRequire(import.meta.url)
;(globalThis as any).__dirname ??= here
;(globalThis as any).__filename ??= fileURLToPath(import.meta.url)
/* eslint-enable @typescript-eslint/no-explicit-any */
const wasmPath = join(here, '../../lib/cam/geometry/occt/model/vendor/occt-model.wasm')
const fixtureDir = join(here, '../../../test_fixtures/brep')

function bbox(min: Vec3, max: Vec3): BoundingBox {
  return {
    min: { ...min }, max: { ...max },
    size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
    center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
  }
}

function boxMesh(min: [number, number, number], max: [number, number, number]) {
  const positions: number[] = []
  for (const z of [min[2], max[2]]) for (const y of [min[1], max[1]]) for (const x of [min[0], max[0]]) positions.push(x, y, z)
  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array([0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5]),
  }
}

const stock: PhysicalStock = {
  id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: bbox({ x: 0, y: 0, z: 0 }, { x: 100, y: 60, z: 20 }),
  position: { x: 0, y: 0, z: 0 },
} as PhysicalStock

function part(overrides: Partial<ImportedGeometry>): ImportedGeometry {
  return {
    id: 'part-1', name: 'Block', filename: 'block.step', type: 'brep', format: 'step',
    boundingBox: bbox({ x: 0, y: 0, z: 0 }, { x: 100, y: 60, z: 20 }),
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    loaded: true, stockId: stock.id, loops: [], layers2d: [],
    ...overrides,
  } as ImportedGeometry
}

const blockWithPocket = () => part({
  name: 'BlockPocket', filename: 'fix_block_pocket.step',
  boundingBox: bbox({ x: 0, y: 0, z: 0 }, { x: 80, y: 60, z: 20 }),
})
const smallBlock = () => part({
  name: 'SmallBlock', boundingBox: bbox({ x: 20, y: 10, z: 0 }, { x: 80, y: 50, z: 20 }),
})
const stlBlock = () => part({
  name: 'BlockSTL', filename: 'block.stl', type: 'mesh', format: 'stl',
  // The STL display frame is centred in X and Y with its bottom on Z 0.
  boundingBox: bbox({ x: -20, y: -15, z: 0 }, { x: 20, y: 15, z: 20 }),
  position: { x: 50, y: 30, z: 0 },
})

const safetyIntent: Pick<HeightIntentV1, 'clearance' | 'retract' | 'feed'> = {
  clearance: { reference: 'wcs_plane', offset: 30, provenance: 'user' },
  retract: { reference: 'wcs_plane', offset: 25, provenance: 'user' },
  feed: { reference: 'wcs_plane', offset: 22, provenance: 'user' },
}

function operation(
  type: 'pocket_2d' | 'adaptive_clearing_2d',
  extra: { floorStockToLeave?: number; stockBottomOfCutWcsMm?: number } = {},
): Operation {
  return {
    id: `${type}-1`, name: 'Clear stock', type, enabled: true, status: 'pending',
    toolId: 'tool-1', geometrySelections: [],
    heights: {
      clearanceHeight: -999, clearanceHeightMode: 'absolute',
      retractHeight: -999, feedHeight: -999,
      topHeight: -999, topHeightMode: 'absolute',
      bottomHeight: -999, bottomHeightMode: 'absolute',
    },
    smartHeight: {
      kind: 'smart_v2',
      intent: buildPlanarRoughSmartHeightIntent({
        setupId: 'setup-1', operationType: type, safetyIntent, mode: 'stock_rough', stockId: stock.id,
      }),
    },
    passes: {
      stepdown: 2, stepover: 2, stockToLeave: 0,
      floorStockToLeave: extra.floorStockToLeave ?? 0, finishPasses: 0, springPasses: 0,
    },
    linking: {
      entryType: 'plunge', rampAngle: 0, rampLength: 0,
      leadInRadius: 0, leadOutRadius: 0,

    },
    params: {
      boundarySource: 'stock', geometryId: '', loopIds: [],
      ...(extra.stockBottomOfCutWcsMm === undefined ? {} : { stockBottomOfCutWcsMm: extra.stockBottomOfCutWcsMm }),
    },
  } as unknown as Operation
}

function setup(op: Operation): Setup {
  return {
    id: 'setup-1', name: 'Setup 1',
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54,
      origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 },
      zAxis: { x: 0, y: 0, z: 1 }, stockId: stock.id,
    } as WCS,
    stock: {
      type: 'rectangular', width: 100, height: 60, depth: 20,
      offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum',
    },
    operations: [op], notes: '',
  } as Setup
}

const sceneStock: SceneStock = {
  mode: 'fixed', autoOffsetXY: 0, autoOffsetZTop: 0,
  fixedWidth: 100, fixedHeight: 60, fixedDepth: 20, fixedStocks: [],
} as SceneStock

const tool: Tool = {
  id: 'tool-1', name: '6 mm end mill', type: 'flat_end_mill', diameter: 6,
  fluteLength: 20, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2,
  material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: {
    default: { rpm: 12000, feedRate: 800, plungeRate: 200, depthOfCut: 2, stepover: 2 },
  },
} as unknown as Tool

type Loop = { id: string; type: string; closed: boolean; points: Array<{ x: number; y: number }> }

function signedArea(points: Array<{ x: number; y: number }>): number {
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

/** True when a point of the region (inside an outer, outside every island) lies inside the part box. */
function regionReachesInto(loops: Loop[], part: { minX: number; minY: number; maxX: number; maxY: number }): boolean {
  const outers = loops.filter(loop => loop.type === 'contour')
  const islands = loops.filter(loop => loop.type === 'hole')
  const steps = 40
  for (let i = 1; i < steps; i += 1) {
    for (let j = 1; j < steps; j += 1) {
      const point = {
        x: part.minX + ((part.maxX - part.minX) * i) / steps,
        y: part.minY + ((part.maxY - part.minY) * j) / steps,
      }
      if (outers.some(outer => inside(point, outer.points)) &&
          !islands.some(island => inside(point, island.points))) return true
    }
  }
  return false
}

function regionArea(loops: Loop[]): number {
  return loops.reduce((sum, loop) => sum + signedArea(loop.points), 0)
}

const kernelFacts = new Map<string, PrismaticRoughTargetFacts>()

beforeAll(async () => {
  _resetOcctModelForTest()
  const oc = await loadOcctModel({ wasmBinary: readFileSync(wasmPath) })
  for (const file of ['fix_plain_box.step', 'fix_block_pocket.step']) {
    const { shape } = readStepShape(oc, readFileSync(join(fixtureDir, file)), file)
    try {
      kernelFacts.set(file, prismaticRoughTargetFacts(oc, shape))
    } finally {
      shape.delete()
    }
  }
}, 120000)

afterAll(() => {
  _resetOcctModelForTest()
})

describe('WO-3332: Boundary = Stock just works, with a Bottom of cut', () => {
  let originalWorker: typeof Worker | undefined
  let requests: Array<{ type: string; payload: Record<string, unknown> }>
  let respond: (request: { type: string; payload: Record<string, unknown> }, index: number) => Record<string, unknown>

  beforeEach(() => {
    requests = []
    derivePrismaticRoughTarget.mockReset()
    deriveCylinders.mockClear()
    readStl.mockReset()
    readStl.mockResolvedValue(boxMesh([-20, -15, 0], [20, 15, 20]))
    readStep.mockReset()
    readStep.mockResolvedValue(null)
    respond = () => ({ type: 'TOOLPATH_COMPLETE', moves: [], computeTimeMs: 1 })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    originalWorker = globalThis.Worker
    ;(globalThis as { Worker?: unknown }).Worker = class {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      postMessage(data: { type: string; payload: Record<string, unknown> }): void {
        requests.push(data)
        const index = requests.length - 1
        queueMicrotask(() => this.onmessage?.({ data: respond(data, index) } as MessageEvent))
      }
      terminate(): void { /* no-op */ }
    }
    ;(window as unknown as Record<string, unknown>).__cncViewport = {
      getStockBounds: () => ({ min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 60, z: 20 } }),
    }
  })

  afterEach(() => {
    ;(globalThis as { Worker?: unknown }).Worker = originalWorker
    delete (window as unknown as Record<string, unknown>).__cncViewport
    vi.restoreAllMocks()
  })

  function load(op: Operation, geometry: ImportedGeometry[]): void {
    useCamStore.setState(state => ({
      toolLibrary: [tool],
      project: {
        ...state.project,
        geometry,
        stocks: [stock],
        sceneStock,
        setups: [setup(op)],
        activeSetupId: 'setup-1',
      } as Project,
    }))
  }

  /** Preview, then Compute: one request reaches the worker with the region. */
  async function expectToolpath(op: Operation, geometry: ImportedGeometry[]) {
    load(op, geometry)
    const preview = await useCamStore.getState().previewPlanarRoughSmartHeights('setup-1', op)
    await useCamStore.getState().computeOperationToolpath('setup-1', op.id)
    const row = useCamStore.getState().project.setups[0].operations[0]
    expect(row.errorMessage).toBeUndefined()
    expect(requests).toHaveLength(1)
    expect(requests[0].type).toBe(op.type === 'pocket_2d' ? 'COMPUTE_POCKET' : 'COMPUTE_ADAPTIVE_CLEARING')
    return { preview, loops: requests[0].payload.loops as Loop[], heights: requests[0].payload.heights }
  }

  /** The same two short lines on the preview and the operation row; nothing moves. */
  async function expectRefusal(op: Operation, geometry: ImportedGeometry[], message: string) {
    load(op, geometry)
    let previewMessage = ''
    try {
      await useCamStore.getState().previewPlanarRoughSmartHeights('setup-1', op)
    } catch (error) {
      previewMessage = error instanceof Error ? error.message : String(error)
    }
    await useCamStore.getState().computeOperationToolpath('setup-1', op.id)
    const row = useCamStore.getState().project.setups[0].operations[0]
    expect(requests).toHaveLength(0)
    expect(row.status).toBe('error')
    for (const text of [previewMessage, row.errorMessage ?? '']) {
      expect(text).toBe(message)
      expect(text.split('\n')).toHaveLength(2)
      expect(text).not.toMatch(/Smart Height|V2|deck|B-rep|evidence|prismatic|refused|Repair|_/)
    }
  }

  it('the kernel fixtures are the cases the order names', () => {
    expect(kernelFacts.get('fix_plain_box.step')).toMatchObject({ roughFloorZ: 20, keepOutRegions: [] })
    expect(kernelFacts.get('fix_block_pocket.step')?.roughFloorZ).toBeUndefined()
  })

  it.each(['adaptive_clearing_2d', 'pocket_2d'] as const)('%s: a block with a pocket in its top clears the stock beside it down to the part base', async (type) => {
    derivePrismaticRoughTarget.mockResolvedValue(kernelFacts.get('fix_block_pocket.step')!)
    const { preview, loops, heights } = await expectToolpath(operation(type), [blockWithPocket()])
    expect(preview.wcs).toMatchObject({ top: 20, bottom: 0 })
    expect(heights).toMatchObject({ topHeight: 20, bottomHeight: 0 })
    // The block is flush with three stock sides; the outer reaches the 6 mm cutter's
    // radius (+0.1) past the stock edge, so the block is an island and the 20 mm strip is cleared.
    expect(loops.map(loop => loop.type).sort()).toEqual(['contour', 'hole'])
    const outer = loops.find(loop => loop.type === 'contour')!
    expect(Math.min(...outer.points.map(point => point.x))).toBeCloseTo(-3.1, 6)
    const island = loops.find(loop => loop.type === 'hole')!
    expect(inside({ x: 40, y: 30 }, island.points)).toBe(true)
    expect(Math.max(...island.points.map(point => point.x))).toBeLessThanOrEqual(80.2)
    expect(regionArea(loops)).toBeGreaterThan(106.2 * 66.2 - 80.4 * 60.4)
    expect(regionReachesInto(loops, { minX: 0, minY: 0, maxX: 80, maxY: 60 })).toBe(false)
  })

  it.each(['adaptive_clearing_2d', 'pocket_2d'] as const)('%s: a plain block smaller than its stock is an island in the stock', async (type) => {
    derivePrismaticRoughTarget.mockResolvedValue(kernelFacts.get('fix_plain_box.step')!)
    const { loops, heights } = await expectToolpath(operation(type), [smallBlock()])
    expect(heights).toMatchObject({ topHeight: 20, bottomHeight: 0 })
    expect(loops.map(loop => loop.type).sort()).toEqual(['contour', 'hole'])
    // The cutter centre may reach the stock edge: the outer is the stock grown by 3 + 0.1 mm.
    const outer = loops.find(loop => loop.type === 'contour')!
    expect(signedArea(outer.points)).toBeCloseTo(106.2 * 66.2, 6)
    const island = loops.find(loop => loop.type === 'hole')!
    for (const corner of [{ x: 20.01, y: 10.01 }, { x: 79.99, y: 10.01 }, { x: 79.99, y: 49.99 }, { x: 20.01, y: 49.99 }]) {
      expect(inside(corner, island.points)).toBe(true)
    }
    expect(regionReachesInto(loops, { minX: 20, minY: 10, maxX: 80, maxY: 50 })).toBe(false)
  })

  it.each(['adaptive_clearing_2d', 'pocket_2d'] as const)('%s: an STL part is read as its mesh and cleared around', async (type) => {
    const { loops, heights } = await expectToolpath(operation(type), [stlBlock()])
    expect(readStl).toHaveBeenCalledWith('part-1')
    expect(derivePrismaticRoughTarget).not.toHaveBeenCalled()
    expect(heights).toMatchObject({ topHeight: 20, bottomHeight: 0 })
    expect(regionReachesInto(loops, { minX: 30, minY: 15, maxX: 70, maxY: 45 })).toBe(false)
    expect(regionArea(loops)).toBeGreaterThan(6000 - 1200 - 0.2 * 140)
  })

  it('the operator Bottom of cut replaces the Smart part base', async () => {
    derivePrismaticRoughTarget.mockResolvedValue(kernelFacts.get('fix_plain_box.step')!)
    const { preview, loops, heights } = await expectToolpath(
      operation('adaptive_clearing_2d', { stockBottomOfCutWcsMm: 5 }), [smallBlock()])
    expect(preview.wcs).toMatchObject({ top: 20, bottom: 5 })
    expect(heights).toMatchObject({ topHeight: 20, bottomHeight: 5 })
    expect(regionReachesInto(loops, { minX: 20, minY: 10, maxX: 80, maxY: 50 })).toBe(false)
    // An operator value never asks the kernel for a floor.
    expect(derivePrismaticRoughTarget).not.toHaveBeenCalled()
  })

  it.each(['adaptive_clearing_2d', 'pocket_2d'] as const)('%s: a part that fills the stock says there is nothing to clear', async (type) => {
    derivePrismaticRoughTarget.mockResolvedValue(kernelFacts.get('fix_plain_box.step')!)
    await expectRefusal(operation(type), [part({ name: 'Block' })],
      'Nothing to clear: the part fills the stock down to Bottom of cut.\n' +
      'To cut into the part, set Boundary to Selected geometry and pick an outline.')
  })

  it.each(['adaptive_clearing_2d', 'pocket_2d'] as const)('%s: a stock with no part says so', async (type) => {
    await expectRefusal(operation(type), [],
      "Stock 'Stock 1' has no part in it.\n" +
      'Assign a part to this stock, or set Boundary to Selected geometry.')
    expect(derivePrismaticRoughTarget).not.toHaveBeenCalled()
  })

  it('an operator Bottom of cut below the stock or at its top is a two-line refusal', async () => {
    await expectRefusal(operation('adaptive_clearing_2d', { stockBottomOfCutWcsMm: -1 }), [smallBlock()],
      'Bottom of cut (Z -1) is below the bottom of the stock (Z 0).\n' +
      'Set Bottom of cut to Z 0 or higher, or set it back to Smart.')
    requests = []
    await expectRefusal(operation('pocket_2d', { stockBottomOfCutWcsMm: 20 }), [smallBlock()],
      'Nothing to clear: Bottom of cut (Z 20) is at the top of the stock (Z 20).\n' +
      'Set Bottom of cut lower, or set it back to Smart.')
  })

  // Fix round 1 (architect, 2026-10-31): clear every bit of stock that is not the
  // part. fix_block_pocket's shape (pocket x 15..65, y 15..45, boss 34..46 x 26..34)
  // with its top at Z 16 and the pocket floor at Z 10, in the 20 mm stock, as the
  // display mesh the viewport draws.
  const pocketedBlock = () => {
    const boxes = [
      boxMesh([0, 0, 0], [80, 60, 10]),
      boxMesh([0, 0, 10], [80, 15, 16]), boxMesh([0, 45, 10], [80, 60, 16]),
      boxMesh([0, 15, 10], [15, 45, 16]), boxMesh([65, 15, 10], [80, 45, 16]),
      boxMesh([34, 26, 10], [46, 34, 16]),
    ]
    const positions: number[] = []
    const indices: number[] = []
    for (const mesh of boxes) {
      const base = positions.length / 3
      positions.push(...mesh.positions)
      indices.push(...Array.from(mesh.indices, index => index + base))
    }
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
  }
  const shortPocketBlock = () => part({
    name: 'BlockPocket', filename: 'fix_block_pocket.step',
    boundingBox: bbox({ x: 0, y: 0, z: 0 }, { x: 80, y: 60, z: 16 }),
  })
  const pocketWalls = [
    { minX: 0, minY: 0, maxX: 80, maxY: 15 }, { minX: 0, minY: 45, maxX: 80, maxY: 60 },
    { minX: 0, minY: 0, maxX: 15, maxY: 60 }, { minX: 65, minY: 0, maxX: 80, maxY: 60 },
    { minX: 34, minY: 26, maxX: 46, maxY: 34 },
  ]

  it.each(['adaptive_clearing_2d', 'pocket_2d'] as const)('%s: the top skin, the pocket and the ring are all cleared, each run on the part at and above its floor', async (type) => {
    derivePrismaticRoughTarget.mockResolvedValue(kernelFacts.get('fix_block_pocket.step')!)
    readStep.mockResolvedValue(pocketedBlock())
    const op = operation(type, { floorStockToLeave: 0.5 })
    load(op, [shortPocketBlock()])
    const preview = await useCamStore.getState().previewPlanarRoughSmartHeights('setup-1', op)
    // The height plan leaves the floor stock on the Bottom of cut.
    expect(preview.wcs).toMatchObject({ top: 20, bottom: 0.5 })
    await useCamStore.getState().computeOperationToolpath('setup-1', op.id)
    const row = useCamStore.getState().project.setups[0].operations[0]
    expect(row.errorMessage).toBeUndefined()
    expect(row.status).toBe('ready')
    expect(requests.map(request => request.type)).toEqual(Array(3).fill(
      type === 'pocket_2d' ? 'COMPUTE_POCKET' : 'COMPUTE_ADAPTIVE_CLEARING'))
    // Top skin to the part top, then the ring to the part base and the pocket to its
    // floor, each floor with its 0.5 mm floor stock and each run starting where the
    // run above stopped.
    expect(requests.map(request => {
      const heights = request.payload.heights as { topHeight: number; bottomHeight: number }
      return [heights.topHeight, heights.bottomHeight]
    })).toEqual([[20, 16.5], [16.5, 0.5], [16.5, 10.5]])
    for (const request of requests) {
      expect((request.payload.passes as { floorStockToLeave?: number }).floorStockToLeave ?? 0).toBe(0)
    }
    const [skin, ring, pocket] = requests.map(request => request.payload.loops as Loop[])
    expect(skin.map(loop => loop.type)).toEqual(['contour'])
    expect(regionReachesInto(skin, { minX: 0, minY: 0, maxX: 80, maxY: 60 })).toBe(true)
    expect(ring.map(loop => loop.type)).toEqual(['contour', 'hole'])
    expect(regionReachesInto(ring, { minX: 0, minY: 0, maxX: 80, maxY: 60 })).toBe(false)
    expect(regionReachesInto(ring, { minX: 80.2, minY: 0.2, maxX: 99.8, maxY: 59.8 })).toBe(true)
    expect(pocket.map(loop => loop.type)).toEqual(['contour', 'hole'])
    expect(regionReachesInto(pocket, { minX: 16, minY: 16, maxX: 33, maxY: 44 })).toBe(true)
    for (const solid of pocketWalls) expect(regionReachesInto(pocket, solid)).toBe(false)
  })

  it('with Floor finish the floor stock rides the request and every run floor is the face itself', async () => {
    derivePrismaticRoughTarget.mockResolvedValue(kernelFacts.get('fix_block_pocket.step')!)
    readStep.mockResolvedValue(pocketedBlock())
    const base = operation('adaptive_clearing_2d', { floorStockToLeave: 0.5 })
    const op = { ...base, params: { ...base.params, floorFinish: true } } as Operation
    load(op, [shortPocketBlock()])
    await useCamStore.getState().computeOperationToolpath('setup-1', op.id)
    expect(useCamStore.getState().project.setups[0].operations[0].errorMessage).toBeUndefined()
    expect(requests.map(request => {
      const heights = request.payload.heights as { topHeight: number; bottomHeight: number }
      return [heights.topHeight, heights.bottomHeight, (request.payload.passes as { floorStockToLeave?: number }).floorStockToLeave]
    })).toEqual([[20, 16, 0.5], [16.5, 0, 0.5], [16.5, 10, 0.5]])
  })

  it('the runs are published as one toolpath, in order; a run with nothing to cut is said, not a failure', async () => {
    derivePrismaticRoughTarget.mockResolvedValue(kernelFacts.get('fix_block_pocket.step')!)
    readStep.mockResolvedValue(pocketedBlock())
    respond = (request, index) => index === 1
      ? { type: 'TOOLPATH_ERROR', message: 'Adaptive Clearing cut nothing because there was nothing left to cut.' }
      : {
          type: 'TOOLPATH_COMPLETE', computeTimeMs: 2,
          moves: [
            { type: 'rapid', x: index, y: 0, z: 30 },
            { type: 'feed', x: index, y: 1, z: (request.payload.heights as { bottomHeight: number }).bottomHeight, feed: 800 },
          ],
          notices: [`run ${index}`],
        }
    const op = operation('adaptive_clearing_2d')
    load(op, [shortPocketBlock()])
    await useCamStore.getState().computeOperationToolpath('setup-1', op.id)
    const row = useCamStore.getState().project.setups[0].operations[0]
    expect(requests).toHaveLength(3)
    expect(row.errorMessage).toBeUndefined()
    expect(row.status).toBe('ready')
    expect(row.toolpathMoves?.map(move => [move.x, move.z])).toEqual([[0, 30], [0, 16], [2, 30], [2, 10]])
  })

  it('every message is in the en, de, es and fr catalogues with the same placeholders and two lines', () => {
    const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort()
    const refusals = ['noPart', 'partFillsStock', 'bottomAtTop', 'floorStockAtTop', 'bottomBelowStock', 'other'] as const
    for (const language of [en, de, es, fr]) {
      expect(Object.keys(language).sort()).toEqual(Object.keys(en).sort())
      for (const key of Object.keys(en) as Array<keyof typeof en>) {
        expect(placeholders(language[key] ?? '')).toEqual(placeholders(en[key]))
      }
      for (const key of refusals) expect((language[key] ?? '').split('\n')).toHaveLength(2)
    }
  })
})
