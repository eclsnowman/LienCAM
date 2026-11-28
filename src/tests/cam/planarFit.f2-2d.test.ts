// F2-2D (TOOLPATH-CORE seam 4 Fit, exit C2): the 2D operations get the same tolerance-fraction fit as the finishes.
// Part 1 is the service itself (fitPlanarFeedRuns): cutting runs become tangent lines and XY arcs within
// PLANAR_FIT_SHARE of the tolerance; feeds, links, entries and moves carrying their own facts stay exactly as drawn.
// Part 2 is parity through the production Generate (the store's computeOperationToolpath on the in-process worker):
// toe-clamps Pocket and Contour each call the shared fit exactly once, first (every guard after it judges its output),
// and every arc they publish is one the shared fit drew.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ToolpathMove } from '../../types'
import { typedMock } from '../support/typedMock'

type Recorded = { moves: ToolpathMove[]; tolerance: number | undefined; output: ToolpathMove[] }
const recorded = vi.hoisted(() => [] as Recorded[])

vi.mock('../../cam3d/rough/smoothPath', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../cam3d/rough/smoothPath')>()
  return typedMock<typeof import('../../cam3d/rough/smoothPath')>({
    ...real,
    fitPlanarFeedRuns: (moves: readonly ToolpathMove[], tolerance?: number) => {
      const output = real.fitPlanarFeedRuns(moves, tolerance)
      recorded.push({ moves: structuredClone([...moves]), tolerance, output: structuredClone(output) })
      return output
    },
  })
})
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => null), removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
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

const { fitPlanarFeedRuns, PLANAR_FIT_SHARE, PLANAR_FIT_DEFAULT_TOLERANCE_MM } =
  await vi.importActual<typeof import('../../cam3d/rough/smoothPath')>('../../cam3d/rough/smoothPath')

const isArc = (m: ToolpathMove) => m.type === 'arc_cw' || m.type === 'arc_ccw'

/** Points every `step` mm along a move from `a` (arcs sampled on their circle). */
function sample(a: ToolpathMove, b: ToolpathMove, step = 0.05): Array<{ x: number; y: number }> {
  if (!isArc(b)) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step))
    return Array.from({ length: n + 1 }, (_, k) => ({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n }))
  }
  const r = Math.hypot(a.x - b.cx!, a.y - b.cy!)
  const t0 = Math.atan2(a.y - b.cy!, a.x - b.cx!)
  let sweep = Math.atan2(b.y - b.cy!, b.x - b.cx!) - t0
  if (b.type === 'arc_ccw' && sweep <= 0) sweep += 2 * Math.PI
  if (b.type === 'arc_cw' && sweep >= 0) sweep -= 2 * Math.PI
  const n = Math.max(1, Math.ceil(Math.abs(sweep) * r / step))
  return Array.from({ length: n + 1 }, (_, k) => ({ x: b.cx! + r * Math.cos(t0 + sweep * k / n), y: b.cy! + r * Math.sin(t0 + sweep * k / n) }))
}
function pointToPolyline(p: { x: number; y: number }, poly: ToolpathMove[]): number {
  let best = Infinity
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1], b = poly[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy))
  }
  return best
}

describe('F2-2D part 1: the planar fit', () => {
  // A 20 mm circle sampled every 2 degrees at Z -2 (a pocket ring), reached by a link, then a dwell move and a lift.
  const ring: ToolpathMove[] = Array.from({ length: 181 }, (_, k) => {
    const t = (k * 2 * Math.PI) / 180
    return { type: 'feed', x: 10 * Math.cos(t), y: 10 * Math.sin(t), z: -2, feed: 1200, role: 'cut' } as ToolpathMove
  })
  const moves: ToolpathMove[] = [
    { type: 'rapid', x: 0, y: 0, z: 5, role: 'rapid' },
    { type: 'feed', x: 10, y: 0, z: -2, feed: 300, role: 'link', preserveLinkGeometry: true },
    ...ring.slice(1),
    { type: 'feed', x: 10, y: 0, z: -2, feed: 1200, role: 'cut', dwellMs: 200 },
    { type: 'rapid', x: 10, y: 0, z: 5, role: 'rapid' },
  ]
  const out = fitPlanarFeedRuns(moves, 0.05)

  it('turns the sampled ring into a few XY arcs within the fit share of the tolerance', () => {
    const arcs = out.filter(isArc)
    expect(arcs.length).toBeGreaterThan(0)
    expect(arcs.length).toBeLessThanOrEqual(8)
    expect(out.length).toBeLessThan(moves.length / 10)
    const dense = [moves[1], ...ring.slice(1)]
    let worst = 0
    for (let i = 2; i < out.length; i++) {
      if (out[i].role !== 'cut' || out[i].dwellMs !== undefined) continue
      for (const p of sample(out[i - 1], out[i])) worst = Math.max(worst, pointToPolyline(p, dense))
    }
    expect(worst).toBeLessThanOrEqual(0.05 * PLANAR_FIT_SHARE + 1e-6)
    for (const a of arcs) expect([a.feed, a.role, a.z]).toEqual([1200, 'cut', -2])
  })

  it('keeps the link, the dwell move and the travel exactly as drawn', () => {
    expect(out[0]).toEqual(moves[0])
    expect(out[1]).toEqual(moves[1])
    expect(out.at(-2)).toEqual(moves.at(-2))
    expect(out.at(-1)).toEqual(moves.at(-1))
  })

  it('a feed change is a breakpoint no primitive spans', () => {
    const slowed = moves.map((m, i) => (i > 1 && i < 60 ? { ...m, feed: 600 } : m))
    const fitted = fitPlanarFeedRuns(slowed, 0.05)
    const at = fitted.findIndex(m => m.feed === 1200 && m.role === 'cut')
    expect(fitted[at - 1].feed).toBe(600)
    expect(Math.hypot(fitted[at - 1].x - slowed[59].x, fitted[at - 1].y - slowed[59].y)).toBeLessThan(1e-9)
  })

  it('a drawn line meeting a sampled arc keeps the line, and the arc is one arc on its own radius', () => {
    // The Plate-NEMA17 profile corner: a 45 deg line, an R3 corner sampled every 0.245 mm, a 48 mm line.
    const c = { x: 50.94, y: 30 }
    const corner: ToolpathMove[] = []
    for (let k = 0; k <= 10; k++) {
      const t = (3 * Math.PI) / 4 - (k / 10) * (Math.PI / 4)
      corner.push({ type: 'feed', x: c.x + 3 * Math.cos(t), y: c.y + 3 * Math.sin(t), z: 4, feed: 1500, role: 'cut' })
    }
    const path: ToolpathMove[] = [
      { type: 'rapid', x: corner[0].x - 6, y: corner[0].y - 6, z: 4, role: 'rapid' },
      ...corner,
      { type: 'feed', x: 98.94, y: 33, z: 4, feed: 1500, role: 'cut' },
    ]
    const fitted = fitPlanarFeedRuns(path, 0.05)
    expect(fitted.map(m => m.type)).toEqual(['rapid', 'feed', 'arc_cw', 'feed'])
    expect(Math.hypot(fitted[1].x - corner[0].x, fitted[1].y - corner[0].y)).toBeLessThan(1e-9)
    expect(Math.hypot(fitted[2].cx! - c.x, fitted[2].cy! - c.y)).toBeLessThan(1e-6)
  })

  it('without a tolerance on the request it fits at the 2D default', () => {
    expect(JSON.stringify(fitPlanarFeedRuns(moves))).toBe(JSON.stringify(fitPlanarFeedRuns(moves, PLANAR_FIT_DEFAULT_TOLERANCE_MM)))
  })
})

describe('F2-2D part 2: parity through Generate (toe clamps)', () => {
  const results: Record<string, { moves: ToolpathMove[]; calls: Recorded[] }> = {}

  beforeAll(async () => {
    const store = await import('../../store')
    const g = globalThis as unknown as {
      window?: Record<string, unknown>
      self: { postMessage: (m: unknown) => void; onmessage: ((e: { data: unknown }) => unknown) | null }
      Worker: unknown
    }
    type Handler = ((event: { data: unknown }) => void) | null
    let activeShim: { onmessage: Handler } | null = null
    if (g.window === undefined) g.window = {}
    g.window.__cncViewport = {
      getStockBounds: (stockId?: string) => {
        const project = store.useCamStore.getState().project
        const setup = project.setups[0]
        return store.smartHeightStockBounds(project, stockId ?? store.setupProvenStockId(setup, project)!)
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
    const text = readFileSync(join(process.cwd(), 'examples/02-toe-clamps/toe-clamps.camproject'), 'utf8')
    await store.useCamStore.getState().loadProjectFromFile(text)
    for (const name of ['Toe recesses - 2 mm', 'Clamp profiles - four tabs each']) {
      const setup = store.useCamStore.getState().project.setups[0]
      const op = setup.operations.find(o => o.name === name)!
      recorded.length = 0
      await store.useCamStore.getState().computeOperationToolpath(setup.id, op.id)
      const done = store.useCamStore.getState().project.setups[0].operations.find(o => o.id === op.id)! as unknown as {
        errorMessage?: string; toolpathMoves?: ToolpathMove[]
      }
      expect(done.errorMessage ?? '').toBe('')
      results[name] = { moves: done.toolpathMoves ?? [], calls: [...recorded] }
    }
  }, 300_000)

  for (const name of ['Toe recesses - 2 mm', 'Clamp profiles - four tabs each']) {
    it(`${name}: one shared fit, first; every published arc is the fit's`, () => {
      const { moves, calls } = results[name]
      expect(calls).toHaveLength(1)
      // Replayed through the real service, the recorded input gives the recorded output.
      expect(JSON.stringify(fitPlanarFeedRuns(calls[0].moves, calls[0].tolerance))).toBe(JSON.stringify(calls[0].output))
      // The fit did its job: fewer moves, XY arcs.
      expect(calls[0].output.length).toBeLessThan(calls[0].moves.length)
      // Every published fitting arc before the standalone departure lies on an arc the fit drew: same direction, Z and centre. The load-feed pass may split
      // one where its feed changes (pieces on the same circle); no guard draws a curve of its own.
      const key = (m: ToolpathMove) => [m.type, m.z, m.cx, m.cy].map(v => (typeof v === 'number' ? v.toFixed(6) : v)).join()
      const drawn = new Set(calls[0].output.filter(isArc).map(key))
      // Ruling 7153615810 / 6c4f17c7274: the standalone final lead_out is
      // certified after fitting. Keep every original cutting/link arc in this check.
      const finalCut = moves.findLastIndex(m => m.type !== 'rapid' && m.role !== 'lead_out')
      const departure = moves[finalCut + 1]
      const standaloneDeparture = departure?.role === 'lead_out' && departure.z === moves[finalCut]?.z
        && moves.slice(finalCut + 2).every(m => m.type === 'rapid')
      const published = moves.filter((m, i) => isArc(m) && !(standaloneDeparture && i === finalCut + 1))
      expect(published.length).toBeGreaterThan(0)
      expect(published.filter(m => !drawn.has(key(m))).map(key)).toEqual([])
    })
  }
})
