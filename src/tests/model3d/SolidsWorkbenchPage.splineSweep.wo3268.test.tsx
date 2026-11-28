// @vitest-environment jsdom
//
// WO-3268: a sketch spline (alone, or chained with lines and arcs) and an
// elliptical arc can be a sweep path. The operator's route is the toolbar
// Sweep button -> SweepDialog (Sketch path) -> createFeatureCommand /
// EditFeaturePayloadCommand -> regen -> the WO-3228 resolver -> makeSweep's
// right-corner chain sweep (WO-3229) along the exact curve. The CAM route is
// the WO-3231 headless replay of a reopened project.
//
// Independent truth (never the kernel's own numbers):
//   - tube volume V = pi r^2 L for a circle r swept along a planar path whose
//     curvature radius stays above r and which never meets itself; L is the
//     path length by adaptive Gauss-Legendre quadrature of the sketch
//     evaluator's own |splineDerivativeAt| (ellipseDerivativeAt for the
//     elliptical arc) plus exact line lengths.
//   - the exact-circle conic (start (20,0), apex (20,20), end (0,20),
//     rho = sqrt(2) - 1) IS the quarter circle R 20: with r = 2 its tube is
//     pi * 4 * 10 pi = 394.7841760435743 mm3, the WO-3229 quarter-tube oracle.
//   - the spine lies on the sketch evaluator's curve (splinePointAt /
//     ellipsePointAt at 1000 samples) and is a curve, not a run of lines.
//   - the caps sit on the curve's end points with normals along its end
//     tangents (splineDerivativeAt; for the through-point form the curve's
//     own one-sided limit, since its evaluator's end derivative is bent by a
//     1e-6 knot guard), and normal sections at t = 0.25, 0.5, 0.75 have area
//     pi r^2. Both are read from the solid itself in a second kernel instance.
//
// Tolerances are measured, not guessed: src/tests/evidence/WO-3268/measure.mjs
// runs every case below on the shipped kernel and writes tolerances.json. Each
// tolerance is 10x the measured error (rounded up to two digits), capped at
// 1e-5 relative tube volume and 1e-6 x length on the spine. OCCT's pipe surface
// along a non-circular spine is an approximation (no tolerance is exposed); the
// spine itself is exact to rounding, except the through-point form, whose
// evaluator keeps a 1e-6 knot gap at its duplicated end points (7e-8 mm).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OcctKernel, TransitionMode, type ShapeHandle } from 'occt-wasm'
import * as THREE from 'three'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}), loadCachedStep: vi.fn(async () => null), removeCachedStep: vi.fn(async () => {}),
}))
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => null), removeCachedSTL: vi.fn(async () => {}),
}))

import { waitForLoadedModel3d as waitFor } from './loadTolerantWaitFor'
import { SolidsWorkbenchPage, type SolidsWorkbenchHooks } from '../../components/model3d'
import { createFeatureCommand } from '../../components/model3d/dialogs/createFeatureCommand'
import { EditFeaturePayloadCommand } from '../../components/model3d/dialogs/EditFeaturePayloadCommand'
import { NODE_ID_BY_BASE_PLANE } from '../../components/model3d/workbench/basePlanes'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { BodyHandle, OpResult, ProfileRegion, SweepRequest } from '../../geom/geom-service'
import { GeomEngine } from '../../geom/worker/geom-engine'
import { expandSweepPathSelection, resolveSweepPathChain, type SweepPathNodeLookup } from '../../geom/sweep-path'
import { resetDocumentHolder, setDocumentStorage, stashLoadedDocument } from '../../doc/documentHolder'
import { InMemoryDocumentStorage } from '../../doc/persist'
import { finalizeSeedArchive, newSeededModelDag } from '../../doc/seedModelArchive'
import { BASE_PLANE_XY_NODE_ID, BASE_PLANE_XZ_NODE_ID, BASE_PLANE_YZ_NODE_ID } from '../../doc/genesis'
import type { FeatureDag } from '../../doc'
import { useCamStore } from '../../store'
import {
  __setModelBodyHeadlessClientFactoryForTests,
  readModelBodyFaceFacts,
  resolveModelReferencesHeadless,
} from '../../lib/cam/modelBodyHoleRecognition'
import { basePlaneFrame } from '../../components/model3d/workbench/basePlanes'
import { extractSketchProfile } from '../../components/model3d/workbench/sketchProfile'
import { GeometryCache } from '../../viewport3d'
import { progressiveTessellate } from '../../viewport3d/progressiveTessellate'
import { modelBodyDisplayFromCached } from '../../viewport3d/modelBodyDisplay'
import { conicPoints, splineDerivativeAt, splinePointAt, type SplineForm } from '../../lib/sketch/spline'
import { ellipseDerivativeAt, ellipsePointAt } from '../../lib/sketch/ellipse'
import { createFakeSceneRuntime, type FakeSceneRuntime } from './fakeSceneRuntime'
import { stubCanvas2d } from './stubCanvas2d'
import type { Sketch, SketchEntity } from '../../lib/sketch/types'
import type { Vec2 } from '../../types'

// jsdom's localStorage is broken under vitest's node launch flags; the store's
// persist() writes on every set() (same shim as curvedSweepReplay.wo3172).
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

let restoreCanvas2d: (() => void) | null = null
beforeEach(() => {
  mem.clear()
  restoreCanvas2d = stubCanvas2d()
  resetDocumentHolder()
  useCamStore.setState({ consoleEvents: [], consoleReadThroughId: 0 })
})
afterEach(() => {
  cleanup()
  restoreCanvas2d?.()
  restoreCanvas2d = null
  resetDocumentHolder()
})

const PROF = 'sketch3d:PROF'
const XY = NODE_ID_BY_BASE_PLANE.xy
const XZ = NODE_ID_BY_BASE_PLANE.xz
const QUARTER_TUBE_MM3 = 394.7841760435743 // pi * 2^2 * (pi * 20 / 2)
/** 10x measured relative tube-volume error, at most 1e-5 (tolerances.json). */
const VOL_TOL = {
  fit: 1e-5, control: 8.4e-6, bezier: 4.4e-6, conic: 1.1e-6, 'elliptical-arc': 8.9e-7,
  'circle-conic': 4.8e-7, 'circle-arc': 2.9e-15, mixed: 3.0e-6, 'point-moved': 1e-5,
  'replay-mixed': 6.6e-7, 'replay-lone-fit': 1e-5, 'replay-lone-bezier': 1.8e-6, 'replay-lone-elliptical-arc': 3.1e-6,
} as const
/** 10x measured spine distance from the evaluator in mm, at most 1e-6 x length (tolerances.json). */
const SPINE_TOL_MM = { fit: 7.1e-7, control: 8.0e-14, bezier: 1.1e-13, conic: 1.0e-13, 'elliptical-arc': 8.0e-14 } as const
/** 10x measured relative error of a normal section's area vs pi r^2 at t = 0.25, 0.5, 0.75 (tolerances.json). */
const SECTION_TOL = { fit: 4.1e-5, control: 1.0e-4, bezier: 5.4e-5, conic: 6.4e-6 } as const
/** The order's bound on a cap normal vs the curve's end tangent. */
const CAP_ANGLE_RAD = 1e-4
const rel = (a: number, b: number): number => Math.abs(a - b) / Math.abs(b)

// ---- sketch entities ---------------------------------------------------------
const line = (id: string, [sx, sy]: number[], [ex, ey]: number[]): SketchEntity =>
  ({ id, kind: 'line', construction: false, start: { x: sx, y: sy }, end: { x: ex, y: ey } }) as SketchEntity
const arc = (id: string, [cx, cy]: number[], radius: number, startAngle: number, endAngle: number): SketchEntity =>
  ({ id, kind: 'arc', construction: false, center: { x: cx, y: cy }, radius, startAngle, endAngle }) as SketchEntity
const circle = (id: string, radius: number): SketchEntity =>
  ({ id, kind: 'circle', construction: false, center: { x: 0, y: 0 }, radius }) as SketchEntity
function spline(id: string, pts: number[][], form: SplineForm, smooth?: boolean[]): SketchEntity {
  return {
    id, kind: 'spline', construction: false, closed: false, form,
    points: pts.map(([x, y]) => ({ x, y })), ...(smooth ? { smooth } : {}),
  } as SketchEntity
}
const ELL = { center: { x: 0, y: 0 }, majorRadius: 20, minorRadius: 10, rotation: 0.3, startParam: 0, endParam: 2 }
const ellipticalArc = (id: string): SketchEntity => ({ id, kind: 'elliptical-arc', construction: false, ...ELL }) as SketchEntity
function sketchOf(entities: SketchEntity[], id = 'S'): Sketch {
  return { id, layerId: 'plane', entities, constraints: [], dimensions: [], solveStatus: null } as unknown as Sketch
}

// Gentle open curves (curvature radius well above r = 1 everywhere).
const FIT_PTS = [[0, 0], [15, 4.5], [30, 0], [45, -6], [60, 0]]
const BEZIER_PTS = [[0, 0], [10, 0], [20, 10], [30, 10], [40, 10], [50, 0], [60, 0]]
const PARABOLA = conicPoints({ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 40, y: 0 }, 0.5)
const CIRCLE_CONIC = conicPoints({ x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }, Math.SQRT2 - 1)

// ---- the sketch evaluator's own length (independent of the kernel) -------------
const GL_X = [-0.9602898564975363, -0.7966664774136267, -0.525532409916329, -0.1834346424956498, 0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363]
const GL_W = [0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.362683783378362, 0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763]
function gl(f: (x: number) => number, a: number, b: number): number {
  let s = 0
  for (let i = 0; i < GL_X.length; i++) s += GL_W[i] * f((a + b) / 2 + ((b - a) / 2) * GL_X[i])
  return ((b - a) / 2) * s
}
/** Adaptive Gauss-Legendre: halve until the two halves agree with the whole to 1e-12 relative. */
function adaptive(f: (x: number) => number, a: number, b: number, whole = gl(f, a, b), depth = 0): number {
  const m = (a + b) / 2
  const left = gl(f, a, m), right = gl(f, m, b)
  if (depth > 24 || Math.abs(left + right - whole) <= 1e-12 * Math.max(1, Math.abs(whole))) return left + right
  return adaptive(f, a, m, left, depth + 1) + adaptive(f, m, b, right, depth + 1)
}
function splineLength(pts: number[][], form: SplineForm): number {
  const p: Vec2[] = pts.map(([x, y]) => ({ x, y }))
  const speed = (q: number): number => { const d = splineDerivativeAt(p, false, q, form); return Math.hypot(d.x, d.y) }
  let L = 0
  for (let i = 0; i < p.length - 1; i++) L += adaptive(speed, i, i + 1)
  return L
}
function ellipticalArcLength(): number {
  return adaptive((t) => { const d = ellipseDerivativeAt(ELL, t); return Math.hypot(d.x, d.y) }, ELL.startParam, ELL.endParam)
}

// ---- the real workbench ------------------------------------------------------
function hooks(): SolidsWorkbenchHooks {
  const h = window.__solidsWorkbenchHooks
  if (h === undefined) throw new Error('__solidsWorkbenchHooks not installed')
  return h
}

async function boot(): Promise<FakeSceneRuntime> {
  let captured: FakeSceneRuntime | null = null
  render(<SolidsWorkbenchPage createClient={createLocalGeomService} createSceneRuntime={() => { captured = createFakeSceneRuntime(); return captured }} />)
  await waitFor(() => expect(screen.getByTestId('solids-workbench-status').textContent).toMatch(/ready/i), { timeout: 20_000 })
  const runtime = captured as unknown as FakeSceneRuntime
  const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 2000)
  camera.position.set(0, 0, 100); camera.up.set(0, 1, 0); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(true)
  runtime.camera = camera
  const rect = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 } as DOMRect
  const canvas = screen.getByTestId('solids-workbench-canvas')
  canvas.getBoundingClientRect = () => rect
  ;(canvas.parentElement as HTMLElement).getBoundingClientRect = () => rect
  return runtime
}

/** A package sketch node exactly as a finished Model sketch stores it: curves + its plane. */
async function mintSketch(id: string, planeNodeId: string, entities: SketchEntity[]): Promise<void> {
  hooks().history.execute(createFeatureCommand(hooks().dag, {
    id, kind: 'sketch', consumes: [planeNodeId], refs: [],
    payload: { name: id.replace('sketch3d:', ''), planeNodeId, sketch: sketchOf(entities), externalRefs: [], dimensionDiagnostics: [] },
  }))
  await hooks().fullResync([id])
  await waitFor(() => expect(screen.getByTestId(`feature-row-${id}`)).toBeTruthy())
  await waitFor(() => expect((screen.getByTestId('workbench-sweep') as HTMLButtonElement).disabled).toBe(false))
}

async function freshBody(featureId: string, prior?: BodyHandle): Promise<BodyHandle> {
  let current: BodyHandle | undefined
  await waitFor(() => {
    current = hooks().getBodyHandle(featureId)
    expect(current, `${featureId} has a body`).not.toBeUndefined()
    if (prior !== undefined) expect(current).not.toBe(prior)
  }, { timeout: 60_000 })
  return current as BodyHandle
}

async function volumeOf(handle: BodyHandle): Promise<number> {
  return (await hooks().client.measure(handle, 'volume')).value
}

function chooseChain(text: RegExp): void {
  const select = screen.getByTestId('sweep-path-chain-select') as HTMLSelectElement
  const option = Array.from(select.options).find((o) => text.test(o.textContent ?? ''))
  expect(option, `a chain option matching ${text} among ${Array.from(select.options).map((o) => o.textContent).join(' | ')}`).toBeDefined()
  fireEvent.change(select, { target: { value: option!.value } })
}

/** Toolbar Sweep -> profile -> Sketch path -> the chain (-> Apply). */
function openSweepAlong(chain: RegExp): void {
  fireEvent.click(screen.getByTestId('workbench-sweep'))
  fireEvent.change(screen.getByTestId('sweep-profile-select'), { target: { value: PROF } })
  const sketchMode = screen.queryByTestId('sweep-path-mode-sketch')
  expect(sketchMode, 'the Sweep dialog offers Sketch path').not.toBeNull()
  fireEvent.click(sketchMode!)
  chooseChain(chain)
}
function sweepAlong(chain: RegExp): void {
  openSweepAlong(chain)
  fireEvent.click(screen.getByTestId('dialog-shell-apply'))
}

function openEdit(featureId: string): void {
  fireEvent.click(screen.getByTestId(`feature-row-${featureId}`))
  fireEvent.click(screen.getByTestId('workbench-edit-feature'))
}

/** Face ids of a body and the centroid of each, read from its element map snapshots. */
async function facesOf(handle: BodyHandle): Promise<Record<string, number[]>> {
  const snaps = await hooks().client.snapshotsFor(handle)
  return Object.fromEntries(Object.entries(snaps).map(([id, s]) => [id, s.centroid]))
}

/** A pure DAG lookup for one package path sketch on world XY (resolver and engine controls). */
function xyLookup(entities: SketchEntity[]): SweepPathNodeLookup {
  const frame = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
  return (id) => {
    if (id === 'sketch3d:P') return { kind: 'sketch', payload: { sketch: sketchOf(entities), planeNodeId: 'datum:XY' } }
    if (id === 'datum:XY') return { kind: 'datum', payload: { datumType: 'plane', planeKind: 'offset-plane', payloadSchema: 1, name: 'XY', definition: { kind: 'offset', distance: 0, flipNormal: false }, lastGoodFrame: frame } }
    return undefined
  }
}

describe('WO-3268 sweep along a sketch spline path (real workbench, real OCCT kernel)', () => {
  it('sweeps a circle along each spline form with tube volume pi r^2 L', async () => {
    await boot()
    await mintSketch(PROF, XZ, [circle('c1', 1)])
    const cases: Array<{ sketch: string; entity: SketchEntity; option: RegExp; L: number; tol: number }> = [
      { sketch: 'sketch3d:FIT', entity: spline('s1', FIT_PTS, 'fit'), option: /spline s1/, L: splineLength(FIT_PTS, 'fit'), tol: VOL_TOL.fit },
      { sketch: 'sketch3d:CTL', entity: spline('s2', FIT_PTS, 'control'), option: /spline s2/, L: splineLength(FIT_PTS, 'control'), tol: VOL_TOL.control },
      { sketch: 'sketch3d:BEZ', entity: spline('s3', BEZIER_PTS, 'bezier', [false, true, false]), option: /spline s3/, L: splineLength(BEZIER_PTS, 'bezier'), tol: VOL_TOL.bezier },
      { sketch: 'sketch3d:CON', entity: spline('s4', PARABOLA.map((p) => [p.x, p.y]), 'conic'), option: /spline s4/, L: splineLength(PARABOLA.map((p) => [p.x, p.y]), 'conic'), tol: VOL_TOL.conic },
      { sketch: 'sketch3d:ELA', entity: ellipticalArc('e1'), option: /elliptical arc e1/, L: ellipticalArcLength(), tol: VOL_TOL['elliptical-arc'] },
    ]
    // The quadrature itself is converged: a second, finer pass agrees to 1e-9.
    expect(rel(cases[2].L, splineLength(BEZIER_PTS, 'bezier'))).toBeLessThan(1e-9)
    for (const c of cases) await mintSketch(c.sketch, XY, [c.entity])

    for (const [i, c] of cases.entries()) {
      const id = `F${i + 1}`
      sweepAlong(c.option)
      const body = await freshBody(id)
      const v = await volumeOf(body)
      expect(rel(v, Math.PI * c.L), `${c.entity.id}: tube volume ${v} vs pi r^2 L = ${Math.PI * c.L}`).toBeLessThan(c.tol)
      expect(hooks().dag.getNode(id)!.payload.path).toEqual({ kind: 'sketch-chain', sketchId: c.sketch, steps: [{ entityId: c.entity.id, forward: true }] })
      expect(hooks().dag.getNode(id)!.consumes).toEqual([PROF, c.sketch])
      expect(hooks().scheduler.statusOf(id)).toBe('ok')
    }
  }, 300_000)

  it('exact circle conic path matches the quarter arc tube', async () => {
    await boot()
    await mintSketch(PROF, XZ, [circle('c1', 2)])
    await mintSketch('sketch3d:CONIC', XY, [spline('k1', CIRCLE_CONIC.map((p) => [p.x, p.y]), 'conic')])
    await mintSketch('sketch3d:ARC', XY, [arc('a1', [0, 0], 20, 0, Math.PI / 2)])

    openSweepAlong(/spline k1/)
    // The start marker uses the conic's own end tangent: it leaves (20, 0) along +Y.
    expect(screen.getByTestId('sweep-path-start').textContent).toBe('Starts at (20, 0, 0) mm, heading (0, 1, 0)')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    const conicVolume = await volumeOf(await freshBody('F1'))
    sweepAlong(/arc a1/)
    const arcVolume = await volumeOf(await freshBody('F2'))

    expect(rel(conicVolume, QUARTER_TUBE_MM3), `conic tube ${conicVolume}`).toBeLessThan(VOL_TOL['circle-conic'])
    expect(rel(arcVolume, QUARTER_TUBE_MM3), `arc tube ${arcVolume}`).toBeLessThan(VOL_TOL['circle-arc'])
    expect(rel(conicVolume, arcVolume)).toBeLessThan(VOL_TOL['circle-conic'] + VOL_TOL['circle-arc'])
  }, 180_000)

  it('spine is the sketch evaluator curve not a polyline', async () => {
    const engine = new GeomEngine()
    await engine.init()
    try {
      const forms: Array<{ entity: SketchEntity; at: (q: number) => Vec2; qMax: number; spans: number; tolMm: number }> = [
        { entity: spline('s1', FIT_PTS, 'fit'), at: (q) => splinePointAt(FIT_PTS.map(([x, y]) => ({ x, y })), false, q, 'fit'), qMax: 4, spans: 4, tolMm: SPINE_TOL_MM.fit },
        { entity: spline('s2', FIT_PTS, 'control'), at: (q) => splinePointAt(FIT_PTS.map(([x, y]) => ({ x, y })), false, q, 'control'), qMax: 4, spans: 2, tolMm: SPINE_TOL_MM.control },
        { entity: spline('s3', BEZIER_PTS, 'bezier'), at: (q) => splinePointAt(BEZIER_PTS.map(([x, y]) => ({ x, y })), false, q, 'bezier'), qMax: 6, spans: 2, tolMm: SPINE_TOL_MM.bezier },
        { entity: spline('s4', PARABOLA.map((p) => [p.x, p.y]), 'conic'), at: (q) => splinePointAt(PARABOLA, false, q, 'conic'), qMax: 3, spans: 1, tolMm: SPINE_TOL_MM.conic },
        { entity: ellipticalArc('e1'), at: (q) => ellipsePointAt(ELL, q), qMax: ELL.endParam, spans: 2, tolMm: SPINE_TOL_MM['elliptical-arc'] },
      ]
      for (const f of forms) {
        const resolved = resolveSweepPathChain({ kind: 'sketch-chain', sketchId: 'sketch3d:P', steps: [{ entityId: f.entity.id, forward: true }] }, xyLookup([f.entity]))
        expect(resolved.ok, `${f.entity.id} resolves: ${resolved.ok ? '' : resolved.diagnostic.message}`).toBe(true)
        if (!resolved.ok) continue
        const samples = Array.from({ length: 1000 }, (_, i) => f.at((f.qMax * i) / 999))
        const spine = engine.inspectSweepSpine(resolved.path, samples.map((p) => ({ x: p.x, y: p.y, z: 0 })))
        expect(spine.curveTypes, `${f.entity.id}: one exact curve per span`).toEqual(Array.from({ length: f.spans }, () => 'bspline'))
        expect(Math.max(...spine.distances), `${f.entity.id}: evaluator points off the spine`).toBeLessThan(f.tolMm)
      }
    } finally {
      await engine.disposeKernel()
    }
  }, 120_000)

  it('caps follow the curve end tangents and normal sections are the profile', async () => {
    const engine = new GeomEngine()
    await engine.init()
    const k = await OcctKernel.init()
    try {
      const extracted = await extractSketchProfile(sketchOf([circle('c1', 1)]), basePlaneFrame(BASE_PLANE_XZ_NODE_ID)!, 'PROF')
      if (!extracted.ok) throw new Error(extracted.refusal.message)
      const pts = (a: number[][]) => a.map(([x, y]) => ({ x, y }))
      // The through-point form's evaluator is guarded by a 1e-6 knot gap at its
      // duplicated end points, which bends its derivative there (speed ~3e-4,
      // 1.6e-3 rad); its end tangent is read from the unguarded curve instead.
      const fitEnd = (q: number, dir: 1 | -1): Vec2 => {
        const a = fitZeroGapPointAt(FIT_PTS, q), b = fitZeroGapPointAt(FIT_PTS, q - dir * 1e-5)
        return { x: dir * (a.x - b.x), y: dir * (a.y - b.y) }
      }
      const forms: Array<{ key: keyof typeof SECTION_TOL; pts: number[][]; form: SplineForm; qMax: number; tan: (q: number) => Vec2 }> = [
        { key: 'fit', pts: FIT_PTS, form: 'fit', qMax: 4, tan: (q) => (q === 0 ? fitEnd(0, -1) : q === 4 ? fitEnd(4, 1) : splineDerivativeAt(pts(FIT_PTS), false, q, 'fit')) },
        { key: 'control', pts: FIT_PTS, form: 'control', qMax: 4, tan: (q) => splineDerivativeAt(pts(FIT_PTS), false, q, 'control') },
        { key: 'bezier', pts: BEZIER_PTS, form: 'bezier', qMax: 6, tan: (q) => splineDerivativeAt(pts(BEZIER_PTS), false, q, 'bezier') },
        { key: 'conic', pts: PARABOLA.map((p) => [p.x, p.y]), form: 'conic', qMax: 3, tan: (q) => splineDerivativeAt(PARABOLA, false, q, 'conic') },
      ]
      for (const f of forms) {
        const entity = spline('s1', f.pts, f.form)
        const resolved = resolveSweepPathChain({ kind: 'sketch-chain', sketchId: 'sketch3d:P', steps: [{ entityId: 's1', forward: true }] }, xyLookup([entity]))
        expect(resolved.ok, `${f.key} resolves: ${resolved.ok ? '' : resolved.diagnostic.message}`).toBe(true)
        if (!resolved.ok) continue
        const op = await engine.makeSweep({ featureId: 'F1', profile: extracted.regions[0], path: resolved.path, orientation: 'frenet', op: 'newBody', transition: 'rightCorner' })
        expect(op.ok, JSON.stringify(op.diagnostics)).toBe(true)
        // Read the built body back in a second kernel instance (STEP), so every
        // number below is the solid's own geometry.
        const solid = k.importStep(await engine.exportStep([op.body!]))
        const live: ShapeHandle[] = [solid]
        try {
          const ends = [{ name: 'start', q: 0, out: -1 }, { name: 'end', q: f.qMax, out: 1 }]
          const caps = k.getSubShapes(solid, 'face').filter((face) => String(k.surfaceType(face)) === 'plane')
          live.push(...caps)
          expect(caps.length, `${f.key}: two planar caps`).toBe(2)
          for (const end of ends) {
            const at = splinePointAt(pts(f.pts), false, end.q, f.form)
            const cap = caps.find((face) => { const c = k.getSurfaceCenterOfMass(face); return Math.hypot(c.x - at.x, c.y - at.y, c.z) < 1e-6 })
            expect(cap, `${f.key}: a cap centred on the ${end.name} point`).toBeDefined()
            const uv = k.uvBounds(cap!)
            const n = k.surfaceNormal(cap!, (uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2)
            const t = f.tan(end.q)
            const cos = Math.abs(n.x * t.x + n.y * t.y) / (Math.hypot(n.x, n.y, n.z) * Math.hypot(t.x, t.y))
            const angle = Math.acos(Math.min(1, cos))
            if (process.env.WO3268_MEASURE) console.log('WO3268_MEASURE', JSON.stringify({ case: `cap:${f.key}:${end.name}`, angle }))
            expect(angle, `${f.key}: ${end.name} cap normal vs the end tangent`).toBeLessThan(CAP_ANGLE_RAD)
            // ...and it faces out along travel: just past the cap is outside, just before it inside.
            const tl = Math.hypot(t.x, t.y), c = k.getSurfaceCenterOfMass(cap!)
            const step = (s: number) => ({ x: c.x + s * end.out * t.x / tl, y: c.y + s * end.out * t.y / tl, z: c.z })
            expect(k.containsPoint(solid, step(0.01)), `${f.key}: outside past the ${end.name} cap`).toBe(false)
            expect(k.containsPoint(solid, step(-0.01)), `${f.key}: inside before the ${end.name} cap`).toBe(true)
          }
          for (const tt of [0.25, 0.5, 0.75]) {
            const q = tt * f.qMax
            const area = normalSectionArea(k, solid, splinePointAt(pts(f.pts), false, q, f.form), f.tan(q), live)
            const relErr = Math.abs(area - Math.PI) / Math.PI
            if (process.env.WO3268_MEASURE) console.log('WO3268_MEASURE', JSON.stringify({ case: `section:${f.key}:${tt}`, rel: relErr }))
            expect(relErr, `${f.key}: section at t = ${tt} has area ${area} vs pi r^2`).toBeLessThan(SECTION_TOL[f.key])
          }
        } finally {
          for (const h of live) { try { k.release(h) } catch { /* already released */ } }
        }
      }
    } finally {
      await engine.disposeKernel()
    }
  }, 180_000)

  it('mixed line spline line chain resolves expands from one click and sweeps', async () => {
    // line (0,0)->(10,0), a bezier leaving along +X and arriving along +Y, line up to (20,25).
    const BEZ = [[10, 0], [15, 0], [20, 5], [20, 10]]
    const entities = [line('l1', [0, 0], [10, 0]), spline('s1', BEZ, 'bezier'), line('l2', [20, 10], [20, 25])]
    // One click on the far line: the whole chain, oriented so l2 travels as stored.
    const expanded = expandSweepPathSelection('sketch3d:P', 'l2', xyLookup(entities))
    expect(expanded.ok, expanded.ok ? '' : expanded.diagnostic.message).toBe(true)
    if (expanded.ok) {
      expect(expanded.selector.steps).toEqual([{ entityId: 'l1', forward: true }, { entityId: 's1', forward: true }, { entityId: 'l2', forward: true }])
      expect(expanded.path.segments.map((s) => s.kind)).toEqual(['line', 'spline', 'line'])
    }
    // A click on the spline expands to the same chain.
    const fromSpline = expandSweepPathSelection('sketch3d:P', 's1', xyLookup(entities))
    expect(fromSpline.ok && fromSpline.selector.steps.map((s) => s.entityId)).toEqual(['l1', 's1', 'l2'])

    await boot()
    await mintSketch(PROF, XZ, [circle('c1', 1)])
    await mintSketch('sketch3d:MIX', XY, entities)
    openSweepAlong(/line l1.*spline s1.*line l2/)
    expect(screen.getByTestId('sweep-path-start').textContent).toBe('Starts at (0, 0, 0) mm, heading (1, 0, 0)')
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    const body = await freshBody('F1')
    const L = 10 + splineLength(BEZ, 'bezier') + 15
    const v = await volumeOf(body)
    expect(rel(v, Math.PI * L), `mixed chain tube ${v} vs ${Math.PI * L}`).toBeLessThan(VOL_TOL.mixed)
    expect(hooks().dag.getNode('F1')!.payload.path).toEqual({
      kind: 'sketch-chain', sketchId: 'sketch3d:MIX',
      steps: [{ entityId: 'l1', forward: true }, { entityId: 's1', forward: true }, { entityId: 'l2', forward: true }],
    })
    expect(Object.keys(await facesOf(body)).sort()).toEqual([
      'F1:SWP:c1xl1:side', 'F1:SWP:c1xl2:side', 'F1:SWP:c1xs1:side', 'F1:SWP:PROF:capEnd', 'F1:SWP:PROF:capStart',
    ].sort())
  }, 180_000)

  it('spline point edit keeps side and cap ids and reversal swaps caps by travel', async () => {
    const PTS = [[0, 0], [15, 5], [30, 0], [45, 5]]
    await boot()
    await mintSketch(PROF, XZ, [circle('c1', 1)])
    await mintSketch('sketch3d:SP', XY, [spline('s1', PTS, 'fit')])
    sweepAlong(/spline s1/)
    const first = await freshBody('F1')
    const before = await facesOf(first)
    const sideIds = ['F1:SWP:c1xs1:side#s0', 'F1:SWP:c1xs1:side#s1', 'F1:SWP:c1xs1:side#s2']
    expect(Object.keys(before).sort()).toEqual([...sideIds, 'F1:SWP:PROF:capEnd', 'F1:SWP:PROF:capStart'].sort())
    const capStart = 'F1:SWP:PROF:capStart', capEnd = 'F1:SWP:PROF:capEnd'
    expect(Math.hypot(before[capStart][0], before[capStart][1], before[capStart][2])).toBeLessThan(1e-6)
    expect(Math.hypot(before[capEnd][0] - 45, before[capEnd][1] - 5, before[capEnd][2])).toBeLessThan(1e-6)

    // Move one through-point (same span count): every id stays, the body follows.
    const payload = hooks().dag.getNode('sketch3d:SP')!.payload
    const moved = [[0, 0], [15, 8], [30, 0], [45, 5]]
    hooks().history.execute(new EditFeaturePayloadCommand('sketch3d:SP', { ...payload, sketch: sketchOf([spline('s1', moved, 'fit')]) }))
    await hooks().fullResync(['sketch3d:SP'])
    const edited = await freshBody('F1', first)
    expect(Object.keys(await facesOf(edited)).sort()).toEqual(Object.keys(before).sort())
    expect(rel(await volumeOf(edited), Math.PI * splineLength(moved, 'fit'))).toBeLessThan(VOL_TOL['point-moved'])

    // Reverse in the dialog: same side ids; the caps go by travel.
    openEdit('F1')
    fireEvent.click(screen.getByTestId('sweep-path-reverse'))
    expect(screen.getByTestId('sweep-path-start').textContent).toMatch(/^Starts at \(45, 5, 0\) mm/)
    fireEvent.click(screen.getByTestId('dialog-shell-apply'))
    const reversed = await freshBody('F1', edited)
    const after = await facesOf(reversed)
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
    expect(Math.hypot(after[capStart][0] - 45, after[capStart][1] - 5, after[capStart][2])).toBeLessThan(1e-6)
    expect(Math.hypot(after[capEnd][0], after[capEnd][1], after[capEnd][2])).toBeLessThan(1e-6)

    // Delete the spline: named as missing, never rebound to another curve.
    const p2 = hooks().dag.getNode('sketch3d:SP')!.payload
    hooks().history.execute(new EditFeaturePayloadCommand('sketch3d:SP', { ...p2, sketch: sketchOf([line('l9', [0, 0], [45, 5])]) }))
    await hooks().fullResync(['sketch3d:SP'])
    await waitFor(() => expect(hooks().getBodyHandle('F1')).toBeUndefined(), { timeout: 30_000 })
    expect(hooks().scheduler.statusOf('F1')).toBe('failed')
    expect(JSON.stringify(hooks().scheduler.diagnosticsOf('F1'))).toMatch(/missing-entity.*s1/)
  }, 240_000)

  it('profile past the smallest curvature radius and self overlap are refused with nothing changed', async () => {
    await boot()
    await mintSketch(PROF, XZ, [circle('c1', 3)])
    // A parabola y = x (1 - x / 4): curvature radius 2 at its top (2, 1), under the profile's 3.
    await mintSketch('sketch3d:TIGHT', XY, [spline('k1', conicPoints({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 4, y: 0 }, 0.5).map((p) => [p.x, p.y]), 'conic')])
    // A through-point spline that loops back across its own first span.
    await mintSketch('sketch3d:LOOP', XY, [spline('s9', [[0, 0], [40, 0], [55, 15], [40, 30], [25, 15], [25, -20]], 'fit')])
    await mintSketch('sketch3d:OK', XY, [arc('a1', [0, 0], 20, 0, Math.PI / 2)])
    sweepAlong(/arc a1/)
    const kept = await freshBody('F1')
    const keptVolume = await volumeOf(kept)
    const keptFaces = await facesOf(kept)

    sweepAlong(/spline k1/)
    await waitFor(() => expect(hooks().scheduler.statusOf('F2')).toBe('failed'), { timeout: 30_000 })
    expect(hooks().getBodyHandle('F2')).toBeUndefined()
    expect(JSON.stringify(hooks().scheduler.diagnosticsOf('F2'))).toMatch(/the profile reaches past the smallest curvature radius of spline k1 \(radius 2 mm at \(2, 1\)\)/)

    sweepAlong(/spline s9/)
    await waitFor(() => expect(hooks().scheduler.statusOf('F3')).toBe('failed'), { timeout: 60_000 })
    expect(hooks().getBodyHandle('F3')).toBeUndefined()
    expect(JSON.stringify(hooks().scheduler.diagnosticsOf('F3'))).toMatch(/the profile swept along spline s9 of path sketch3d:LOOP runs into itself/)

    // Nothing else changed: the earlier body is the same body.
    expect(hooks().getBodyHandle('F1')).toBe(kept)
    expect(await volumeOf(kept)).toBe(keptVolume)
    expect(await facesOf(kept)).toEqual(keptFaces)

    // Control: a through-point spline's clamped end has unbounded curvature, but a
    // profile far inside its curvature everywhere else folds there by far less than
    // the sketch resolves, so it sweeps; refusing it would refuse every fit spline.
    await mintSketch('sketch3d:END', XY, [spline('e1', [[0, 60], [3, 60.2], [30, 60]], 'fit')])
    sweepAlong(/spline e1/)
    await freshBody('F4')
    expect(hooks().scheduler.statusOf('F4')).toBe('ok')
  }, 240_000)

  it.skipIf(process.env.LIENCAM_SLOW_TESTS !== '1')('a sharp corner at a spline is kept only when it is the true mitre', async () => {
    // The corner-control.mjs cases (round 3), now through the product route:
    // every case either builds a solid that IS the independent tangent-bisector
    // mitre, or is refused in one line naming the corner (or, where the profile
    // cannot clear the corner at all, the segment). Never a wrong solid.
    const engine = new GeomEngine()
    await engine.init()
    const k = await OcctKernel.init()
    try {
      const extracted = await extractSketchProfile(sketchOf([circle('c1', 1)]), basePlaneFrame(BASE_PLANE_XZ_NODE_ID)!, 'PROF')
      if (!extracted.ok) throw new Error(extracted.refusal.message)
      type P = [number, number]
      const add2 = (a: P, b: P, s = 1): P => [a[0] + s * b[0], a[1] + s * b[1]]
      const O: P = [0, 0]
      const cases: Array<{ key: string; entities: SketchEntity[]; steps: string[] }> = []
      for (const deg of [20, 45, 90]) {
        const d: P = [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)]
        for (const s of [1, -1]) {
          const n: P = [-d[1] * s, d[0] * s]
          const curveOut = [O, add2(O, d, 5), add2(add2(O, d, 10), n, 4), add2(add2(O, d, 15), n, 8)]
          const curveIn = [[-15, 8 * s], [-10, 4 * s], [-5, 0], O]
          cases.push({ key: `line-curve:${deg}:${s}`, entities: [line('l1', [-10, 0], O), spline('s1', curveOut, 'bezier')], steps: ['l1', 's1'] })
          cases.push({ key: `curve-line:${deg}:${s}`, entities: [spline('s1', curveIn, 'bezier'), line('l1', O, add2(O, d, 10))], steps: ['s1', 'l1'] })
          cases.push({ key: `curve-curve:${deg}:${s}`, entities: [spline('s1', curveIn, 'bezier'), spline('s2', curveOut, 'bezier')], steps: ['s1', 's2'] })
        }
        cases.push({ key: `line-curve-flatstart:${deg}`, entities: [line('l1', [-10, 0], O), spline('s1', [O, add2(O, d, 5), add2(O, d, 10), add2(add2(O, d, 20), [-d[1], d[0]], 10)], 'bezier')], steps: ['l1', 's1'] })
        // One bezier entity whose middle anchor is a corner (not smooth).
        cases.push({ key: `bezier-anchor:${deg}`, entities: [spline('s1', [[-15, 8], [-10, 4], [-5, 0], O, add2(O, d, 5), add2(add2(O, d, 10), [-d[1], d[0]], 4), add2(add2(O, d, 15), [-d[1], d[0]], 8)], 'bezier', [false, false, false])], steps: ['s1'] })
      }
      for (const deg of [10, 30, 60, 120]) {
        const d: P = [Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180)]
        for (const s of [1, -1]) {
          const n: P = [-d[1] * s, d[0] * s]
          cases.push({ key: `line-tightcurve:${deg}:${s}`, entities: [line('l1', [-10, 0], O), spline('s1', [O, add2(O, d, 3), add2(add2(O, d, 5), n, 2), add2(add2(O, d, 6), n, 5)], 'bezier')], steps: ['l1', 's1'] })
        }
      }
      // In the suite: a representative set (true mitres at a line, a curve, two
      // curves and inside one bezier; kernel-invalid corners; the two measured
      // wrong solids). WO3268_CORNERS=all runs every case (corner-cases.mjs).
      const IN_SUITE = ['line-curve:20:1', 'curve-line:45:1', 'curve-curve:90:1', 'bezier-anchor:90', 'line-curve:45:-1', 'bezier-anchor:20', 'line-tightcurve:120:1', 'line-tightcurve:120:-1']
      const run = process.env.WO3268_CORNERS === 'all' ? cases : cases.filter((c) => IN_SUITE.includes(c.key))
      expect(run.map((c) => c.key).sort()).toEqual(process.env.WO3268_CORNERS === 'all' ? cases.map((c) => c.key).sort() : [...IN_SUITE].sort())
      const verdicts: Record<string, string> = {}
      for (const c of run) {
        const resolved = resolveSweepPathChain({ kind: 'sketch-chain', sketchId: 'sketch3d:P', steps: c.steps.map((entityId) => ({ entityId, forward: true })) }, xyLookup(c.entities))
        expect(resolved.ok, `${c.key} resolves: ${resolved.ok ? '' : resolved.diagnostic.message}`).toBe(true)
        if (!resolved.ok) continue
        const op = await engine.makeSweep({ featureId: 'F1', profile: extracted.regions[0], path: resolved.path, orientation: 'frenet', op: 'newBody', transition: 'rightCorner' })
        if (!op.ok) {
          const text = JSON.stringify(op.diagnostics)
          expect(op.body, `${c.key}: a refusal keeps nothing`).toBeUndefined()
          expect(op.diagnostics.length, `${c.key}: one refusal`).toBe(1)
          expect(String(op.diagnostics[0].params?.reason), `${c.key}: refused in one line naming the corner: ${text}`).toMatch(/^(l1 meets spline s1|spline s1 meets l1|spline s1 meets spline s2) at a corner at \(0, 0\), and the kernel's right-corner joint there is not a true mitre \([^\n]+\), so it cannot be swept with that sharp corner \((join the curve tangentially)\) \(path sketch3d:P\)$|^spline s1 turns a corner at \(0, 0\), and the kernel's right-corner joint there is not a true mitre \([^\n]+\), so it cannot be swept with that sharp corner \(make that joint smooth\) \(path sketch3d:P\)$|^path segment s[12] is too short for the profile at its corners, so the mitred solid would turn inside out \(path sketch3d:P\)$/)
          verdicts[c.key] = `refused: ${String(op.diagnostics[0].params?.reason)}`
          continue
        }
        const solid = k.importStep(await engine.exportStep([op.body!]))
        const mitre = independentMitre(k, resolved.path.segments as unknown as MitreSeg[])
        try {
          const v = k.getVolume(solid), mv = mitre.volume
          expect(rel(v, mv), `${c.key}: built ${v} mm3 vs the mitre's ${mv} mm3`).toBeLessThan(1e-4)
          let disagree = 0
          for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) for (let m = 0; m < 6; m++) {
            const p = { x: -3 + (6 * (i + 0.5)) / 16, y: -3 + (6 * (j + 0.5)) / 16, z: -1 + (2 * (m + 0.5)) / 6 }
            if (k.containsPoint(solid, p) !== mitre.contains(p)) disagree++
          }
          expect(disagree, `${c.key}: samples around the corner where the built solid is not the mitre`).toBe(0)
          verdicts[c.key] = 'true-mitre'
        } finally {
          mitre.release()
          k.release(solid)
        }
      }
      if (process.env.WO3268_MEASURE) console.log('WO3268_MEASURE', JSON.stringify({ case: 'corners', verdicts }))
      // The audited case: corner-control's line-curve:20:1 is a true mitre, so it builds.
      expect(verdicts['line-curve:20:1']).toBe('true-mitre')
      // The two measured wrong solids (+16 % and 3e-4 off) are refused.
      expect(verdicts['line-tightcurve:120:1']).toMatch(/^refused: /)
      expect(verdicts['line-tightcurve:120:-1']).toMatch(/^refused: /)
    } finally {
      await engine.disposeKernel()
    }
  }, 600_000)

  it('text point and block paths stay refused once', () => {
    const entities = [
      line('L', [0, 0], [5, 0]),
      spline('sp', [[5, 0], [9, 3], [12, 0]], 'fit'),
      { id: 'tx', kind: 'text', construction: false, at: { x: 12, y: 0 }, text: 'A', height: 5 } as unknown as SketchEntity,
      { id: 'pt', kind: 'point', construction: false, at: { x: 12, y: 0 } } as unknown as SketchEntity,
    ]
    const lookup = xyLookup(entities)
    const steps = (...ids: string[]) => ({ kind: 'sketch-chain', sketchId: 'sketch3d:P', steps: ids.map((entityId) => ({ entityId, forward: true })) })
    for (const [id, words] of [['tx', 'a text path'], ['pt', 'a point as a path']] as const) {
      // The spline next to it is a path now: only the text / point is named.
      const r = resolveSweepPathChain(steps('L', 'sp', id), lookup)
      expect(r.ok).toBe(false)
      if (r.ok) continue
      expect(r.diagnostic.code).toBe('unsupported-entity')
      expect(r.diagnostic.entityIds).toEqual([id])
      expect(r.diagnostic.message).toBe(`Sweep cannot follow ${words} yet; only lines, arcs, elliptical arcs and splines can be a sweep path.`)
    }
    // A native sketch3d document keeps a block as one object: refused by name, once.
    const block = { id: 'bk', kind: 'block', construction: false, origin: { x: 0, y: 0 }, rotation: 0, scale: 1, members: [] } as unknown as SketchEntity
    const native: SweepPathNodeLookup = (id) => id === 'sketch3d:N'
      ? { kind: 'sketch', payload: { document: { id: 'N', entities: [spline('sp', [[0, 0], [9, 3], [12, 0]], 'fit'), block], constraints: [] }, solveResult: { status: 'success' }, planeNodeId: 'datum:XY' } }
      : xyLookup([])(id)
    const b = resolveSweepPathChain({ kind: 'sketch-chain', sketchId: 'sketch3d:N', steps: [{ entityId: 'sp', forward: true }, { entityId: 'bk', forward: true }] }, native)
    expect(b.ok).toBe(false)
    if (!b.ok) {
      expect([b.diagnostic.code, b.diagnostic.entityIds]).toEqual(['unsupported-entity', ['bk']])
      expect(b.diagnostic.message).toBe('Sweep cannot follow a block as a path yet; only lines, arcs, elliptical arcs and splines can be a sweep path.')
    }
  })
})

/** Area of the solid's section by the plane through `p` normal to `t` (a path
 *  in the XY plane): the volume of the solid inside a 2e-3 mm slab around that
 *  plane, over the slab's thickness. The slab is a 6 x 6 mm square, so only the
 *  local tube is cut. */
function normalSectionArea(k: OcctKernel, solid: ShapeHandle, p: Vec2, t: Vec2, live: ShapeHandle[]): number {
  const tl = Math.hypot(t.x, t.y), d = { x: t.x / tl, y: t.y / tl }, h = 1e-3
  const u = { x: d.y, y: -d.x }
  const corner = (a: number, b: number) => ({ x: p.x - h * d.x + a * u.x, y: p.y - h * d.y + a * u.y, z: b })
  const quad = [corner(-3, -3), corner(3, -3), corner(3, 3), corner(-3, 3)]
  const edges = quad.map((q, i) => k.makeLineEdge(q, quad[(i + 1) % 4]))
  const face = k.makeFace(k.makeWire(edges))
  const slab = k.extrude(face, 2 * h * d.x, 2 * h * d.y, 0)
  const cut = k.common(solid, slab)
  live.push(...edges, face, slab, cut)
  return k.getVolume(cut) / (2 * h)
}

/** The through-point curve with its coincident-point knot gaps at exactly zero:
 *  the centripetal Catmull-Rom of spline.ts written out independently. */
function fitZeroGapPointAt(pts: number[][], q: number): Vec2 {
  const P = pts.map(([x, y]) => ({ x, y }))
  const n = P.length
  const i = Math.min(n - 2, Math.max(0, Math.floor(q)))
  const u = q - i
  const at = (k: number) => P[Math.max(0, Math.min(n - 1, k))]
  const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
  const gap = (a: Vec2, b: Vec2) => Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y))
  const t0 = 0, t1 = t0 + gap(p0, p1), t2 = t1 + gap(p1, p2), t3 = t2 + gap(p2, p3)
  const t = t1 + (t2 - t1) * u
  const mix = (a: Vec2, b: Vec2, ta: number, tb: number): Vec2 => (tb === ta ? a : { x: a.x + (b.x - a.x) * (t - ta) / (tb - ta), y: a.y + (b.y - a.y) * (t - ta) / (tb - ta) })
  const A1 = mix(p0, p1, t0, t1), A2 = mix(p1, p2, t1, t2), A3 = mix(p2, p3, t2, t3)
  return mix(mix(A1, A2, t0, t2), mix(A2, A3, t1, t3), t1, t2)
}

type MitreSeg =
  | { kind: 'line'; a: [number, number]; b: [number, number] }
  | { kind: 'spline'; spans: Array<{ poles: Array<[number, number]>; weights?: number[] }> }

/** The independent tangent-bisector mitre of a two-piece planar chain on XY
 *  (lines and non-rational Bezier spans, the corner at the origin) for a circle
 *  r = 1: each side swept rigidly along its own centreline (occt-wasm directly,
 *  no corner transition), continued straight past the corner and kept on its
 *  own side of the bisector plane. Written apart from the product code. */
function independentMitre(k: OcctKernel, segs: MitreSeg[]): { volume: number; contains: (p: { x: number; y: number; z: number }) => boolean; release: () => void } {
  type P = [number, number]
  const live: ShapeHandle[] = []
  const pieces: Array<{ edges: Array<{ kind: 'line'; a: P; b: P } | { kind: 'bez'; p: P[] }> }> = []
  for (const s of segs) {
    if (s.kind === 'line') pieces.push({ edges: [{ kind: 'line', a: s.a, b: s.b }] })
    else for (const sp of s.spans) pieces.push({ edges: [{ kind: 'bez', p: sp.poles }] })
  }
  const unit = (v: P): P => { const l = Math.hypot(v[0], v[1]); return [v[0] / l, v[1] / l] }
  const first = (e: (typeof pieces)[number]['edges'][number]): P => (e.kind === 'line' ? e.a : e.p[0])
  const last = (e: (typeof pieces)[number]['edges'][number]): P => (e.kind === 'line' ? e.b : e.p[e.p.length - 1])
  const tIn = (e: (typeof pieces)[number]['edges'][number]): P => unit(e.kind === 'line' ? [e.b[0] - e.a[0], e.b[1] - e.a[1]] : [e.p[1][0] - e.p[0][0], e.p[1][1] - e.p[0][1]])
  const tOut = (e: (typeof pieces)[number]['edges'][number]): P => { if (e.kind === 'line') return tIn(e); const n = e.p.length - 1; return unit([e.p[n][0] - e.p[n - 1][0], e.p[n][1] - e.p[n - 1][1]]) }
  // The corner: the one joint (all other span joints of these cases are smooth).
  let corner = -1
  for (let i = 0; i + 1 < pieces.length; i++) {
    const a = tOut(pieces[i].edges[0]), b = tIn(pieces[i + 1].edges[0])
    if (Math.abs(a[0] * b[1] - a[1] * b[0]) > 1e-9 || a[0] * b[0] + a[1] * b[1] < 0) corner = i
  }
  if (corner < 0) throw new Error('no corner')
  const ta = tOut(pieces[corner].edges[0]), tb = tIn(pieces[corner + 1].edges[0])
  const C = last(pieces[corner].edges[0])
  const bis = unit([ta[0] + tb[0], ta[1] + tb[1]])
  const before = pieces.slice(0, corner + 1).flatMap((p) => p.edges)
  const after = pieces.slice(corner + 1).flatMap((p) => p.edges)
  const v3 = (p: P) => ({ x: p[0], y: p[1], z: 0 })
  const edge = (e: (typeof pieces)[number]['edges'][number]): ShapeHandle => {
    const h = e.kind === 'line' ? k.makeLineEdge(v3(e.a), v3(e.b)) : k.makeBezierEdge(e.p.map(v3))
    live.push(h)
    return h
  }
  const tube = (edges: Array<(typeof pieces)[number]['edges'][number]>): ShapeHandle => {
    const s = first(edges[0]), d = tIn(edges[0])
    const prof = k.makeWire([k.makeCircleEdge(v3(s), { x: d[0], y: d[1], z: 0 }, 1)])
    const spine = k.makeWire(edges.map(edge))
    const t = k.sweep(prof, spine, TransitionMode.Transformed)
    live.push(prof, spine, t)
    return t
  }
  const ext = 4
  const tA = tube([...before, { kind: 'line', a: C, b: [C[0] + ext * ta[0], C[1] + ext * ta[1]] }])
  const tB = tube([{ kind: 'line', a: [C[0] - ext * tb[0], C[1] - ext * tb[1]], b: C }, ...after])
  const hs = k.halfSpace(v3(C), { x: bis[0], y: bis[1], z: 0 })
  live.push(hs)
  const aInside = k.containsPoint(hs, v3([C[0] - ta[0], C[1] - ta[1]]))
  const a = aInside ? k.common(tA, hs) : k.cut(tA, hs)
  const b = aInside ? k.cut(tB, hs) : k.common(tB, hs)
  live.push(a, b)
  const side = (p: { x: number; y: number }) => (p.x - C[0]) * bis[0] + (p.y - C[1]) * bis[1]
  return {
    volume: k.getVolume(a) + k.getVolume(b),
    // A sample on the bisector plane itself is in the mitre when either side has it.
    contains: (p) => (side(p) <= 0 && k.containsPoint(tA, p)) || (side(p) >= 0 && k.containsPoint(tB, p)),
    release: () => { for (const h of live) { try { k.release(h) } catch { /* already released */ } } },
  }
}

// ---- reopen straight into CAM (WO-3231 route) -------------------------------------

interface HeadlessSweep { req: SweepRequest; ok: boolean; volume?: number }
const headlessSweeps: HeadlessSweep[] = []
function capturingHeadlessClient(): GeomClient {
  const client = createLocalGeomService()
  const makeSweep = client.makeSweep.bind(client)
  client.makeSweep = async (req: SweepRequest): Promise<OpResult> => {
    const r = await makeSweep(req)
    const rec: HeadlessSweep = { req, ok: r.ok }
    if (r.ok && r.body !== undefined) rec.volume = (await client.measure(r.body, 'volume')).value
    headlessSweeps.push(rec)
    return r
  }
  return client
}

describe('WO-3268 a spline-path sweep reopened straight into CAM', () => {
  let liveClient: GeomClient | null = null
  let savedProjectText = ''
  beforeEach(async () => {
    headlessSweeps.length = 0
    setDocumentStorage(new InMemoryDocumentStorage())
    useCamStore.getState().newProject()
    __setModelBodyHeadlessClientFactoryForTests(capturingHeadlessClient)
    savedProjectText = ''
    vi.stubGlobal('liencamHost', {
      saveFile: async (_filename: string, data: string | Uint8Array) => {
        savedProjectText = typeof data === 'string' ? data : new TextDecoder().decode(data)
        return 'C:\\Temp\\WO-3268.camproject'
      },
    })
    liveClient = createLocalGeomService()
    await liveClient.init()
  })
  afterEach(async () => {
    delete (window as unknown as Record<string, unknown>).__solidsWorkbenchHooks
    vi.unstubAllGlobals()
    __setModelBodyHeadlessClientFactoryForTests(null)
    if (liveClient !== null) await liveClient.terminate().catch(() => undefined)
    liveClient = null
  })

  /** Build the sweep live, save, close, open the file straight into CAM, and check the
   *  background replay rebuilt the same body with the same face ids. */
  async function reopenInCam(pathEntities: SketchEntity[], analyticLength: number, volTol: number, sideIds: string[]): Promise<void> {
    headlessSweeps.length = 0
    resetDocumentHolder()
    setDocumentStorage(new InMemoryDocumentStorage())
    useCamStore.setState(useCamStore.getInitialState(), true)
    useCamStore.getState().newProject()
    const profSketch = sketchOf([circle('S1c', 2)], 'S1')
    const extracted = await extractSketchProfile(profSketch, basePlaneFrame(BASE_PLANE_YZ_NODE_ID)!, 'S1')
    if (!extracted.ok) throw new Error(extracted.refusal.message)
    const profile: ProfileRegion = extracted.regions[0]
    const dag: FeatureDag = newSeededModelDag()
    dag.insertNode({ id: 'sketch3d:S1', kind: 'sketch', consumes: [BASE_PLANE_YZ_NODE_ID], refs: [], payload: { sketch: profSketch, planeNodeId: BASE_PLANE_YZ_NODE_ID } })
    dag.insertNode({ id: 'sketch3d:P1', kind: 'sketch', consumes: [BASE_PLANE_XY_NODE_ID], refs: [], payload: { sketch: sketchOf(pathEntities, 'P1'), planeNodeId: BASE_PLANE_XY_NODE_ID } })
    const selector = { kind: 'sketch-chain', sketchId: 'sketch3d:P1', steps: pathEntities.map((e) => ({ entityId: e.id, forward: true })) }
    dag.insertNode({
      id: 'F1', kind: 'feature', consumes: ['sketch3d:S1', 'sketch3d:P1'], refs: [],
      payload: { opType: 'sweep', sketchId: 'sketch3d:S1', profileSelector: { kind: 'whole-sketch' }, axis: 'z', length: 12, orientation: 'frenet', name: 'Sweep F1', path: selector },
    })
    const analytic = Math.PI * 4 * analyticLength

    // Session 1: the Model page's request (WO-3230 live branch) builds the body and publishes its CAM row.
    const resolved = resolveSweepPathChain(selector, (id) => dag.getNode(id))
    expect(resolved.ok, resolved.ok ? '' : resolved.diagnostic.message).toBe(true)
    if (!resolved.ok) return
    const live = await liveClient!.makeSweep({ featureId: 'F1', profile, path: resolved.path, orientation: 'frenet', op: 'newBody', transition: 'rightCorner' })
    expect(live.ok, JSON.stringify(live.diagnostics)).toBe(true)
    const liveVolume = (await liveClient!.measure(live.body!, 'volume')).value
    expect(rel(liveVolume, analytic), `live tube ${liveVolume} vs pi r^2 L = ${analytic}`).toBeLessThan(volTol)
    stashLoadedDocument(finalizeSeedArchive(dag))
    const cache = new GeometryCache()
    try {
      await progressiveTessellate(liveClient!, cache, 'F1', live.body!)
      const cached = cache.get('F1')!
      useCamStore.getState().syncModelBodies({
        live: [{ bodyId: 'F1', name: 'Tube' }],
        derived: [{ bodyId: 'F1', version: cached.version, stableIds: [...cached.faceIds, ...cached.edgeIds], display: modelBodyDisplayFromCached(cached) }],
      })
    } finally {
      cache.disposeAll()
    }
    await useCamStore.getState().saveProjectToFile()

    // Close, then open the file straight into CAM.
    resetDocumentHolder()
    setDocumentStorage(new InMemoryDocumentStorage())
    useCamStore.setState(useCamStore.getInitialState(), true)
    await useCamStore.getState().loadProjectFromFile(savedProjectText)
    expect(useCamStore.getState().project.geometry.some((g) => g.modelBody?.ref.bodyId === 'F1')).toBe(true)
    expect((window as unknown as Record<string, unknown>).__solidsWorkbenchHooks, 'the Model page is not mounted').toBeUndefined()

    const liveSnapshots = await liveClient!.snapshotsFor(live.body!)
    const faces = Object.keys(liveSnapshots).sort()
    expect(faces).toEqual([...sideIds, 'F1:SWP:S1:capEnd', 'F1:SWP:S1:capStart'].sort())
    // A replay that cannot rebuild the body throws; record that as a failed assertion.
    const replay = await resolveModelReferencesHeadless('legacy', new Map([['F1', faces]])).then(
      (rebuilt) => ({ rebuilt, error: '' }), (error: unknown) => ({ rebuilt: null, error: String(error) }))
    expect(replay.error, 'the reopened file rebuilds the sweep in CAM').toBe('')
    const rebuilt = replay.rebuilt!
    expect(rebuilt[0].resolutions.filter((r) => r.status !== 'exact')).toEqual([])
    for (const faceId of faces) {
      const { snapshot } = await readModelBodyFaceFacts('F1', faceId, 'legacy')
      const want = liveSnapshots[faceId]
      expect(snapshot.type, faceId).toBe(want.type)
      expect(snapshot.area, faceId).toBeCloseTo(want.area, 6)
      expect(snapshot.centroid.map((v) => +v.toFixed(6)), faceId).toEqual(want.centroid.map((v) => +v.toFixed(6)))
    }
    expect(headlessSweeps.length, 'the background replay swept').toBeGreaterThan(0)
    // An elliptical arc travels as exact rational spans, like a spline.
    for (const rec of headlessSweeps) {
      expect(rec.req.transition).toBe('rightCorner')
      expect(rec.req.path.segments.map((s) => `${s.kind}:${s.srcId}`)).toEqual(pathEntities.map((e) => `${e.kind === 'line' || e.kind === 'arc' ? e.kind : 'spline'}:${e.id}`))
      expect(rel(rec.volume!, liveVolume), 'background volume vs live').toBeLessThan(1e-9)
    }
  }

  it('reopens directly in CAM with the same spline sweep body and ids', async () => {
    const BEZ = [[10, 0], [15, 0], [20, 5], [20, 10]]
    await reopenInCam([line('pl0', [0, 0], [10, 0]), spline('ps1', BEZ, 'bezier'), line('pl1', [20, 10], [20, 25])],
      10 + splineLength(BEZ, 'bezier') + 15, VOL_TOL['replay-mixed'], ['F1:SWP:S1cxpl0:side', 'F1:SWP:S1cxpl1:side', 'F1:SWP:S1cxps1:side'])
  }, 240_000)

  it('reopens a lone spline path directly in CAM with the same body and ids', async () => {
    // No line or arc in the path sketch: only the curve itself can mark it as a sweep path.
    await reopenInCam([spline('ps1', FIT_PTS, 'fit')], splineLength(FIT_PTS, 'fit'), VOL_TOL['replay-lone-fit'],
      ['F1:SWP:S1cxps1:side#s0', 'F1:SWP:S1cxps1:side#s1', 'F1:SWP:S1cxps1:side#s2', 'F1:SWP:S1cxps1:side#s3'])
    const BEZ = [[10, 0], [15, 0], [20, 5], [20, 10]]
    await reopenInCam([spline('ps1', BEZ, 'bezier')], splineLength(BEZ, 'bezier'), VOL_TOL['replay-lone-bezier'], ['F1:SWP:S1cxps1:side'])
    await reopenInCam([ellipticalArc('pe1')], ellipticalArcLength(), VOL_TOL['replay-lone-elliptical-arc'],
      ['F1:SWP:S1cxpe1:side#s0', 'F1:SWP:S1cxpe1:side#s1'])
  }, 480_000)
})
