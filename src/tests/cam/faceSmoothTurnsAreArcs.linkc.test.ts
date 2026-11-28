// @vitest-environment node
//
// Item (c), the owner 11-17: Face with Transition = Smooth connects the end of every pass to the
// start of the next with an arc, at every turn. No hop and rapid between passes, and no
// "could not be smooth". Spec ST5 / L1 / S1; graded directly here; by the acceptance oracle (I2, I4) on fable/pack-v4.
// Production route: each shipped Face, real store Generate, real toolpath worker, with
// only the Transition changed on the request the store built.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { ToolpathMove } from '../../types'
import { faceTurns, facedCells } from '../helpers/faceTurns'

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


let workerSelf: { postMessage: (m: unknown) => void; onmessage: ((event: { data: unknown }) => unknown) | null } | undefined

type Move = ToolpathMove
const SHIPPED: [file: string, setup: string, op: string][] = [
  ['examples/01-fixture-plate/fixture-plate.camproject', 'Setup 1', 'Face 1'],
  ['examples/03-soft-jaws/soft-jaws.camproject', 'Jaw 1 - G54', 'Face 1'],
  ['examples/03-soft-jaws/soft-jaws.camproject', 'Jaw 2 - G55', 'Face 1'],
  ['Example Projects/Feature Tour v0.31 (2026-07-25).camproject', 'Setup 1', 'Face'],
  ['Example Projects/Full Suite.camproject', 'Setup 1', 'Plate - face to 4mm'],
  ['Example Projects/Full Suite.camproject', 'Setup 4', 'Face 1'],
]

describe('Face, Transition = Smooth: every turn between passes is an arc (ST5, L1, S1)', () => {
  it.each(SHIPPED)('%s / %s / %s', async (file, setupName, opName) => {
    const { useCamStore, smartHeightStockBounds, setupProvenStockId } = await import('../../store')
    const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
    const { InMemoryDocumentStorage } = await import('../../doc/persist')
    type Handler = ((event: { data: unknown }) => unknown) | null
    type Request = { type: string; payload: { opId: string; params: Record<string, unknown>; tool: { diameter: number }; loops: { closed: boolean; points: { x: number; y: number }[] }[]; stockBlock: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } } } }
    const g = globalThis as unknown as { window?: Record<string, unknown>; self: { postMessage: (m: unknown) => void; onmessage: Handler }; Worker: unknown }
    let active: { onmessage: Handler } | null = null
    g.window ??= {}
    if (!workerSelf) {
      g.self = { postMessage: message => active?.onmessage?.({ data: message }), onmessage: null }
      await import('../../lib/cam/toolpathWorker')
      workerSelf = g.self
    }
    const worker = workerSelf
    worker.postMessage = message => active?.onmessage?.({ data: message })
    const requests = new Map<string, Request>()
    g.Worker = class { onmessage: Handler = null; onerror: Handler = null; private readonly toolpath: boolean
      constructor(url: unknown) { this.toolpath = String(url).includes('toolpathWorker'); if (!this.toolpath) throw new Error('Model worker unavailable') }
      postMessage(data: Request) { if (!this.toolpath) return
        if (data?.payload?.opId) requests.set(data.payload.opId, data)
        active = this; void worker.onmessage?.({ data }) }
      terminate() { if (active === this) active = null } }
    resetDocumentHolder(); setDocumentStorage(new InMemoryDocumentStorage())
    delete g.window!.__cncViewport
    await useCamStore.getState().loadProjectFromFile(readFileSync(path.resolve(file), 'utf8'))
    g.window!.__cncViewport = { getStockBounds: (stockId?: string) => {
      const project = useCamStore.getState().project
      const setup = project.setups.find(s => s.id === project.activeSetupId) ?? project.setups[0]
      return smartHeightStockBounds(project, stockId ?? setupProvenStockId(setup, project)!)
    } }
    const setup = useCamStore.getState().project.setups.find(s => s.name === setupName)!
    useCamStore.getState().setActiveSetup(setup.id)
    const face = setup.operations.find(o => o.name === opName)!
    for (const op of setup.operations.slice(0, setup.operations.indexOf(face) + 1).filter(o => o.enabled))
      await useCamStore.getState().computeOperationToolpath(setup.id, op.id)
    const state = useCamStore.getState(), setupNow = state.project.setups.find(s => s.id === setup.id)!
    const shipped = setupNow.operations.find(o => o.id === face.id)!
    expect(shipped.status, shipped.errorMessage).toBe('ready')
    const request = requests.get(face.id)!

    // The same production request, with only the Transition changed.
    const run = (transition: 'straight' | 'smooth') => new Promise<{ type: string; moves?: Move[]; error?: string; message?: string }>(done => {
      active = { onmessage: event => { const type = (event.data as { type?: string }).type
        if (type === 'TOOLPATH_COMPLETE' || type === 'TOOLPATH_ERROR') done(event.data as never) } }
      void worker.onmessage?.({ data: { ...request, payload: { ...request.payload, params: { ...request.payload.params, transition } } } })
    })
    const straight = await run('straight'), smooth = await run('smooth')
    expect(straight.type, straight.error ?? straight.message).toBe('TOOLPATH_COMPLETE')
    expect(smooth.type, smooth.error ?? smooth.message).toBe('TOOLPATH_COMPLETE')

    const turns = faceTurns(smooth.moves!)
    expect(turns.turns, 'turns between passes').toBeGreaterThan(0)
    expect(turns.hops, 'turns that lift or rapid between two passes').toBe(0)
    expect(turns.withoutArc, 'turns with no G2/G3').toBe(0)
    expect(turns.corners, 'corners inside a turn').toEqual([])
    // Smooth changes how passes join, never where the tool cuts in Z.
    const floor = (moves: Move[]) => Math.min(...moves.map(m => m.z))
    expect(floor(smooth.moves!)).toBe(floor(straight.moves!))

    // Smooth faces everything Straight faces inside the boundary, at every depth.
    const loop = request.payload.loops.filter(l => l.closed).map(l => l.points).sort((p, q) => q.length - p.length)[0]
    const want = facedCells(straight.moves!, request.payload.tool.diameter / 2, loop, request.payload.stockBlock)
    const got = facedCells(smooth.moves!, request.payload.tool.diameter / 2, loop, request.payload.stockBlock)
    let faced = 0, missed = 0
    for (const [level, cells] of want) for (const cell of cells) { faced++; if (!got.get(level)?.has(cell)) missed++ }
    expect(faced).toBeGreaterThan(0)
    expect(missed, 'cells Straight faces and Smooth does not').toBe(0)

    // main has no acceptance oracle (it lives on fable/pack-v4, where this test grades I2 and
    // I4 with it). The same two properties, read directly: no move goes below the faced
    // plane (asserted above: the floors are equal), and Smooth adds no rapid under the stock
    // top that Straight does not make.
    const b = request.payload.stockBlock
    const lowRapids = (moves: Move[]) => moves.filter((m, i) => i > 0 && m.type === 'rapid' && Math.min(m.z, moves[i - 1].z) < b.max.z - 1e-6).length
    console.log(`[face smooth] ${file} / ${setupName} / ${opName}: turns ${turns.turns}, rapids under the stock top Straight ${lowRapids(straight.moves!)}, Smooth ${lowRapids(smooth.moves!)}`)
    expect(lowRapids(smooth.moves!), 'rapids under the stock top').toBeLessThanOrEqual(lowRapids(straight.moves!))
  }, 900_000)
})
