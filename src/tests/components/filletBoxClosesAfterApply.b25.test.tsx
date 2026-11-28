// @vitest-environment jsdom
//
// Review B-25: the fillet / chamfer value box closes once the staged batch is applied, and comes
// back with the next pick. Before, it stayed on the canvas until Escape. Harness copied from
// SketchDrawValueInput.smoke (mocked viewport bridge, deterministic rAF).
//

import type { SketcherOverlaySurface } from '../../lib/sketch/sketcher'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { CNCViewport } from '../../lib/viewport/CNCViewport'
import type {
  SketchWorkerRequestMsg, SketchWorkerResponseMsg,
} from '../../lib/sketch/solver/protocol'

// ---- Harness scaffolding (all BEFORE the store import) ----------------------

// jsdom's built-in localStorage is broken under vitest's node launch flags and
// the Zustand store persists on every set() -- in-memory shim (NestModal.smoke).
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

// Sketch solver worker stub (filletRadiusPopup.test.ts EchoWorker): the store
// may spin a solver up on sketch activity; echo entities straight back.
class EchoWorker {
  onmessage: ((e: { data: SketchWorkerResponseMsg }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(msg: SketchWorkerRequestMsg): void {
    const { requestId, sketch } = msg.payload
    const data: SketchWorkerResponseMsg = {
      type: 'SKETCH_SOLVE_COMPLETE',
      requestId,
      entities: sketch.entities,
      status: { dof: 0, conflicting: [], redundant: [], fullyDefinedEntities: [] },
      computeTimeMs: 0,
    }
    setTimeout(() => this.onmessage?.({ data }), 0)
  }
  terminate(): void {}
}
vi.stubGlobal('Worker', EchoWorker)

// Deterministic rAF: the component's positioning tick self-schedules with
// requestAnimationFrame and runs its body once synchronously on mount. Queue
// the re-schedules so a test can step exactly one frame after a state change.
const rafQueue: FrameRequestCallback[] = []
vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
  rafQueue.push(cb)
  return rafQueue.length
})
vi.stubGlobal('cancelAnimationFrame', () => {})

const { SketchDrawValueInput } = await import('../../lib/sketch/sketcher/overlays/SketchDrawValueInput')
const { useCamStore } = await import('../../store')
const { createCamOverlaysPort } =
  await import('../../components/viewport/camOverlaysPort')
const { sketcherToolStore } = await import('../../lib/sketch/sketcher')

// Viewport bridge mock: world mm -> screen px is a plain x10 scale so the
// expected transforms are trivial to compute by hand. Cursor parks at (5,5).
const mockCursor = { x: 5, y: 5 }
const mockViewport = {
  getLastSketchCursor: () => ({ ...mockCursor }),
  worldToScreen: (x: number, y: number) => ({ x: x * 10, y: y * 10 }),
} as unknown as CNCViewport
const viewportRef = { current: mockViewport }

const state = () => useCamStore.getState()


/** One staged corner at `at` (shape mirrors FilletCornerPick). */
function corner(at: { x: number; y: number }) {
  return { aId: 'a', bId: 'b', hintA: { x: at.x - 1, y: at.y }, hintB: { x: at.x, y: at.y + 1 }, at }
}

beforeEach(() => {
  rafQueue.length = 0
  act(() => {
    // Real store path into sketch mode (creates layer + blank doc, sets
    // viewer.mode = 'sketch') then arm the fillet tool (package-owned state).
    state().startNewSketch()
    sketcherToolStore.setState({ tool: 'fillet' })
  })
  act(() => {
    sketcherToolStore.setState({ chain: null, filletRadius: 2 })
  })
})

afterEach(() => {
  cleanup()
  act(() => {
    // Leave no half-open sketch behind for the next test (singleton stores).
    sketcherToolStore.__reset()
    useCamStore.setState({ activeSketch: null })
  })
})

// WO SKC-14C: the overlays read the host through this port instead of `useCamStore` +
// a `viewportRef`. Same CAM store underneath -- every seeded field below still drives them.
const port = createCamOverlaysPort(() => viewportRef.current as unknown as SketcherOverlaySurface)
const box = (c: HTMLElement) => c.querySelector('.sketch-draw-value')
/** What an apply does to the document: new geometry lands, so the entities array changes. */
function applyLands(): void {
  act(() => { sketcherToolStore.setState({ chain: null }) })
  act(() => {
    const sk = state().activeSketch!
    useCamStore.setState({ activeSketch: { ...sk, entities: [...sk.entities] } })
  })
}
const staged = () => ({ kind: 'fillet' as const, corners: [corner({ x: 10, y: 0 })], pendingLineId: null, pendingClick: null })

describe('Review B-25: the fillet value box closes after Apply', () => {
  it('is there when the tool is armed, before any pick', () => {
    const { container } = render(<SketchDrawValueInput port={port} />)
    expect(box(container)).not.toBeNull()
  })

  it('closes when the staged batch is applied, and comes back with the next pick', () => {
    act(() => { sketcherToolStore.setState({ chain: staged() }) })
    const { container } = render(<SketchDrawValueInput port={port} />)
    expect(box(container)).not.toBeNull()
    applyLands()
    expect(box(container)).toBeNull()
    act(() => { sketcherToolStore.setState({ chain: { kind: 'fillet', corners: [], pendingLineId: 'a', pendingClick: { x: 3, y: 3 } } }) })
    expect(box(container)).not.toBeNull()
  })

  it('chamfer closes after Apply too', () => {
    act(() => { sketcherToolStore.setState({ tool: 'chamfer', chain: { ...staged(), kind: 'chamfer' } as never }) })
    const { container } = render(<SketchDrawValueInput port={port} />)
    expect(box(container)).not.toBeNull()
    applyLands()
    expect(box(container)).toBeNull()
  })

  it('stays when the picks clear without an apply (Escape or unpicking)', () => {
    act(() => { sketcherToolStore.setState({ chain: staged() }) })
    const { container } = render(<SketchDrawValueInput port={port} />)
    act(() => { sketcherToolStore.setState({ chain: null }) })
    expect(box(container)).not.toBeNull()
  })
})
