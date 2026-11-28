import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// WO-2754: adapt the preserved passive production trace. Only the new policy
// changes in memory; original diagnosis receipts and project stay untouched.
import { createHash } from 'node:crypto'
import { fork, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

const source = resolve('examples/01-fixture-plate/fixture-plate.camproject')
const bytes = new Map<string, ArrayBuffer>()

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async (id: string, value: ArrayBuffer) => { bytes.set(id, value) }),
  loadCachedSTL: vi.fn(async (id: string) => bytes.get(id) ?? null),
  removeCachedSTL: vi.fn(async (id: string) => { bytes.delete(id) }),
}))

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (key: string) => mem.get(key) ?? null,
    key: (index: number) => [...mem.keys()][index] ?? null,
    removeItem: (key: string) => { mem.delete(key) },
    setItem: (key: string, value: string) => { mem.set(key, String(value)) },
  },
  configurable: true,
})

const { useCamStore, smartHeightStockBounds, setupProvenStockId } = await import('../../store')
const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')

type Message = { type: string; [key: string]: unknown }
const dispatched: Message[] = []
const completed: Message[] = []
const host = globalThis as unknown as { window?: Record<string, unknown>; Worker: unknown }
host.window ??= {}
const children = new Set<ProductionWorker>()
// Match real Worker scheduling: actual store dispatch stays here, while the
// real toolpathWorker handler executes off-thread through existing vite-node.
// Advanced IPC preserves typed arrays/undefined; no request/result substitution.
class ProductionWorker {
  onmessage: ((event: { data: Message }) => void) | null = null
  onerror: ((error: Error) => void) | null = null
  private child: ChildProcess
  private ready = false
  private stopping = false
  private failed = false
  private queued: Message[] = []
  readonly closed: Promise<void>
  constructor() {
    this.child = fork(resolve('node_modules/vite-node/vite-node.mjs'),
      [resolve('src/tests/fixtures/WO-2754/production-worker-child.ts')], {
        cwd: process.cwd(), execArgv: [], serialization: 'advanced',
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      })
    children.add(this)
    this.closed = new Promise(resolveClose => this.child.once('close', () => {
      children.delete(this)
      resolveClose()
    }))
    this.child.stdout?.on('data', data => process.stdout.write(data))
    this.child.stderr?.on('data', data => process.stderr.write(data))
    this.child.on('error', error => this.fail(error))
    this.child.on('exit', (code, signal) => {
      if (!this.stopping) this.fail(new Error(`Production worker exited before termination: ${code}/${signal}`))
    })
    this.child.on('message', wire => {
      if (this.stopping) return
      const value = wire as { kind?: string; message?: Message; error?: string }
      if (value.kind === 'ready') {
        this.ready = true
        for (const message of this.queued.splice(0)) this.send(message)
      } else if (value.kind === 'response' && value.message) {
        if (value.message.type === 'TOOLPATH_COMPLETE') completed.push(structuredClone(value.message))
        this.onmessage?.({ data: value.message })
      } else this.fail(new Error(value.error ?? 'Unexpected production worker protocol message'))
    })
  }
  private fail(error: Error) {
    if (this.failed || this.stopping) return
    this.failed = true
    this.onerror?.(error)
    this.terminate()
  }
  private send(message: Message) {
    this.child.send({ kind: 'request', message }, error => { if (error) this.fail(error) })
  }
  postMessage(data: Message): void {
    const message = structuredClone(data)
    if (data.type === 'COMPUTE_CHAMFER') dispatched.push(structuredClone(data))
    if (this.ready) this.send(message)
    else this.queued.push(message)
  }
  terminate(): void {
    if (this.stopping) return
    this.stopping = true
    this.queued = []
    this.child.kill('SIGTERM')
  }
  forceTerminate(): void { this.child.kill('SIGKILL') }
}
host.Worker = ProductionWorker
afterEach(async () => {
  const owned = [...children]
  for (const child of owned) child.terminate()
  const force = setTimeout(() => { for (const child of owned) child.forceTerminate() }, 2_000)
  try { await Promise.all(owned.map(child => child.closed)) }
  finally { clearTimeout(force) }
})
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const sourceSha256 = (text: string) => sha256(text.replace(/\r\n/g, '\n'))



// Resolver boundary controls share this order's production test lane. These are
// input controls, not proof about the Fixture Plate's generated motion.
import { resolveWorkholdingObstacles } from '../../store/fixtureObstacles'
import { resolveWorkholdingPlacements } from '../../lib/workholding/resolveWorkholding'
import type { ImportedGeometry, Project, WorkholdingModel } from '../../types'
import type { WorkholdingShapeReader } from '../../lib/workholding/shapes'

const zero = { x: 0, y: 0, z: 0 }
const pose = { position: zero, rotation: zero }
const noShape: WorkholdingShapeReader = { stl: async () => null, step: async () => null }
function fixtureRow(patch: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return { id: 'jaw-shape', name: 'Jaw', filename: 'jaw.stl', type: 'mesh', format: 'stl', loaded: true,
    position: zero, rotation: zero, workholding: true,
    boundingBox: { min: zero, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }, ...patch } as ImportedGeometry
}
function assembly(missingDefinition = false): WorkholdingModel {
  return { definitions: missingDefinition ? [] : [{ id: 'vise', name: 'Vise', kind: 'vise', revision: 1,
    components: [{ id: 'jaw', name: 'Jaw', geometryId: 'jaw-shape', localPose: pose }] }],
    instances: [{ id: 'instance', definitionId: 'vise', worldPose: pose, setupScope: { kind: 'all' } }] } as WorkholdingModel
}
const available = (workholding?: WorkholdingModel) => ({ workholding, setupId: 'setup', includeAvailability: true })
describe('WO-2754 scoped workholding availability', () => {
  it('distinguishes no obstacles from an omitted in-scope definition', async () => {
    expect((await resolveWorkholdingObstacles([], [], [], noShape, available())).availability).toEqual({ complete: true, omissions: [] })
    expect((await resolveWorkholdingObstacles([], [], [], noShape, available(assembly(true)))).availability)
      .toMatchObject({ complete: false, omissions: [{ instanceId: 'instance', reason: 'missing-definition' }] })
  })
  it('reports missing component identities, respecting the cut-body exclusion', async () => {
    const scope = available(assembly())
    expect((await resolveWorkholdingObstacles([], [], [], noShape, scope)).availability)
      .toMatchObject({ complete: false, omissions: [{ geometryId: 'jaw-shape', reason: 'missing-component' }] })
    expect((await resolveWorkholdingObstacles([], [], ['jaw-shape'], noShape, scope)).availability?.complete).toBe(true)
  })
  it('keeps out-of-setup missing definitions outside the obligation', async () => {
    const model = assembly(true)
    model.instances[0].setupScope = { kind: 'setups', setupIds: ['other'] } as typeof model.instances[0]['setupScope']
    expect((await resolveWorkholdingObstacles([], [], [], noShape, available(model))).availability?.complete).toBe(true)
  })
  it('retains conservative boxes and their existing notice without calling them omissions', async () => {
    const row = fixtureRow()
    const ordinary = await resolveWorkholdingObstacles([row], [], [], noShape)
    const qualified = await resolveWorkholdingObstacles([row], [], [], noShape, available())
    expect(qualified.meshes).toEqual(ordinary.meshes)
    expect(qualified.notices).toEqual(ordinary.notices)
    expect(qualified.meshes).toHaveLength(1)
    expect(qualified.availability?.complete).toBe(true)
  })
  it('distinguishes positively planar rows from failed exact+box resolution', async () => {
    const planar = fixtureRow({ format: 'sketch', type: 'curves_2d' })
    planar.boundingBox.max.z = planar.boundingBox.min.z
    expect((await resolveWorkholdingObstacles([planar], [], [], noShape, available())).availability?.complete).toBe(true)
    const failed = fixtureRow({ boundingBox: undefined } as unknown as Partial<ImportedGeometry>)
    expect((await resolveWorkholdingObstacles([failed], [], [], noShape, available())).availability?.complete).toBe(false)
  })
  it('records missing marked-row Model Item placement instead of inferring an empty fixture', async () => {
    const row = fixtureRow({ format: 'model', modelItemId: 'missing' })
    const placements = resolveWorkholdingPlacements({ geometry: [row], modelItemPlacements: [], workholding: undefined } as Pick<Project, 'geometry' | 'modelItemPlacements' | 'workholding'>,
      'setup', { includeAvailability: true })
    expect(placements.omissions).toMatchObject([{ geometryId: row.id, reason: 'missing-placement' }])
    expect((await resolveWorkholdingObstacles([row], [], [], noShape, available())).availability?.complete).toBe(false)
  })
  it('keeps joint-zero fallback placed and complete', async () => {
    const model = assembly()
    model.definitions[0].components[0].joint = { kind: 'linear', axis: zero, minMm: 0, maxMm: 10, closedAtMm: 0 }
    const result = await resolveWorkholdingObstacles([fixtureRow()], [], [], noShape, available(model))
    expect(result.meshes).toHaveLength(1)
    expect(result.notices.join(' ')).toContain('zero position')
    expect(result.availability?.complete).toBe(true)
  })
})


// Transport-boundary controls only: actual store dispatch/freshness closure,
// deliberately controlled completion. These are not CAM or motion evidence.
describe('WO-2754 absent replay predecessor dependency', () => {
  it.each([
    { name: 'publishes an unchanged completion with predecessor dependency', changeWhilePending: false },
    { name: 'rejects a delayed completion after predecessor authored inputs change', changeWhilePending: true },
  ])('$name', { timeout: 15_000 }, async ({ changeWhilePending }) => {
    // The shipped example is fixture data here, read (never written). Its
    // content is regenerated with the examples (WO-2975, 1935f923b0), so these
    // transport controls prove the file is unchanged by the run rather than
    // pinning one regeneration; the on-demand receipt run above keeps the
    // WO-2515 pin its receipts describe.
    const originalText = readFileSync(fixturePath(source), 'utf8')
    const originalSha256 = sourceSha256(originalText)
    const fixture = JSON.parse(originalText)
    const savedSetup = fixture.setups[0]
    const thread = savedSetup.operations.find((op: { type: string }) => op.type === 'thread_mill')!
    const chamfer = savedSetup.operations.find((op: { name: string }) => op.name === 'Chamfer 5')!
    expect(thread.status).toBe('ready')
    // Isolated in-memory dependency fixture: no replayable predecessor remains.
    // Restoring its saved ready result below is fixture setup, not regeneration.
    savedSetup.operations = [thread, chamfer]
    const realWorker = host.Worker
    const oldViewport = host.window!.__cncViewport
    const deliveries: { message: Message; worker: BoundaryWorker }[] = []
    class BoundaryWorker {
      onmessage: ((event: { data: Message }) => void) | null = null
      onerror: ((error: unknown) => void) | null = null
      postMessage(message: Message): void {
        if (message.type !== 'COMPUTE_CHAMFER') throw new Error('Unexpected boundary fixture dispatch: ' + message.type)
        deliveries.push({ message: structuredClone(message), worker: this })
      }
      terminate(): void { /* no native process in this transport fixture */ }
    }
    let pending: Promise<void> | undefined
    let delivered = false
    try {
      mem.clear(); bytes.clear(); resetDocumentHolder()
      setDocumentStorage(new InMemoryDocumentStorage())
      useCamStore.getState().newProject()
      await useCamStore.getState().loadProjectFromFile(JSON.stringify(fixture))
      host.window!.__cncViewport = {
        getStockBounds: (stockId?: string) => {
          const project = useCamStore.getState().project, activeSetup = project.setups[0]
          return smartHeightStockBounds(project, stockId ?? setupProvenStockId(activeSetup, project)!)
        },
      }
      const setupId = useCamStore.getState().project.setups[0].id
      const current = () => useCamStore.getState().project.setups[0]
      const target = current().operations.find(op => op.id === chamfer.id)!
      useCamStore.getState().updateOperation(setupId, target.id, { params: { ...target.params, entryPolicy: 'clear_space' } })
      // Controlled saved-result publication AFTER fixture setup. Its original
      // fingerprint described removed predecessors; compute the real current
      // fingerprint rather than bypassing normal freshness reconciliation.
      // The saved path/height authority is fixture data, not a newly cut path.
      const { projectOperationFingerprint } = await import('../../lib/cam/generationFingerprint')
      const beforePublication = current().operations.find(op => op.id === thread.id)!
      const restoredResult = {
        ...beforePublication, status: 'ready' as const, toolpathMoves: thread.toolpathMoves,
        resolvedHeights: thread.resolvedHeights, resolvedHeightPlan: thread.resolvedHeightPlan,
      }
      const generationFingerprint = projectOperationFingerprint(
        useCamStore.getState().project, current(), restoredResult, restoredResult.resolvedHeights,
        undefined, toolId => useCamStore.getState().toolLibrary.find(tool => tool.id === toolId),
      )
      useCamStore.getState().updateOperation(setupId, thread.id, {
        status: 'ready', toolpathMoves: restoredResult.toolpathMoves,
        resolvedHeights: restoredResult.resolvedHeights, resolvedHeightPlan: restoredResult.resolvedHeightPlan,
        generationFingerprint,
      })
      const readyThread = current().operations.find(op => op.id === thread.id)!
      expect(readyThread.enabled).toBe(true)
      expect(readyThread.status).toBe('ready')
      expect(readyThread.toolpathMoves!.length).toBeGreaterThan(0)
      expect(useCamStore.getState().toolLibrary.find(t => t.id === readyThread.toolId)?.type).toBe('thread_mill')
      expect(readyThread.generationFingerprint).toBe(generationFingerprint)
      host.Worker = BoundaryWorker
      pending = useCamStore.getState().computeOperationToolpath(setupId, target.id)
      await vi.waitFor(() => expect(deliveries).toHaveLength(1), { timeout: 5_000, interval: 10 })
      expect(current().operations.find(op => op.id === thread.id)!.status).toBe('ready')
      const held = deliveries[0]
      const payload = held.message.payload as import('../../lib/cam/types').ChamferWorkerPayload & { noEarlierOperations?: boolean }
      expect(payload.params.entryPolicy).toBe('clear_space')
      expect(payload.stockBlock).toBeDefined()
      expect(payload.remainingStock).toBeUndefined()
      expect(payload.noEarlierOperations).not.toBe(true)
      expect(payload.entryEvidence?.stockSource).toBe('loaded-stock-envelope')
      expect(payload.clearSpacePredecessors).toEqual([])
      expect(current().operations.map(op => op.id)).toEqual([thread.id, target.id])
      if (changeWhilePending) {
        const before = current().operations.find(op => op.id === thread.id)!
        useCamStore.getState().updateOperation(setupId, thread.id, { params: { ...before.params, pitch: 1.25 } })
      }
      // Same controlled response in both cases; no geometry routine ran here.
      const moves = [{ type: 'rapid', role: 'rapid', x: 0, y: 0, z: 15 },
        { type: 'feed', role: 'cut', x: 0, y: 0, z: -.8, feed: 400 }]
      delivered = true
      held.worker.onmessage?.({ data: { type: 'TOOLPATH_COMPLETE', moves, computeTimeMs: 1 } })
      await pending
      const result = current().operations.find(op => op.id === target.id)!
      if (changeWhilePending) {
        expect(result.status).toBe('outdated')
        expect(result.toolpathMoves).toBeUndefined()
        expect(result.generationFingerprint).toBeUndefined()
      } else {
        expect(result.status).toBe('ready')
        expect(result.toolpathMoves).toEqual(moves)
        expect(result.generationFingerprint).toBeTruthy()
        expect((result as typeof result & { dependsOnPredecessors?: boolean }).dependsOnPredecessors).toBe(true)
      }
    } finally {
      try {
        if (!delivered && deliveries[0]) deliveries[0].worker.onmessage?.({ data: {
          type: 'TOOLPATH_ERROR', message: 'Boundary fixture cleanup; no motion generated.',
        } })
        if (pending) await pending
      } finally {
        host.Worker = realWorker
        host.window!.__cncViewport = oldViewport
        expect(sourceSha256(readFileSync(fixturePath(source), 'utf8'))).toBe(originalSha256)
      }
    }
  })
})
