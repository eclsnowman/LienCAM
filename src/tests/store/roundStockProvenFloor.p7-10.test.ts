// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { PrismaticRoughTargetFacts } from '../../lib/cam/geometry/occt/model/types'
import { buildPlanarRoughSmartHeightIntent } from '../../lib/cam/smartHeights'
import { syncFixedStocksToPhysical } from '../../store/dispatchSeam'
import type { ImportedGeometry, Operation, Project, Setup, Tool } from '../../types'
import { typedMock } from '../support/typedMock'

const { derivePrismaticRoughTarget } = vi.hoisted(() => ({
  derivePrismaticRoughTarget: vi.fn<() => Promise<PrismaticRoughTargetFacts>>(),
}))
vi.mock('../../lib/cam/geometry/occt/model/modelClient', async (original) => typedMock<typeof import('../../lib/cam/geometry/occt/model/modelClient')>({
  ...(await original<typeof import('../../lib/cam/geometry/occt/model/modelClient')>()),
  derivePrismaticRoughTarget,
}))
import { useCamStore } from '../../store'

it('clips a STEP rough to its round blank while retaining its proven floor and allowance', async () => {
  const fixed = { id: 'blank', name: 'Round blank', width: 20, height: 20, depth: 10,
    position: { x: 0, y: 0, z: 0 }, shape: { kind: 'cylinder' as const } }
  const stocks = syncFixedStocksToPhysical([], [fixed])!
  const geometry = {
    id: 'part', name: 'Stepped part', type: 'brep', format: 'step', filename: 'part.step',
    stockId: fixed.id, position: { x: 8, y: 8, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 4, y: 4, z: 10 },
      size: { x: 4, y: 4, z: 10 }, center: { x: 2, y: 2, z: 5 } },
    loops: [], layers2d: [], loaded: true,
  } as ImportedGeometry
  derivePrismaticRoughTarget.mockResolvedValue({
    bounds: { min: [0, 0, 0], max: [4, 4, 10] }, solidCount: 1, roughFloorZ: 5,
    keepOutRegions: [{ faceIndex: 7, targetTopZ: 10, loop: {
      points: [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }, { x: 1, y: 3 }],
      closed: true, type: 'contour', area: 4,
    } }],
    classification: { allFacesClassified: true, hasSlopedFaces: false, hasUndercuts: false,
      deckLevelsZ: [5], unclassifiedFaceIds: [] },
  })
  const op = {
    id: 'rough', name: 'Clear blank', type: 'pocket_2d', enabled: true, status: 'pending',
    toolId: 'tool', geometrySelections: [],
    heights: { clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 14,
      feedHeight: 12, topHeight: 10, topHeightMode: 'absolute', bottomHeight: 0, bottomHeightMode: 'absolute' },
    smartHeight: { kind: 'smart_v2', intent: buildPlanarRoughSmartHeightIntent({
      setupId: 'setup', operationType: 'pocket_2d', mode: 'stock_rough', stockId: fixed.id,
      safetyIntent: {
        clearance: { reference: 'wcs_plane', offset: 15, provenance: 'user' },
        retract: { reference: 'wcs_plane', offset: 14, provenance: 'user' },
        feed: { reference: 'wcs_plane', offset: 12, provenance: 'user' },
      },
    }) },
    passes: { stepdown: 2, stepover: 1, stockToLeave: 0, floorStockToLeave: 1, finishPasses: 0, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 0, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
    params: { boundarySource: 'stock', geometryId: '', loopIds: [] },
  } as unknown as Operation
  const setup = {
    id: 'setup', name: 'Setup', operations: [op], notes: '',
    wcs: { id: 'wcs', label: 'G54', fixtureOffset: 54, stockId: fixed.id,
      origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 },
      yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
    stock: { type: 'rectangular', width: 20, height: 20, depth: 10, offsetX: 0, offsetY: 0,
      offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
  } as Setup
  const tool = {
    id: 'tool', name: '2 mm end mill', type: 'flat_end_mill', diameter: 2,
    fluteLength: 12, shankDiameter: 2, overallLength: 30, numberOfFlutes: 2,
    material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: { rpm: 12000, feedRate: 800, plungeRate: 200, depthOfCut: 2, stepover: 1 } },
  } as unknown as Tool
  const previous = useCamStore.getState()
  const requests: Array<{ type: string; payload: Record<string, unknown> }> = []
  const originalWorker = globalThis.Worker
  const originalViewport = (window as unknown as Record<string, unknown>).__cncViewport
  ;(globalThis as { Worker?: unknown }).Worker = class {
    onmessage: ((event: MessageEvent) => void) | null = null
    postMessage(data: { type: string; payload: Record<string, unknown> }) {
      requests.push(data)
      queueMicrotask(() => this.onmessage?.({ data: { type: 'TOOLPATH_COMPLETE', moves: [], computeTimeMs: 1 } } as MessageEvent))
    }
    terminate() { /* no-op */ }
  }
  ;(window as unknown as Record<string, unknown>).__cncViewport = { getStockBounds: () => ({ min: fixed.position, max: { x: 20, y: 20, z: 10 } }) }
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    useCamStore.setState({ toolLibrary: [tool], project: {
      ...previous.project, geometry: [geometry], stocks, setups: [setup], activeSetupId: setup.id,
      sceneStock: { ...previous.project.sceneStock, mode: 'fixed', fixedStocks: [fixed] },
    } as Project })
    const preview = await useCamStore.getState().previewPlanarRoughSmartHeights(setup.id, op)
    expect(preview.wcs).toMatchObject({ top: 10, bottom: 6 })
    await useCamStore.getState().computeOperationToolpath(setup.id, op.id)
    expect(derivePrismaticRoughTarget).toHaveBeenCalled()
    expect(requests).toHaveLength(1)
    expect(requests[0].type).toBe('COMPUTE_POCKET')
    expect(requests[0].payload.heights).toMatchObject({ topHeight: 10, bottomHeight: 6 })
    expect(requests[0].payload.passes).toMatchObject({ floorStockToLeave: 0 })
    const loops = requests[0].payload.loops as Array<{ type: string; points: Array<{ x: number; y: number }> }>
    const outer = loops.filter(loop => loop.type === 'contour')
    expect(outer.length).toBeGreaterThan(0)
    expect(Math.max(...outer.flatMap(loop => loop.points.map(p => Math.hypot(p.x - 10, p.y - 10))))).toBeLessThan(11.5)
    expect(loops.some(loop => loop.type === 'hole')).toBe(true)
  } finally {
    useCamStore.setState(previous)
    globalThis.Worker = originalWorker
    ;(window as unknown as Record<string, unknown>).__cncViewport = originalViewport
    warning.mockRestore()
  }
})
