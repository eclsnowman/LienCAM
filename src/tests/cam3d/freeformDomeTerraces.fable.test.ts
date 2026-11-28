import * as fs from 'node:fs'
import * as path from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { CachedStepDisplay, StepDisplayTessellation } from '../../lib/stepCache'
import type { BrepModelPayload } from '../../lib/cam/geometry/occt/model/types'
import { typedMock } from '../support/typedMock'

const EXAMPLES_DIR = path.resolve(__dirname, '../../../Example Projects')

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
vi.mock('../../cam3d/integration/parallel3dOperation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/integration/parallel3dOperation')>()
  return typedMock<typeof import('../../cam3d/integration/parallel3dOperation')>({
    ...actual,
    acquirePartMesh: async (source, tolerance) => source.format === 'stl'
      ? actual.acquirePartMesh(source, tolerance)
      : (await import('../helpers/heightScenario')).tessellateSolid(source, tolerance),
  })
})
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

// Pack v4 evidence (Owner 11-18 question: stair-step / terrace removal on the Freeform dome). Skipped unless
// FREEFORM_OUT=<file>. Opens the shipped Full Suite, generates one op on the production worker route, grades it with
// the acceptance oracle and records every ADAPTIVE_STAGE 'terrace' line. FREEFORM_SETUP / FREEFORM_OP pick the op.
const OUT = process.env.FREEFORM_OUT

type ProjectOf = ReturnType<typeof useCamStore.getState>['project']
type OpOf = ProjectOf['setups'][number]['operations'][number]
function modelGeometry(project: ProjectOf, op: OpOf) {
  const id = (op as { geometrySelections?: string[] }).geometrySelections?.[0]
  const geo = id ? project.geometry.find(g2 => g2.id === id) : undefined
  return geo && geo.format === 'model' ? geo : undefined
}
async function modeledPartMesh(project: ProjectOf, geo: ProjectOf['geometry'][number]) {
  const { resolveAdaptive3dPartSource } = await import('../../cam3d/integration/adaptive3dPartSource')
  const { worldBakedMesh } = await import('../../lib/cam/booleanMeshModel')
  const source = resolveAdaptive3dPartSource(geo, project.modelItemPlacements ?? [])
  return { ...worldBakedMesh(source.partMesh.positions, source.partMesh.indices, source), deflectionMm: 0 }
}
const SETUP = process.env.FREEFORM_SETUP ?? 'Setup 5'
const OP = process.env.FREEFORM_OP ?? '3D Rough 1'
describe.skipIf(!OUT)('Freeform dome stair steps (evidence)', () => {
  beforeAll(async () => {
    resetDocumentHolder()
    setDocumentStorage(new InMemoryDocumentStorage())
    const viewport = g.window!.__cncViewport
    delete g.window!.__cncViewport
    useCamStore.getState().newProject()
    // FREEFORM_FILE=<path from the repo root> opens another shipped project (default: Example Projects/Full Suite).
    let text = fs.readFileSync(process.env.FREEFORM_FILE ? path.resolve(process.env.FREEFORM_FILE) : path.join(EXAMPLES_DIR, 'Full Suite.camproject'), 'utf8')
    // FREEFORM_PARAMS='{"intermediateStepdown":true}' sets operation settings on the op before the project opens.
    if (process.env.FREEFORM_PARAMS) {
      const doc = JSON.parse(text) as { project?: { setups?: { name: string; operations: { name: string; params: Record<string, unknown> }[] }[] }; setups?: { name: string; operations: { name: string; params: Record<string, unknown> }[] }[] }
      const setups = doc.project?.setups ?? doc.setups ?? []
      const op = setups.find(x => x.name === SETUP)?.operations.find(o => o.name === OP)
      if (!op) throw new Error('FREEFORM_PARAMS: op not found in the file')
      Object.assign(op.params, JSON.parse(process.env.FREEFORM_PARAMS))
      text = JSON.stringify(doc)
    }
    await useCamStore.getState().loadProjectFromFile(text)
    g.window!.__cncViewport = viewport
  })
  it('generates and grades', { timeout: 7_200_000 }, async () => {
    const terraces: unknown[] = []
    const log = console.log
    console.log = (...args: unknown[]) => {
      const line = String(args[0] ?? '')
      if (line.startsWith('ADAPTIVE_STAGE ') && line.includes('"terrace"')) terraces.push(JSON.parse(line.slice(15)))
      log(...args)
    }
    const start = useCamStore.getState().project
    viewportSetup = start.setups.findIndex(s => s.name === SETUP)
    const setupId = start.setups[viewportSetup].id
    const opId = start.setups[viewportSetup].operations.find(o => o.name === OP)!.id
    const began = performance.now()
    try { await useCamStore.getState().computeOperationToolpath(setupId, opId) } finally { console.log = log }
    const generateS = (performance.now() - began) / 1000
    const state = useCamStore.getState()
    const setup = state.project.setups.find(s => s.id === setupId)!
    const op = setup.operations.find(o => o.id === opId)!
    expect(op.status, op.errorMessage ?? '').toBe('ready')
    const bounds = smartHeightStockBounds(state.project, setupProvenStockId(setup, state.project)!)!
    const partId = (op.params as { geometryId?: string }).geometryId
    const geometry = state.project.geometry.find(g2 => g2.id === (partId ?? op.geometrySelections?.[0])) ?? state.project.geometry.find(g2 => g2.format === 'step' && (g2 as { stockId?: string }).stockId === setupProvenStockId(setup, state.project))
    let measurement: unknown = null, note = ''
    try {
      const { createRequire } = await import('node:module')
      Object.assign(globalThis, { require: createRequire(import.meta.url), __dirname: process.cwd(), __filename: import.meta.url })
      const { loadOcctModel } = await import('../../lib/cam/geometry/occt/model/loader')
      const { makeOcctCoreTessellator } = await import('../../cam3d/input/occtCoreTessellator')
      const { stepQualitySafetyMesh } = await import('../../lib/analysis/toolpathQualityMesh')
      const { measureAcceptance } = await import('../../lib/analysis/toolpathAcceptance')
      const oc = await loadOcctModel({ wasmBinary: fs.readFileSync('src/lib/cam/geometry/occt/model/vendor/occt-model.wasm') })
      const bytes = geometry ? stepBytes.get(geometry.id) : undefined
      // A modeled body (the knob) has no STEP bytes: grade against the solid the 3D route itself machined, its
      // tessellation placed by its Model Item (the same adapter the store calls).
      const modeled = modelGeometry(state.project, op)
      const stl = geometry?.format === 'stl' ? stlBytes.get(geometry.id) : undefined
      if (!(geometry && (bytes || stl)) && !modeled) throw new Error('no STEP bytes for the op part: ' + (geometry?.id ?? 'none') + ' / ' + [...stepBytes.keys()].join(','))
      const stlPart = stl && geometry ? await (async () => {
        const { acquirePartMesh } = await import('../../cam3d/integration/parallel3dOperation')
        const { resolveAdaptive3dPartSource } = await import('../../cam3d/integration/adaptive3dPartSource')
        const { worldBakedMesh } = await import('../../lib/cam/booleanMeshModel')
        const source = resolveAdaptive3dPartSource(geometry, state.project.modelItemPlacements ?? [],
          await acquirePartMesh({ format: 'stl', bytes: stl }, 0.05))
        return { ...worldBakedMesh(source.partMesh.positions, source.partMesh.indices, source), deflectionMm: 0 }
      })() : undefined
      const part = stlPart ?? (geometry && bytes
        ? await stepQualitySafetyMesh(bytes, (op.params as { tolerance?: number }).tolerance ?? 0.05, geometry, null, makeOcctCoreTessellator(oc))
        : await modeledPartMesh(state.project, modeled!))
      measurement = await measureAcceptance({ operation: op, tool: state.toolLibrary.find(t => t.id === op.toolId)!, machine: state.project.machine,
        stockBounds: { minX: bounds.min.x, minY: bounds.min.y, minZ: bounds.min.z, maxX: bounds.max.x, maxY: bounds.max.y, maxZ: bounds.max.z }, part, family: 'adaptive_3d',
        // FREEFORM_PRIOR=1: the setup's earlier operations are replayed into the stock first (a finish after its rough).
        ...(process.env.FREEFORM_PRIOR === '1' ? { prior: setup.operations.slice(0, setup.operations.indexOf(op)).filter(o => o.enabled !== false && (o.toolpathMoves?.length ?? 0) > 0).map(o => ({ moves: o.toolpathMoves!, tool: state.toolLibrary.find(t => t.id === o.toolId)! })) } : {}),
        // FREEFORM_RESIDUAL=1: the per-column rest map; the part mesh is written beside it for offline drop checks.
        ...(process.env.FREEFORM_RESIDUAL === '1' ? { residualMap: true } : {}) })
      if (process.env.FREEFORM_RESIDUAL === '1') fs.writeFileSync(OUT!.replace(/.json$/, '-part.json'), JSON.stringify({ positions: Array.from(part.positions), indices: Array.from(part.indices), stockBounds: bounds }))
    } catch (error) { note = error instanceof Error ? error.stack ?? error.message : String(error) }
    fs.writeFileSync(OUT!, JSON.stringify({ setup: SETUP, op: OP, generateS, moves: op.toolpathMoves?.length ?? 0, params: op.params,
      tool: state.toolLibrary.find(t => t.id === op.toolId), terraces, measurement, note }, null, 1))
    fs.writeFileSync(OUT!.replace(/.json$/, '-moves.json'), JSON.stringify(op.toolpathMoves ?? []))
    expect(note, 'acceptance measurement completed').toBe('')
    const measured = measurement as Awaited<ReturnType<typeof import('../../lib/analysis/toolpathAcceptance').measureAcceptance>>
    expect(measured.gouge?.maxGougeMm, 'I2 exact gouge').toBe(0)
    expect(measured.travel.contactMoves, 'I4 travel contacts').toBe(0)
  })
})
