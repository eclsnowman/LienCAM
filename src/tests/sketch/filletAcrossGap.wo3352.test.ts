// WO-3352: fillet and chamfer on two lines that do not meet. The infinite
// lines are intersected, each leg is trimmed or extended to that corner, and
// the existing corner fillet / chamfer runs unchanged. Parallel lines are
// refused in words; a fillet that would use up an arc or round a smooth joint
// is refused in words.
//
// Adapted from SolidCraft v0.29.0 (#8998; upstream pin
// 29acaf8642e987f02679ead4c3bde7f57e4cb514, MIT OR Apache-2.0).
//
// The store-level block drives the real pipeline (corner click -> overlay
// Apply -> real planegcs solve through a loopback worker): on main the click
// on a gapped corner stages nothing and Apply leaves no arc.

import { makeSketchLayer } from '../../lib/sketch/layers'
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { createGcsWrapper } from '../../lib/planegcs/planegcsLoader'
import { solveSketchOnWrapper } from '../../lib/sketch/solver/gcsMapping'
import {
  filletLines, filletClick, filletApplyAll, filletSeedFromSelection,
} from '../../lib/sketch/tools/filletTool'
import {
  chamferApplyAll, chamferClick, chamferSeedFromSelection,
} from '../../lib/sketch/tools/chamferTool'
import type { SketchDoc } from '../../lib/sketch/tools/trimTool'
import type {
  Sketch, SketchEntity, SketchArcEntity, SketchLineEntity, Vec2,
} from '../../lib/sketch/types'
import type {
  SketchWorkerRequestMsg, SketchWorkerResponseMsg,
} from '../../lib/sketch/solver/protocol'
import type { GcsWrapper } from '@salusoft89/planegcs'

let wrapperPromise: Promise<GcsWrapper> | null = null
function ensureWrapper(): Promise<GcsWrapper> {
  if (!wrapperPromise) wrapperPromise = createGcsWrapper()
  return wrapperPromise
}
class LoopbackWorker {
  onmessage: ((e: { data: SketchWorkerResponseMsg }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(msg: SketchWorkerRequestMsg): void {
    void (async () => {
      const wrapper = await ensureWrapper()
      const { requestId, sketch } = msg.payload
      const out = msg.type === 'DRAG_SOLVE'
        ? solveSketchOnWrapper(wrapper, sketch, msg.payload.drag)
        : solveSketchOnWrapper(wrapper, sketch)
      const data: SketchWorkerResponseMsg = out.ok
        ? { type: 'SKETCH_SOLVE_COMPLETE', requestId,
            entities: out.entities, status: out.status, computeTimeMs: 0 }
        : { type: 'SKETCH_SOLVE_FAILED', requestId,
            reason: out.reason, message: out.message, status: out.status }
      this.onmessage?.({ data })
    })()
  }
  terminate(): void {}
}
vi.stubGlobal('Worker', LoopbackWorker)
vi.stubGlobal('localStorage', {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
})

let n = 0
const newId = () => `g-${n++}`

function line(id: string, x1: number, y1: number, x2: number, y2: number): SketchLineEntity {
  return { id, kind: 'line', construction: false, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } }
}
function arc(id: string, cx: number, cy: number, r: number, s: number, e: number): SketchArcEntity {
  return { id, kind: 'arc', construction: false, center: { x: cx, y: cy }, radius: r, startAngle: s, endAngle: e }
}
function doc(entities: SketchEntity[]): SketchDoc {
  return { entities, constraints: [], dimensions: [] }
}
const close = (p: Vec2, q: Vec2, eps = 1e-9) => Math.hypot(p.x - q.x, p.y - q.y) <= eps
const arcEnd = (a: SketchArcEntity, which: 'start' | 'end'): Vec2 => {
  const t = which === 'start' ? a.startAngle : a.endAngle
  return { x: a.center.x + a.radius * Math.cos(t), y: a.center.y + a.radius * Math.sin(t) }
}
function only<T extends SketchEntity['kind']>(es: readonly SketchEntity[], kind: T, id?: string) {
  const hits = es.filter((e) => e.kind === kind && (id === undefined || e.id === id))
  expect(hits.length).toBe(1)
  return hits[0] as Extract<SketchEntity, { kind: T }>
}

/** An imported-DXF style corner: the horizontal leg stops 1 mm short of the
 *  vertical one (a 1 mm gap); the corner they make is the origin. */
const gapped = () => doc([line('a', -20, 0, -1, 0), line('b', 0, 0, 0, 20)])

describe('WO-3352 corner click across a gap', () => {
  it('a corner click between two ends that stop 1 mm short stages the corner at the intersection', () => {
    const r = filletClick(null, gapped(), { x: -0.5, y: 0.2 }, 1)
    expect(r.notice).toBeNull()
    expect(r.chain?.corners).toHaveLength(1)
    const c = r.chain!.corners[0]
    expect(close(c.at, { x: 0, y: 0 })).toBe(true)
    expect(close(c.hintA, { x: -20, y: 0 })).toBe(true)
    expect(close(c.hintB, { x: 0, y: 20 })).toBe(true)
  })

  it('applying R3 trims the short leg back; R0.5 extends it - the arc meets both legs tangent', () => {
    const chain = filletClick(null, gapped(), { x: -0.5, y: 0.2 }, 1).chain!
    for (const R of [3, 0.5]) {
      const out = filletApplyAll(gapped(), chain.corners, R, newId)
      expect(out.applied).toBe(1)
      const es = out.transform!.entities
      const a = only(es, 'line', 'a'), b = only(es, 'line', 'b')
      const fil = only(es, 'arc')
      expect(fil.radius).toBe(R)
      expect(close(a.end, { x: -R, y: 0 })).toBe(true)
      expect(close(b.start, { x: 0, y: R })).toBe(true)
      expect(close(fil.center, { x: -R, y: R })).toBe(true)
      expect(close(arcEnd(fil, 'start'), a.end) || close(arcEnd(fil, 'end'), a.end)).toBe(true)
      expect(close(arcEnd(fil, 'start'), b.start) || close(arcEnd(fil, 'end'), b.start)).toBe(true)
    }
  })

  it('two legs that both overshoot the corner are cut back to it', () => {
    const d = doc([line('a', -20, 0, 2, 0), line('b', 0, -2, 0, 20)])
    const chain = filletClick(null, d, { x: 1, y: -1 }, 2).chain!
    expect(chain.corners).toHaveLength(1)
    const out = filletApplyAll(d, chain.corners, 4, newId)
    expect(out.applied).toBe(1)
    const es = out.transform!.entities
    expect(close(only(es, 'line', 'a').end, { x: -4, y: 0 })).toBe(true)
    expect(close(only(es, 'line', 'b').start, { x: 0, y: 4 })).toBe(true)
  })

  it('chamfer: the same gapped corner click stages it, Apply cuts a straight chamfer', () => {
    const r = chamferClick(null, gapped(), { x: -0.5, y: 0.2 }, 1)
    expect(r.chain?.corners).toHaveLength(1)
    const out = chamferApplyAll(gapped(), r.chain!.corners, 2, newId)
    expect(out.applied).toBe(1)
    const es = out.transform!.entities
    expect(close(only(es, 'line', 'a').end, { x: -2, y: 0 })).toBe(true)
    expect(close(only(es, 'line', 'b').start, { x: 0, y: 2 })).toBe(true)
    const cut = es.find((e): e is SketchLineEntity => e.kind === 'line' && e.chamferSetback === true)!
    expect(close(cut.start, { x: -2, y: 0 })).toBe(true)
    expect(close(cut.end, { x: 0, y: 2 })).toBe(true)
  })

  it('a corner click on ends that already touch still picks the shared corner (unchanged)', () => {
    const d = doc([line('a', -20, 0, 0, 0), line('b', 0, 0, 0, 20)])
    const c = filletClick(null, d, { x: 0.1, y: 0.1 }, 1).chain!.corners[0]
    expect(close(c.at, { x: 0, y: 0 })).toBe(true)
    expect(c.hintA).toEqual({ x: -20, y: 0 })
  })

  it('a shallow pair whose lines cross far from the click is not a corner there', () => {
    // Ends ~1 mm apart, each facing the crossing, but the lines meet at
    // (100, 0), 100 mm away: a click at the ends pends a line instead.
    const d = doc([line('a', -20, 0, 0, 0), line('b', 1, 0.5, -20, 0.5 + 21 * 0.5 / 99)])
    const r = filletClick(null, d, { x: 0.5, y: 0 }, 1)
    expect(r.chain?.corners ?? []).toHaveLength(0)
    expect(r.chain?.pendingLineId).toBeTruthy()
  })
})

describe('WO-3352 parallel lines are refused in words', () => {
  it('line-pair picks on parallel lines name the reason', () => {
    const d = doc([line('a', 0, 0, 10, 0), line('b', 12, 1, 20, 1)])
    let r = filletClick(null, d, { x: 5, y: 0 }, 0.5)
    r = filletClick(r.chain, d, { x: 15, y: 1 }, 0.5)
    expect(r.notice).toMatch(/parallel/)
    let c = chamferClick(null, d, { x: 5, y: 0 }, 0.5)
    c = chamferClick(c.chain, d, { x: 15, y: 1 }, 0.5)
    expect(c.notice).toMatch(/parallel/)
    expect(filletLines(d, 'a', 'b', { x: 5, y: 0 }, { x: 15, y: 1 }, 1, newId)).toMatch(/parallel/)
  })

  it('a corner click between the ends of two parallel lines stages nothing', () => {
    const d = doc([line('a', 0, 0, 10, 0), line('b', 10.5, 0.5, 20, 0.5)])
    const r = filletClick(null, d, { x: 10.25, y: 0.25 }, 1)
    expect(r.chain?.corners ?? []).toHaveLength(0)
  })
})

describe('WO-3352 preselected lines that do not meet', () => {
  it('two selected lines with a gap seed one corner (fillet and chamfer)', () => {
    const es = gapped().entities
    for (const seed of [filletSeedFromSelection(es, ['a', 'b']), chamferSeedFromSelection(es, ['a', 'b'])]) {
      expect(seed).toHaveLength(1)
      expect(close(seed[0].at, { x: 0, y: 0 })).toBe(true)
    }
  })

  it('two selected parallel lines seed nothing', () => {
    const es = [line('a', 0, 0, 10, 0), line('b', 0, 5, 10, 5)]
    expect(filletSeedFromSelection(es, ['a', 'b'])).toEqual([])
    expect(chamferSeedFromSelection(es, ['a', 'b'])).toEqual([])
  })

  it('a wider selection keeps the shared-corner rule (no far crossings staged)', () => {
    // Open U: three sides, two shared corners. a and c are parallel; no pair
    // that does not touch is staged.
    const es = [line('a', 0, 0, 0, 10), line('b', 0, 0, 10, 0), line('c', 10, 0, 10, 10), line('d', 20, 3, 25, 9)]
    expect(filletSeedFromSelection(es, ['a', 'b', 'c', 'd'])).toHaveLength(2)
    expect(chamferSeedFromSelection(es, ['a', 'b', 'c', 'd'])).toHaveLength(2)
  })
})

describe('WO-3352 refusals in words: used-up arc, smooth joint', () => {
  // A vertical line meeting a short arc (5.7 deg of a R10 circle) square on.
  const shortArc = () => doc([line('a', 0, -20, 0, 0), arc('b', 0, -10, 10, Math.PI / 2 - 0.1, Math.PI / 2)])

  it('a radius that would use up the whole arc is refused, saying so', () => {
    const r = filletLines(shortArc(), 'a', 'b', { x: 0, y: -10 }, { x: 0.5, y: -0.01 }, 2, newId)
    expect(r).toMatch(/would use up the whole arc/)
  })

  it('a radius that fits on the arc still fillets (unchanged)', () => {
    const r = filletLines(shortArc(), 'a', 'b', { x: 0, y: -10 }, { x: 0.5, y: -0.01 }, 0.5, newId)
    expect(typeof r).not.toBe('string')
  })

  it('a slot joint (line running tangent into an arc) is refused as already smooth', () => {
    const d = doc([line('a', -20, 0, 0, 0), arc('b', 0, 5, 5, -Math.PI / 2, 0)])
    expect(filletLines(d, 'a', 'b', { x: -10, y: 0 }, { x: 5, y: 5 }, 1, newId))
      .toMatch(/already meet smoothly/)
    // Staged by a corner click, Apply skips it and names why.
    const chain = filletClick(null, d, { x: 0, y: 0 }, 0.5).chain!
    const out = filletApplyAll(d, chain.corners, 1, newId)
    expect(out.transform).toBeNull()
    expect(out.skipped[0].reason).toMatch(/already meet smoothly/)
  })

  it('two collinear lines meeting end to end are refused as already smooth', () => {
    const d = doc([line('a', 0, 0, 10, 0), line('b', 10, 0, 20, 0)])
    expect(filletLines(d, 'a', 'b', { x: 5, y: 0 }, { x: 15, y: 0 }, 1, newId))
      .toMatch(/already meet smoothly/)
  })
})

// ---- The real pipeline: store + tool controller + real solver ----------------------

let useCamStore: typeof import('../../store').useCamStore
let sketcherTools: typeof import('../../lib/sketch/sketcher').sketcherTools
let sketcherToolStore: typeof import('../../lib/sketch/sketcher').sketcherToolStore

beforeAll(async () => {
  await ensureWrapper()
  ;({ useCamStore } = await import('../../store'))
  ;({ sketcherTools, sketcherToolStore } = await import('../../lib/sketch/sketcher'))
})

async function waitUntil(pred: () => boolean, what: string, ms = 10000): Promise<void> {
  const t0 = Date.now()
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('WO-3352 store: the gapped corner is filleted end to end', () => {
  beforeEach(() => {
    useCamStore.setState({
      activeSketch: null, sketchSolveStatus: null, sketchSelectedIds: [],
      sketchNotice: null, sketchHistory: [], projectHistory: [], canUndo: false,
    })
    sketcherToolStore.setState({ tool: 'select', chain: null, filletRadius: 2 })
  })

  it('corner click + Apply gives a solved R2 fillet tangent to both legs', async () => {
    const sk: Sketch = { id: 'sk', layers: [makeSketchLayer('layer', 'Layer')], currentLayerId: 'layer', ...gapped(), solveStatus: null }
    useCamStore.getState().setActiveSketch(sk)
    await waitUntil(() => useCamStore.getState().sketchSolveStatus !== null, 'open solve')
    sketcherTools.armTool('fillet')
    sketcherTools.click({ x: -0.5, y: 0.2 }, 1, null, false)
    const chain = sketcherToolStore.getState().chain
    expect(chain?.kind === 'fillet' ? chain.corners.length : 0).toBe(1)
    sketcherToolStore.setState({ filletRadius: 2 })
    sketcherTools.overlayApply()
    await waitUntil(() => useCamStore.getState().activeSketch!.entities.some((e) => e.kind === 'arc') &&
      useCamStore.getState().sketchSolveStatus !== null, 'fillet solved')
    const st = useCamStore.getState()
    expect(st.sketchSolveStatus?.solveFailed).not.toBe(true)
    const es = st.activeSketch!.entities
    const fil = only(es, 'arc')
    expect(fil.radius).toBeCloseTo(2, 6)
    expect(fil.center.x).toBeCloseTo(-2, 6)
    expect(fil.center.y).toBeCloseTo(2, 6)
    const a = only(es, 'line', 'a'), b = only(es, 'line', 'b')
    expect(a.end.x).toBeCloseTo(-2, 6)
    expect(b.start.y).toBeCloseTo(2, 6)
    expect(st.sketchNotice ?? '').toMatch(/Filleted 1 corner/)
  })
})
