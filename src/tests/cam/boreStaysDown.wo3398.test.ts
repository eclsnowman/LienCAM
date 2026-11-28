import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom

// Owner 2026-11-10: WO-3398/3403 require continuous descent, including finish.
// Owner 2026-11-11: inward returns stay at the cleared level, then helix down; links
// between holes still use the shared stock proof and Retract plane.
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildBoreToolpath } from '../../lib/cam/bore2d'
import type { BoreParams, BoreWorkerPayload, LoopData } from '../../lib/cam/types'
import type { HeightParams, ImportedGeometry, LinkingParams, PassParams, Setup, Tool, ToolpathMove } from '../../types'
import { typedMock } from '../support/typedMock'

const stlCache = vi.hoisted(() => ({ load: vi.fn<() => Promise<ArrayBuffer | null>>() }))
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  loadCachedSTL: stlCache.load,
  cacheSTL: vi.fn(async () => {}),
  removeCachedSTL: vi.fn(async () => {}),
}))

const EPS = 1e-6

// ── The builder, on the WO-3362 fixtures ───────────────────────────────────────────────────

function makeTool(diameter = 6): Tool {
  return {
    id: 't1', name: `D${diameter} flat`, type: 'flat_end_mill', diameter,
    fluteLength: 25, shankDiameter: diameter, overallLength: 60,
    numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: {
      rpm: 10000, feedRate: 300, plungeRate: 100, rampFeedrate: 180,
      finishFeedrate: 250, depthOfCut: 2, stepover: 2.1,
    } },
  } as Tool
}

// Top 21, Retract 26, Clearance 31: the helix starts 1 mm above the material, at 22.
const TOP = 21
const RETRACT = 26
const ENTRY = TOP + 1
function makeHeights(): HeightParams {
  return {
    clearanceHeight: TOP + 10, clearanceHeightMode: 'absolute',
    retractHeight: RETRACT, feedHeight: TOP + 2,
    topHeight: TOP, topHeightMode: 'absolute',
    bottomHeight: 0, bottomHeightMode: 'absolute',
  }
}

function makePasses(over: Partial<PassParams> = {}): PassParams {
  return {
    stepdown: 2, stepover: 0.7, stockToLeave: 0.1, floorStockToLeave: 0,
    finishPasses: 1, springPasses: 0, overlapMm: 0, ...over,
  }
}

function makeLinking(entryType: LinkingParams['entryType'] = 'ramp_helical'): LinkingParams {
  return {
    entryType, rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0,

  }
}

function circleLoop(id: string, dia: number, cx = 0, cy = 0, n = 96): LoopData {
  const r = dia / 2
  const points = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI
    points.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
  }
  return { id, closed: true, type: 'contour', points }
}

function makeParams(): BoreParams {
  return {
    geometryId: 'g1', loopIds: [], direction: 'climb',
    sortStrategy: 'by_x', geometrySource: 'loop',
    heightReference: 'geometry_face', planeOffset: 0,
  }
}

interface BoreOpts { tool?: number; passes?: Partial<PassParams>; entry?: LinkingParams['entryType']; loops?: LoopData[] }

function boreOf(dia: number, opts: BoreOpts = {}): ToolpathMove[] {
  const payload: BoreWorkerPayload = {
    opId: 'op', setupId: 'su', params: makeParams(),
    heights: makeHeights(), passes: makePasses(opts.passes), linking: makeLinking(opts.entry),
    tool: makeTool(opts.tool ?? 6), loops: opts.loops ?? [circleLoop('b1', dia)],
    wcsOrigin: { x: 0, y: 0, z: 0 },
  }
  return buildBoreToolpath(payload)
}

const isArc = (m: ToolpathMove) => m.type === 'arc_cw' || m.type === 'arc_ccw'
const isRapid = (m: ToolpathMove) => m.type === 'rapid'
const radiusOf = (m: ToolpathMove, cx = 0) => Math.hypot(m.x - cx, m.y)

/** The moves that carry the tool back from the outer ring to the inner orbit before each next
 *  level's helix (2D-B sweep: an arc, a straight and an arc inside the cleared disc, no longer
 *  half a turn). Walks back from each helix start to the last arc centred on the hole. */
function returnMoves(moves: ToolpathMove[]): Set<number> {
  const firstHelix = moves.find(m => m.role === 'helix' && isArc(m))
  const out = new Set<number>()
  if (!firstHelix) return out
  const onHole = (m: ToolpathMove) => isArc(m) && Math.hypot(m.cx! - firstHelix.cx!, m.cy! - firstHelix.cy!) < 1e-9
  moves.forEach((m, i) => {
    if (m.role !== 'helix' || moves[i - 1]?.role === 'helix' || moves[i - 1]?.role !== 'cut') return
    for (let k = i - 1; k > 0 && !onHole(moves[k]) && moves[k].role === 'cut'; k--) out.add(k)
  })
  return out
}
const withoutReturns = (moves: ToolpathMove[]) => { const r = returnMoves(moves); return moves.filter((_, i) => !r.has(i)) }

/** Every rapid that rises between the first and the last cutting move of the program. */
function risesInside(moves: ToolpathMove[]): Array<{ index: number; z: number }> {
  const first = moves.findIndex(m => !isRapid(m))
  let last = -1
  for (let i = moves.length - 1; i >= 0; i--) if (!isRapid(moves[i])) { last = i; break }
  const rises: Array<{ index: number; z: number }> = []
  for (let i = Math.max(1, first); i < last; i++) {
    if (isRapid(moves[i]) && moves[i].z > moves[i - 1].z + EPS) rises.push({ index: i, z: moves[i].z })
  }
  return rises
}

describe('WO-3398 Bore stays down through cutting level transitions', () => {
  // 14 mm hole, 6 mm tool: finished orbit 4, rough reach 3.9 -> orbits 1.3 and 3.9 (WO-3362).
  // 30 mm hole: rough reach 11.9 -> three orbits.
  it('a multi-orbit hole stays down across all eleven cutting levels', () => {
    for (const dia of [14, 30]) {
      const rises=risesInside(boreOf(dia, { passes: { finishPasses: 0 } }))
      expect(rises, `${dia} mm`).toEqual([])
    }
  })

  it('the roughing only ever goes down: every move until the finish is at or below the one before', () => {
    for (const dia of [14, 30]) {
      const moves = boreOf(dia)
      const firstCut = moves.findIndex(m => !isRapid(m))
      const firstFinish = moves.findIndex(m => m.role === 'finish' || (m.role === 'helix' && radiusOf(m) > (dia - 6) / 2 - 0.05))
      expect(firstCut).toBeGreaterThan(0)
      expect(firstFinish).toBeGreaterThan(firstCut)
      for (let i = firstCut + 1; i < firstFinish - 1; i++) {
        expect(isRapid(moves[i]), `move ${i}`).toBe(false)
        expect(moves[i].z, `${dia} mm move ${i}`).toBeLessThanOrEqual(moves[i - 1].z + EPS)
      }
    }
  })

  it('each level is entered once, on the inner orbit; the outer rings are cut at that level', () => {
    const moves = boreOf(30, { passes: { finishPasses: 0 } })
    const helix = moves.filter(m => m.role === 'helix' && isArc(m))
    const innerR = radiusOf(helix[0])
    for (const m of helix) expect(radiusOf(m)).toBeCloseTo(innerR, 6)
    // Helical entries descend the depth exactly once in total.
    let descent = 0
    for (let i = 1; i < moves.length; i++) if (moves[i].role === 'helix' || moves[i].role === 'ramp') descent += moves[i - 1].z - moves[i].z
    expect(descent).toBeCloseTo(ENTRY, 6)
    // Every level (19, 17, ... 1, 0) cuts all three orbits flat at its own depth.
    const levels = [19, 17, 15, 13, 11, 9, 7, 5, 3, 1, 0]
    for (const z of levels) {
      const ringRadii = new Set(withoutReturns(moves).filter(m => isArc(m) && m.role === 'cut' && Math.abs(m.z - z) < EPS)
        .map(m => Math.round(radiusOf(m) * 1e4) / 1e4))
      expect(ringRadii.size, `z=${z}`).toBe(3)
    }
  })

  it('outward advances retain their half-turn arcs; inward returns are a shorter tangent arc, straight and arc', () => {
    const moves = boreOf(14, { passes: { finishPasses: 0 } })
    const returns = returnMoves(moves)
    const steps = moves.map((m, i) => ({ m, i })).filter(({ m, i }) => isArc(m) && Math.hypot(m.cx! , m.cy!) > EPS && !returns.has(i))
    // Owner 2026-11-11: eleven outward advances, each half a turn, then the rings.
    expect(steps).toHaveLength(11)
    for (const { m, i } of steps) {
      const prev = moves[i - 1]
      expect(m.role).toBe('cut')
      expect(m.feed).toBe(300)
      expect(m.type).toBe('arc_ccw') // climb, M3
      expect(m.z).toBeCloseTo(prev.z, 9)
      // Half a turn: the end is diametrically across the hole centre from the start.
      const from = radiusOf(prev)
      const to = radiusOf(m)
      expect([Math.round(from * 1e4) / 1e4, Math.round(to * 1e4) / 1e4]).toEqual([1.3, 3.9])
      expect(Math.hypot(prev.x / from + m.x / to, prev.y / from + m.y / to)).toBeLessThan(1e-6)
      // Both ends on the arc's own circle, whose centre sits on that diameter.
      expect(Math.hypot(prev.x - m.cx!, prev.y - m.cy!)).toBeCloseTo(Math.hypot(m.x - m.cx!, m.y - m.cy!), 9)
      expect(Math.hypot(m.cx!, m.cy!)).toBeCloseTo(Math.abs(from - to) / 2, 9)
    }
    // 2D-B sweep: ten flat inward returns, each an arc, a straight and an arc at the level's
    // depth, at the cutting feed, never outside the outer orbit, ending on the inner orbit.
    // (Their shape, length and tangency: boreAirTime.sweep2db.)
    const groups: number[][] = []
    for (const i of [...returns].sort((a, b) => a - b)) {
      if (groups.length && groups[groups.length - 1].at(-1) === i - 1) groups[groups.length - 1].push(i)
      else groups.push([i])
    }
    expect(groups).toHaveLength(10)
    for (const g of groups) {
      const path = g.map(i => moves[i])
      expect(path.map(m => (isArc(m) ? 'arc' : m.type))).toEqual(expect.arrayContaining(['arc', 'feed']))
      for (const m of path) {
        expect(m.role).toBe('cut')
        expect(m.feed).toBe(300)
        expect(m.z).toBeCloseTo(moves[g[0] - 1].z, 9)
        expect(radiusOf(m)).toBeLessThanOrEqual(3.9 + 1e-9)
        if (isArc(m)) expect(m.type).toBe('arc_ccw')
      }
      expect(radiusOf(path.at(-1)!)).toBeCloseTo(1.3, 9)
    }
    // The only straight fed moves at a level depth are those returns' straights; every other
    // straight feed is an entry going down.
    for (let i = 1; i < moves.length; i++) {
      const m = moves[i]
      if (m.type === 'feed' && m.role !== 'helix' && !returns.has(i)) expect(m.z, `move ${i}`).toBeLessThan(moves[i - 1].z)
    }
    expect(moves.some(m => m.role === 'stepover' || m.role === 'fast_traverse')).toBe(false)
    expect(moves.filter(m => m.role === 'ramp')).toHaveLength(0)
  })

  it('a plunge entry keeps the initial plunge, then ramps into each remaining level', () => {
    const moves = boreOf(14, { entry: 'plunge', passes: { finishPasses: 0 } })
    expect(risesInside(moves)).toEqual([])
    const plunges = moves.filter(m => m.role === 'plunge')
    expect(plunges).toHaveLength(1)
    expect(moves.filter(m => m.role === 'ramp')).toHaveLength(10)
    for (const m of plunges) expect(radiusOf(m)).toBeCloseTo(1.3, 6)
  })
})

describe('WO-3398 keeps what WO-3362 settled', () => {
  it('the final transfer still enters one finish wall pass after the unchanged roughing', () => {
    for (const dia of [14, 30]) {
      const moves = boreOf(dia)
      const rises = risesInside(moves)
      expect(rises, `${dia} mm`).toEqual([])
      const finishStart = moves.findIndex(m => m.role === 'lead_in')
      expect(finishStart).toBeGreaterThan(0)
      const after = moves.slice(finishStart).filter(m => !isRapid(m))
      expect(after.length).toBeGreaterThan(0)
      for (const m of after) {
        const expectedRadius = (dia - 6) / 2
        expect(radiusOf(m), `${dia} mm`).toBeCloseTo(expectedRadius, 6)
      }
      expect(moves[finishStart - 1].z).toBe(0)
      expect(after.every(m => m.z === 0)).toBe(true)
      const roughing = moves.slice(0, finishStart).filter(m => !isRapid(m))
      for (const m of roughing) expect(radiusOf(m), `${dia} mm`).toBeLessThan((dia - 6) / 2 - 0.05)
    }
  })

  it('WO-3403 finishes the full wall at the bottom of the single continuous descent', () => {
    for (const dia of [7, 14, 30]) {
      const finalR = (dia - 6) / 2
      const moves = boreOf(dia)
      const after = moves.slice(moves.findIndex(m => m.role === 'lead_in')).filter(m => !isRapid(m))
      expect(after.filter(m => m.role === 'helix'), `${dia} mm`).toHaveLength(0)
      const plunges = after.filter(m => m.role === 'plunge')
      expect(plunges).toHaveLength(0)
      const finish = after.filter(m => m.role === 'finish')
      expect(finish, `${dia} mm`).toHaveLength(2)
      for (const m of finish) {
        expect(m.z).toBeCloseTo(0, 9)
        expect(m.feed).toBe(250)
        expect(radiusOf(m)).toBeCloseTo(finalR, 6)
        expect(m.z + makeTool().fluteLength).toBeGreaterThanOrEqual(TOP)
      }
      const outermost = Math.max(...moves.filter(m => !isRapid(m)).map(m => radiusOf(m)))
      expect(outermost, `${dia} mm`).toBeLessThanOrEqual(finalR + 1e-6)
    }
  })

  it('a hole one orbit clears is still one continuous helix to the bottom and one flat circle there', () => {
    for (const dia of [7, 10, 12]) {
      const moves = boreOf(dia, { passes: { finishPasses: 0 } })
      expect(risesInside(moves), `${dia} mm`).toEqual([])
      expect(moves.filter(m => m.role === 'stepover'), `${dia} mm`).toHaveLength(0)
      const flat = moves.filter(m => isArc(m) && m.role !== 'helix')
      expect(flat.length, `${dia} mm`).toBeGreaterThan(0)
      for (const m of flat) expect(m.z, `${dia} mm`).toBeCloseTo(0, 9)
    }
  })

  it('between holes the tool still rises to Retract and crosses there', () => {
    const moves = boreOf(14, { loops: [circleLoop('a', 14, 0), circleLoop('b', 14, 40)] })
    const rises = risesInside(moves)
    expect(rises).toHaveLength(1)
    expect(rises.every(r=>r.z===RETRACT)).toBe(true)
    const crossing = moves.findIndex((m, i) => i>0 && isRapid(m) && moves[i-1].x<10 && m.x>30)
    expect(moves[crossing].z).toBeCloseTo(RETRACT, 9)
  })
})

// ── The production route: the real New Operation dialog, the store and the toolpath worker ──
// (the WO-3319 / WO-3362 NEMA17 harness). The 8 mm shaft bore with a 3 mm end mill needs two
// orbits, so WO-3362 lifted to Retract between them.

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (key) => mem.get(key) ?? null,
  key: (index) => Array.from(mem.keys())[index] ?? null,
  removeItem: (key) => { mem.delete(key) },
  setItem: (key, value) => { mem.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const workerScope: {
  onmessage: ((event: MessageEvent) => unknown) | null
  postMessage: (data: unknown) => void
  location: Location
} = { onmessage: null, postMessage: () => {}, location: window.location }
vi.stubGlobal('self', workerScope)
await import('../../lib/cam/toolpathWorker')
let activeWorker: { onmessage: ((event: MessageEvent) => void) | null } | null = null
workerScope.postMessage = (data) => activeWorker?.onmessage?.({ data } as MessageEvent)
class InProcessToolpathWorker {
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  postMessage(data: unknown): void {
    activeWorker = this
    void workerScope.onmessage?.({ data } as MessageEvent)
  }
  terminate(): void { /* in-process */ }
}

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore } = await import('../../store')

const GEO_ID = 'wo3398-plate'
const SETUP_ID = 'wo3398-setup'
const STOCK_ID = 'wo3398-stock'
const NEMA17 = 'src/tests/fixtures/WO-2935/attempt3/Plate-NEMA17.stl'

function seedNema17(): void {
  const bytes = readFileSync(fixturePath(NEMA17))
  stlCache.load.mockResolvedValue(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  const bounds = {
    min: { x: -30, y: -30, z: 0 }, max: { x: 30, y: 30, z: 4 },
    size: { x: 60, y: 60, z: 4 }, center: { x: 0, y: 0, z: 2 },
  }
  const geometry: ImportedGeometry[] = [{
    id: GEO_ID, name: 'Plate', filename: 'Plate-NEMA17.stl', type: 'mesh', format: 'stl',
    loaded: true, stockId: STOCK_ID,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: bounds,
  }]
  const setup = {
    id: SETUP_ID, name: 'Setup 1',
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      stockId: STOCK_ID,
    },
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
    operations: [],
    notes: '',
  } as unknown as Setup
  const stock = { id: STOCK_ID, name: 'Plate Stock', mode: 'explicit', bounds, position: { x: 0, y: 0, z: 0 } }
  const current = useCamStore.getState()
  useCamStore.setState({
    toolLibrary: [{
      id: 'w3', name: 'W3 Flat', diameter: 3, type: 'flat_end_mill', fluteLength: 20, shankDiameter: 3,
      overallLength: 50, numberOfFlutes: 2,
      feedsAndSpeeds: { default: {
        rpm: 12000, feedRate: 900, plungeRate: 250, rampFeedrate: 350,
        finishFeedrate: 700, depthOfCut: 2, stepover: 2,
      } },
    }] as never,
    project: { ...current.project, geometry, setups: [setup], stocks: [stock], activeSetupId: SETUP_ID },
  } as never)
}

describe('WO-3398 through the New Operation dialog: the NEMA17 8 mm shaft bore, 3 mm end mill', () => {
  beforeEach(() => {
    vi.stubGlobal('Worker', InProcessToolpathWorker)
    act(() => { useCamStore.getState().newProject() })
    stlCache.load.mockReset()
  })
  afterEach(() => {
    cleanup()
    delete (window as unknown as Record<string, unknown>).__cncViewport
  })

  it('retains both cutting orbits at every level and proves the returns before the single finish descent', async () => {
    seedNema17()
    render(createElement(NewOperationModal))
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Bore'))
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('W3 Flat'))
    fireEvent.click(screen.getByText('Geometry'))
    fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: GEO_ID } })
    await waitFor(() => {
      expect(document.querySelectorAll('.op-loop-list input[type="checkbox"]').length).toBeGreaterThan(0)
    })
    // Bore opens with every row ticked; leave only the 8 mm shaft bore ticked.
    const rows = Array.from(document.querySelectorAll('.op-loop-check'))
    const isShaft = (row: Element) => /8\.00/.test(row.textContent ?? '')
    expect(rows.some(isShaft)).toBe(true)
    for (const row of rows) {
      const input = row.querySelector<HTMLInputElement>('input[type="checkbox"]')!
      if (input.checked !== isShaft(row)) fireEvent.click(input)
    }
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))
    const created = useCamStore.getState().project.setups[0].operations[0]
    expect(created.type).toBe('bore')
    await act(async () => { await useCamStore.getState().computeOperationToolpath(SETUP_ID, created.id) })
    const op = useCamStore.getState().project.setups[0].operations[0]
    expect(op.errorMessage).toBeUndefined()
    expect(op.status).toBe('ready')
    const moves = op.toolpathMoves ?? []
    const retract = op.resolvedHeights?.wcs.retract
    expect(retract).toBeDefined()

    // Two roughing orbits (WO-3362: 0.8 and 2.4) and the finish at 2.5.
    const radii = new Set(withoutReturns(moves).filter(m => isArc(m)).map(m => Math.round(radiusOf(m) * 10) / 10))
    expect([...radii].sort((a, b) => a - b)).toEqual([0.8, 2.4, 2.5])
    const rises = risesInside(moves)
    expect(rises, 'rises inside the hole').toEqual([])
    const finishStart = moves.findIndex(m => m.role === 'lead_in')
    expect(finishStart).toBeGreaterThan(0)
    for (const m of moves.slice(finishStart).filter(m => !isRapid(m))) {
      expect(radiusOf(m)).toBeCloseTo(2.5, 6)
      expect(m.z).toBe(-5)
    }
    // Both orbits are cut at every level. Stepdown 2 over 5 mm gave -2, -4 and -5, but the plate
    // ends at Z 0 (Plate-NEMA17.stl, Z 0 to 4), so -2 and -4 cut nothing (2D-B sweep): the
    // helix goes on through the plate to -5 and the orbits are cut there.
    expect(new Set(moves.filter(m => isArc(m) && m.role === 'cut').map(m => m.z))).toEqual(new Set([-5]))
    for (const z of [-5]) {
      const atLevel = new Set(withoutReturns(moves).filter(m => isArc(m) && m.role === 'cut' && Math.abs(m.z - z) < EPS)
        .map(m => Math.round(radiusOf(m) * 10) / 10))
      expect([...atLevel].sort((a, b) => a - b), `z=${z}`).toEqual([0.8, 2.4])
    }
    expect(op.estimatedCutTimeMs).toBeGreaterThan(0)
  })
})
