// WO-3352: a solve that flings the sketch far away (or to a non-number) is a
// failed solve, refused through the same path as the WO-1460 checks; a drag
// step that presses a line under 1/1000 of its length stops short. Ordinary
// edits and drags are accepted exactly as before.
//
// Adapted from SolidCraft (upstream pin 29acaf8642e987f02679ead4c3bde7f57e4cb514,
// MIT OR Apache-2.0): the flung-solve rule and its seeded random-sketch fuzzer.

import { makeSketchLayer } from '../../lib/sketch/layers'
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { createGcsWrapper } from '../../lib/planegcs/planegcsLoader'
import { solveSketchOnWrapper, flungSolveReason } from '../../lib/sketch/solver/gcsMapping'
import type {
  Sketch, SketchEntity, SketchConstraint, SketchDimension, PointRef, Vec2,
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

/** The store's worker, looped back onto the same real solver (the WO-1460
 *  harness), so the store-level test sees the production refusal path. */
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

let w: GcsWrapper
let useCamStore: typeof import('../../store').useCamStore
beforeAll(async () => {
  w = await ensureWrapper()
  ;({ useCamStore } = await import('../../store'))
})

async function waitUntil(pred: () => boolean, what: string, ms = 10000): Promise<void> {
  const t0 = Date.now()
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

function line(id: string, x1: number, y1: number, x2: number, y2: number): SketchEntity {
  return { id, kind: 'line', construction: false, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } }
}
function point(id: string, x: number, y: number): SketchEntity {
  return { id, kind: 'point', construction: false, at: { x, y } }
}
function ref(entityId: string, site: PointRef['site']): PointRef {
  return { entityId, site }
}
function mk(
  entities: SketchEntity[], constraints: SketchConstraint[], dimensions: SketchDimension[] = [],
): Sketch {
  return { id: 'sk', layers: [makeSketchLayer('layer', 'Layer')], currentLayerId: 'layer', entities, constraints, dimensions, solveStatus: null }
}

/** Two fixed lines 10 mm long, one horizontal and one at slope 1e-7, and a
 *  free point told to lie on both: the only solution is their intersection,
 *  1e7 mm (10^6 x the sketch size) away. */
function farRootSketch(): Sketch {
  return mk(
    [line('a', 0, 0, 10, 0), line('b', 0, 1, 10, 1 + 1e-6), point('p', 5, 0.5)],
    [
      { id: 'fa', kind: 'fix', entityId: 'a' },
      { id: 'fb', kind: 'fix', entityId: 'b' },
      { id: 'on-a', kind: 'point_on_object', point: ref('p', 'self'), object: 'a' },
      { id: 'on-b', kind: 'point_on_object', point: ref('p', 'self'), object: 'b' },
    ],
  )
}

describe('WO-3352 flung solve is refused', () => {
  it('a solve whose only root lies 10^6 x the sketch size away is refused, words name it', () => {
    const sk = farRootSketch()
    const out = solveSketchOnWrapper(w, sk)
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.reason).toBe('solver_failed')
    expect(out.status.solveFailed).toBe(true)
    expect(out.message).toMatch(/flung 'p'/)
    expect(out.message).toMatch(/keeps its last good shape/)
    // The caller's state is never touched by a refused solve.
    expect(sk.entities.find((e) => e.id === 'p')).toEqual(point('p', 5, 0.5))
  })

  it('a non-number result is refused', () => {
    const sk = mk([line('l', 0, 0, 10, 0)], [])
    expect(flungSolveReason(sk, [line('l', 0, 0, Number.NaN, 0)])).toMatch(/non-number/)
    expect(flungSolveReason(sk, [line('l', 0, 0, Infinity, 0)])).toMatch(/non-number/)
  })

  it('a drag step that presses a line under 1/1000 of its length stops short', () => {
    const sk = mk([line('l', 0, 0, 10, 0)], [])
    const drag = { targets: [{ point: ref('l', 'end'), to: { x: 0.005, y: 0 } }] }
    expect(flungSolveReason(sk, [line('l', 0, 0, 0.005, 0)], drag)).toMatch(/pressed line 'l'/)
    const out = solveSketchOnWrapper(w, sk, drag)
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.message).toMatch(/drag stops short/)
    // The same press on an edit (no drag) is the WO-1460 collapse check's
    // business, never this one: a dimension may shrink a line legitimately.
    expect(flungSolveReason(sk, [line('l', 0, 0, 0.005, 0)])).toBeNull()
  })

  it('a drag step that only shortens a line (to 1/100) is accepted', () => {
    const sk = mk([line('l', 0, 0, 10, 0)], [{ id: 'h', kind: 'horizontal', line: 'l' }])
    const out = solveSketchOnWrapper(w, sk, { targets: [{ point: ref('l', 'end'), to: { x: 0.1, y: 0 } }] })
    expect(out.ok).toBe(true)
  })
})

describe('WO-3352 store edit path: a flinging constraint is refused in words, geometry kept', () => {
  it('Point on Object that would fling the point 10^7 mm is rejected; the point stays put', async () => {
    useCamStore.setState({
      activeSketch: null, sketchSolveStatus: null, sketchSelectedIds: [],
      sketchNotice: null, sketchHistory: [], projectHistory: [], canUndo: false,
    })
    const base = farRootSketch()
    useCamStore.getState().setActiveSketch({
      ...base, constraints: base.constraints.filter((c) => c.id !== 'on-b'),
    })
    await waitUntil(() => useCamStore.getState().sketchSolveStatus !== null, 'open solve')
    const prior = useCamStore.getState().activeSketch!.entities.find((e) => e.id === 'p')!
    const count = useCamStore.getState().activeSketch!.constraints.length

    useCamStore.getState().setSketchSelection(['p', 'b'])
    useCamStore.getState().applySketchConstraint('point_on_object')
    await waitUntil(() => useCamStore.getState().sketchNotice !== null, 'rejection notice')
    const notice = useCamStore.getState().sketchNotice!
    console.log(`WO-3352 refusal text: ${notice}`)
    expect(notice).toMatch(/rejected: the solve flung 'p'/)

    await waitUntil(
      () => useCamStore.getState().sketchSolveStatus?.solveFailed !== true &&
            useCamStore.getState().activeSketch!.constraints.length === count,
      're-solve after revert',
    )
    const after = useCamStore.getState().activeSketch!
    expect(after.entities.find((e) => e.id === 'p')).toEqual(prior)
  })
})

describe('WO-3352 ordinary solves are accepted exactly as before', () => {
  it('a dimension edit to a large value moves points far but within the bound', () => {
    const sk = mk([line('l', 0, 0, 10, 0)], [{ id: 'h', kind: 'horizontal', line: 'l' },
      { id: 'f', kind: 'fix', point: ref('l', 'start') }],
    [{ id: 'd', kind: 'distance', driving: true, value: 50000, a: ref('l', 'start'), b: ref('l', 'end') }])
    const out = solveSketchOnWrapper(w, sk)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const l = out.entities.find((e) => e.id === 'l')
    expect(l?.kind === 'line' ? l.end.x : NaN).toBeCloseTo(50000, 3)
  })

  it('a drag far across the screen is accepted (the target is part of the bound)', () => {
    const sk = mk([line('l', 0, 0, 10, 0)], [])
    const out = solveSketchOnWrapper(w, sk, { targets: [{ point: ref('l', 'end'), to: { x: 40000, y: 30000 } }] })
    expect(out.ok).toBe(true)
  })
})

// ---- Seeded random-sketch property test ----------------------------------------

/** mulberry32: small deterministic PRNG so the fuzz run is reproducible. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomSketch(r: () => number, n: number): Sketch {
  const coord = () => Math.round((r() * 200 - 100) * 100) / 100
  const entities: SketchEntity[] = []
  const lineCount = 2 + Math.floor(r() * 5)
  for (let i = 0; i < lineCount; i++) entities.push(line(`l${i}`, coord(), coord(), coord(), coord()))
  const pointCount = Math.floor(r() * 3)
  for (let i = 0; i < pointCount; i++) entities.push(point(`p${i}`, coord(), coord()))
  const lines = entities.filter((e) => e.kind === 'line').map((e) => e.id)
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]
  const site = (): PointRef => {
    const e = pick(entities)
    return e.kind === 'point' ? ref(e.id, 'self') : ref(e.id, r() < 0.5 ? 'start' : 'end')
  }
  const constraints: SketchConstraint[] = []
  const dimensions: SketchDimension[] = []
  const count = 1 + Math.floor(r() * 7)
  for (let i = 0; i < count; i++) {
    const id = `c${n}-${i}`
    const k = Math.floor(r() * 9)
    if (k === 0) constraints.push({ id, kind: 'horizontal', line: pick(lines) })
    else if (k === 1) constraints.push({ id, kind: 'vertical', line: pick(lines) })
    else if (k === 2) constraints.push({ id, kind: 'parallel', a: pick(lines), b: pick(lines) })
    else if (k === 3) constraints.push({ id, kind: 'perpendicular', a: pick(lines), b: pick(lines) })
    else if (k === 4) constraints.push({ id, kind: 'coincident', a: site(), b: site() })
    else if (k === 5) constraints.push({ id, kind: 'point_on_object', point: site(), object: pick(lines) })
    else if (k === 6) constraints.push({ id, kind: 'fix', entityId: pick(lines) })
    else if (k === 7) {
      dimensions.push({ id, kind: 'distance', driving: true, value: 1 + Math.round(r() * 150), a: site(), b: site() })
    } else {
      constraints.push({ id, kind: 'equal', a: pick(lines), b: pick(lines) })
    }
  }
  return mk(entities, constraints, dimensions)
}

function farthestMove(before: Sketch, after: readonly SketchEntity[]): number {
  const pts = (e: SketchEntity): Vec2[] => e.kind === 'line' ? [e.start, e.end]
    : e.kind === 'point' ? [e.at] : []
  let worst = 0
  for (const e of after) {
    const prev = before.entities.find((x) => x.id === e.id)
    if (!prev) continue
    const a = pts(prev), b = pts(e)
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const d = Math.hypot(b[i].x - a[i].x, b[i].y - a[i].y)
      worst = Number.isFinite(d) ? Math.max(worst, d) : Infinity
    }
  }
  return worst
}

describe('WO-3352 seeded random-sketch fuzzer (planegcs)', () => {
  it('no accepted solve ever flings a point beyond 1000 x (size + largest dim) or to a non-number', () => {
    const r = rng(0x3352)
    const SKETCHES = 400
    const t0 = Date.now()
    let accepted = 0, refusedFlung = 0, otherwise = 0
    const violations: string[] = []
    for (let n = 0; n < SKETCHES; n++) {
      const sk = randomSketch(r, n)
      let out
      try { out = solveSketchOnWrapper(w, sk) } catch { otherwise++; continue }
      if (!out.ok) {
        if (/flung|non-number/.test(out.message)) refusedFlung++
        else otherwise++
        continue
      }
      accepted++
      const xs = sk.entities.flatMap((e) => e.kind === 'line' ? [e.start.x, e.end.x] : e.kind === 'point' ? [e.at.x] : [])
      const ys = sk.entities.flatMap((e) => e.kind === 'line' ? [e.start.y, e.end.y] : e.kind === 'point' ? [e.at.y] : [])
      const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
      const dim = sk.dimensions.reduce((m, d) => Math.max(m, Math.abs(d.value)), 0)
      const move = farthestMove(sk, out.entities)
      if (!(move <= 1000 * Math.max(1, size + dim))) violations.push(`sketch ${n}: moved ${move}`)
    }
    const ms = Date.now() - t0
    console.log(`WO-3352 fuzz: ${SKETCHES} sketches in ${ms} ms - accepted ${accepted}, ` +
      `refused as flung ${refusedFlung}, refused otherwise ${otherwise}`)
    expect(violations).toEqual([])
    // The fuzzer must actually exercise the accept path, not refuse everything.
    expect(accepted).toBeGreaterThan(SKETCHES / 4)
  }, 120_000)
})
