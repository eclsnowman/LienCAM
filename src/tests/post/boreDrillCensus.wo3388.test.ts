import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// Owner 2026-11-10: posted Drill/Bore output must reach the generated floor, without historical hashes.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalGeomService } from '../../geom'
import { typedMock } from '../support/typedMock'
import { readGcodeProgram, type GcodeDialect } from '../../lib/gcode/reader'
import { toWork } from '../../lib/program/coords'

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
    const worker = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      onerror: null,
      postMessage(message: unknown) { void dispatcher.handle(message as never) },
      terminate() {},
    }
    const dispatcher = new Cam3dDispatcher(new BvhKernel(), (message: unknown) => {
      worker.onmessage?.({ data: message } as MessageEvent)
    })
    return new Cam3dClient(worker as never)
  }
  return typedMock<typeof import('../../cam3d/integration/appClient')>({
    ...actual, getCam3dClient: () => (client ??= make()), disposeCam3dClient: () => { client = null },
  })
})



const EXAMPLES = [
  'Example Projects/Full Suite.camproject',
  'Example Projects/Feature Tour v0.31 (2026-07-25).camproject',
  'examples/01-fixture-plate/fixture-plate.camproject',
  'examples/02-toe-clamps/toe-clamps.camproject',
  'examples/03-soft-jaws/soft-jaws.camproject',
  'examples/04-tool-storage-bar/tool-storage-bar.camproject',
  'examples/07-relief-medallion/relief-medallion.camproject',
  'examples/08-gear-pair/gear-pair.camproject',
]
const HOLE_TYPES = new Set(['drill', 'bore'])

// P1-115: replay real held model documents without a browser Worker.
afterEach(async () => {
  const { __setModelBodyHeadlessClientFactoryForTests } = await import('../../lib/cam/modelBodyHoleRecognition')
  __setModelBodyHeadlessClientFactoryForTests(null)
})

describe('WO-3388 #510: every shipped Drill and Bore reaches its generated floor', () => {
  it('each example\'s Drill and Bore lines, and the WO-3169 model bore, through every shipped post', async () => {
    const { useCamStore, smartHeightStockBounds, setupProvenStockId } = await import('../../store')
    const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
    const { InMemoryDocumentStorage } = await import('../../doc/persist')
    const { BUILT_IN_DIALECTS, postProject } = await import('../../lib/post')
    const { setModelBodyFaceSnapshotReader, setModelBodyHoleRecognizer, __setModelBodyHeadlessClientFactoryForTests } = await import('../../lib/cam/modelBodyHoleRecognition')
    __setModelBodyHeadlessClientFactoryForTests(createLocalGeomService)
    const fixture = await import('../fixtures/WO-3169/fixture')
    type Project = ReturnType<typeof useCamStore.getState>['project']
    type Handler = ((event: { data: unknown }) => unknown) | null
    const g = globalThis as unknown as { window?: Record<string, unknown>; self: { postMessage: (m: unknown) => void; onmessage: Handler }; Worker: unknown }
    let active: { onmessage: Handler } | null = null
    g.window ??= {}
    g.self = { postMessage: message => active?.onmessage?.({ data: message }), onmessage: null }
    await import('../../lib/cam/toolpathWorker')
    const worker = g.self
    // Only the toolpath worker runs in-process. Any other worker (the OCCT model worker a
    // STEP-backed 3D op asks for) throws explicitly, so its request
    // never hangs or reaches toolpathWorker as an unknown message; the operation reports its error.
    g.Worker = class { onmessage: Handler = null; onerror: Handler = null; private readonly toolpath: boolean
      constructor(url: unknown) {
        this.toolpath = String(url).includes('toolpathWorker')
        if (!this.toolpath) throw new Error('Model worker unavailable in this in-process census transport')
      }
      postMessage(data: unknown) { if (!this.toolpath) return; active = this; void worker.onmessage?.({ data }) }
      terminate() { if (active === this) active = null } }
    const viewport = { getStockBounds: (stockId?: string) => {
      const project = useCamStore.getState().project
      const setup = project.setups.find(s => s.id === project.activeSetupId) ?? project.setups[0]
      return smartHeightStockBounds(project, stockId ?? setupProvenStockId(setup, project)!)
    } }
    const posts = BUILT_IN_DIALECTS.filter(d => (d as { builtin?: boolean }).builtin !== false)
    const table: Record<string, string> = {}
    /** Generates every enabled operation of each setup holding a Drill or Bore, posts it, and
     *  checks each Drill and Bore's own posted floor. */
    const census = async (example: string) => {
      for (const setup0 of useCamStore.getState().project.setups) {
        if (!setup0.operations.some(o => o.enabled && HOLE_TYPES.has(o.type))) continue
        useCamStore.getState().setActiveSetup(setup0.id)
        for (const op of setup0.operations.filter(o => o.enabled)) await useCamStore.getState().computeOperationToolpath(setup0.id, op.id)
        const state = useCamStore.getState()
        const project = structuredClone({ ...state.project, toolLibrary: state.toolLibrary }) as Project
        const generated = project.setups.find(s => s.id === setup0.id)!
        // an operation of another type that this harness cannot generate (a 3D rough on a mesh the
        // in-process worker cannot load) is left out of the post and named in the row; a Drill or
        // Bore that does not generate is a refusal row
        const left = generated.operations.filter(o => o.enabled && !HOLE_TYPES.has(o.type) && o.status !== 'ready')
        const setup = { ...generated, operations: generated.operations.map(o => left.includes(o) ? { ...o, enabled: false } : o) }
        const holes = setup.operations.filter(o => o.enabled && HOLE_TYPES.has(o.type))
        const notReady = setup.operations.filter(o => o.enabled && o.status !== 'ready')
        for (const post of posts) {
          const posted = postProject(project, [setup], post, { mode: 'separate', pauseBetweenSetups: false, baseName: 'job', ext: 'nc' })
          for (const op of holes) {
            const key = `${example} | ${setup.name} | ${op.name} | ${post.id}`
            if (!posted.ok) {
              table[key] = `refused: ${posted.diagnostics.filter(d => d.level === 'error').map(d => d.code).join(',')}` +
                (notReady.length ? ` (${notReady.map(o => `${o.name}=${o.status}: ${o.errorMessage ?? ''}`).join('; ')})` : '')
              continue
            }
            const file = (posted.files ?? []).find(f => f.result.operationSpans?.some(s => s.opId === op.id))
            const span = file?.result.operationSpans?.find(s => s.opId === op.id)
            if (!file || !span) { table[key] = 'no span'; continue }
            const decoded = readGcodeProgram(file.result.gcode, {
              dialect: (post.id === 'grblhal' ? 'grbl' : post.id) as GcodeDialect,
              sessionWcs: 'G54', initialPosition: { x: 0, y: 0, z: 30 },
              workOffsets: Object.fromEntries(project.setups.map(s => [`G${s.wcs.fixtureOffset}`, s.wcs.origin])),
              macroMCodes: 'report',
            })
            if (!decoded.ok) { table[key] = `refused: ${decoded.refusal.message}`; continue }
            const cuts = decoded.program.moves.filter((move, i) => move.type !== 'rapid'
              && decoded.program.moveLines[i] >= span.startLine && decoded.program.moveLines[i] <= span.endLine)
            const expectedFloor = op.toolpathMoves!.filter(move => move.type !== 'rapid')
              .reduce((floor, move) => Math.min(floor, toWork(move, setup.wcs).z), Infinity)
            expect(cuts.reduce((floor, move) => Math.min(floor, move.z), Infinity), `${key}: posted cutting floor`)
              .toBeCloseTo(expectedFloor, 2)
            table[key] = 'posted'
          }
        }
      }
    }
    for (const source of EXAMPLES) {
      resetDocumentHolder()
      setDocumentStorage(new InMemoryDocumentStorage())
      delete g.window.__cncViewport
      await useCamStore.getState().loadProjectFromFile(readFileSync(fixturePath(path.resolve(source)), 'utf8'))
      g.window.__cncViewport = viewport
      await census(source)
    }
    // the WO-3169 model bore (a modelled part, the Model kernel's answers injected)
    resetDocumentHolder()
    setDocumentStorage(new InMemoryDocumentStorage())
    setModelBodyHoleRecognizer(async () => fixture.verdicts())
    setModelBodyFaceSnapshotReader(async (_body, face) => fixture.snapshots[face])
    useCamStore.getState().newProject()
    useCamStore.setState(s => ({ toolLibrary: [fixture.tool], project: { ...s.project, geometry: [fixture.geometry()], stocks: [fixture.stock as never],
      setups: [fixture.setup([fixture.operation()])], activeSetupId: 'setup', modelItemPlacements: [fixture.placement] } }))
    await census('WO-3169 model-bore fixture')
    setModelBodyHoleRecognizer(null)
    setModelBodyFaceSnapshotReader(null)

    const refused = Object.entries(table).filter(([, value]) => /^(?:refused:|no span)/.test(value))
    expect(refused, 'no drilled or bored operation may be re-pinned as a refusal: ' + JSON.stringify(refused)).toEqual([])
    expect(Object.keys(table).length, 'every Drill and Bore through every post').toBeGreaterThan(0)

  }, 1_800_000)
})
