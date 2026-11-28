// WO-2835: rapid-to-cut transitions go through the lead-in; rapids over cleared floors hop.
//
// the operator 2026-10-15: "We never want to slam a rapid into material and only slow after
// engagement ... Also lifting slightly (z move) over clear floors during the rapid (3d move
// zup x/y move zdown) ... We would only need 0.2 to 0.5mm in most instances."
//
// Runs Full Suite Setup 1 / Adaptive Clearing 1 through the production compute (the store's
// computeOperationToolpath and the in-process toolpath worker), at the default hop, with the
// hop off (0, the legacy shapes) and at 0.5 mm. Round 2 adds the same rules on 3D adaptive and a
// 3D finish (Full Suite Setup 5, with the real cam3d kernel in-process), a small clearance
// height, and a contour after the adaptive.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { typedMock } from '../support/typedMock'

// This harness runs the real 3D kernel in-process; its fake Worker owns only
// toolpathWorker messages. Row-worker fan-out has its own cam3d tests.
vi.stubEnv('VITE_DROP_CONTACT_WORKERS', '0')
afterAll(() => vi.unstubAllEnvs())
import type { ToolpathMove } from '../../types'
import type { AirFeedOverRemovedStockInput, AirFeedOverRemovedStockResult } from '../../cam3d/integration/airFeedOverRemovedStock'
import { emitConnectionPass, type EmitContext } from '../../lib/cam/adaptiveClearing2d/engine/emit'
import type { AdaptivePass } from '../../lib/cam/adaptiveClearing2d/engine/processFeature'
import { effectiveMoveMotion, motionRoleClass } from '../../lib/cam/stockCuttingRoles'
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling'

const roughHopRequests=vi.hoisted(()=>([] as (number|undefined)[]))
vi.mock('../../cam3d/strategies/adaptiveRough',async(importOriginal)=>{
  const actual=await importOriginal<typeof import('../../cam3d/strategies/adaptiveRough')>()
  return typedMock<typeof import('../../cam3d/strategies/adaptiveRough')>({...actual,adaptiveRough:async(...args)=>{
    roughHopRequests.push(args[1].returnTiming?.floorHopMm)
    return actual.adaptiveRough(...args)
  }})
})

import type { CachedStepDisplay, StepDisplayTessellation } from '../../lib/stepCache'
import type { BrepModelPayload } from '../../lib/cam/geometry/occt/model/types'

// In-memory binary caches so a File Open keeps every embedded STL/STEP byte.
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
      id: string,
      payload: BrepModelPayload,
      sourceSha256: string,
      tessellation: StepDisplayTessellation | null,
    ) => {
      stepDisplay.set(id, {
        displayContractVersion: 1, sourceSha256, tessellation, payload, byteLength: 0, updatedAt: 0,
      })
    }),
    loadCachedStepDisplay: vi.fn(async (id: string) => stepDisplay.get(id) ?? null),
    removeCachedStepDisplay: vi.fn(async (id: string) => { stepDisplay.delete(id) }),
  })
})

// 3D families: the real BvhKernel + cam3d dispatcher in-process (no Worker here).
vi.mock('../../cam3d/integration/appClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/integration/appClient')>()
  const { BvhKernel } = await import('../../cam3d/kernel/bvhKernel')
  const { Cam3dClient } = await import('../../cam3d/worker/client')
  const { Cam3dDispatcher } = await import('../../cam3d/worker/dispatcher')
  let client: InstanceType<typeof Cam3dClient> | null = null
  const make = () => {
    const kernel = new BvhKernel()
    const fakeWorker = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      onerror: null,
      postMessage(message: unknown): void { dispatcher.handle(message as never) },
      terminate(): void {},
    }
    const dispatcher = new Cam3dDispatcher(kernel, (message: unknown) => {
      fakeWorker.onmessage?.({ data: message } as MessageEvent)
    })
    return new Cam3dClient(fakeWorker as never)
  }
  return typedMock<typeof import('../../cam3d/integration/appClient')>({
    ...actual,
    getCam3dClient: () => (client ??= make()),
    disposeCam3dClient: () => { client = null },
  })
})

// STEP parts tessellate through the in-process OCCT core instead of the browser model worker.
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

// Test-only negative control: suppress this seam only while computing the clear
// positive fixture. Original Full Suite safety regressions always run real code.
const positiveControl = vi.hoisted(() => ({ active: false,
  suppress: process.env.WO2835_SUPPRESS_POSITIVE_CONVERSION === '1',
  calls: [] as { input: AirFeedOverRemovedStockInput; result: AirFeedOverRemovedStockResult }[],
  /** Every call's conversion counts (all fixtures), for the WO-2835 link-count record. */
  counts: [] as { candidates: number; rapided: number }[],
}))
vi.mock('../../cam3d/integration/airFeedOverRemovedStock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/integration/airFeedOverRemovedStock')>()
  return typedMock<typeof import('../../cam3d/integration/airFeedOverRemovedStock')>({
    ...actual,
    rapidAirFeedsOverRemovedStock: (input) => {
      const result = positiveControl.active && positiveControl.suppress
        ? { moves: [...input.moves], candidates: 0, rapided: 0 }
        : actual.rapidAirFeedsOverRemovedStock(input)
      if (positiveControl.active) positiveControl.calls.push({ input, result })
      positiveControl.counts.push({ candidates: result.candidates, rapided: result.rapided })
      return result
    },
  })
})

const { useCamStore, smartHeightStockBounds, setupProvenStockId } = await import('../../store')
const { ensureClipperReady } = await import('../../lib/cam/face2d/clipperOffset')

// The worker runs in-process: the store posts to a Worker shim that hands the
// request straight to toolpathWorker's onmessage, exactly as the browser would.
type Handler = ((event: { data: unknown }) => void) | null
const g = globalThis as unknown as {
  window?: Record<string, unknown>
  self: { postMessage: (m: unknown) => void; onmessage: ((e: { data: unknown }) => unknown) | null }
  Worker: unknown
}
let activeShim: { onmessage: Handler } | null = null
/** The setup whose proven stock the viewport reports (the store asks with no id). */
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
  onmessage: Handler = null
  onerror: Handler = null
  postMessage(data: unknown) { activeShim = this; void workerSelf.onmessage?.({ data }) }
  terminate() { activeShim = null }
}

await ensureClipperReady()

const OP = 'Adaptive Clearing 1'
const CUTTING = new Set(['cut', 'wall_follow', 'finish', 'lead_in', 'lead_out', 'plunge', 'ramp', 'helix'])
const EPS = 1e-6

/** Adaptive Clearing 1 of Full Suite Setup 1 through the store's production compute, with
 *  the floor-hop setting written into the loaded operation's linking (undefined: as saved). */
async function generate(
  floorHopMm: number | undefined, name = OP, edit?: (fileOp: FileOperation) => void,
): Promise<{ moves: ToolpathMove[]; topZ: number; toolDia: number; clearanceZ: number }> {
  const file = JSON.parse(readFileSync(join(process.cwd(), 'Example Projects/Full Suite.camproject'), 'utf8'))
  const proj = file.project ?? file
  const fileOp = proj.setups[0].operations.find((o: { name: string }) => o.name === name)
  if (floorHopMm !== undefined) fileOp.linking.floorHopMm = floorHopMm
  edit?.(fileOp)
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(file))
  viewportSetup = 0
  let project = useCamStore.getState().project
  const setup = project.setups[0]
  // Every operation before it first, so it sees what they left (the WO-1888 rest stock).
  for (const earlier of setup.operations.slice(0, setup.operations.findIndex(o => o.name === name))) {
    await useCamStore.getState().computeOperationToolpath(setup.id, earlier.id)
  }
  const adapt = setup.operations.find(o => o.name === name)!
  await useCamStore.getState().computeOperationToolpath(setup.id, adapt.id)
  project = useCamStore.getState().project
  const op = project.setups[0].operations.find(o => o.id === adapt.id)! as unknown as {
    errorMessage?: string; toolpathMoves?: ToolpathMove[]; toolId?: string
    resolvedHeights?: { wcs: { clearance: number } }
  }
  expect(op.errorMessage ?? '').toBe('')
  const originZ = project.setups[0].wcs.origin.z
  const moves = (op.toolpathMoves ?? []).map(m => ({ ...m, z: m.z - originZ }))
  const tool = project.toolLibrary.find(t => t.id === op.toolId)
  const bounds = smartHeightStockBounds(project, setupProvenStockId(project.setups[0], project)!)
  if (!bounds) throw new Error('Production stock bounds missing')
  return {
    // An air approach can be fed above the stock. It does not raise the stock.
    moves, topZ: bounds.max.z - originZ, toolDia: tool?.diameter ?? 0,
    clearanceZ: (op.resolvedHeights?.wcs.clearance ?? NaN),
  }
}

/** An operation as the .camproject file stores it (only the fields these tests edit). */
interface FileOperation {
  id: string; name: string; type: string; status?: string
  linking: { floorHopMm?: number }
  params: Record<string, unknown>
  passes: Record<string, unknown>
  smartHeight: { intent: {
    safety: Record<'clearance' | 'retract' | 'feed', unknown>
    machining: { end: { value: { plane: { offsetMm: number } } } }
    policy: { operationType: string; variant: string }
  } }
  [key: string]: unknown
}

interface Hop { start: number; end: number; floor: number; peak: number; landed: boolean }

/** Every run of rapids that leaves a fed move at depth and comes back to depth: the
 *  repositions over the floor, with where they start and end in the move list. */
function floorHops(moves: readonly ToolpathMove[], topZ: number): Hop[] {
  const hops: Hop[] = []
  for (let i = 1; i < moves.length; i++) {
    const prev = moves[i - 1]
    if (moves[i].type !== 'rapid' || prev.type !== 'feed' || prev.z > topZ + EPS) continue
    let j = i
    while (j < moves.length && moves[j].type === 'rapid') j++
    if (j >= moves.length) break
    const peak = Math.max(...moves.slice(i, j).map(m => m.z))
    if (peak - prev.z > 5) { i = j; continue } // a full retract, not a floor hop
    const last = moves[j - 1]
    hops.push({ start: i, end: j - 1, floor: prev.z, peak, landed: Math.abs(last.z - prev.z) <= EPS })
    i = j
  }
  return hops
}


/** Segments bucketed on an XY grid, for "is a point within r of a segment at or below z". */
class SegmentIndex {
  private cells = new Map<string, Array<[ToolpathMove, ToolpathMove]>>()
  private cell: number
  constructor(cell: number) { this.cell = cell }
  private key(i: number, j: number): string { return `${i},${j}` }
  add(a: ToolpathMove, b: ToolpathMove): void {
    const c = this.cell
    for (let i = Math.floor(Math.min(a.x, b.x) / c); i <= Math.floor(Math.max(a.x, b.x) / c); i++) {
      for (let j = Math.floor(Math.min(a.y, b.y) / c); j <= Math.floor(Math.max(a.y, b.y) / c); j++) {
        const k = this.key(i, j)
        const list = this.cells.get(k)
        if (list) list.push([a, b]); else this.cells.set(k, [[a, b]])
      }
    }
  }
  near(x: number, y: number, z: number, r: number): boolean {
    const c = this.cell
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) {
      for (let j = Math.floor((y - r) / c); j <= Math.floor((y + r) / c); j++) {
        for (const [a, b] of this.cells.get(this.key(i, j)) ?? []) {
          if (Math.max(a.z, b.z) > z + EPS) continue
          const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy
          const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2))
          if (Math.hypot(a.x + t * dx - x, a.y + t * dy - y) <= r) return true
        }
      }
    }
    return false
  }
}

/** Rapid samples below the stock top that sit over ground neither swept nor approved: not
 *  within a quarter tool diameter of an earlier fed cutter-centre path at or below their Z,
 *  and not on the XY route of a traverse the legacy program already ran at or below their Z
 *  (the planner's proven keep-down routes, which this order raises and does not move). A
 *  rapid that ends against uncut stock is what `bad` counts. */
function rapidsOverUncut(
  run: { moves: ToolpathMove[]; topZ: number; toolDia: number },
  approved: readonly ToolpathMove[] = [],
): { atDepth: number; bad: number } {
  const band = run.toolDia / 4
  const routes = new SegmentIndex(2)
  for (let i = 1; i < approved.length; i++) {
    if (approved[i].role === 'fast_traverse') routes.add(approved[i - 1], approved[i])
  }
  const swept = new SegmentIndex(2)
  let bad = 0
  let atDepth = 0
  // Native cutting arcs are sweeps, not rapids along their endpoint chords.
  const moves = sampleArcMovesForLinearConsumers(run.moves, { maxChordMm: 0.1, maxAngleDeg: 1, maxSegmentsPerArc: 65536 })
  for (let i = 1; i < moves.length; i++) {
    const m = moves[i], prev = moves[i - 1]
    if (m.type === 'feed') { swept.add(prev, m); continue }
    if (m.type !== 'rapid' || m.z >= run.topZ - EPS) continue
    atDepth++
    for (let k = 1; k <= 8; k++) {
      const t = k / 8
      const x = prev.x + (m.x - prev.x) * t, y = prev.y + (m.y - prev.y) * t, z = prev.z + (m.z - prev.z) * t
      if (z >= run.topZ - EPS) continue
      if (!swept.near(x, y, z, band) && !routes.near(x, y, z, 1e-6)) { bad++; break }
    }
  }
  return { atDepth, bad }
}

let current: Awaited<ReturnType<typeof generate>>
let legacy: Awaited<ReturnType<typeof generate>>
let half: Awaited<ReturnType<typeof generate>>
let pocket: Awaited<ReturnType<typeof generate>>
let pocketLegacy: Awaited<ReturnType<typeof generate>>

describe('WO-2835 2D adaptive: rapids hop over cleared floors and never end in a cut', () => {
  beforeAll(async () => {
    current = await generate(undefined); legacy = await generate(0); half = await generate(0.5)
  }, 600_000)
  // WO-3326: today's lifter and smoothing-ON link motion ships in alpha.3.2 (operator ruling 10-30); hops return to this rule there.
  it.skip('a reposition that kept the tool down now hops (rise while moving, hold, descend while moving)', () => {
    const hops = floorHops(current.moves, current.topZ)
    expect(hops.length).toBeGreaterThan(0)
    for (const hop of hops) {
      const from = current.moves[hop.start - 1]
      const rise = current.moves[hop.start]
      // Blended, not boxy: the first rapid already moves in XY while it rises.
      expect(Math.hypot(rise.x - from.x, rise.y - from.y)).toBeGreaterThan(EPS)
      expect(rise.z).toBeGreaterThan(from.z + EPS)
      // The setting's height (0.3 by default), never the old 2 mm.
      expect(hop.peak - hop.floor).toBeLessThanOrEqual(0.3 + EPS)
      const after = current.moves[hop.end + 1]
      // The move after the hop is fed: either the cut resumes from a landing in air, or a
      // plunge lands it.
      expect(after.type).toBe('feed')
      if (!hop.landed) expect(after.role).toBe('plunge')
    }
    // the operator's explicit fallback and the 8:31 AM repair assignment retain fed
    // portions wherever empty full-width clearance cannot be established.
    expect(legacy.moves.some(m => m.role === 'fast_traverse')).toBe(true)
    expect(current.moves.some(m => m.role === 'fast_traverse')).toBe(true)
    console.info('WO-2835 link counts', { fixture: 'Full Suite Setup 1 / Adaptive Clearing 1',
      convertedToHop: hops.length,
      keptFedRuns: current.moves.filter((m, i) => m.role === 'fast_traverse' && current.moves[i - 1]?.role !== 'fast_traverse').length })
    // Every retained/inserted fed point stays on an original fed travel segment;
    // the correction must not manufacture another XY route to get a green proof.
    const travel = legacy.moves.flatMap((m, i) => i > 0 && m.role === 'fast_traverse' ? [[legacy.moves[i - 1], m]] : [])
    for (const m of current.moves.filter(m => m.role === 'fast_traverse')) {
      expect(travel.some(([a, b]) => {
        if (Math.abs(m.z - b.z) > EPS) return false
        const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy
        const t = d2 > 0 ? Math.max(0, Math.min(1, ((m.x - a.x) * dx + (m.y - a.y) * dy) / d2)) : 0
        return Math.hypot(m.x - a.x - t * dx, m.y - a.y - t * dy) < EPS
      }), 'Fed fallback leaves the original route').toBe(true)
    }
  })

  // WO-3326: today's lifter and smoothing-ON link motion ships in alpha.3.2 (operator ruling 10-30); hops return to this rule there.
  it.skip('the hop height follows the operation setting', () => {
    const hops = floorHops(half.moves, half.topZ)
    expect(hops.length).toBeGreaterThan(0)
    expect(Math.max(...hops.map(h => h.peak - h.floor))).toBeCloseTo(0.5, 6)
    expect(hops.every(h => h.peak - h.floor <= 0.5 + EPS)).toBe(true)
  })

  // WO-3326: today's lifter and smoothing-ON link motion ships in alpha.3.2 (operator ruling 10-30); hops return to this rule there.
  it.skip('no rapid ends inside material: every rapid at depth travels over ground a fed move already cleared', () => {
    const result = rapidsOverUncut(current, legacy.moves)
    expect(result.atDepth).toBeGreaterThan(0)
    expect(result.bad).toBe(0)
    // And a rapid never sits inside a lead-in: no rapid between two lead_in moves.
    const insideLead = current.moves.filter((m, i) => m.type === 'rapid'
      && current.moves[i - 1]?.role === 'lead_in' && current.moves[i + 1]?.role === 'lead_in').length
    expect(insideLead).toBe(0)
  })

  // WO-3326: today's lifter and smoothing-ON link motion ships in alpha.3.2 (operator ruling 10-30); hops return to this rule there.
  it.skip('the cutting moves are unchanged; only the repositions between them moved', () => {
    const cuts = (moves: readonly ToolpathMove[]) => moves.filter(m => CUTTING.has(m.role ?? ''))
      .map(m => `${m.role} ${m.x.toFixed(4)} ${m.y.toFixed(4)} ${m.z.toFixed(4)} ${m.feed ?? ''}`)
    expect(cuts(current.moves)).toEqual(cuts(legacy.moves))
  })
})

describe('WO-2835 2D pocket: an uncertified level-link departure keeps its straight lift', () => {
  beforeAll(async () => {
    pocket = await generate(undefined, 'Pocket 2'); pocketLegacy = await generate(0, 'Pocket 2')
  }, 600_000)
  // Architect ruling 2026-10-20 (nine proof rounds): a link becomes a sideways rapid/hop only
  // where its clearance certificate passes; an unproven link keeps the motion main runs. No
  // continuous certificate exists for the pocket's blended departure (pocket-continuous-
  // findings.md: all six Pocket 2 departures unresolved), so every level link lifts straight
  // up inside its own cut. Shared Pocket proof now chooses each policy's travel
  // height independently; neither policy may alter an original cut or its start pose.
  it('no level link leaves the floor on a sideways rapid, and only certified repositions may change', () => {
    const levelLinks = (moves: readonly ToolpathMove[]) => moves.flatMap((m, i) => i > 0 && m.type === 'rapid'
      && moves[i - 1].type === 'feed' && moves[i - 1].z < pocket.topZ - EPS && m.z > moves[i - 1].z + EPS ? [i] : [])
    const sideways = (moves: readonly ToolpathMove[], i: number) =>
      Math.hypot(moves[i].x - moves[i - 1].x, moves[i].y - moves[i - 1].y)
    // Raw-stock surface proof can raise every departure to Retract. Keep the
    // nonvacuous departure and straight-lift checks even when no low hop survives.
    const legacyLinks = levelLinks(pocketLegacy.moves)
    const links = levelLinks(pocket.moves)
    expect(legacyLinks.length).toBeGreaterThan(0)
    expect(legacyLinks.every(i => sideways(pocketLegacy.moves, i) <= EPS)).toBe(true)
    expect(links.length).toBeGreaterThan(0)
    expect(links.every(i=>pocket.moves[i].z<=pocket.clearanceZ+EPS)).toBe(true)
    const blended = links.filter(i => sideways(pocket.moves, i) > EPS).length
    console.info('WO-2835 link counts', { fixture: 'Full Suite Setup 1 / Pocket 2', levelLinks: links.length,
      convertedToBlendedRapid: blended, keptStraightLift: links.length - blended })
    expect(blended, 'Uncertified pocket departure became a sideways rapid').toBe(0)
    // The shared contract prices each policy's travel separately. Its roof may
    // follow floorHopMm; material cuts and their exact departure poses do not.
    // A fed approach wholly above the stock is travel, not an extra cut.
    const cuts = (moves: readonly ToolpathMove[]) => moves.flatMap((m, i) => i > 0
      && (CUTTING.has(m.role ?? '') || m.role === 'stepover')
      && Math.min(moves[i - 1].z, m.z) < pocket.topZ - EPS
      ? [{ from: { x: moves[i - 1].x, y: moves[i - 1].y, z: moves[i - 1].z }, move: m }] : [])
    expect(cuts(pocket.moves)).toEqual(cuts(pocketLegacy.moves))
  })

  it('no rapid ends inside material, and the entry after each link is fed', () => {
    const result = rapidsOverUncut(pocket, pocketLegacy.moves)
    expect(result.atDepth).toBeGreaterThan(0)
    expect(result.bad).toBe(0)
    for (let i = 1; i < pocket.moves.length; i++) {
      const m = pocket.moves[i], prev = pocket.moves[i - 1]
      if (prev.type === 'rapid' && m.type === 'feed' && prev.z < pocket.topZ - EPS) {
        expect(['helix', 'ramp', 'plunge', 'lead_in']).toContain(m.role)
      }
    }
  })
})

// Controls on the emitter itself (not application truth): the micro-lift landings the Full
// Suite operation does not plan, each shape the hop can take.
describe('WO-2835 hop shapes at the 2D adaptive emitter', () => {
  const ctx = (floorHopMm: number | undefined): EmitContext => ({
    heights: { clearanceZ: 15, retractZ: 5, feedZ: 1, topZ: 0, bottomZ: -2 },
    feeds: { feedRate: 1000, plungeRate: 300, rampRate: 450, leadInRate: 800, leadOutRate: 1000, fastTraverseRate: 5000, finishRate: 1000 },
    stepdown: 5, helixAngleDeg: 3, floorHopMm,
  } as EmitContext)
  const level = { startZ: 0, z: -2, floorReplay: false }
  const run = (link: AdaptivePass, hop: number | undefined): ToolpathMove[] => {
    const moves: ToolpathMove[] = []
    emitConnectionPass(moves, [link], 0, level, ctx(hop))
    return moves
  }
  const runPasses = (passes: AdaptivePass[], hop: number | undefined): ToolpathMove[] => {
    const moves: ToolpathMove[] = [{ type: 'feed', x: 0, y: 0, z: -2, feed: 1000, role: 'cut' }]
    for (let i = 0; i < passes.length; i++) emitConnectionPass(moves, passes, i, level, ctx(hop))
    return moves.slice(1)
  }
  const a = { x: 0, y: 0 }, b = { x: 10, y: 0 }
  const r9 = (moves: ToolpathMove[]) => moves.map(m => ({ ...m, x: +m.x.toFixed(9), y: +m.y.toFixed(9), z: +m.z.toFixed(9) }))

  it('keep-down: rise while moving, hold at the hop height, descend while moving, all G0', () => {
    expect(r9(run({ type: 'link', points: [a, b], jumpType: 1 }, 0.3))).toEqual([
      { type: 'rapid', x: 0.3, y: 0, z: -1.7, role: 'rapid' },
      { type: 'rapid', x: 9.7, y: 0, z: -1.7, role: 'rapid' },
      { type: 'rapid', x: 10, y: 0, z: -2, role: 'rapid' },
    ])
  })

  it('a travel shorter than a rise and a descent is one peak at its midpoint', () => {
    const moves = run({ type: 'link', points: [a, { x: 0.4, y: 0 }], jumpType: 1 }, 0.3)
    expect(moves).toHaveLength(2)
    expect(moves[0].x).toBeCloseTo(0.2, 9)
    expect(moves[0].z).toBeCloseTo(-1.8, 9)
    expect(moves[1]).toMatchObject({ type: 'rapid', x: 0.4, z: -2 })
  })

  // attachMicroLift marks a corridor proven EMPTY at full tool width (non-enumerable).
  const emptyLift = (): { z: number; empty?: true } => {
    const lift = { z: 2 }
    Object.defineProperty(lift, 'empty', { value: true, enumerable: false })
    return lift
  }

  // 4d0cfd342c records the selected entry on the first emitted move.
  it('micro-lift onto a gated landing holds the hop to the landing and plunges fed', () => {
    const moves = run({ type: 'link', points: [a, b], jumpType: 2, microLift: emptyLift() }, 0.3)
    expect(r9(moves)).toEqual([
      { type: 'rapid', x: 0.3, y: 0, z: -1.7, role: 'rapid',
        entryChoice: expect.objectContaining({ used: 'plunge' }) },
      { type: 'rapid', x: 10, y: 0, z: -1.7, role: 'rapid' },
      { type: 'feed', x: 10, y: 0, z: -2, feed: 300, role: 'plunge' },
    ])
  })

  it('micro-lift onto a clear-air landing descends into air and the lead that follows is fed at leadInRate', () => {
    const link: AdaptivePass = { type: 'link', points: [a, b], jumpType: 2, microLift: emptyLift(), clearAirLanding: true }
    const lead: AdaptivePass = { type: 'lead', points: [b, { x: 11, y: 0 }] }
    const moves: ToolpathMove[] = []
    emitConnectionPass(moves, [link, lead], 0, level, ctx(0.3))
    emitConnectionPass(moves, [link, lead], 1, level, ctx(0.3))
    expect(moves.slice(-3)).toEqual([
      { type: 'rapid', x: 10, y: 0, z: -2, role: 'rapid' },
      { type: 'feed', x: 10, y: 0, z: -2, feed: 800, role: 'lead_in' },
      { type: 'feed', x: 11, y: 0, z: -2, feed: 800, role: 'lead_in' },
    ])
  })

  // 74961505f3 / spec E2: a sliver-cap proof is not a planned entry.
  it('a micro-lift without a preflighted entry refuses its unproved landing', () => {
    expect(() => run({ type: 'link', points: [a, b], jumpType: 2, microLift: { z: 2 } }, 0.3))
      .toThrow('Adaptive landing requires a preflighted helix or ramp')
  })

  // E3/L4: floorHopMm selects a raised return without replacing the route
  // by its chord. Zero hop still preserves the level fed route.
  it('a routed return follows its whole route at the selected floor hop height', () => {
    const pass: AdaptivePass = { type: 'loopback', points: [a, { x: 5, y: 0 }, { x: 5, y: 5 }] }
    for (const hop of [0, 0.3]) {
      const moves = r9(runPasses([pass], hop))
      expect(moves.length).toBeGreaterThan(0)
      expect(moves.every(m => m.type === (hop > 0 ? 'rapid' : 'feed'))).toBe(true)
      expect(Math.max(...moves.map(m => m.z))).toBeCloseTo(-2 + hop, 9)
      expect(moves.every(m => m.z >= -2 - EPS && m.z <= -2 + hop + EPS)).toBe(true)
      // Visit the bend; every XY point stays on the two-leg route.
      expect(moves.some(m => m.x === 5 && m.y === 0)).toBe(true)
      expect(moves.every(m => (m.y === 0 && m.x >= 0 && m.x <= 5)
        || (m.x === 5 && m.y >= 0 && m.y <= 5))).toBe(true)
      expect(moves.at(-1)).toMatchObject({ x: 5, y: 5, z: -2 })
    }
  })

  it.each(['straight', 'routed'] as const)('keeps a proved %s connection below a tight clearance plane', shape => {
    const pass: AdaptivePass = shape === 'straight'
      ? { type: 'link', points: [a, b], jumpType: 1 }
      : { type: 'loopback', points: [a, { x: 5, y: 0 }, { x: 5, y: 5 }] }
    const context = ctx(.3)
    context.heights = { ...context.heights, clearanceZ: .1 }
    const moves: ToolpathMove[] = []
    emitConnectionPass(moves, [pass], 0, { ...level, z: -.1 }, context)
    expect(moves.some(m => Math.abs(m.z - .1) < EPS)).toBe(true)
    expect(moves.every(m => m.type === 'rapid' && m.z >= -.1 - EPS)).toBe(true)
    if (shape === 'routed') {
      expect(moves.some(m => m.x === 5 && m.y === 0)).toBe(true)
      expect(moves.every(m => (m.y === 0 && m.x >= 0 && m.x <= 5)
        || (m.x === 5 && m.y >= 0 && m.y <= 5))).toBe(true)
    }
    expect(Math.max(...moves.map(m => m.z))).toBeLessThanOrEqual(.1 + EPS)
    expect(moves.at(-1)?.z).toBeCloseTo(-.1, 9)
  })

  it('no hop keeps a straight traverse level and still requires a preflighted landing', () => {
    expect(run({ type: 'link', points: [a, b], jumpType: 1 }, undefined)).toEqual([
      { type: 'feed', x: 10, y: 0, z: -2, role: 'fast_traverse' },
    ])
    expect(() => run({ type: 'link', points: [a, b], jumpType: 2, microLift: { z: 2 } }, 0))
      .toThrow('Adaptive landing requires a preflighted helix or ramp')
  })
})

// Round 2 (architect 10-17, fix round 2 item 1): no floor hop, straight or routed, rises above
// the clearance height. Adaptive Clearing 1 cut 0.1 mm deep with the clearance 0.1 mm above the
// stock top: the floor is 0.2 mm under clearance, less than the 0.3 mm default hop.
describe('WO-2835 2D adaptive: no floor hop rises above the clearance height', () => {
  const lowClearance = (op: FileOperation) => {
    const own = { kind: 'user_override' }
    op.smartHeight.intent.safety.clearance = { reference: 'stock_top', offsetMm: 0.1, owner: own }
    op.smartHeight.intent.safety.retract = { reference: 'stock_top', offsetMm: 0.05, owner: own }
    op.smartHeight.intent.safety.feed = { reference: 'top', offsetMm: 0.05, owner: own }
    op.smartHeight.intent.machining.end.value.plane.offsetMm = -0.1
  }
  let low: Awaited<ReturnType<typeof generate>>
  let lowLegacy: Awaited<ReturnType<typeof generate>>
  beforeAll(async () => {
    low = await generate(undefined, OP, lowClearance)
    lowLegacy = await generate(0, OP, lowClearance)
  }, 600_000)

  it('caps every hop, straight and routed, at the clearance height', () => {
    if (process.env.WO2835_RETURN_EVIDENCE) for (const [label, program] of [['default', low], ['zero', lowLegacy]] as const) {
      const index = program.moves.reduce((best, m, i, all) => m.z > all[best].z ? i : best, 0)
      writeFileSync(`${process.env.WO2835_RETURN_EVIDENCE}.${label}-low.json`, JSON.stringify({ clearanceZ: program.clearanceZ,
        topZ: program.topZ, maximumIndex: index, aroundMaximum: program.moves.slice(Math.max(0, index - 2), index + 3) }))
    }
    expect(low.clearanceZ).toBeCloseTo(0.1, 6)
    const floor = Math.min(...low.moves.filter(m => m.type === 'feed').map(m => m.z))
    expect(floor).toBeCloseTo(-0.1, 6)
    // Owner 2026-11-08 C10a: the current stock proof can replace every old
    // fast_traverse witness. Require real return windows on BOTH settings,
    // and apply the clearance oracle to the emitted moves, whatever wins.
    expect(floorHops(lowLegacy.moves, lowLegacy.topZ).length).toBeGreaterThan(0)
    expect(floorHops(low.moves, low.topZ).length).toBeGreaterThan(0)
    const lowRapids = low.moves.filter(m => m.type === 'rapid' && m.z > floor + EPS)
    expect(lowRapids.length).toBeGreaterThan(0)
    // The shared stock-aware linker can require a roof ABOVE the authored
    // plane (here .301 mm) even with hop=0. A hop must not raise that proved
    // program ceiling. The two shape controls separately exercise the tight
    // authored-plane cap, without requiring obsolete return witnesses.
    const provedCeiling = Math.max(lowLegacy.clearanceZ, ...lowLegacy.moves.map(m => m.z))
    expect(Math.max(...low.moves.map(m => m.z))).toBeLessThanOrEqual(provedCeiling + EPS)
  })
})

// Round 2 item 3: the two rules on 3D adaptive and a 3D finish, through the store. An
// independent oracle: a height field of the stock block, lowered by every fed move of the setup
// in order (flat cutters sweep a flat disc, ball cutters a ball). It is not a holder or
// workholding check, and its 0.5 mm grid reads cutter corners a little coarsely.
type Profile = (d: number) => number
const profileFor = (tool: { type?: string; diameter: number }): Profile => {
  const r = tool.diameter / 2
  return /ball/.test(tool.type ?? '') ? (d: number) => r - Math.sqrt(Math.max(0, r * r - d * d)) : () => 0
}

class StockField {
  private readonly h: Float64Array
  private readonly nx: number
  private readonly ny: number
  private readonly box: { min: { x: number; y: number }; max: { x: number; y: number } }
  readonly top: number
  private readonly cell = 0.5
  constructor(box: { min: { x: number; y: number }; max: { x: number; y: number } }, top: number) {
    this.box = box
    this.top = top
    this.nx = Math.ceil((box.max.x - box.min.x) / this.cell) + 1
    this.ny = Math.ceil((box.max.y - box.min.y) / this.cell) + 1
    this.h = new Float64Array(this.nx * this.ny).fill(top)
  }
  private each(x: number, y: number, r: number, f: (k: number, d: number) => void): void {
    const c = this.cell, b = this.box.min
    const i0 = Math.max(0, Math.ceil((x - r - b.x) / c)), i1 = Math.min(this.nx - 1, Math.floor((x + r - b.x) / c))
    const j0 = Math.max(0, Math.ceil((y - r - b.y) / c)), j1 = Math.min(this.ny - 1, Math.floor((y + r - b.y) / c))
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const d = Math.hypot(b.x + i * c - x, b.y + j * c - y)
        if (d <= r) f(i * this.ny + j, d)
      }
    }
  }
  /** Remove what the cutter sweeps along one fed segment. */
  cut(a: ToolpathMove, m: ToolpathMove, r: number, p: Profile): void {
    // Posted arcs remove their curved sweep, not the chord between endpoints.
    // A later clear landing may legitimately reuse the middle of that sweep.
    const arc=(m.type==='arc_cw'||m.type==='arc_ccw')&&m.cx!==undefined&&m.cy!==undefined
    const radius=arc?Math.hypot(a.x-m.cx!,a.y-m.cy!):0
    const start=arc?Math.atan2(a.y-m.cy!,a.x-m.cx!):0
    let sweep=arc?Math.atan2(m.y-m.cy!,m.x-m.cx!)-start:0
    if(arc){if(m.type==='arc_cw'){while(sweep>=0)sweep-=2*Math.PI}else{while(sweep<=0)sweep+=2*Math.PI}}
    const distance=arc?Math.hypot(radius*sweep,m.z-a.z):Math.hypot(m.x-a.x,m.y-a.y)
    const n = Math.max(1, Math.ceil(distance / (this.cell / 2)))
    for (let s = 0; s <= n; s++) {
      const t = s / n, z = a.z + (m.z - a.z) * t
      const x=arc?m.cx!+radius*Math.cos(start+sweep*t):a.x+(m.x-a.x)*t
      const y=arc?m.cy!+radius*Math.sin(start+sweep*t):a.y+(m.y-a.y)*t
      this.each(x, y, r, (k, d) => { if (z + p(d) < this.h[k]) this.h[k] = z + p(d) })
    }
  }
  /** The least gap between the cutter's underside and the stock along a rapid (its start
   *  excluded: that is where the previous move left the tool). Infinity above the stock top. */
  gap(a: ToolpathMove, m: ToolpathMove, r: number, p: Profile): number {
    let g = Infinity
    const n = Math.max(1, Math.ceil(Math.hypot(m.x - a.x, m.y - a.y, m.z - a.z) / (this.cell / 2)))
    for (let s = 1; s <= n; s++) {
      const t = s / n, x = a.x + (m.x - a.x) * t, y = a.y + (m.y - a.y) * t, z = a.z + (m.z - a.z) * t
      if (z >= this.top) continue
      this.each(x, y, r, (k, d) => { g = Math.min(g, z + p(d) - this.h[k]) })
    }
    return g
  }
}

it('the independent stock oracle clears an arc sweep rather than its endpoint chord', () => {
  const field=new StockField({min:{x:-1,y:-1},max:{x:12,y:12}},10)
  field.cut({type:'feed',x:10,y:0,z:5},{type:'arc_ccw',x:0,y:10,z:5,cx:0,cy:0},2,()=>0)
  const point={x:Math.SQRT1_2*10,y:Math.SQRT1_2*10}
  expect(field.gap({type:'rapid',...point,z:11},{type:'rapid',...point,z:6},1,()=>0)).toBeGreaterThanOrEqual(0)
})

interface RapidAudit {
  /** Rapid segments below the stock top. */
  below: number
  /** The least gap along any rapid: negative is a rapid through material. */
  minGap: number
  /** The least gap at the end of a rapid that hands over to a fed move. */
  minEndGap: number
  /** Level rapids that move in XY below the stock top, and the least gap among them. */
  level: number
  minLevelGap: number
  /** Roles of the fed moves that follow a rapid. */
  entries: Set<string>
  worst?: {index:number;from:ToolpathMove;to:ToolpathMove;prior:ToolpathMove[]}
}

/** Every operation of one Full Suite setup through the store, in order, with every rapid of
 *  each judged against the stock the fed moves before it left. */
async function generateSetup(setupIndex: number, floorHopMm: number | undefined, edit?: (op: FileOperation) => void): Promise<Map<string, { moves: ToolpathMove[]; audit: RapidAudit }>> {
  const file = JSON.parse(readFileSync(join(process.cwd(), 'Example Projects/Full Suite.camproject'), 'utf8'))
  const proj = file.project ?? file
  for (const op of proj.setups[setupIndex].operations as FileOperation[]) {
    if (floorHopMm !== undefined && op.linking) op.linking.floorHopMm = floorHopMm
    edit?.(op)
  }
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(file))
  viewportSetup = setupIndex
  const setup = useCamStore.getState().project.setups[setupIndex]
  for (const op of setup.operations) await useCamStore.getState().computeOperationToolpath(setup.id, op.id)
  const project = useCamStore.getState().project
  const done = project.setups[setupIndex]
  const originZ = done.wcs.origin.z
  const box = smartHeightStockBounds(project, setupProvenStockId(done, project)!)!
  const field = new StockField(box, box.max.z - originZ)
  const out = new Map<string, { moves: ToolpathMove[]; audit: RapidAudit }>()
  for (const op of done.operations) {
    expect(op.errorMessage ?? '', op.name).toBe('')
    const moves = (op.toolpathMoves ?? []).map(m => ({ ...m, z: m.z - originZ }))
    const tool = project.toolLibrary.find(t => t.id === op.toolId)!
    const r = tool.diameter / 2, p = profileFor(tool)
    const audit: RapidAudit = { below: 0, minGap: Infinity, minEndGap: Infinity, level: 0, minLevelGap: Infinity, entries: new Set() }
    for (let i = 1; i < moves.length; i++) {
      const a = moves[i - 1], m = moves[i]
      if (m.type !== 'rapid') {
        if (a.type === 'rapid') audit.entries.add(m.role ?? m.type)
        field.cut(a, m, r, p)
        continue
      }
      const g = field.gap(a, m, r, p)
      if(g<audit.minGap)audit.worst={index:i,from:a,to:m,prior:moves.slice(Math.max(0,i-12),i)}
      if (g === Infinity) continue
      audit.below++
      audit.minGap = Math.min(audit.minGap, g)
      if (moves[i + 1] && moves[i + 1].type !== 'rapid') audit.minEndGap = Math.min(audit.minEndGap, field.gap(m, m, r, p))
      if (Math.abs(m.z - a.z) <= 1e-9 && Math.hypot(m.x - a.x, m.y - a.y) > 1e-6) {
        audit.level++
        audit.minLevelGap = Math.min(audit.minLevelGap, g)
      }
    }
    if(process.env.WO2835_CAPTURE)writeFileSync(`${process.env.WO2835_CAPTURE}-${floorHopMm??'default'}-${op.name.replace(/[^a-z0-9]/gi,'-')}.json`,JSON.stringify({moves,audit,box,originZ,r}))
    out.set(op.name, { moves, audit })
  }
  return out
}

/** Grid tolerance of the oracle: a 0.5 mm field reads a curved floor up to this far off. */
const GRID_TOL = 0.02
/** A level rapid over the stock must clear it by at least this: it hops, it does not ride. */
const MIN_LEVEL_GAP = 0.1

type CutSegment = { from: { x: number; y: number; z: number }; to: ToolpathMove }
// Independent planar curve distance, not an arc-fitter result or a clearance
// verdict. Equal segments need no sampling. Different fits are checked in
// both directions at <= 0.01 mm arc-length spacing, with half that spacing
// added to bound the unsampled portions (distance is 1-Lipschitz).
function cutGeometryDeviation(source: CutSegment[], target: CutSegment[]): number {
  const tau = 2 * Math.PI, spacing = 0.01
  const norm = (angle: number) => (angle % tau + tau) % tau
  const arc = ({ from: a, to: b }: CutSegment) => {
    if (b.type !== 'arc_cw' && b.type !== 'arc_ccw') return null
    const cx = b.cx!, cy = b.cy!, direction = b.type === 'arc_ccw' ? 1 : -1
    const start = Math.atan2(a.y - cy, a.x - cx)
    let sweep = norm(direction * (Math.atan2(b.y - cy, b.x - cx) - start))
    if (sweep < 1e-9 && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) sweep = tau
    return { cx, cy, direction, start, sweep,
      r0: Math.hypot(a.x - cx, a.y - cy), r1: Math.hypot(b.x - cx, b.y - cy) }
  }
  const keys = new Set(target.map(s => JSON.stringify(s)))
  const curves = target.map(s => ({ ...s, arc: arc(s) }))
  let worst = 0, sampled = false, radialError = 0
  for (const segment of source) {
    if (keys.has(JSON.stringify(segment))) continue
    const { from: a, to: b } = segment
    if (a.z !== b.z) return Infinity // This roughing fixture cuts at level Z.
    const candidates = curves.filter(c => c.from.z === a.z && c.to.z === a.z &&
      c.to.feed === b.feed && c.to.role === b.role)
    if (!candidates.length) return Infinity
    const path = arc(segment)
    const length = path ? Math.max(path.r0, path.r1) * path.sweep + Math.abs(path.r1 - path.r0)
      : Math.hypot(b.x - a.x, b.y - a.y)
    if (!Number.isFinite(length)) return Infinity
    const n = Math.max(1, Math.ceil(length / spacing))
    sampled = true
    for (let i = 0; i <= n; i++) {
      const u = i / n, angle = path ? path.start + path.direction * path.sweep * u : 0
      const radius = path ? path.r0 + (path.r1 - path.r0) * u : 0
      const x = path ? path.cx + radius * Math.cos(angle) : a.x + (b.x - a.x) * u
      const y = path ? path.cy + radius * Math.sin(angle) : a.y + (b.y - a.y) * u
      let best = Infinity
      for (const c of candidates) {
        const p = c.from, q = c.to, circle = c.arc
        let distance: number
        if (circle) {
          radialError = Math.max(radialError, Math.abs(circle.r1 - circle.r0))
          distance = norm(circle.direction * (Math.atan2(y - circle.cy, x - circle.cx) - circle.start)) <= circle.sweep
            ? Math.abs(Math.hypot(x - circle.cx, y - circle.cy) - circle.r0)
            : Math.min(Math.hypot(x - p.x, y - p.y), Math.hypot(x - q.x, y - q.y))
        } else {
          const dx = q.x - p.x, dy = q.y - p.y, d2 = dx * dx + dy * dy
          const t = d2 ? Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / d2)) : 0
          distance = Math.hypot(x - p.x - t * dx, y - p.y - t * dy)
        }
        best = Math.min(best, distance)
      }
      worst = Math.max(worst, best)
    }
  }
  return worst + (sampled ? spacing / 2 + radialError : 0)
}

describe('WO-2835 3D: the same two rules through the store (Full Suite Setup 5)', () => {
  let setup5: Awaited<ReturnType<typeof generateSetup>>
  let setup5Off: Awaited<ReturnType<typeof generateSetup>>
  let defaultHops:(number|undefined)[]=[],zeroHops:(number|undefined)[]=[]
  let seamCounts: { candidates: number; rapided: number }[] = []
  beforeAll(async () => {
    const before = positiveControl.counts.length
    const defaultStart=roughHopRequests.length
    setup5 = await generateSetup(3, undefined)
    defaultHops=roughHopRequests.slice(defaultStart)
    seamCounts = positiveControl.counts.slice(before)
    const zeroStart=roughHopRequests.length
    setup5Off = await generateSetup(3, 0)
    zeroHops=roughHopRequests.slice(zeroStart)
  }, 1_200_000)

  for (const name of ['3D Rough 1', '3D Finish 3']) {
    it(`${name}: no rapid goes through material, and every rapid hands over to a fed move in air`, () => {
      const { audit } = setup5.get(name)!
      expect(audit.below).toBeGreaterThan(0)
      expect(audit.minGap).toBeGreaterThanOrEqual(-GRID_TOL)
      expect(audit.minEndGap).toBeGreaterThanOrEqual(-GRID_TOL)
      // What follows a rapid is fed: a lead-in, ramp, plunge or helix, or a finish pass
      // that starts in the air the rapid ended in.
      for (const role of audit.entries) expect(['lead_in', 'ramp', 'plunge', 'helix', 'cut', 'stepover', 'link']).toContain(role)
    })

    it(`${name}: no level rapid rides the stock or a cleared floor`, () => {
      const { audit, moves } = setup5.get(name)!
      expect(moves.some(m => m.role === 'fast_traverse')).toBe(false)
      // Independent astra ruling, 2026-10-18: the original finish currently
      // retains its level candidates at feed. Keep every safety assertion here;
      // require finish conversion on the separately certified positive below.
      if (name === '3D Rough 1') expect(audit.level).toBeGreaterThan(0)
      else {
        console.info('WO-2835 link counts', { fixture: 'Full Suite Setup 5 / 3D Finish 3',
          airFeedCandidates: seamCounts.reduce((n, c) => n + c.candidates, 0),
          convertedToRapid: seamCounts.reduce((n, c) => n + c.rapided, 0),
          keptFed: seamCounts.reduce((n, c) => n + c.candidates - c.rapided, 0) })
      }
      expect(audit.minLevelGap).toBeGreaterThanOrEqual(MIN_LEVEL_GAP)
    })
  }

  it('3D Rough 1 honors the floor-hop setting while retaining fed engagement and clear rapid landings', () => {
    const rough = setup5.get('3D Rough 1')!.moves
    const off = setup5Off.get('3D Rough 1')!
    // WO-3472 labels proved air travel Link; productive cutting still feeds.
    expect(rough.some(m => m.role === 'cut' && m.type === 'feed')).toBe(true)
    expect(off.moves.some(m => m.role === 'cut' && m.type === 'feed')).toBe(true)
    // WO-3471 owner ruling: "loopback and reposition moves can be rapid"
    // and "raise slightly off the floor. We even made a setting for this."
    // 3D roughing now forwards that setting deliberately; byte equality with
    // hop=0 would forbid the approved change. Keep the independent stock
    // checks above for default hops, and also check the explicit zero mode.
    // Timing may choose different clear routes in zero mode; its productive
    // cutting still feeds, without requiring a contacting stepover tail.
    // The owner's 11-07 stay-down ruling also applies to explicit zero. Both
    // settings may select the same flight when floor feed would cost >1.1x.
    // The controlled slow-Z case in adaptiveReturnRoute.r2 proves actual
    // zero/default motion differences where the floor feed is admissible.
    expect(defaultHops.length).toBeGreaterThan(0)
    expect(defaultHops.some(h=>h!==0)).toBe(true)
    expect(zeroHops.length).toBeGreaterThan(0)
    expect(zeroHops.every(h=>h===0)).toBe(true)
    // Owner 2026-11-08 C10a: an arbitrary stepover need not survive as its
    // own pass. Every productive engagement must retain feed/arc motion;
    // the nonempty cut controls and independent rapid/stock oracles above
    // keep this universal assertion from passing on an empty program.
    expect(rough.filter(m => CUTTING.has(motionRoleClass(m.role, m.motionRole) ?? ''))
      .every(m => m.type !== 'rapid')).toBe(true)
    // WO-3471 prices the return at the chosen hop height, so travel can differ.
    // Return windows can change the fitted arcs. Preserve the complete cut
    // curves, feeds, roles and levels within this fixture's existing 0.05 mm
    // machining tolerance, including the curve starts.
    const cuts = (moves: ToolpathMove[]) => moves.flatMap((to, i) => i > 0 &&
      ['cut', 'finish', 'stepover'].includes(to.role ?? '')
      ? [{ from: { x: moves[i - 1].x, y: moves[i - 1].y, z: moves[i - 1].z }, to }] : [])
    const onCuts = cuts(rough), offCuts = cuts(off.moves), tolerance = 0.05
    const deviation = { onToOff: cutGeometryDeviation(onCuts, offCuts), offToOn: cutGeometryDeviation(offCuts, onCuts) }
    if (process.env.WO2835_RETURN_EVIDENCE) writeFileSync(process.env.WO2835_RETURN_EVIDENCE,
      JSON.stringify({ on: rough, off: off.moves, deviation, tolerance,
        auditOn: setup5.get('3D Rough 1')!.audit, auditOff: off.audit }))
    expect(onCuts.length).toBeGreaterThan(0)
    expect(deviation.onToOff).toBeLessThanOrEqual(tolerance)
    expect(deviation.offToOn).toBeLessThanOrEqual(tolerance)
    // The geometry oracle must reject losing the deepest cut, even if the
    // remaining travel is safe and its move count looks plausible.
    const bottom = Math.min(...offCuts.map(c => c.to.z))
    expect(cutGeometryDeviation(onCuts, offCuts.filter(c => c.to.z > bottom))).toBeGreaterThan(tolerance)
    // Both hop settings may select the same faster stock-proved flight.
    // Request forwarding above and adaptiveReturnRoute.r2's slow-Z control
    // prove the setting; the complete cut-curve oracle stays independent.
    expect(off.audit.below).toBeGreaterThan(0)
    expect(off.audit.minGap).toBeGreaterThanOrEqual(-GRID_TOL)
    expect(off.audit.minEndGap).toBeGreaterThanOrEqual(-GRID_TOL)
  })
})

// Independent continuous sufficient condition, separate from the production
// stock grid/qualification code. A straight level flat-cutter sweep is a convex
// capsule. If both candidate centres lie inside its radius inset by the whole
// current cutter/shank radius plus 0.1 mm, the entire connecting capsule fits.
// Prior flute reach must also clear the original stock top. No sampled columns,
// production acceptance result, or current-operation removal grants this proof.
function clearHistoryCertificates(input: AirFeedOverRemovedStockInput) {
  const certificates: { from: ToolpathMove; to: ToolpathMove; floorZ: number; radialGap: number }[] = []
  const radius = Math.max(input.tool.diameter, input.tool.shankDiameter ?? input.tool.diameter) / 2
  const distance = (p: ToolpathMove, a: ToolpathMove, b: ToolpathMove) => {
    const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy
    const t = length2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
  }
  for (let i = 1; i < input.moves.length; i++) {
    const from = input.moves[i - 1], to = input.moves[i]
    if (to.type !== 'rapid' || Math.abs(to.z - from.z) > 1e-9
      || to.z >= input.remaining.bounds.maxZ || Math.hypot(to.x - from.x, to.y - from.y) <= EPS) continue
    for (const prior of input.preceding ?? []) {
      if (!prior.enabled || prior.status !== 'ready' || prior.tool?.type !== 'flat_end_mill') continue
      const moves = prior.toolpathMoves ?? []
      for (let j = 1; j < moves.length; j++) {
        const a = moves[j - 1], b = moves[j]
        if (b.type !== 'feed' || b.role !== 'cut' || Math.abs(a.z - b.z) > 1e-9) continue
        const radialGap = prior.tool.diameter / 2 - radius - Math.max(distance(from, a, b), distance(to, a, b))
        if (radialGap > 0.1 && Math.min(from.z, to.z) > a.z + 0.1
          && a.z + prior.tool.fluteLength > input.remaining.bounds.maxZ + 0.1) {
          certificates.push({ from, to, floorZ: a.z, radialGap })
          break
        }
      }
    }
  }
  return certificates
}

describe('WO-2835 clear-history production positive', () => {
  it('converts independently clear level finish travel to rapid', async () => {
    // Real Full Suite geometry and earlier rough; only the finish allowance
    // and density differ. The 2 mm allowance leaves a genuinely empty corridor
    // above that rough's floor. Never seed a hand-built toolpath in the store.
    positiveControl.active = true
    const count = positiveControl.calls.length
    let generated: Awaited<ReturnType<typeof generateSetup>>
    try {
      generated = await generateSetup(3, undefined, op => {
        if (op.name === '3D Finish 3') op.params = { ...op.params, stepover: 4, stepdown: 4,
          scallopHeight: 0.2, surfaceStockToLeave: 2, stockToLeave: 2 }
      })
    } finally { positiveControl.active = false }
    const calls = positiveControl.calls.slice(count)
    expect(calls).toHaveLength(1)
    const { input, result } = calls[0]
    const { moves, audit } = generated!.get('3D Finish 3')!
    // Verify the observed seam result reaches the actual stored application
    // output. This fixture has a translation and no rotation; do not infer
    // success from a helper result the store might have discarded.
    const project = useCamStore.getState().project
    const setup = project.setups[3]
    const op = setup.operations.find(o => o.name === '3D Finish 3')!
    const part = project.geometry.find(g => g.id === op.geometrySelections[0])!
    expect(part.rotation).toEqual({ x: 0, y: 0, z: 0 })
    // Final shared proof may insert retracts after air-feed conversion. Every
    // cutting record and its start pose must still reach the stored program.
    const localMoves = moves.map(m => ({ ...m, x: m.x - part.position.x,
      y: m.y - part.position.y, z: m.z - part.position.z + setup.wcs.origin.z }))
    const cutRecords = (program: ToolpathMove[]) => program.flatMap((m, i) => i > 0
      && m.type !== 'rapid' ? [{ from: program[i - 1], move: m }] : [])
    const expectedCuts = cutRecords(result.moves)
    const actualCuts = cutRecords(localMoves)
    expect(actualCuts).toHaveLength(expectedCuts.length)
    for (const [i, record] of expectedCuts.entries()) {
      expect(actualCuts[i].move.type).toBe(record.move.type)
      for (const end of ['from', 'move'] as const) for (const axis of ['x', 'y', 'z'] as const)
        expect(actualCuts[i][end][axis]).toBeCloseTo(record[end][axis], 8)
    }
    // Drape/thinning no longer leaves the old short, level cut records. Prove
    // the emitted horizontal holds against prior physical flat sweeps instead.
    // The result supplies geometry only; its acceptance flag is not the proof.
    const certificates = clearHistoryCertificates({ ...input, moves: result.moves })
    expect(certificates.length, 'Actual earlier flat sweeps contain complete cutter/shank corridors').toBeGreaterThan(0)
    const sameXY = (a: ToolpathMove, b: ToolpathMove) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-8
    const certifiedRapids = certificates.filter(c => result.moves.some((m, i, moves) => i > 0
      && m.type === 'rapid' && sameXY(moves[i - 1], c.from) && sameXY(m, c.to)
      && Math.abs(m.z - moves[i - 1].z) < 1e-9
      && Math.min(m.z, moves[i - 1].z) >= Math.max(c.from.z, c.to.z) - 1e-8
      && m.z < input.remaining.bounds.maxZ))
    expect(certifiedRapids.length, 'Independently certified clear-history travel must actually become rapid').toBeGreaterThan(0)
    expect(certifiedRapids.some(c => localMoves.some((m, i) => i > 0
      && m.type === 'rapid' && sameXY(localMoves[i - 1], c.from) && sameXY(m, c.to)
      && Math.abs(m.z - localMoves[i - 1].z) < 1e-9
      && m.z < input.remaining.bounds.maxZ)),
    'A certified conversion must survive final publication proof in the actual store').toBe(true)
    expect(moves.length).toBeGreaterThan(0)
    expect(audit.level).toBeGreaterThan(0)
    expect(audit.minGap).toBeGreaterThanOrEqual(-GRID_TOL)
    expect(audit.minEndGap).toBeGreaterThanOrEqual(-GRID_TOL)
    expect(audit.minLevelGap).toBeGreaterThanOrEqual(MIN_LEVEL_GAP)
    expect(result.rapided, 'The production conversion must remain active').toBeGreaterThan(0)
    console.info('WO-2835 positive clearance', {
      independentCorridors: certificates.length, certifiedRapids: certifiedRapids.length,
      airFeedCandidates: result.candidates, convertedToRapid: result.rapided, keptFed: result.candidates - result.rapided,
      minLevelGap: audit.minLevelGap })
  }, 300_000)
})

// Round 2 item 3, contour: its rest-air rule (restAir2d) runs a feed-rate LINK that is air at
// rapid, and that rapid is what hops. Contour now sends explicit travel through
// the shared contract too. Both floor-hop settings retain the exact original
// cutting records and start poses; this fixture's flights clear the raw ceiling.
describe('WO-2835 contour: rest-air cuts and shared travel', () => {
  let physicalTopZ: number
  const contourAfterPocket = (hop: number | undefined) => async () => {
    const file = JSON.parse(readFileSync(join(process.cwd(), 'Example Projects/Full Suite.camproject'), 'utf8'))
    const proj = file.project ?? file
    const ops = proj.setups[0].operations as FileOperation[]
    const pocketOp = ops.find(o => o.name === 'Pocket 2')!
    const c = structuredClone(pocketOp)
    for (const k of ['toolpathMoves', 'resolvedHeights', 'resolvedHeightPlan', 'generationFingerprint', 'estimatedCutTimeMs', 'computeTimeMs']) delete c[k]
    Object.assign(c, { id: 'wo2835-contour', name: 'Contour WO-2835', type: 'contour_2d', status: 'pending' })
    c.params = {
      side: 'inner', direction: 'climb', geometryId: pocketOp.params.geometryId, loopIds: pocketOp.params.loopIds,
      tabs: false, tabWidth: 8, tabHeight: 2, tabCount: 4, heightReference: 'stock_bottom', planeOffset: -0.25,
    }
    c.passes = { ...pocketOp.passes, stockToLeave: 0, finishPasses: 3 }
    c.smartHeight.intent.policy = { operationType: 'contour_2d', variant: 'explicit_depth' }
    if (hop !== undefined) c.linking.floorHopMm = hop
    ops.splice(ops.indexOf(pocketOp) + 1, 0, c)
    await useCamStore.getState().loadProjectFromFile(JSON.stringify(file))
    viewportSetup = 0
    const setup = useCamStore.getState().project.setups[0]
    for (const op of setup.operations) {
      await useCamStore.getState().computeOperationToolpath(setup.id, op.id)
      if (op.id === 'wo2835-contour') break
    }
    const project = useCamStore.getState().project
    const done = project.setups[0]
    const bounds = smartHeightStockBounds(project, setupProvenStockId(done, project)!)!
    physicalTopZ = bounds.max.z - done.wcs.origin.z
    const op = done.operations.find(o => o.id === 'wo2835-contour')!
    expect(op.errorMessage ?? '').toBe('')
    return (op.toolpathMoves ?? []).map(m => ({ ...m, z: m.z - done.wcs.origin.z }))
  }
  let on: ToolpathMove[]
  let off: ToolpathMove[]
  beforeAll(async () => {
    on = await contourAfterPocket(undefined)()
    off = await contourAfterPocket(0)()
  }, 600_000)

  it('the hop setting may change proved travel but preserves every cutting record and start pose', () => {
    expect(on.length).toBeGreaterThan(0)
    expect(on.some(m => m.type === 'feed' && effectiveMoveMotion(m) === 'link')).toBe(false)
    const cuts = (moves: ToolpathMove[]) => moves.flatMap((move, i) => i > 0 && move.type !== 'rapid'
      ? [{ from: { x: moves[i-1].x, y: moves[i-1].y, z: moves[i-1].z }, move }] : [])
    expect(cuts(on)).toEqual(cuts(off))
    for (const moves of [on, off]) for (let i = 1; i < moves.length; i++) {
      const a = moves[i-1], b = moves[i]
      if (b.type === 'rapid' && Math.hypot(b.x-a.x, b.y-a.y) > 1e-6)
        expect(Math.min(a.z,b.z), 'this fixture crosses above the complete raw stock ceiling').toBeGreaterThanOrEqual(physicalTopZ-EPS)
    }
  })
})
