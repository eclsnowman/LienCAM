import * as fs from 'node:fs'
import * as path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { CachedStepDisplay, StepDisplayTessellation } from '../../lib/stepCache'
import type { BrepModelPayload } from '../../lib/cam/geometry/occt/model/types'
import { typedMock } from '../support/typedMock'
import { ENTRY_STANDOFF_MAX_MM, liftCensus } from '../../kernel/linking/liftTags'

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

// P4-71 / TOOLPATH-SPEC Q1 rank 3, L6: report all rises, judge needless lifts independently.
// The four bound (c10728aaf7) counted tall vertical rapids. ec1e260fdc switched its counter
// to every rise, including 0.05 mm links, without requalifying that bound. Keep the four
// tall-lift ceiling, including the exit; never pin the current total (101 on this recipe).
// Use production defaults, rather than the historical pack's TRANSIT=final override.
// Route measurements and the still-open P1-62 ownership: docs/evidence/P4-71/README.md.
describe('Knob 3D rough pass order (production defaults)', () => {
  beforeAll(async () => {
    resetDocumentHolder()
    setDocumentStorage(new InMemoryDocumentStorage())
    const viewport = g.window!.__cncViewport
    delete g.window!.__cncViewport
    useCamStore.getState().newProject()
    await useCamStore.getState().loadProjectFromFile(fs.readFileSync(KNOB_FILE, 'utf8'))
    g.window!.__cncViewport = viewport
  })
  it('retains the four tall-lift ceiling and rejects replay-proved needless lifts', { timeout: 900_000 }, async () => {
    const start = useCamStore.getState().project
    viewportSetup = start.setups.findIndex(s => s.name === 'Setup 1')
    const setupId = start.setups[viewportSetup].id
    const opId = start.setups[viewportSetup].operations.find(o => o.name === '3D Rough 1')!.id
    await useCamStore.getState().computeOperationToolpath(setupId, opId)
    const op = useCamStore.getState().project.setups[viewportSetup].operations.find(o => o.id === opId)!
    expect(op.status, op.errorMessage ?? '').toBe('ready')
    const moves = op.toolpathMoves ?? []
    const census = liftCensus(moves)
    // A single small climb that only gains the arrival height is not a hub retract.
    // Repeated climbs or surplus ascent never get this exception. All rises remain in
    // the physical census and must pass the independent stock/part replay below.
    const tall = census.rows.filter(r => r.class === 'lift' && !(r.riseMm <= ENTRY_STANDOFF_MAX_MM + 1e-6
      && r.peakZ <= moves[r.last].z + 1e-6
      && r.riseMm <= moves[r.last].z - moves[r.first - 1].z + 1e-6
      && census.rows.filter(p => p.first === r.first).length === 1))
    expect(census.rows.filter(r => r.class === 'lift' && !r.reason), 'L6 untagged physical lifts').toEqual([])
    expect(tall.length, `all physical lifts: ${census.lifts}; tall lifts including exit`).toBeLessThanOrEqual(4)
    const exits = census.rows.filter(r => r.reason === 'end-of-op')
    expect(exits, 'one final exit, never an internal exemption').toHaveLength(1)
    expect(exits[0].last).toBe(moves.length - 1)

    const state = useCamStore.getState()
    const setup = state.project.setups[viewportSetup]
    const bounds = smartHeightStockBounds(state.project, setupProvenStockId(setup, state.project)!)!
    const geometry = state.project.geometry.find(g2 => g2.id === op.geometrySelections?.[0])!
    const { resolveAdaptive3dPartSource } = await import('../../cam3d/integration/adaptive3dPartSource')
    const { worldBakedMesh } = await import('../../lib/cam/booleanMeshModel')
    const source = resolveAdaptive3dPartSource(geometry, state.project.modelItemPlacements ?? [])
    const part = worldBakedMesh(source.partMesh.positions, source.partMesh.indices, source)
    const tool = state.toolLibrary.find(t => t.id === op.toolId)!
    const input = { operation: op, tool, machine: state.project.machine, part, family: 'adaptive_3d',
      stockBounds: { minX: bounds.min.x, minY: bounds.min.y, minZ: bounds.min.z,
        maxX: bounds.max.x, maxY: bounds.max.y, maxZ: bounds.max.z } }
    const { measureAcceptance } = await import('../../lib/analysis/toolpathAcceptance')
    const measured = await measureAcceptance(input)
    expect(measured.levers.lifts, 'every physical lift is reported').toBe(census.lifts)
    expect(measured.gouge?.maxGougeMm, 'I2 exact part gouge').toBe(0)
    expect(measured.travel.contactMoves, 'I4 stock travel contacts').toBe(0)

    const { captureToolpathQuality } = await import('../../lib/analysis/toolpathQualityCapture')
    const positions = Float32Array.from(Array.from(part.indices).flatMap(i =>
      [part.positions[i * 3], part.positions[i * 3 + 1], part.positions[i * 3 + 2]]))
    const score = await captureToolpathQuality({ ...input, positions, partSafetyMesh: { ...part, deflectionMm: 0 },
      fixture: 'examples/06-knob-handwheel/knob-handwheel.camproject:Setup 1:3D Rough 1',
      cellMm: 0.25, retainPerMove: false })
    // Zero alone is not L6 PASS: this measurer searches straight lower routes, not detours.
    // P1-62 retains the second Z16.78 hub crossing's pass-order loss; no catch-all waiver.
    for (const r of tall.filter(r => r.reason !== 'end-of-op')) {
      const route = score.liftRoutes?.find(p => p.firstMove === r.first && p.lastMove === r.last)
      expect(route, `independent lower-route measurement for lift at ${r.first}`).toBeDefined()
      expect(route!.liftMs).not.toBeNull()
      expect(route!.lowMs).not.toBeNull()
    }
    expect(score.metrics.needlessLifts, 'rank 3: clear lower route no slower than emitted lift').toBe(0)
  })
})
