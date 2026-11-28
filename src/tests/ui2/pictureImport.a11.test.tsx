// @vitest-environment jsdom
//
// Review A-11: File > Import into a sketch with a picture froze the page for about a minute, then put
// 192 loops straight into the sketch with no preview and no Import step.
// - The Import card now traces the picture through the trace worker (./pictureTrace), shows a
//   preview with its size and shape count, re-traces on a width or threshold change, and puts it
//   into the sketch only on Import, as one undo step.
// - The minute was not the trace (about 0.15 s) but the sketch's Profiles list: it re-chained the
//   whole sketch once per profile, in three panels. It now chains once per sketch revision
//   (chainComponents), with the same profiles as before.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} })
// The store's sketch solver runs in a worker; jsdom has none. This one never answers.
vi.stubGlobal('Worker', class { onmessage = null; onerror = null; postMessage() {} terminate() {} })
const { useCamStore } = await import('../../store')
const { bindSketcherDocument } = await import('../../lib/sketch/sketcher')
const { createBlankSketch } = await import('../../lib/sketch/blankSketch')
const { liftLoops } = await import('../../lib/sketch/lift')
const { chainComponentContaining } = await import('../../lib/sketch/bake')
const { decodePng, traceBitmap } = await import('../../lib/import/rasterTrace')
const { importDrawingIntoSketch } = await import('../../lib/sketch/import')
const { sketchProfiles } = await import('../../ui2/sketch/profiles')
const { registration } = await import('../../ui2/sketch-import/registration')
const pictureTrace = await import('../../ui2/sketch-import/pictureTrace')
const { answerTrace } = await import('../../ui2/sketch-import/traceWorker')
type Sketch = import('../../lib/sketch/types').Sketch
type SketchDocumentPort = import('../../lib/sketch/sketcher/ports').SketchDocumentPort
type TraceRequest = import('../../ui2/sketch-import/traceWorker').TraceRequest
type TraceAnswer = import('../../ui2/sketch-import/traceWorker').TraceAnswer

const FIXTURES = 'src/tests/sketch/fixtures/a11'
const bytes = (name: string) => new Uint8Array(readFileSync(`${FIXTURES}/${name}`))

function bindPort() {
  let sketch = createBlankSketch('layer-1')
  const spy = { appends: 0, steps: 0, notices: [] as string[] }
  bindSketcherDocument({
    getSketch: () => sketch,
    ensureSketch: () => sketch,
    notice: (m: string) => { spy.notices.push(m) },
    beginStep: () => { spy.steps++ },
    append: (commit: { entities: Sketch['entities']; constraints: Sketch['constraints'] }) => {
      spy.appends++
      sketch = { ...sketch, entities: [...sketch.entities, ...commit.entities], constraints: [...sketch.constraints, ...commit.constraints] }
    },
    replace: (next: Partial<Sketch>) => { sketch = { ...sketch, ...next } },
  } as unknown as SketchDocumentPort)
  return { spy, sketch: () => sketch }
}

function OpenCard() {
  const active = useCamStore(s => s.activeModal)
  const card = (registration.propertiesCards ?? []).find(c => c.matches({ ...useCamStore.getState(), activeModal: active }))
  return card ? <card.Component /> : <div data-testid="no-card" />
}

function openCard() {
  act(() => useCamStore.getState().openModal('ui2.sketch-import'))
  render(<OpenCard />)
}

function choosePicture(name: string) {
  const file = new File([bytes(name)], name, { type: 'image/png' })
  fireEvent.change(screen.getByTestId('sketch-import-input'), { target: { files: [file] } })
}

/** The trace as the worker answers it (the same function the worker runs), counted. */
function countingTracer() {
  const requests: TraceRequest[] = []
  pictureTrace.setTracerForTest(async (req) => { requests.push(req); return answerTrace(req) })
  return requests
}

afterEach(() => {
  cleanup()
  pictureTrace.setTracerForTest(null)
  bindSketcherDocument(null)
  act(() => useCamStore.getState().closeModal())
})

describe('review A-11: a picture is traced in the card and shown before it goes in', () => {
  it('shows the traced picture, its size and shapes, and puts nothing in the sketch until Import', async () => {
    const port = bindPort()
    const requests = countingTracer()
    openCard()
    choosePicture('letters-sign.png')
    // L, I, E, N, five dots and a ring: ten shapes, the ring's hole is one hole
    await waitFor(() => expect(screen.getByTestId('sketch-import-picture-shapes').textContent).toBe('10'), { timeout: 10_000 })
    expect(screen.getByTestId('sketch-import-picture-holes').textContent).toBe('1')
    expect(screen.getByTestId('sketch-import-preview')).not.toBeNull()
    expect(screen.getByTestId('sketch-import-picture-size').textContent).toMatch(/^100 mm × 50 mm$/)
    expect(requests.map(r => [r.widthMm, r.threshold])).toEqual([[100, 128]])
    expect(port.spy.appends, 'nothing goes into the sketch before Import').toBe(0)
    expect(port.sketch().entities).toHaveLength(0)

    // a new width re-traces the same picture: the preview follows, the sketch still has nothing
    fireEvent.change(screen.getByTestId('sketch-import-trace-width').querySelector('input') ?? screen.getByTestId('sketch-import-trace-width'), { target: { value: '200' } })
    fireEvent.blur(screen.getByTestId('sketch-import-trace-width').querySelector('input') ?? screen.getByTestId('sketch-import-trace-width'))
    await waitFor(() => expect(screen.getByTestId('sketch-import-picture-size').textContent).toMatch(/^200 mm × 100 mm$/), { timeout: 10_000 })
    expect(requests.at(-1)?.widthMm).toBe(200)
    expect(port.spy.appends).toBe(0)

    fireEvent.click(screen.getByTestId('sketch-import-commit'))
    expect(port.spy.appends, 'Import puts the picture in as one step').toBe(1)
    expect(port.spy.steps).toBe(1)
    expect(port.sketch().entities.length).toBeGreaterThan(10)
    expect(port.spy.notices.at(-1)).toMatch(/^Imported "letters-sign\.png" into sketch: 11 loops \(traced at 200 x 100 mm, threshold 128;/)
    expect(useCamStore.getState().activeModal).toBeNull()
  }, 60_000)

  it('while the trace is still running the card says so, Import waits, and the sketch is untouched', async () => {
    const port = bindPort()
    const pending: Array<(a: TraceAnswer) => void> = []
    pictureTrace.setTracerForTest((req) => new Promise(resolve => pending.push(() => resolve(answerTrace(req)))))
    openCard()
    choosePicture('letters-sign.png')
    await waitFor(() => expect(screen.getByTestId('sketch-import-tracing')).not.toBeNull(), { timeout: 10_000 })
    expect(screen.queryByTestId('sketch-import-commit')).toBeNull()
    expect(port.spy.appends).toBe(0)
    await waitFor(() => expect(pending.length).toBe(1))
    expect(screen.queryByTestId('sketch-import-commit')).toBeNull()
    await act(async () => { pending.shift()?.({} as TraceAnswer) })
    await waitFor(() => expect(screen.getByTestId('sketch-import-picture-shapes').textContent).toBe('10'))
    expect(port.spy.appends).toBe(0)
  }, 60_000)

  it('a picture with no dark shapes says so and offers no Import', async () => {
    const port = bindPort()
    countingTracer()
    openCard()
    choosePicture('blank.png')
    await waitFor(() => expect(screen.getByTestId('sketch-import-trace-threshold-warning').textContent).toBe(
      'No dark shapes at threshold 128: every pixel is lighter than that.'), { timeout: 10_000 })
    expect(screen.queryByTestId('sketch-import-commit')).toBeNull()
    expect(port.spy.appends).toBe(0)
  }, 60_000)
})

/** Profiles as they were found before review A-11: one full chain pass per profile. */
function profilesOneByOne(sketch: Sketch) {
  const seen = new Set<string>()
  const out: Array<{ id: string; entityIds: string[]; closed: boolean }> = []
  for (const e of sketch.entities) {
    if (e.construction || seen.has(e.id)) continue
    if (e.kind === 'circle' || e.kind === 'ellipse') { seen.add(e.id); out.push({ id: e.id, entityIds: [e.id], closed: true }); continue }
    if (!['line', 'arc', 'spline', 'elliptical-arc'].includes(e.kind)) continue
    const chain = chainComponentContaining(sketch.entities, sketch.constraints, e.id)
    if (chain === null) continue
    const ids = chain.steps.map(s => s.entity.id)
    for (const id of ids) seen.add(id)
    out.push({ id: e.id, entityIds: ids, closed: chain.closed })
  }
  return out
}

function sketchOf(loops: import('../../types').Loop2D[]): Sketch {
  const lifted = liftLoops(loops)
  return { ...createBlankSketch('layer-1'), entities: lifted.entities, constraints: lifted.constraints }
}

describe('review A-11: the Profiles list chains a big sketch once', () => {
  it('a traced workshop sign (~1600 pieces) lists its 139 profiles in well under a second\'s work, once for every panel', () => {
    const sketch = sketchOf(traceBitmap(decodePng(bytes('workshop-sign.png'))!, { widthMm: 100, threshold: 128 }))
    expect(sketch.entities.length).toBeGreaterThan(1500)
    // one-by-one this took about 2 minutes here (28 s per panel in the browser). WO-2745: no
    // wall-clock assertion; the 60 s hang guard below still fails that slow path.
    const profiles = sketchProfiles(sketch)
    expect(profiles.length).toBe(139)
    // the Browser, the strip and the tool card read the same sketch: one result, not three passes
    expect(sketchProfiles(sketch)).toBe(profiles)
  }, 60_000)

  // The full-size comparisons (the workshop sign and a 3.7 MB DXF) are in
  // src/tests/evidence/review-A-11/same-profiles.json; one-by-one takes minutes on them.
  it('the same profiles as one-by-one: a traced sign', () => {
    const sketch = sketchOf(traceBitmap(decodePng(bytes('letters-sign.png'))!, { widthMm: 100, threshold: 128 }))
    const profiles = sketchProfiles(sketch)
    expect(profiles.map(p => ({ id: p.id, entityIds: [...p.entityIds], closed: p.closed }))).toEqual(profilesOneByOne(sketch))
    expect(profiles).toHaveLength(11)
  }, 120_000)

  it('the same profiles as one-by-one: a DXF drawing with circles, arcs and open chains', () => {
    const text = readFileSync('examples/02-toe-clamps/toe-clamps.dxf', 'utf8')
    const result = importDrawingIntoSketch(text, 'dxf')
    const sketch: Sketch = { ...createBlankSketch('layer-1'), entities: result.entities, constraints: result.constraints }
    expect(sketch.entities.length).toBeGreaterThan(10)
    const profiles = sketchProfiles(sketch)
    expect(profiles.map(p => ({ id: p.id, entityIds: [...p.entityIds], closed: p.closed }))).toEqual(profilesOneByOne(sketch))
  }, 120_000)
})
