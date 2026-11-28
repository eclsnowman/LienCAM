// @vitest-environment node
//
// Spec S1 / L7 / ST6 (Architect 2026-11-19 06:38Z, after PR #1309): a move faster than the
// cutting feed is allowed only where it removes nothing. The soft jaws' Pocket 2 is a 28 mm
// circle centred 10 mm behind the jaw's back edge, so most of every ring is open air, and
// #1309 follows that air as the ring's own arc at the fast traverse feed (F800 1,613.7 mm
// became 222.7 mm, F5000 128.8 mm became 1,527.5 mm over both jaws). This holds every such
// move to zero material and zero engagement, measured here on the stock and not taken from
// the planner: the shipped project, real store Generate, real toolpath worker, the moves
// replayed in order into a 0.1 mm model of the jaw.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { ToolpathMove } from '../../types'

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


import { ZDexelField, removeSweep } from '../../cam3d/stock'
import { radialEngagement } from '../../lib/analysis/toolpathEngagement'

let workerSelf: { postMessage: (m: unknown) => void; onmessage: ((event: { data: unknown }) => unknown) | null } | undefined
type Move = ToolpathMove
type Box = { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }
const FILE = 'examples/03-soft-jaws/soft-jaws.camproject'
const CELL = 0.1

/** Arcs read as 1 degree chords of the same role and feed, each knowing the move it came from. */
function expand(moves: Move[]): (Move & { src: number })[] {
  const out: (Move & { src: number })[] = [{ ...moves[0], src: 0 }]
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type !== 'arc_cw' && b.type !== 'arc_ccw') { out.push({ ...b, src: i }); continue }
    const r = Math.hypot(a.x - b.cx!, a.y - b.cy!), start = Math.atan2(a.y - b.cy!, a.x - b.cx!), sign = b.type === 'arc_cw' ? -1 : 1
    let sweep = (Math.atan2(b.y - b.cy!, b.x - b.cx!) - start) * sign
    while (sweep <= 1e-12) sweep += 2 * Math.PI
    const n = Math.max(1, Math.ceil(sweep / (Math.PI / 180)))
    for (let k = 1; k < n; k++) out.push({ ...b, type: 'feed', cx: undefined, cy: undefined, src: i, z: a.z + (b.z - a.z) * k / n,
      x: b.cx! + r * Math.cos(start + sign * sweep * k / n), y: b.cy! + r * Math.sin(start + sign * sweep * k / n) })
    out.push({ ...b, type: 'feed', cx: undefined, cy: undefined, src: i })
  }
  return out
}

/** Replays the path in order. For every fed move: the material it removes and the widest
 *  radial engagement met on stock as the moves before it left it. */
function replay(moves: Move[], stock: Box, diameter: number, cutFeed: number) {
  const field = ZDexelField.fromBox({ minX: stock.min.x, minY: stock.min.y, minZ: stock.min.z, maxX: stock.max.x, maxY: stock.max.y, maxZ: stock.max.z }, CELL, 4_000_000)
  const cutter = { kind: 'flat' as const, diameter }
  const volume = () => { let sum = 0; for (let c = 0; c < field.top.length; c++) sum += Math.max(0, field.top[c] - field.bottom[c]); return sum * CELL * CELL }
  const fast = new Map<number, { mm: number; mm3: number; engagementMm: number }>()
  const start = volume()
  let fastMm3 = 0
  const path = expand(moves)
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i]
    if (b.type === 'rapid') continue
    const sweep = { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }
    if ((b.feed ?? cutFeed) <= cutFeed) { removeSweep(field, sweep, cutter); continue }
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    let engagementMm = 0
    if (length > 1e-9) for (let k = 0, n = Math.max(1, Math.ceil(length / 0.25)); k <= n; k++)
      engagementMm = Math.max(engagementMm, radialEngagement(field, a.x + (b.x - a.x) * k / n, a.y + (b.y - a.y) * k / n, a.z + (b.z - a.z) * k / n, b.x - a.x, b.y - a.y, cutter))
    const before = volume()
    removeSweep(field, sweep, cutter)
    const mm3 = before - volume(), row = fast.get(b.src) ?? { mm: 0, mm3: 0, engagementMm: 0 }
    row.mm += Math.hypot(length, b.z - a.z); row.mm3 += mm3; row.engagementMm = Math.max(row.engagementMm, engagementMm)
    fast.set(b.src, row); fastMm3 += mm3
  }
  return { fast, fastMm3, cutMm3: start - volume() - fastMm3 }
}

describe('Pocket: a move faster than the cutting feed removes nothing (S1, L7, ST6)', () => {
  it.each([['Jaw 1 - G54', -1], ['Jaw 2 - G55', 1]] as const)('soft jaws %s, Pocket 2', async (setupName, towardJaw) => {
    const { useCamStore, smartHeightStockBounds, setupProvenStockId } = await import('../../store')
    const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
    const { InMemoryDocumentStorage } = await import('../../doc/persist')
    type Handler = ((event: { data: unknown }) => unknown) | null
    type Request = { type: string; payload: { opId: string; tool: { diameter: number }; stockBlock: Box; feedrateOverride: { feedRate: number } } }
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
    const requests = new Map<string, Request>(), results = new Map<string, Move[]>()
    g.Worker = class { onmessage: Handler = null; onerror: Handler = null; private readonly toolpath: boolean
      constructor(url: unknown) { this.toolpath = String(url).includes('toolpathWorker'); if (!this.toolpath) throw new Error('Model worker unavailable') }
      postMessage(data: Request) { if (!this.toolpath) return
        if (data?.payload?.opId) requests.set(data.payload.opId, data)
        // The worker's own answer, in the frame of the request's stock block.
        active = { onmessage: event => { const done = event.data as { type?: string; moves?: Move[] }
          if (done.type === 'TOOLPATH_COMPLETE' && data?.payload?.opId) results.set(data.payload.opId, done.moves ?? [])
          return this.onmessage?.(event) } }
        void worker.onmessage?.({ data }) }
      terminate() {} }
    resetDocumentHolder(); setDocumentStorage(new InMemoryDocumentStorage())
    delete g.window!.__cncViewport
    await useCamStore.getState().loadProjectFromFile(readFileSync(path.resolve(FILE), 'utf8'))
    g.window!.__cncViewport = { getStockBounds: (stockId?: string) => {
      const project = useCamStore.getState().project
      const setup = project.setups.find(s => s.id === project.activeSetupId) ?? project.setups[0]
      return smartHeightStockBounds(project, stockId ?? setupProvenStockId(setup, project)!)
    } }
    const setup = useCamStore.getState().project.setups.find(s => s.name === setupName)!
    useCamStore.getState().setActiveSetup(setup.id)
    const pocket = setup.operations.find(o => o.name === 'Pocket 2')!
    for (const op of setup.operations.slice(0, setup.operations.indexOf(pocket) + 1).filter(o => o.enabled))
      await useCamStore.getState().computeOperationToolpath(setup.id, op.id)
    const shipped = useCamStore.getState().project.setups.find(s => s.id === setup.id)!.operations.find(o => o.id === pocket.id)!
    expect(shipped.status, shipped.errorMessage).toBe('ready')
    const { stockBlock, tool, feedrateOverride } = requests.get(pocket.id)!.payload, moves = results.get(pocket.id)!
    const cutFeed = feedrateOverride.feedRate

    // On the raw jaw: the most material any fast move could meet (the Face before it only
    // removes more).
    const { fast, fastMm3, cutMm3 } = replay(moves, stockBlock, tool.diameter, cutFeed)
    const fastMm = [...fast.values()].reduce((sum, row) => sum + row.mm, 0)
    // The pocket still runs its air fast (measured 787.2 mm on Jaw 1, 775.6 mm on Jaw 2) ...
    expect(fast.size, 'moves above the cutting feed').toBeGreaterThan(50)
    expect(fastMm, 'length above the cutting feed, mm').toBeGreaterThan(700)
    // ... and the cutting moves still cut the pocket (431.7 mm3 on each jaw).
    expect(cutMm3, 'material removed at the cutting feed or slower, mm3').toBeGreaterThan(400)
    for (const [index, row] of fast) {
      const at = `move ${index} to X${moves[index].x.toFixed(3)} Y${moves[index].y.toFixed(3)} Z${moves[index].z.toFixed(3)} F${moves[index].feed}`
      expect(row.mm3, `${at}: material removed, mm3`).toBe(0)
      expect(row.engagementMm, `${at}: radial engagement, mm`).toBe(0)
    }
    expect(fastMm3).toBe(0)

    // Control: the same path 3 mm closer to the jaw. The reading must see the fast moves cut.
    const shifted = replay(moves.map(m => ({ ...m, y: m.y + 3 * towardJaw, cy: m.cy === undefined ? undefined : m.cy + 3 * towardJaw })), stockBlock, tool.diameter, cutFeed)
    expect(shifted.fastMm3, 'control: fast moves pushed 3 mm into the jaw remove material, mm3').toBeGreaterThan(10)
    expect(Math.max(...[...shifted.fast.values()].map(row => row.engagementMm)), 'control: and read engaged, mm').toBeGreaterThan(0.5)
  }, 600_000)
})
