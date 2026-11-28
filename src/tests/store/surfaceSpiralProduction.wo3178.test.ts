// WO-3254 (WO-3178 S2): Parallel Finish -> Path = Surface spiral through the
// PRODUCTION entry point: store computeOperationToolpath -> computeParallel3dMoves
// -> Cam3dClient -> Cam3dDispatcher -> strategies/spiral.ts over a real BvhKernel
// -> reach seam -> prior-stock links -> real UCCNC post. Only the browser's
// worker and IndexedDB transports are replaced (in-process, nothing stubbed in
// the CAM path).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { smartHeightAuthorityFixture } from '../helpers/smartHeightAuthorityFixture'
import { hemisphereOnSlab } from '../../cam3d/fixtures'
import { MeshBuilder } from '../../cam3d/fixtures/meshBuilder'
import type { PartMesh } from '../../cam3d/kernel/types'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client'
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher'
import type { Cam3dRequest, Cam3dResponse, ParallelFinishRequest } from '../../cam3d/worker/protocol'
import type { Operation, Setup, Tool, ToolHolder, ToolpathMove } from '../../types'

// A 40 x 20 x 2 slab whose top carries an R6 spherical dome at (20, 10): a
// true rectangle in plan, so the cutter is over the part everywhere in the
// part bounds (hemisphereOnSlab's rim is a 64-gon that cuts the corners off).
function domeOnRectangularSlab(): PartMesh {
  const b = new MeshBuilder()
  const step = 0.25
  const top = (x: number, y: number) => {
    const r2 = (x - 20) ** 2 + (y - 10) ** 2
    return r2 < 36 ? 2 + Math.sqrt(36 - r2) : 2
  }
  const nx = Math.round(40 / step), ny = Math.round(20 / step)
  const v = (i: number, j: number) => b.vertex(i * step, j * step, top(i * step, j * step))
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) b.quad(v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j + 1))
  b.quad(b.vertex(0, 0, 0), b.vertex(0, 20, 0), b.vertex(40, 20, 0), b.vertex(40, 0, 0))
  return b.build()
}
const dome = domeOnRectangularSlab()
// The reach-trim case keeps the fixture the reach seam was proven on (WO-2701).
const slabWithCornersCut = hemisphereOnSlab(6, { x: 40, y: 20, t: 2 })
let mesh: PartMesh = dome
const requests: ParallelFinishRequest[] = []
const worker: WorkerLike = {
  onmessage: null, onerror: null,
  postMessage: message => {
    const request = message as Cam3dRequest
    if (request.kind === 'parallelFinish') requests.push({ ...request, mesh: undefined as never })
    dispatcher.handle(request)
  },
  terminate: () => {},
}
const dispatcher = new Cam3dDispatcher(new BvhKernel(), (message: Cam3dResponse) => {
  worker.onmessage?.({ data: message } as MessageEvent)
})
const client = new Cam3dClient(worker)

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => new ArrayBuffer(8)),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../cam3d/integration/parallel3dOperation', async importOriginal =>
  typedMock<typeof import('../../cam3d/integration/parallel3dOperation')>({
    ...(await importOriginal<typeof import('../../cam3d/integration/parallel3dOperation')>()),
    acquirePartMesh: async () => mesh,
  }))
vi.mock('../../cam3d/integration/appClient', async importOriginal =>
  typedMock<typeof import('../../cam3d/integration/appClient')>({
    ...(await importOriginal<typeof import('../../cam3d/integration/appClient')>()),
    getCam3dClient: () => client, disposeCam3dClient: () => {},
  }))

const { useCamStore } = await import('../../store')
const { postProject } = await import('../../lib/post/postProject')
const { UCCNC_CONFIG } = await import('../../lib/post')
const { countCuttingRuns, readParallel3dParams } = await import('../../cam3d/integration/parallel3dOperation')

const holder: ToolHolder = {
  id: 'holder-3254', name: 'Short ER20',
  segments: [{ height: 30, lowerDiameter: 20, upperDiameter: 20 }],
}
const tool: Tool = {
  id: 'tool-3254', name: '2 mm ball', type: 'ball_end_mill', toolNumber: 1,
  diameter: 2, fluteLength: 20, shankDiameter: 2, overallLength: 60,
  lengthBelowHolder: 30, holderId: holder.id,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: {
    rpm: 10000, feedRate: 1000, plungeRate: 300, rampFeedrate: 450,
    depthOfCut: 2, stepover: 2,
  } },
} as Tool

const RASTER = { stepover: 1, angleDeg: 0, tolerance: 0.1, useStockBoundary: false }
const SPIRAL = { ...RASTER, stepover: 0.5, pathPattern: 'spiral' }

function install(params: Record<string, unknown>, stickout = 30): void {
  const heights = {
    clearanceHeight: 25, clearanceHeightMode: 'absolute', retractHeight: 17,
    feedHeight: 13, topHeight: 8, topHeightMode: 'absolute',
    bottomHeight: 0, bottomHeightMode: 'absolute',
  } as Operation['heights']
  const op = {
    id: 'op-3254', name: 'Dome finish', type: 'parallel_3d', toolId: tool.id,
    enabled: true, status: 'pending', geometrySelections: ['part-3254'], params, heights,
    passes: { stepdown: 2, stepover: 1, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0,
      leadOutRadius: 0, },
    smartHeight: smartHeightAuthorityFixture('parallel_3d', {
      setupId: 'setup-3254', heights, params, geometryIds: ['part-3254'],
    }),
  } as Operation
  const bounds = {
    min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 2 },
    size: { x: 40, y: 20, z: 2 }, center: { x: 20, y: 10, z: 1 },
  }
  const setup = {
    id: 'setup-3254', name: 'Setup 1', notes: '', operations: [op],
    wcs: { id: 'wcs-3254', label: 'G54', fixtureOffset: 54, stockId: 'stock-3254',
      origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 },
      yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0,
      offsetZBottom: 0, material: 'aluminum' },
  } as Setup
  useCamStore.setState(state => ({
    project: { ...state.project, setups: [setup], activeSetupId: setup.id,
      activeOperationId: op.id,
      // The 8 mm dome does not fit inside the 2 mm slab, so an unlocked membership is re-derived
      // (dropped) on Open; locked, Save and Open is a true round trip. The ball chip-feed pass (#1011)
      // reads the part's stock, so its cut feeds depend on this link.
      geometry: [{ id: 'part-3254', name: 'Dome', filename: 'dome.stl', type: 'mesh',
        format: 'stl', loaded: true, stockId: 'stock-3254', stockIdLocked: true,
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
        boundingBox: { ...bounds, max: { x: 40, y: 20, z: 8 },
          size: { x: 40, y: 20, z: 8 }, center: { x: 20, y: 10, z: 4 } } }],
      sceneStock: { mode: 'fixed', autoOffsetXY: 0, autoOffsetZTop: 0,
        fixedWidth: 40, fixedHeight: 20, fixedDepth: 2,
        fixedStocks: [{ id: 'stock-3254', name: 'Slab stock', width: 40, height: 20,
          depth: 2, position: { x: 0, y: 0, z: 0 } }] },
      stocks: [{ id: 'stock-3254', name: 'Slab stock', mode: 'explicit', bounds,
        position: { x: 0, y: 0, z: 0 } }],
    },
    toolLibrary: [{ ...tool, lengthBelowHolder: stickout }], holders: [holder],
    toolpathBatch: null, consoleEvents: [],
  }))
}

const currentOp = (): Operation => useCamStore.getState().project.setups[0].operations[0]

async function generate(): Promise<{ moves: ToolpathMove[]; gcode: string[] }> {
  requests.length = 0
  await useCamStore.getState().computeOperationToolpath('setup-3254', 'op-3254')
  await vi.waitFor(() => expect(['ready', 'error']).toContain(currentOp().status), { timeout: 30000 })
  const state = useCamStore.getState()
  const project = { ...state.project, toolLibrary: state.toolLibrary, holders: state.holders }
  const setup = project.setups[0]
  const op = setup.operations[0]
  expect(op.status, op.errorMessage).toBe('ready')
  const posted = postProject(project, [setup], UCCNC_CONFIG, {
    mode: 'separate', pauseBetweenSetups: false, baseName: 'wo3254', ext: 'nc',
  })
  expect(posted.diagnostics.filter(d => d.level === 'error')).toEqual([])
  const result = posted.files![0].result
  const span = result.operationSpans!.find(s => s.opId === op.id)!
  return { moves: op.toolpathMoves ?? [], gcode: result.gcode.split('\n').slice(span.startLine - 1, span.endLine) }
}

const spiralNotices = () => useCamStore.getState().consoleEvents
  .map(event => event.message).filter(message => message.includes('Surface spiral'))

describe('WO-3254 Parallel Finish surface spiral through the production route', () => {
  let saved = ''
  beforeAll(() => {
    vi.stubGlobal('window', { __cncViewport: { getStockBounds: () => ({
      min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 2 },
    }) } })
  })
  afterAll(() => vi.unstubAllGlobals())
  beforeEach(() => {
    saved = ''
    ;(globalThis as unknown as { liencamHost: unknown }).liencamHost = {
      saveFile: async (_name: string, data: string) => { saved = data; return 'test' },
    }
  })

  it('a saved raster without the field reads, computes and posts exactly as a raster', async () => {
    // The reader never invents the key for a raster.
    expect('pathPattern' in readParallel3dParams(RASTER)).toBe(false)
    expect('pathPattern' in readParallel3dParams({ ...RASTER, pathPattern: 'parallel' })).toBe(false)
    expect('pathPattern' in readParallel3dParams({ ...RASTER, pathPattern: 'zigzag' })).toBe(false)
    install(RASTER)
    const legacy = await generate()
    expect(requests).toHaveLength(1)
    expect('pathPattern' in requests[0]).toBe(false)
    install({ ...RASTER, pathPattern: 'parallel' })
    const explicit = await generate()
    expect('pathPattern' in requests[0]).toBe(false)
    expect(explicit.moves).toEqual(legacy.moves)
    expect(explicit.gcode).toEqual(legacy.gcode)
    expect(countCuttingRuns(legacy.moves)).toBeGreaterThan(5)
  }, 60000)

  it('Surface spiral posts one continuous inward run inside the strict boundary', async () => {
    install(SPIRAL)
    const { moves, gcode } = await generate()
    expect(requests).toHaveLength(1)
    expect(requests[0].pathPattern).toBe('spiral')
    // Strict boundary is the spiral's AUTO: no overrun region is sent.
    expect(requests[0].overrunBoundary).toBeUndefined()
    expect(countCuttingRuns(moves), JSON.stringify(useCamStore.getState().consoleEvents.map(e => e.message))).toBe(1)
    const cuts = moves.filter(m => m.role === 'cut')
    // The STL is recentred for display (the viewport's addSTL frame), so the
    // part bounds sit at [-20, 20] x [-10, 10] in the posted frame.
    for (const m of cuts) {
      expect(Math.abs(m.x)).toBeLessThanOrEqual(20 + 1e-6)
      expect(Math.abs(m.y)).toBeLessThanOrEqual(10 + 1e-6)
    }
    // Outside to centre: the first cut is on the boundary, the last on the
    // collapsed centre ridge (y = 0, |x| <= 10).
    const first = cuts[0], last = cuts[cuts.length - 1]
    expect(Math.min(20 - Math.abs(first.x), 10 - Math.abs(first.y))).toBeLessThan(1e-6)
    expect(Math.abs(last.y)).toBeLessThan(0.5)
    expect(Math.abs(last.x)).toBeLessThanOrEqual(10.5)
    // It rides over the dome: the highest cut is the dome top plus nothing.
    expect(Math.max(...cuts.map(m => m.z))).toBeGreaterThan(7.9)
    // No rapid between the first and the last cut: no between-band lift.
    const i0 = moves.indexOf(first), i1 = moves.lastIndexOf(last)
    expect(moves.slice(i0, i1 + 1).filter(m => m.type === 'rapid')).toHaveLength(0)
    // The post carries it: one G0 approach, then feeds only (modal G1) until
    // the closing retract -- no G0 inside the spiral.
    const firstFeed = gcode.findIndex(line => line.startsWith('G1 '))
    expect(firstFeed).toBeGreaterThan(0)
    const lastCutLine = gcode.length - 1 - [...gcode].reverse().findIndex(line => /^[XY]/.test(line))
    expect(gcode.slice(firstFeed, lastCutLine + 1).filter(line => line.startsWith('G0'))).toEqual([])
    expect(spiralNotices()).toEqual([])
  }, 60000)

  it('changing the pattern is one undo entry and invalidates the path; redo restores it', async () => {
    install(RASTER)
    await generate()
    expect(currentOp().toolpathMoves?.length).toBeGreaterThan(0)
    const before = useCamStore.getState().project
    // The Properties panel's Path select writes exactly this patch.
    useCamStore.getState().updateOperation('setup-3254', 'op-3254', {
      params: { ...currentOp().params, pathPattern: 'spiral' },
      status: 'outdated', toolpathMoves: undefined, generationFingerprint: undefined,
    })
    expect(currentOp().params.pathPattern).toBe('spiral')
    expect(currentOp().status).toBe('outdated')
    expect(currentOp().toolpathMoves).toBeUndefined()
    useCamStore.getState().undo()
    expect(useCamStore.getState().project.setups[0].operations[0].params)
      .toEqual(before.setups[0].operations[0].params)
    expect('pathPattern' in currentOp().params).toBe(false)
    useCamStore.getState().redo()
    expect(currentOp().params.pathPattern).toBe('spiral')
  }, 60000)

  it('Save and Open keep the spiral, and it regenerates to the same path', async () => {
    install(SPIRAL)
    const first = await generate()
    expect(await useCamStore.getState().saveProjectToFile()).toBe('saved')
    const file = JSON.parse(saved)
    expect(file.setups[0].operations[0].params.pathPattern).toBe('spiral')
    await useCamStore.getState().loadProjectFromFile(saved)
    expect(currentOp().params.pathPattern).toBe('spiral')
    useCamStore.setState(state => ({ toolLibrary: [{ ...tool }], holders: [holder], consoleEvents: [] , project: state.project }))
    const second = await generate()
    expect(requests[0].pathPattern).toBe('spiral')
    const cutsOf = (moves: ToolpathMove[]) => moves.filter(m => m.role === 'cut')
    // The cut is the same spiral. (Entry/link moves are the reloaded project's
    // own height and stock answers, which this order does not own.)
    expect(cutsOf(second.moves)).toEqual(cutsOf(first.moves))
  }, 60000)

  it('when the reach trim splits the final spiral, the result says so', async () => {
    // A 4 mm stick-out on the 30 mm holder cannot reach the slab beside the dome.
    mesh = slabWithCornersCut
    install(SPIRAL, 4)
    const { moves } = await generate()
    mesh = dome
    const runs = countCuttingRuns(moves)
    expect(runs).toBeGreaterThan(1)
    expect(spiralNotices().some(message =>
      message.includes(`split the final spiral into ${runs} separate cutting runs`))).toBe(true)
  }, 60000)
})
