// @vitest-environment jsdom
//
// WO-3252 (WO-3178 P1): Engrave "Follow the surface" measures from ONE chosen
// solid. Driven through the production path, as WO-1969's test is: the store
// resolves the op, samples the target (and the other solids as checks),
// dispatches the worker request, and the worker's own builder
// (buildEngraveToolpath) answers through the store's completion handler.
//
// Independent truth: every block here is a flat-topped box, so the surface
// under any point is the box top - plain arithmetic, no kernel.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildEngraveToolpath } from '../../lib/cam/engrave2d'
import type { EngraveParams, EngraveWorkerPayload, ToolpathMove } from '../../lib/cam/types'
import { buildEngraveSmartHeightIntent } from '../../lib/cam/smartHeights'
import { useCamStore } from '../../store'
import * as stlCache from '../../lib/stlCache'
import type {
  BoundingBox, HeightIntentV1, ImportedGeometry, ModelItemPlacementRecord, Operation, PhysicalStock,
  Project, SceneStock, Setup, Tool, Vec3, WCS,
} from '../../types'

function bbox(min: Vec3, max: Vec3): BoundingBox {
  return {
    min: { ...min }, max: { ...max },
    size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
    center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
  }
}

/** A closed box solid, model-local, outward-facing triangles. */
function boxMesh(min: Vec3, max: Vec3): { positions: number[]; indices: number[] } {
  const positions = [
    min.x, min.y, min.z, max.x, min.y, min.z, max.x, max.y, min.z, min.x, max.y, min.z,
    min.x, min.y, max.z, max.x, min.y, max.z, max.x, max.y, max.z, min.x, max.y, max.z,
  ]
  const indices = [
    0, 2, 1, 0, 3, 2, // bottom
    4, 5, 6, 4, 6, 7, // top
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
  ]
  return { positions, indices }
}

const stock: PhysicalStock = {
  id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: bbox({ x: -60, y: -60, z: 0 }, { x: 60, y: 60, z: 25 }),
  position: { x: -60, y: -60, z: 0 },
} as PhysicalStock

/** A modelled box body, `local` in its Model Item frame, placed by `itemId`. */
function block(id: string, name: string, itemId: string, min: Vec3, max: Vec3): ImportedGeometry {
  const mesh = boxMesh(min, max)
  return {
    id, name, filename: '', type: 'model', format: 'model', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: bbox(min, max),
    modelItemId: itemId, stockId: stock.id,
    modelBody: {
      ref: { bodyId: `body-${id}`, stableIds: [], version: 1 },
      display: {
        positions: mesh.positions, normals: [], indices: mesh.indices,
        edgePositions: [], edgeOffsets: [],
        bbox: { min: [min.x, min.y, min.z], max: [max.x, max.y, max.z] },
      },
    },
  } as unknown as ImportedGeometry
}

function drawing(lines: Array<{ id: string; from: { x: number; y: number }; to: { x: number; y: number } }>): ImportedGeometry {
  return {
    id: 'drawing-1', name: 'Drawing 1', filename: 'drawing.dxf', type: 'dxf', format: 'dxf',
    boundingBox: bbox({ x: -40, y: -10, z: 0 }, { x: 40, y: 10, z: 0 }),
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    loaded: true, stockId: stock.id,
    loops: lines.map(line => ({ id: line.id, layerId: 'paths', points: [line.from, line.to], closed: false, type: 'open' })),
    layers2d: [{ id: 'paths', name: 'Paths', color: '#fff', visible: true }],
  } as unknown as ImportedGeometry
}

const tool: Tool = {
  id: 'vbit-1', name: '90 degree V-bit', type: 'v_bit', diameter: 6,
  tipDiameter: 0.2, angleFromAxisDeg: 45,
  fluteLength: 6, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2,
  material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 12000, feedRate: 600, plungeRate: 200, depthOfCut: 1, stepover: 1 } },
} as Tool

const safety: Pick<HeightIntentV1, 'clearance' | 'retract' | 'feed'> = {
  clearance: { reference: 'wcs_plane', offset: 40, provenance: 'user' },
  retract: { reference: 'wcs_plane', offset: 30, provenance: 'user' },
  feed: { reference: 'wcs_plane', offset: 25, provenance: 'user' },
}

const DEPTH = 0.4
const TOLERANCE = 0.01

function operation(id: string, loopId: string, target?: string): Operation {
  return {
    id, name: `Engrave ${id}`, type: 'engrave', enabled: true, status: 'pending',
    toolId: tool.id, geometrySelections: [loopId],
    heights: {
      clearanceHeight: -999, clearanceHeightMode: 'absolute',
      retractHeight: -999, feedHeight: -999,
      topHeight: -999, topHeightMode: 'absolute',
      bottomHeight: 999, bottomHeightMode: 'absolute',
    },
    smartHeight: {
      kind: 'smart_v2',
      intent: buildEngraveSmartHeightIntent({
        setupId: 'setup-1', safetyIntent: safety,
        datumReference: 'wcs_plane', datumOffsetMm: 20,
        axialOffsetMm: 0, depth: { kind: 'explicit', depthMm: DEPTH },
        followSurface: true,
        scope: { geometryIds: ['drawing-1'], loopIds: [loopId], includeOpen: true, includeClosed: false },
      }),
    },
    passes: { stepdown: 2, stepover: 1, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: {
      entryType: 'plunge', rampAngle: 0, rampLength: 0,
      leadInRadius: 0, leadOutRadius: 0,

    },
    params: {
      geometryId: 'drawing-1', loopIds: [loopId], includeOpen: true, includeClosed: false,
      mode: 'trace', depthModel: 'constant', side: 'center', sideOffset: 0,
      axialOffset: 0, targetLineWidth: 0, useWidthForDepth: false,
      direction: 'as_drawn', heightReference: 'wcs_plane', planeOffset: 20,
      tolerance: TOLERANCE,
      ...(target !== undefined ? { surfaceTargetGeometryId: target } : {}),
    } satisfies EngraveParams,
  } as unknown as Operation
}

function setup(ops: Operation[]): Setup {
  return {
    id: 'setup-1', name: 'Setup 1',
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54,
      origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 },
      zAxis: { x: 0, y: 0, z: 1 }, stockId: stock.id,
    } as WCS,
    stock: {
      type: 'rectangular', width: 120, height: 120, depth: 25,
      offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum',
    },
    operations: ops, notes: '',
  } as Setup
}

const sceneStock: SceneStock = {
  mode: 'fixed', autoOffsetXY: 0, autoOffsetZTop: 0,
  fixedWidth: 120, fixedHeight: 120, fixedDepth: 25, fixedStocks: [],
} as SceneStock

const identity = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }

/** Two disjoint blocks: A's top at Z 5 (identity placement), B's top at Z 9
 *  reached through a TRANSLATED Model Item (local top 4, placed +20 X, +5 Z). */
function disjointScene(): { geometry: ImportedGeometry[]; placements: ModelItemPlacementRecord[] } {
  return {
    geometry: [
      block('block-a', 'Block A', 'item-a', { x: -40, y: -10, z: 0 }, { x: -5, y: 10, z: 5 }),
      block('block-b', 'Block B', 'item-b', { x: -15, y: -10, z: -5 }, { x: 20, y: 10, z: 4 }),
      drawing([
        { id: 'line-a', from: { x: -30, y: 0 }, to: { x: -15, y: 0 } },
        { id: 'line-b', from: { x: 15, y: 0 }, to: { x: 30, y: 0 } },
      ]),
    ],
    placements: [
      { modelItemId: 'item-a', ...identity },
      { modelItemId: 'item-b', position: { x: 20, y: 0, z: 5 }, rotation: { x: 0, y: 0, z: 0 } },
    ] as ModelItemPlacementRecord[],
  }
}

/** A low plate (top Z 5) with a tall block (top Z 12) standing on its middle. */
function coveredScene(): { geometry: ImportedGeometry[]; placements: ModelItemPlacementRecord[] } {
  return {
    geometry: [
      block('plate', 'Plate', 'item-a', { x: -40, y: -10, z: 0 }, { x: 40, y: 10, z: 5 }),
      block('tower', 'Tower', 'item-b', { x: -5, y: -10, z: 0 }, { x: 5, y: 10, z: 12 }),
      drawing([{ id: 'line-1', from: { x: -30, y: 0 }, to: { x: 30, y: 0 } }]),
    ],
    placements: [{ modelItemId: 'item-a', ...identity }, { modelItemId: 'item-b', ...identity }] as ModelItemPlacementRecord[],
  }
}

describe('WO-3252: Engrave follows one chosen solid', () => {
  let originalWorker: typeof Worker | undefined
  let requests: Array<{ type: string; payload: EngraveWorkerPayload }>
  let hold: Array<() => void> | null

  beforeEach(() => {
    requests = []
    hold = null
    originalWorker = globalThis.Worker
    ;(globalThis as { Worker?: unknown }).Worker = class {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      postMessage(data: { type: string; payload: EngraveWorkerPayload }): void {
        requests.push(data)
        const payload = structuredClone(data.payload)
        const answer = () => this.onmessage?.({
          data: { type: 'TOOLPATH_COMPLETE', opId: payload.opId, moves: buildEngraveToolpath(payload), computeTimeMs: 1 },
        } as MessageEvent)
        if (hold) hold.push(answer)
        else queueMicrotask(answer)
      }
      terminate(): void { /* no-op */ }
    }
    ;(window as unknown as Record<string, unknown>).__cncViewport = {
      getStockBounds: () => ({ min: { x: -60, y: -60, z: 0 }, max: { x: 60, y: 60, z: 25 } }),
    }
  })

  afterEach(() => {
    ;(globalThis as { Worker?: unknown }).Worker = originalWorker
    delete (window as unknown as Record<string, unknown>).__cncViewport
    vi.restoreAllMocks()
  })

  function load(ops: Operation[], scene: { geometry: ImportedGeometry[]; placements: ModelItemPlacementRecord[] }): void {
    useCamStore.setState(state => ({
      toolLibrary: [tool],
      consoleEvents: [],
      project: {
        ...state.project,
        geometry: scene.geometry, stocks: [stock], sceneStock,
        modelItemPlacements: scene.placements,
        setups: [setup(ops)], activeSetupId: 'setup-1',
      } as Project,
    }))
  }

  const opById = (id: string) => useCamStore.getState().project.setups[0].operations.find(op => op.id === id)!

  async function generate(id: string): Promise<Operation> {
    await useCamStore.getState().computeOperationToolpath('setup-1', id)
    return opById(id)
  }

  const cutting = (moves: readonly ToolpathMove[]) => moves.filter(move => move.type === 'feed' && move.role === 'cut')

  it('two disjoint targets at Z 5 and Z 9 engrave at Z 4.6 and 8.6 over their own curves', async () => {
    load([operation('on-a', 'line-a', 'block-a'), operation('on-b', 'line-b', 'block-b')], disjointScene())
    const a = await generate('on-a')
    const b = await generate('on-b')
    expect(a.errorMessage).toBeUndefined()
    expect(b.errorMessage).toBeUndefined()
    expect(a.status).toBe('ready')
    expect(b.status).toBe('ready')
    const cutsA = cutting(a.toolpathMoves ?? [])
    const cutsB = cutting(b.toolpathMoves ?? [])
    expect(cutsA.length).toBeGreaterThan(0)
    expect(cutsB.length).toBeGreaterThan(0)
    // Independent plane arithmetic: box top minus the depth.
    for (const move of cutsA) {
      expect(Math.abs(move.z - (5 - DEPTH))).toBeLessThanOrEqual(TOLERANCE)
      expect(move.x).toBeGreaterThanOrEqual(-30 - 1e-6)
      expect(move.x).toBeLessThanOrEqual(-15 + 1e-6)
    }
    for (const move of cutsB) {
      expect(Math.abs(move.z - (9 - DEPTH))).toBeLessThanOrEqual(TOLERANCE)
      expect(move.x).toBeGreaterThanOrEqual(15 - 1e-6)
      expect(move.x).toBeLessThanOrEqual(30 + 1e-6)
    }
    // The other block rides to the reach trim as the clearance part; the target does not.
    const reqA = requests.find(request => request.payload.opId === 'on-a')!.payload as unknown as Record<string, unknown>
    expect(reqA.clearancePart).toBeDefined()
    const part = reqA.clearancePart as { positions: ArrayLike<number> }
    const xs = Array.from(part.positions).filter((_, i) => i % 3 === 0)
    expect(Math.min(...xs)).toBeCloseTo(5, 6) // Block B placed: local -15 + 20
    expect(Math.max(...xs)).toBeCloseTo(40, 6)
  })

  it('without a target the Engrave keeps the scene top and its request carries no clearance part (legacy)', async () => {
    load([operation('scene', 'line-1')], coveredScene())
    const result = await generate('scene')
    expect(result.status).toBe('ready')
    const cuts = cutting(result.toolpathMoves ?? [])
    // The merged top: the plate either side, the tower in the middle.
    const onTower = cuts.filter(move => Math.abs(move.x) < 4)
    const onPlate = cuts.filter(move => Math.abs(move.x) > 6)
    expect(onTower.length).toBeGreaterThan(0)
    expect(onPlate.length).toBeGreaterThan(0)
    for (const move of onTower) expect(Math.abs(move.z - (12 - DEPTH))).toBeLessThanOrEqual(TOLERANCE)
    for (const move of onPlate) expect(Math.abs(move.z - (5 - DEPTH))).toBeLessThanOrEqual(TOLERANCE)
    const payload = requests[0].payload as unknown as Record<string, unknown>
    expect(payload.clearancePart).toBeUndefined()
    expect((payload.params as Record<string, unknown>).surfaceTargetGeometryId).toBeUndefined()
  })

  it('chosen tower emitted Z stays at its height beyond its edge rather than falling to the scene plate', async () => {
    const scene = coveredScene()
    scene.geometry[2] = drawing([{ id: 'line-1', from: { x: 0, y: 0 }, to: { x: 20, y: 0 } }])
    load([operation('edge', 'line-1', 'tower')], scene)
    const result = await generate('edge')
    expect(result.status).toBe('ready')
    const cuts = cutting(result.toolpathMoves ?? []).filter(move => move.x > 8)
    expect(cuts.length).toBeGreaterThan(0)
    for (const move of cuts) expect(move.z).toBeCloseTo(12 - DEPTH, 6)
  })

  it('rotated and translated model item follows the independently placed top', async () => {
    const scene = disjointScene()
    scene.placements[0] = { modelItemId: 'item-a', position: { x: 0, y: 0, z: 3 }, rotation: { x: 0, y: 0, z: 180 } } as ModelItemPlacementRecord
    scene.geometry = [scene.geometry[0], drawing([{ id: 'line-a', from: { x: 15, y: 0 }, to: { x: 30, y: 0 } }])]
    load([operation('rotated', 'line-a', 'block-a')], scene)
    const result = await generate('rotated')
    expect(result.status).toBe('ready')
    const cuts = cutting(result.toolpathMoves ?? [])
    expect(cuts.length).toBeGreaterThan(0)
    for (const move of cuts) expect(move.z).toBeCloseTo(5 + 3 - DEPTH, 6)
  })

  it('recentred STL uses its display frame rather than the raw file coordinates', async () => {
    const mesh = boxMesh({ x: 100, y: 200, z: 50 }, { x: 140, y: 220, z: 55 })
    const bytes = new ArrayBuffer(84 + mesh.indices.length / 3 * 50)
    const view = new DataView(bytes)
    view.setUint32(80, mesh.indices.length / 3, true)
    for (let i = 0; i < mesh.indices.length; i++) {
      const offset = 84 + Math.floor(i / 3) * 50 + 12 + (i % 3) * 12
      for (let axis = 0; axis < 3; axis++) view.setFloat32(offset + axis * 4, mesh.positions[mesh.indices[i] * 3 + axis], true)
    }
    vi.spyOn(stlCache, 'loadCachedSTL').mockResolvedValue(bytes)
    const target = { ...block('stl', 'STL', 'unused', { x: -20, y: -10, z: 0 }, { x: 20, y: 10, z: 5 }), type: 'stl', format: 'stl', modelBody: undefined, modelItemId: undefined, position: { x: 0, y: 0, z: 3 } } as unknown as ImportedGeometry
    load([operation('stl', 'line-a', 'stl')], { geometry: [target, drawing([{ id: 'line-a', from: { x: -10, y: 0 }, to: { x: 10, y: 0 } }])], placements: [] })
    const result = await generate('stl')
    expect(result.errorMessage).toBeUndefined()
    expect(result.status).toBe('ready')
    const cuts = cutting(result.toolpathMoves ?? [])
    expect(cuts.length).toBeGreaterThan(0)
    for (const move of cuts) expect(move.z).toBeCloseTo(5 + 3 - DEPTH, 6)
  })

  it('world-baked projection paths ignore the drawing pose with a nonzero WCS', async () => {
    const scene = disjointScene()
    const paths = scene.geometry[2]
    paths.position = { x: 100, y: 200, z: 0 }
    paths.rotation = { x: 0, y: 0, z: 90 }
    paths.layers2d = [{ id: 'paths', name: 'Projected', color: '#fff', visible: true, projectionPlane: { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 } } }]
    load([operation('projected', 'line-a', 'block-a')], scene)
    useCamStore.setState(state => ({ project: { ...state.project, setups: state.project.setups.map(s => ({ ...s, wcs: { ...s.wcs, origin: { x: 7, y: 11, z: 2 } } })) } }))
    const result = await generate('projected')
    expect(result.status).toBe('ready')
    const cuts = cutting(result.toolpathMoves ?? [])
    expect(cuts.length).toBeGreaterThan(0)
    // Stored moves remain world coordinates; the post applies the WCS.
    for (const move of cuts) {
      expect(move.z).toBeCloseTo(5 - DEPTH, 6)
      expect(move.x).toBeGreaterThanOrEqual(-30 - 1e-6)
      expect(move.x).toBeLessThanOrEqual(-15 + 1e-6)
    }
  })

  it('a lower plane covered by a taller solid is refused in one line: no toolpath, never through the tower', async () => {
    load([operation('covered', 'line-1', 'plate')], coveredScene())
    const result = await generate('covered')
    expect(result.status).toBe('error')
    expect(result.toolpathMoves).toBeUndefined()
    expect(result.errorMessage).toMatch(/^Cannot follow the surface of "Plate": at X-?\d+\.\d\d Y-?\d+\.\d\d the tool tip \(Z4\.60\) would cut into another solid whose top is at Z12\.00, so no toolpath was made\.$/)
    expect(result.errorMessage!.split('\n')).toHaveLength(1)
  })

  it('choosing the tower itself follows only the tower; the plate is a check solid, not a surface', async () => {
    const scene = coveredScene()
    scene.geometry[2] = drawing([{ id: 'line-1', from: { x: -3, y: 0 }, to: { x: 3, y: 0 } }])
    load([operation('tower', 'line-1', 'tower')], scene)
    const result = await generate('tower')
    expect(result.errorMessage).toBeUndefined()
    for (const move of cutting(result.toolpathMoves ?? [])) {
      expect(Math.abs(move.z - (12 - DEPTH))).toBeLessThanOrEqual(TOLERANCE)
    }
  })

  it('a target that is not under the curves says so and makes nothing', async () => {
    load([operation('wrong', 'line-a', 'block-b')], disjointScene())
    const result = await generate('wrong')
    expect(result.status).toBe('error')
    expect(result.toolpathMoves).toBeUndefined()
    expect(result.errorMessage).toMatch(/^Cannot follow the surface: /)
  })

  it('a deleted target stays an unresolved id with a one-line error, never the scene top', async () => {
    load([operation('gone', 'line-a', 'block-a')], disjointScene())
    expect((await generate('gone')).status).toBe('ready')
    useCamStore.setState(state => ({
      project: { ...state.project, geometry: state.project.geometry.filter(geo => geo.id !== 'block-a') },
    }))
    const result = await generate('gone')
    expect(result.status).toBe('error')
    expect(result.errorMessage).toBe(
      'Cannot follow the surface: the chosen target "block-a" is no longer in the project. Choose another solid or Scene top.',
    )
    expect((result.params as unknown as EngraveParams).surfaceTargetGeometryId).toBe('block-a')
  })

  it('renaming the target keeps the reference; a workholding row is never a target', async () => {
    load([operation('renamed', 'line-a', 'block-a')], disjointScene())
    useCamStore.setState(state => ({
      project: { ...state.project, geometry: state.project.geometry.map(geo => geo.id === 'block-a' ? { ...geo, name: 'Lid' } : geo) },
    }))
    const renamed = await generate('renamed')
    expect(renamed.status).toBe('ready')
    for (const move of cutting(renamed.toolpathMoves ?? [])) expect(Math.abs(move.z - (5 - DEPTH))).toBeLessThanOrEqual(TOLERANCE)

    useCamStore.setState(state => ({
      project: { ...state.project, geometry: state.project.geometry.map(geo => geo.id === 'block-a' ? { ...geo, workholding: true } : geo) },
    }))
    const held = await generate('renamed')
    expect(held.status).toBe('error')
    expect(held.errorMessage).toBe(
      'Cannot follow the surface: "Lid" is not a solid the engraving can follow. Choose another solid or Scene top.',
    )
  })

  it('the saved project reopens with the target id and engraves the same target', async () => {
    load([operation('saved', 'line-b', 'block-b')], disjointScene())
    const before = await generate('saved')
    expect(before.status).toBe('ready')
    const file = JSON.stringify({ ...useCamStore.getState().project, id: 'wo3252-saved', name: 'WO-3252 saved' })
    vi.stubGlobal('alert', vi.fn())
    useCamStore.getState().loadProjectFromFile(file)
    expect(useCamStore.getState().project.id).toBe('wo3252-saved')
    const reopened = opById('saved')
    expect((reopened.params as unknown as EngraveParams).surfaceTargetGeometryId).toBe('block-b')
    const after = await generate('saved')
    expect(after.status).toBe('ready')
    expect(cutting(after.toolpathMoves ?? []).map(move => [move.x, move.y, move.z]))
      .toEqual(cutting(before.toolpathMoves ?? []).map(move => [move.x, move.y, move.z]))
    for (const move of cutting(after.toolpathMoves ?? [])) expect(Math.abs(move.z - (9 - DEPTH))).toBeLessThanOrEqual(TOLERANCE)
    vi.unstubAllGlobals()
  })

  it('an in-flight result cannot win over a changed target', async () => {
    load([operation('flight', 'line-a', 'block-a')], disjointScene())
    hold = []
    const pending = useCamStore.getState().computeOperationToolpath('setup-1', 'flight')
    for (let i = 0; i < 200 && hold.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 5))
    expect(hold).toHaveLength(1)
    const op = opById('flight')
    useCamStore.getState().updateOperation('setup-1', 'flight', {
      params: { ...op.params, surfaceTargetGeometryId: 'block-b' },
    })
    hold[0]()
    await pending
    for (let i = 0; i < 50 && opById('flight').status === 'computing'; i++) await new Promise(resolve => setTimeout(resolve, 5))
    const after = opById('flight')
    expect(after.status).not.toBe('ready')
    expect(after.toolpathMoves).toBeUndefined()
    expect((after.params as unknown as EngraveParams).surfaceTargetGeometryId).toBe('block-b')
  })
})
