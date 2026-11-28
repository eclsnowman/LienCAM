import * as fs from 'node:fs'
import * as path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { CachedStepDisplay, StepDisplayTessellation } from '../../lib/stepCache'
import type { BrepModelPayload } from '../../lib/cam/geometry/occt/model/types'
import { typedMock } from '../support/typedMock'

const KNOB_FILE = path.resolve(__dirname, '../../../examples/06-knob-handwheel/knob-handwheel.camproject')

const stlBytes = new Map<string, ArrayBuffer>()
const stepBytes = new Map<string, ArrayBuffer>()
const stepDisplay = new Map<string, CachedStepDisplay>()
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async (id: string, buffer: ArrayBuffer) => { stlBytes.set(id, buffer) }),
  loadCachedSTL: vi.fn(async (id: string) => stlBytes.get(id) ?? null),
  removeCachedSTL: vi.fn(async (id: string) => { stlBytes.delete(id) }),
}))
vi.mock('../../lib/stepCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/stepCache')>()
  return typedMock<typeof import('../../lib/stepCache')>({
    ...actual,
    cacheStep: vi.fn(async (id: string, buffer: ArrayBuffer) => { stepBytes.set(id, buffer) }),
    loadCachedStep: vi.fn(async (id: string) => stepBytes.get(id) ?? null),
    removeCachedStep: vi.fn(async (id: string) => { stepBytes.delete(id) }),
    cacheStepDisplay: vi.fn(async (
      id: string, payload: BrepModelPayload, sourceSha256: string, tessellation: StepDisplayTessellation | null,
    ) => {
      stepDisplay.set(id, { displayContractVersion: 1, sourceSha256, tessellation, payload, byteLength: 0, updatedAt: 0 })
    }),
    loadCachedStepDisplay: vi.fn(async (id: string) => stepDisplay.get(id) ?? null),
    removeCachedStepDisplay: vi.fn(async (id: string) => { stepDisplay.delete(id) }),
  })
})

// The 3D route's two other seams, exactly as trayDefaultRough.wo3333 replaces them: part tessellation and the cam3d client.
vi.mock('../../cam3d/integration/parallel3dOperation', async (importOriginal) =>
  typedMock<typeof import('../../cam3d/integration/parallel3dOperation')>({
    ...(await importOriginal<typeof import('../../cam3d/integration/parallel3dOperation')>()),
    acquirePartMesh: async (source, tolerance) => (await import('../helpers/heightScenario')).tessellateSolid(source, tolerance),
  }))
vi.mock('../../cam3d/integration/appClient', async (importOriginal) =>
  typedMock<typeof import('../../cam3d/integration/appClient')>({
    ...(await importOriginal<typeof import('../../cam3d/integration/appClient')>()),
    getCam3dClient: () => scenario.inProcessCam3dClient(),
    disposeCam3dClient: () => {},
  }))
const scenario = await import('../helpers/heightScenario')
await scenario.prepareInProcessCam3dClient()
const { useCamStore, smartHeightStockBounds, setupProvenStockId } = await import('../../store')
const { ensureClipperReady } = await import('../../lib/cam/face2d/clipperOffset')
// The worker runs in-process: the store posts to a Worker shim that hands the request
// straight to toolpathWorker's onmessage, exactly as the browser would.
type Handler = ((event: { data: unknown }) => void) | null
const g = globalThis as unknown as {
  window?: Record<string, unknown>
  self: { postMessage: (m: unknown) => void; onmessage: ((e: { data: unknown }) => unknown) | null }
  Worker: unknown
}
let activeShim: { onmessage: Handler } | null = null
let viewportSetup = 0
if (g.window === undefined) g.window = {}
g.window.__cncViewport = {
  getStockBounds: (stockId?: string) => {
    const project = useCamStore.getState().project
    const setup = project.setups[viewportSetup]
    return smartHeightStockBounds(project, stockId ?? setupProvenStockId(setup, project)!)
  },
}
g.self = { postMessage: (m: unknown) => { activeShim?.onmessage?.({ data: m }) }, onmessage: null }
await import('../../lib/cam/toolpathWorker')
const workerSelf = g.self
g.Worker = class {
  // Only the CAM transport is shimmed; other module workers (the STEP reader) use their in-process fallback.
  constructor(url: string | URL) { if (!String(url).includes('/toolpathWorker.')) throw new Error('Module worker unavailable in this test transport') }
  onmessage: Handler = null
  onerror: Handler = null
  postMessage(data: unknown) { activeShim = this; void workerSelf.onmessage?.({ data }) }
  terminate() { activeShim = null }
}
await ensureClipperReady()


const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')


// LATER-31 (from P4-71 / #2071): the shipped knob's Setup 1 / 3D Rough 1 reads a 0.25 mm peak of about 10.4 mm2
// against the 9 mm2 planner ceiling. Measured on production Generate: every step over the ceiling is a side-entry
// lead-in already slowed to the load-feed floor (half feed), and none lasts longer than the planner's own 2 mm
// transient allowance. The raw reading stays reported; I3 judges the fed load under the unchanged 9 mm2 ceiling.
describe('Knob 3D rough short-window load (LATER-31)', () => {
  beforeAll(async () => {
    resetDocumentHolder(); setDocumentStorage(new InMemoryDocumentStorage())
    const viewport = g.window!.__cncViewport; delete g.window!.__cncViewport
    useCamStore.getState().newProject()
    await useCamStore.getState().loadProjectFromFile(fs.readFileSync(KNOB_FILE, 'utf8'))
    g.window!.__cncViewport = viewport
  })
  it('over-ceiling steps are short lead-in bites at the feed floor; I3 passes on the fed load', { timeout: 900_000 }, async () => {
    const start = useCamStore.getState().project
    viewportSetup = start.setups.findIndex(s => s.name === 'Setup 1')
    const setupId = start.setups[viewportSetup].id
    const opId = start.setups[viewportSetup].operations.find(o => o.name === '3D Rough 1')!.id
    await useCamStore.getState().computeOperationToolpath(setupId, opId)
    const op = useCamStore.getState().project.setups[viewportSetup].operations.find(o => o.id === opId)!
    expect(op.status, op.errorMessage ?? '').toBe('ready')
    const state = useCamStore.getState()
    const setup = state.project.setups[viewportSetup]
    const bounds = smartHeightStockBounds(state.project, setupProvenStockId(setup, state.project)!)!
    const geometry = state.project.geometry.find(g2 => g2.id === op.geometrySelections?.[0])!
    const { resolveAdaptive3dPartSource } = await import('../../cam3d/integration/adaptive3dPartSource')
    const { worldBakedMesh } = await import('../../lib/cam/booleanMeshModel')
    const source = resolveAdaptive3dPartSource(geometry, state.project.modelItemPlacements ?? [])
    const part = worldBakedMesh(source.partMesh.positions, source.partMesh.indices, source)
    const tool = state.toolLibrary.find(t => t.id === op.toolId)!
    const stockBounds = { minX: bounds.min.x, minY: bounds.min.y, minZ: bounds.min.z, maxX: bounds.max.x, maxY: bounds.max.y, maxZ: bounds.max.z }
    const over: { first: number; last: number }[] = []
    const { measureAcceptance, judgeAcceptance } = await import('../../lib/analysis/toolpathAcceptance')
    const measured = await measureAcceptance({ operation: op, tool, machine: state.project.machine, part, family: 'adaptive_3d', stockBounds,
      onLoadStep: s => { if (s.areaMm2 > 9) over.push({ first: s.start.move, last: s.end.move }) } })
    const load = measured.load!
    expect(load.limitMm2).toBe(9)
    expect(load.peakMm2, 'the raw short-window reading is kept').toBeGreaterThan(9)
    expect(load.maxMm2, 'the 1 mm windows stay under the ceiling').toBeLessThan(9)
    const moves = op.toolpathMoves!, cutFeed = tool.feedsAndSpeeds!.default!.feedRate
    expect(over.length).toBeGreaterThan(0)
    for (const step of over) for (let k = Math.max(1, step.first); k <= step.last; k++) {
      expect(moves[k].role, `move ${k}`).toBe('lead_in')
      expect(moves[k].feed!, `move ${k} feed`).toBeLessThanOrEqual(cutFeed / 2 + 1e-9)
    }
    expect(load.overLimitRunMm).toBeLessThanOrEqual(2)
    expect(load.peakFeedMm2).toBeLessThan(9)
    expect(judgeAcceptance(measured, measured).invariants.I3.verdict).toBe('PASS')
  })
})
