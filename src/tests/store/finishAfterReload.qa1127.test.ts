import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
//
// QA 11-27 finding 3: open the knob, reload the page, then regenerate the
// finishing passes. The browser brings the project back from local storage,
// but the model document stays on disk until something reads it. 3D Finish and
// Waterline machine the real model (not the saved display mesh), and they
// refused with `body "RIMF": this project has no 3D model to read.` while the
// knob was plainly on screen. 3D Rough kept working because it reads the
// display mesh.
//
// The round trip here is the real one: File Open writes the model checkpoint,
// the store's own saved browser copy is read back through its persist rehydrate
// into a fresh state, the in-memory model document is dropped (what a reload
// does), and only then are both finishing passes generated.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import { typedMock } from '../support/typedMock'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client'
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher'
import type { Cam3dRequest, Cam3dResponse } from '../../cam3d/worker/protocol'
import { createOclWaterlineSlicer, type OclWaterlineModule } from '../../cam3d/kernel/oclWaterline'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

// The browser keeps each modeled body's display mesh in IndexedDB, which jsdom
// lacks: the same calls, kept in memory.
const displayCache = vi.hoisted(() => new Map<string, import('../../types').ModelBodyDisplay>())
vi.mock('../../lib/modelBodyDisplayCache', async (importOriginal) => {
  type Cache = typeof import('../../lib/modelBodyDisplayCache')
  type Scope = Parameters<Cache['loadCachedModelBodyDisplay']>[0]
  const key = (s: Scope) => `${s.projectId}|${s.geometryId}|${s.bodyId}|${s.version}`
  return typedMock<Cache>({
    ...await importOriginal<Cache>(),
    cacheModelBodyDisplay: vi.fn(async (scope: Scope, display) => { displayCache.set(key(scope), display) }),
    loadCachedModelBodyDisplay: vi.fn(async (scope: Scope) => displayCache.get(key(scope)) ?? null),
    removeCachedModelBodyDisplay: vi.fn(async () => {}),
    pruneModelBodyDisplayCache: vi.fn(async () => {}),
  })
})

vi.mock('../../cam3d/integration/appClient', async importOriginal =>
  typedMock<typeof import('../../cam3d/integration/appClient')>({
    ...await importOriginal<typeof import('../../cam3d/integration/appClient')>(),
    getCam3dClient: () => cam3d,
  }))

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { useCamStore } = await import('../../store')
const { createLocalGeomService } = await import('../../geom')
const { resetDocumentHolder, setDocumentStorage, collectDocumentArchive } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { __setModelBodyHeadlessClientFactoryForTests } = await import('../../lib/cam/modelBodyHoleRecognition')
const { restoreGeometryToViewport } = await import('../../lib/viewport/restoreScene')

const KNOB = 'examples/06-knob-handwheel/knob-handwheel.camproject'

// The finishing passes run for real, in this process: the app's own cam3d
// dispatcher and kernel, and the real Waterline slicer, over a direct channel
// in place of a browser worker.
const require = createRequire(import.meta.url)
const channel: WorkerLike = {
  onmessage: null, onerror: null,
  postMessage: message => dispatcher.handle(message as Cam3dRequest), terminate() {},
}
const dispatcher = new Cam3dDispatcher(new BvhKernel(), (message: Cam3dResponse) => {
  channel.onmessage?.({ data: message } as MessageEvent)
}, { slicer: createOclWaterlineSlicer({ load: async () => require('@opencamlib/opencamlib/lib/emscripten/index.js') as OclWaterlineModule }) })
const cam3d = new Cam3dClient(channel)

beforeEach(() => {
  resetDocumentHolder()
  __setModelBodyHeadlessClientFactoryForTests(() => createLocalGeomService())
})
afterEach(() => {
  __setModelBodyHeadlessClientFactoryForTests(null)
  resetDocumentHolder()
})

describe('QA 11-27: the knob finishes after a page reload', () => {
  it('3D Finish and Waterline read the model back from its saved checkpoint, and the project is unchanged', async () => {
    const storage = new InMemoryDocumentStorage()
    setDocumentStorage(storage)
    await useCamStore.getState().loadProjectFromFile(fs.readFileSync(fixturePath(KNOB), 'utf8'))
    const opened = useCamStore.getState().project
    const setupId = opened.setups[0].id
    const finishes = opened.setups[0].operations.filter(o => o.type === 'parallel_3d' || o.type === 'waterline_3d')
    expect(finishes.map(o => o.name)).toEqual(['3D Finish 2', 'Waterline Finish 3'])
    // Coarser passes keep the run short; the model read under test is the same.
    useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(setup => ({
      ...setup,
      operations: setup.operations.map(o => o.type === 'parallel_3d' ? { ...o, params: { ...o.params, stepover: 2, tolerance: 0.2 } }
        : o.type === 'waterline_3d' ? { ...o, params: { ...o.params, stepdown: 3, tolerance: 0.2 } } : o),
    })) } }))
    const itemBefore = structuredClone(opened.modelItems)
    const geometryBefore = opened.geometry.map(g => g.id)

    // Reload: wait for the deferred browser save, then read it back into the store.
    await vi.waitFor(() => {
      const saved = [...mem.values()].find(v => v.includes(opened.id) && v.includes('"stepdown":3'))
      expect(saved).toBeDefined()
    }, { timeout: 10_000 })
    resetDocumentHolder()
    setDocumentStorage(storage)
    await useCamStore.persist.rehydrate()
    const reloaded = useCamStore.getState().project
    expect(reloaded.id).toBe(opened.id)
    expect(collectDocumentArchive('legacy'), 'a reload holds no model document in memory').toBeUndefined()
    // The boot redraw: the knob's display mesh comes back from its cache, so the
    // model is on screen, exactly as the tester saw it.
    const drawn: string[] = []
    const vp = {
      addSTL: async () => ({ min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } }),
      setSTLVisible: () => {}, setPartLoopsOnFacePlane: () => {}, setPartProjectedLoops: () => {},
      addBrepModel: () => {}, add2DGeometry: () => {},
      addModelBody: (id: string) => { drawn.push(id) },
    }
    const store = useCamStore.getState()
    await restoreGeometryToViewport(vp, reloaded.geometry, {
      patchGeometry: store.patchGeometry, setBrepImportError: store.setBrepImportError,
    }, reloaded.stocks ?? [], new Set(), reloaded.id)
    expect(drawn).toEqual(['modelbody:FRM1'])
    expect(collectDocumentArchive('legacy'), 'the redraw does not read the model document').toBeUndefined()

    for (const op of finishes) {
      await useCamStore.getState().computeOperationToolpath(setupId, op.id)
      const after = useCamStore.getState().project.setups[0].operations.find(o => o.id === op.id)!
      expect(after.errorMessage ?? '', op.name).not.toMatch(/no 3D model/)
      expect(after.status, `${op.name}: ${after.errorMessage}`).toBe('ready')
      expect(after.toolpathMoves?.some(m => m.role === 'cut'), `${op.name} cuts`).toBe(true)
    }
    // Reading the model back never rewrites what was saved.
    expect(useCamStore.getState().project.modelItems).toEqual(itemBefore)
    expect(useCamStore.getState().project.geometry.map(g => g.id)).toEqual(geometryBefore)
  }, 120_000)
})
