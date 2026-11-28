// @vitest-environment node
//
// Picture review S2 (PR #1274): Full Suite, Setup 5, Contour 2 traced the upper contour
// rings at G0 (760 rapid moves at cutting depth around the part) after the 3D rough and
// finish had already emptied them. Spec S1 / S2 / L3 / ST6: a G0 at cutting depth is a
// link, proved clear with the 1 mm gap, and an emptied lap is one drop, not a traced ring.
// Production route: the shipped project, real store Generate, real toolpath worker.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

const bytes = vi.hoisted(() => new Map<string, ArrayBuffer>())
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async (id: string, buffer: ArrayBuffer) => { bytes.set(id, buffer) }),
  loadCachedSTL: vi.fn(async (id: string) => bytes.get(id) ?? null),
  removeCachedSTL: vi.fn(async (id: string) => { bytes.delete(id) }),
}))
vi.mock('../../lib/stepCache', async (importOriginal) => typedMock<typeof import('../../lib/stepCache')>({
  ...await importOriginal<typeof import('../../lib/stepCache')>(),
  cacheStep: vi.fn(async (id: string, buffer: ArrayBuffer) => { bytes.set(id, buffer) }),
  loadCachedStep: vi.fn(async (id: string) => bytes.get(id) ?? null),
  removeCachedStep: vi.fn(async (id: string) => { bytes.delete(id) }),
}))
vi.mock('../../cam3d/integration/appClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/integration/appClient')>()
  const { BvhKernel } = await import('../../cam3d/kernel/bvhKernel')
  const { Cam3dClient } = await import('../../cam3d/worker/client')
  const { Cam3dDispatcher } = await import('../../cam3d/worker/dispatcher')
  let client: InstanceType<typeof Cam3dClient> | null = null
  const make = () => {
    const worker = { onmessage: null as ((event: MessageEvent) => void) | null, onerror: null,
      postMessage(message: unknown) { void dispatcher.handle(message as never) }, terminate() {} }
    const dispatcher = new Cam3dDispatcher(new BvhKernel(), (message: unknown) => { worker.onmessage?.({ data: message } as MessageEvent) })
    return new Cam3dClient(worker as never)
  }
  return typedMock<typeof import('../../cam3d/integration/appClient')>({ ...actual, getCam3dClient: () => (client ??= make()), disposeCam3dClient: () => { client = null } })
})

vi.mock('../../cam3d/input/stepTessellatorWorker', async () => {
  const { readFileSync } = await import('node:fs')
  const nodePath = await import('node:path')
  const { loadOcctModel } = await import('../../lib/cam/geometry/occt/model/loader')
  const { makeOcctCoreTessellator } = await import('../../cam3d/input/occtCoreTessellator')
  const wasmPath = nodePath.resolve(__dirname, '../../lib/cam/geometry/occt/model/vendor/occt-model.wasm')
  let tessellator: import('../../cam3d/input/types').StepTessellator | null = null
  const workerStepTessellator: import('../../cam3d/input/types').StepTessellator = async (bytes, params) => {
    tessellator ??= makeOcctCoreTessellator(await loadOcctModel({ wasmBinary: readFileSync(wasmPath) }))
    return tessellator(bytes, params)
  }
  return typedMock<typeof import('../../cam3d/input/stepTessellatorWorker')>({ workerStepTessellator })
})

describe('Full Suite Contour 2: G0 at cutting depth (S1, S2, L3, ST6)', () => {
  it('every sideways G0 below the stock top keeps 1 mm from what is left, and emptied laps are not traced', async () => {
    const { useCamStore, smartHeightStockBounds, setupProvenStockId } = await import('../../store')
    const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
    const { InMemoryDocumentStorage } = await import('../../doc/persist')
    type Handler = ((event: { data: unknown }) => unknown) | null
    type Remaining = { bounds: { minX: number; minY: number; maxZ: number }; nx: number; ny: number; resolutionMm: number; topZ: Float32Array }
    const g = globalThis as unknown as { window?: Record<string, unknown>; self: { postMessage: (m: unknown) => void; onmessage: Handler }; Worker: unknown }
    let active: { onmessage: Handler } | null = null
    g.window ??= {}
    g.self = { postMessage: message => active?.onmessage?.({ data: message }), onmessage: null }
    await import('../../lib/cam/toolpathWorker')
    const worker = g.self
    const requests = new Map<string, { remainingStock?: Remaining; tool: { diameter: number } }>()
    g.Worker = class { onmessage: Handler = null; onerror: Handler = null; private readonly toolpath: boolean
      constructor(url: unknown) { this.toolpath = String(url).includes('toolpathWorker'); if (!this.toolpath) throw new Error('Model worker unavailable') }
      postMessage(data: { payload?: { opId?: string } }) { if (!this.toolpath) return
        if (data?.payload?.opId) requests.set(data.payload.opId, data.payload as never)
        active = this; void worker.onmessage?.({ data }) }
      terminate() { if (active === this) active = null } }
    resetDocumentHolder(); setDocumentStorage(new InMemoryDocumentStorage())
    await useCamStore.getState().loadProjectFromFile(readFileSync(path.resolve('Example Projects/Full Suite.camproject'), 'utf8'))
    g.window!.__cncViewport = { getStockBounds: (stockId?: string) => {
      const project = useCamStore.getState().project
      const setup = project.setups.find(s => s.id === project.activeSetupId) ?? project.setups[0]
      return smartHeightStockBounds(project, stockId ?? setupProvenStockId(setup, project)!)
    } }
    const setup = useCamStore.getState().project.setups.find(s => s.name === 'Setup 5')!
    useCamStore.getState().setActiveSetup(setup.id)
    for (const op of setup.operations.filter(o => o.enabled)) await useCamStore.getState().computeOperationToolpath(setup.id, op.id)
    const contour = useCamStore.getState().project.setups.find(s => s.id === setup.id)!.operations.find(o => o.name === 'Contour 2')!
    expect(contour.status, contour.errorMessage).toBe('ready')
    const moves = contour.toolpathMoves!, request = requests.get(contour.id)!, remaining = request.remainingStock!
    expect(remaining, 'the Contour is generated after the 3D rough and finish').toBeTruthy()

    // Independent of the linker: columns of the remaining stock within the cutter radius + 1 mm.
    const radius = request.tool.diameter / 2, cell = remaining.resolutionMm
    const standsWithin = (x: number, y: number, z: number, reach: number): boolean => {
      const i0 = Math.max(0, Math.floor((x - reach - remaining.bounds.minX) / cell)), i1 = Math.min(remaining.nx - 1, Math.floor((x + reach - remaining.bounds.minX) / cell))
      const j0 = Math.max(0, Math.floor((y - reach - remaining.bounds.minY) / cell)), j1 = Math.min(remaining.ny - 1, Math.floor((y + reach - remaining.bounds.minY) / cell))
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const cx = remaining.bounds.minX + (i + 0.5) * cell, cy = remaining.bounds.minY + (j + 0.5) * cell
        if (Math.hypot(cx - x, cy - y) <= reach && remaining.topZ[j * remaining.nx + i] > z + 1e-3) return true
      }
      return false
    }
    const sideways = moves.flatMap((move, i) => i > 0 && move.type === 'rapid' && Math.min(move.z, moves[i - 1].z) < remaining.bounds.maxZ &&
      (move.x !== moves[i - 1].x || move.y !== moves[i - 1].y) ? [{ from: moves[i - 1], to: move }] : [])
    const touching = sideways.filter(({ from, to }) => {
      const z = Math.min(from.z, to.z), steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (cell / 2)))
      for (let k = 0; k <= steps; k++) if (standsWithin(from.x + (to.x - from.x) * k / steps, from.y + (to.y - from.y) * k / steps, z, radius + 1)) return true
      return false
    })
    expect(touching.length, 'sideways G0 below the stock top within 1 mm of remaining material').toBe(0)
    // Before the shared crossing collapsed emptied laps this was 759 moves and 1,493 mm.
    const rapidMm = sideways.reduce((sum, { from, to }) => sum + Math.hypot(to.x - from.x, to.y - from.y), 0)
    expect(sideways.length, 'sideways G0 moves below the stock top').toBeLessThanOrEqual(20)
    expect(rapidMm, 'sideways G0 distance below the stock top, mm').toBeLessThan(300)
  }, 600_000)
})
