// @vitest-environment jsdom
//
// A demo demonstrates (Architect 11-18). The Feature Tour example shipped with a Pocket, an Adaptive
// Clearing, a Contour and a Drill that removed nothing (its Face took the stock to their depth), and
// a 3D finish with no rough, on a stock its part did not sit in. The example was changed so every
// operation removes material, and regenerated. Here every operation of the shipped file is current,
// holds a cutting move and shows no "Cuts nothing" note. That each one removes stock that is still
// there is measured by docs/planning/evidence/feature-tour-cuts/measure.mjs (after.json).
//
// Production route: the file through loadProjectFromFile, and the words through the same functions
// the operations list and the operation card call.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { URL as NodeURL } from 'node:url'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => null), removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', async (importOriginal) => typedMock<typeof import('../../lib/stepCache')>({
  ...(await importOriginal<typeof import('../../lib/stepCache')>()),
  cacheStep: vi.fn(async () => {}), loadCachedStep: vi.fn(async () => null), removeCachedStep: vi.fn(async () => {}),
}))

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => [...mem.keys()][i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  },
  configurable: true,
})

const { useCamStore, smartHeightStockBounds, setupProvenStockId } = await import('../../store')
const { operationStockMiss } = await import('../../store/slices/toolpaths')
const { operationState } = await import('../../ui2/operation-card/operationState')
const { ensureClipperReady } = await import('../../lib/cam/face2d/clipperOffset')

type Handler = ((event: { data: unknown }) => void) | null
const g = globalThis as unknown as {
  window?: Record<string, unknown>
  self: { postMessage: (m: unknown) => void; onmessage: ((e: { data: unknown }) => unknown) | null }
  Worker: unknown
}
let activeShim: { onmessage: Handler } | null = null
g.window = g.window ?? {}
const viewportStub: Record<string, unknown> = {
  getStockBounds: (stockId?: string) => {
    const project = useCamStore.getState().project
    const setup = project.setups[0]
    return smartHeightStockBounds(project, stockId ?? setupProvenStockId(setup, project)!)
  },
}
g.window.__cncViewport = new Proxy(viewportStub, {
  get: (t, k) => (k in t ? t[k as string] : () => undefined),
})
g.self = { postMessage: (m: unknown) => { activeShim?.onmessage?.({ data: m }) }, onmessage: null }
await import('../../lib/cam/toolpathWorker')
const workerSelf = g.self
g.Worker = class {
  onmessage: Handler = null
  onerror: Handler = null
  postMessage(data: unknown) { activeShim = this; void workerSelf.onmessage?.({ data }) }
  terminate() { activeShim = null }
}
class LenientURL extends NodeURL {
  constructor(input: string | URL, base?: string | URL) {
    try { super(input, base) } catch { super(input, 'file:///worker/') }
  }
}
globalThis.URL = LenientURL as unknown as typeof URL
await ensureClipperReady()

const SHIPPED = 'Example Projects/Feature Tour v0.31 (2026-07-25).camproject'
const state = () => useCamStore.getState()
const allOps = () => state().project.setups.flatMap(setup => setup.operations.map(op => ({ setup, op })))

describe('the shipped Feature Tour demonstrates: every operation cuts', () => {
  beforeAll(async () => {
    await state().loadProjectFromFile(readFileSync(join(process.cwd(), SHIPPED), 'utf8'))
  }, 300000)

  it('opens with its ten operations current, in two setups, a rough before the 3D finish', () => {
    expect(state().project.setups.map(setup => setup.operations.map(op => op.name))).toEqual([
      ['Face', 'Pocket', 'Adaptive Clearing', 'Contour', 'Drill', 'Chamfer', 'Engrave', 'Thread Mill'],
      ['3D Rough', '3D Parallel Finish'],
    ])
    expect(allOps().filter(({ op }) => op.status !== 'ready').map(({ op }) => `${op.name}: ${op.status}`)).toEqual([])
  })

  it('no operation is a green Ready that cuts nothing, and none shows a "Cuts nothing" note', () => {
    for (const { op } of allOps()) {
      const s = state()
      const setup = allOps().find(entry => entry.op.id === op.id)!.setup
      expect(op.status, op.name).toBe('ready')
      expect((op.toolpathMoves ?? []).some(move => move.type !== 'rapid' && move.role !== 'link'), `${op.name} holds a fed move that is not a link`).toBe(true)
      expect(operationStockMiss(s.project, s.toolLibrary, setup.id, op), `${op.name}: no "Cuts nothing" note`).toBeNull()
      expect(operationState(op).pill.label, op.name).toBe('Ready')
    }
  })

  it('no operation stops at a depth an earlier operation of its setup already reached over the same loops', () => {
    // The S1 shape, read from the recipe itself: Face, Pocket and Contour all at Z-5.
    const bottoms = state().project.setups[0].operations.map(op => ({ name: op.name, z: op.heights.bottomHeight, loops: (op.params as { loopIds?: string[] }).loopIds ?? [] }))
    const face = bottoms.find(row => row.name === 'Face')!
    for (const row of bottoms.filter(candidate => ['Pocket', 'Adaptive Clearing', 'Contour', 'Drill'].includes(candidate.name))) {
      expect(row.z, `${row.name} bottom`).toBeLessThan(face.z)
    }
  })

  it('the 3D part is alone on its stock, so its rough may clear the stock around it (not only inside the part box)', () => {
    const project = state().project
    const setup = project.setups[1]
    const rough = setup.operations[0]
    expect(rough.type).toBe('adaptive_3d')
    expect((rough.params as { useStockBoundary?: boolean }).useStockBoundary).toBe(true)
    const stockId = setup.wcs.stockId
    const onStock = project.geometry.filter(geo => geo.stockId === stockId).map(geo => geo.id)
    expect(onStock).toEqual(rough.geometrySelections)
    // cutter centres pass the part's own box: the ring at its edge is roughed before the finish rolls over it
    const xs = (rough.toolpathMoves ?? []).filter(move => move.type !== 'rapid').map(move => Math.abs(move.x))
    expect(xs.reduce((most, x) => Math.max(most, x), 0)).toBeGreaterThan(60)
  })
})
