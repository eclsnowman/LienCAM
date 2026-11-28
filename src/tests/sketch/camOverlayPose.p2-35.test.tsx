// @vitest-environment jsdom
// P2-35 (follow-up to P2-33): in a Toolpath/Setup sketch on a moved/rotated part, the other sketch
// overlays placed themselves by the raw surface and ignored the owning part's pose. Each overlay is
// rendered twice: (A) the part posed at x 70, rotationDeg 90 with a plain surface, and (B) no owner
// with a surface that applies that pose by hand (an independent posed projection). A and B must put
// the overlay on the same pixel (0.0 px apart), and B must differ from the unposed spot, so the check
// is not vacuous. Design (a port with no host projection) keeps its surface as is.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import type { ReactElement } from 'react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(), getItem: (k: string) => mem.get(k) ?? null,
  key: (i: number) => [...mem.keys()][i] ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })
class EchoWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(msg: { payload: { requestId: number; sketch: { entities: unknown[] } } }): void {
    const { requestId, sketch } = msg.payload
    setTimeout(() => this.onmessage?.({ data: { type: 'SKETCH_SOLVE_COMPLETE', requestId, entities: sketch.entities,
      status: { dof: 0, conflicting: [], redundant: [], fullyDefinedEntities: [] }, computeTimeMs: 0 } }), 0)
  }
  terminate(): void {}
}
vi.stubGlobal('Worker', EchoWorker)
const frames: FrameRequestCallback[] = []
vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length })
vi.stubGlobal('cancelAnimationFrame', () => {})
const step = () => act(() => { const due = frames.splice(0); due.forEach(cb => cb(0)) })

const { useCamStore } = await import('../../store')
const { sketcherToolStore } = await import('../../lib/sketch/sketcher')
const { createCamOverlaysPort } = await import('../../components/viewport/camOverlaysPort')
const { posedSurface } = await import('../../lib/sketch/sketcher/overlays/port')
const { SketchLiveDimsOverlay } = await import('../../lib/sketch/sketcher/overlays/SketchLiveDimsOverlay')
const { SketchDrawValueInput } = await import('../../lib/sketch/sketcher/overlays/SketchDrawValueInput')
const { SketchTextInput } = await import('../../lib/sketch/sketcher/overlays/SketchTextInput')
const { SketchTextAnchorPill } = await import('../../lib/sketch/sketcher/overlays/SketchTextAnchorPill')
const { SketchConfirmOverlay } = await import('../../lib/sketch/sketcher/overlays/SketchConfirmOverlay')
type Port = ReturnType<typeof createCamOverlaysPort>

const LAYER = 'L'
const saved = useCamStore.getState()
const plain = (x: number, y: number) => ({ x: x * 10, y: y * 10 })
// Rotate 90 degrees about the part origin, then move it to x 70: local (x, y) -> world (70 - y, x).
const byHand = (x: number, y: number) => plain(70 - y, x)
const owner = { id: 'owner', layers2d: [{ id: LAYER }], position: { x: 70, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 90 } }
let cursor: { x: number; y: number } | null = null

beforeEach(() => { frames.length = 0; cursor = null; sketcherToolStore.__reset() })
afterEach(() => {
  cleanup()
  act(() => { sketcherToolStore.__reset(); useCamStore.setState(saved, true) })
})

function sketch(entities: unknown[]) {
  return { id: 'sk', currentLayerId: LAYER, layers: [{ id: LAYER, name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }],
    entities, constraints: [], dimensions: [], solveStatus: null }
}
/** Where the overlay puts `selector` (its transform), for one owner pose and one surface. */
function placeOnce(mode: 'posed' | 'byHand' | 'unposed', seed: () => void, ui: (port: Port) => ReactElement, selector: string) {
  act(() => {
    useCamStore.setState({ viewer: { ...saved.viewer, mode: 'sketch' }, appSettings: { ...saved.appSettings, displayUnits: 'mm' },
      sketchHistory: [], projectHistory: [], canUndo: false, sketchSelectedIds: [], sketchTextEditId: null,
      project: { ...saved.project, geometry: mode === 'posed' ? [owner] : [] } } as never)
    seed()
  })
  const project = mode === 'byHand' ? byHand : plain
  const port = createCamOverlaysPort(() => ({ worldToScreen: (x: number, y: number) => project(x, y), getLastSketchCursor: () => cursor }) as never)
  const { container } = render(ui(port))
  step(); step()
  // Every shown element the selector matches (live dims has a hidden slot per dimension).
  const shown = [...container.querySelectorAll<HTMLElement>(selector)].filter(el => el.style.display !== 'none')
  expect(shown.length, `${selector} rendered (${mode})`).toBeGreaterThan(0)
  const transform = shown.map(el => el.style.transform).join(' | ')
  expect(transform).not.toContain('-1000px')
  cleanup()
  return transform
}
function expectPosed(seed: () => void, ui: (port: Port) => ReactElement, selector: string) {
  const posed = placeOnce('posed', seed, ui, selector)
  const reference = placeOnce('byHand', seed, ui, selector)
  const unposed = placeOnce('unposed', seed, ui, selector)
  expect(posed).toBe(reference)
  expect(reference).not.toBe(unposed)
}

it('live dims: a rotated-rect edge label sits on the posed edge', () => {
  expectPosed(() => {
    useCamStore.setState({ activeSketch: sketch([]) } as never)
    sketcherToolStore.setState({ tool: 'rect-corner', chain: { kind: 'rect', mode: 'corner', anchor: { x: 0, y: 0 }, rotated: true } } as never)
    cursor = { x: 40, y: 0 }
  }, port => <SketchLiveDimsOverlay port={port} />, '.sketch-live-dim')
})

it('draw value input: the fillet box anchors to the posed corner', () => {
  expectPosed(() => {
    useCamStore.setState({ activeSketch: sketch([]) } as never)
    const at = { x: 10, y: 0 }
    sketcherToolStore.setState({ tool: 'fillet', filletRadius: 2, chain: { kind: 'fillet', pendingLineId: null, pendingClick: null,
      corners: [{ aId: 'a', bId: 'b', hintA: { x: at.x - 1, y: at.y }, hintB: { x: at.x, y: at.y + 1 }, at }] } } as never)
    cursor = { x: 5, y: 5 }
  }, port => <SketchDrawValueInput port={port} />, '.sketch-draw-value')
})

it('text input: the editor box sits on the posed text anchor', () => {
  expectPosed(() => {
    useCamStore.setState({ activeSketch: sketch([{ id: 'tx', kind: 'text', construction: false, at: { x: 5, y: 8 }, text: 'HI', height: 6, rotation: 0, fontStyle: 'single-line' }]),
      sketchTextValue: 'HI', sketchTextHeight: 6, sketchTextRotationDeg: 0, sketchTextStyle: 'single-line' } as never)
    useCamStore.getState().beginSketchTextEdit('tx')
  }, port => <SketchTextInput port={port} />, '.sketch-text-editor')
})

it('text anchor pill: the pill sits under the posed on-path text midpoint', () => {
  expectPosed(() => {
    useCamStore.setState({ activeSketch: sketch([
      { id: 'ln', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
      { id: 'tx', kind: 'text', construction: false, at: { x: 0, y: 0 }, text: 'HI', height: 6, rotation: 0, fontStyle: 'single-line',
        pathId: 'ln', pathOffsetMm: 0, pathFlip: false, pathAlign: 'center' },
    ]), sketchSelectedIds: ['tx'] } as never)
  }, port => <SketchTextAnchorPill port={port} />, '.sketch-text-anchor-pill')
})

it('confirm overlay: the linear pattern box sits on the posed last copy', () => {
  expectPosed(() => {
    useCamStore.setState({ activeSketch: sketch([{ id: 'e1', kind: 'line', construction: false, start: { x: 0, y: 0 }, end: { x: 5, y: 5 } }]) } as never)
    sketcherToolStore.setState({ tool: 'pattern-linear', linearPatternCount: 3,
      chain: { kind: 'linpat', ids: ['e1'], confirmed: true, anchor: { x: 5, y: 5 }, vector: { x: 10, y: 0 } } } as never)
  }, port => <SketchConfirmOverlay port={port} />, '.sketch-pattern-box')
})

it('Design (no host projection): posedSurface is the surface itself', () => {
  const surface = { worldToScreen: plain, getLastSketchCursor: () => null }
  const designPort = { getSurface: () => surface } as never
  expect(posedSurface(designPort)).toBe(surface)
  expect(posedSurface({ getSurface: () => null } as never)).toBeNull()
})
