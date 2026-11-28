// WO-3352 outcome 3: chamfer applied to several picked corners in one command
// is ONE undo step - a single undo restores all four corners. Drives the real
// pipeline: corner clicks through the tool controller, overlay Apply, the
// store's undo, with the real solver behind a loopback worker.
//
// SolidCraft v0.29.0 (upstream pin 29acaf8642e987f02679ead4c3bde7f57e4cb514,
// MIT OR Apache-2.0) names multi-corner chamfer in one undo; LienCAM's
// accumulate-then-Apply chamfer already did this - this test pins it.

import { makeSketchLayer } from '../../lib/sketch/layers'
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { createGcsWrapper } from '../../lib/planegcs/planegcsLoader'
import { solveSketchOnWrapper } from '../../lib/sketch/solver/gcsMapping'
import type { Sketch, SketchEntity, SketchConstraint, SketchLineEntity } from '../../lib/sketch/types'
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

let useCamStore: typeof import('../../store').useCamStore
let sketcherTools: typeof import('../../lib/sketch/sketcher').sketcherTools
let sketcherToolStore: typeof import('../../lib/sketch/sketcher').sketcherToolStore

beforeAll(async () => {
  await ensureWrapper()
  ;({ useCamStore } = await import('../../store'))
  ;({ sketcherTools, sketcherToolStore } = await import('../../lib/sketch/sketcher'))
})

beforeEach(() => {
  useCamStore.setState({
    activeSketch: null, sketchSolveStatus: null, sketchSelectedIds: [],
    sketchNotice: null, sketchHistory: [], projectHistory: [], canUndo: false,
  })
  sketcherToolStore.setState({ tool: 'select', chain: null, chamferSetback: 2 })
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

/** A 40 x 20 closed rectangle, corners tied by coincidents. */
function rectangle(): Sketch {
  const entities = [
    line('bot', 0, 0, 40, 0), line('rgt', 40, 0, 40, 20),
    line('top', 40, 20, 0, 20), line('lft', 0, 20, 0, 0),
  ]
  const tie = (id: string, a: string, b: string): SketchConstraint =>
    ({ id, kind: 'coincident', a: { entityId: a, site: 'end' }, b: { entityId: b, site: 'start' } })
  return {
    id: 'sk', layers: [makeSketchLayer('layer', 'Layer')], currentLayerId: 'layer', entities, solveStatus: null, dimensions: [],
    constraints: [tie('c1', 'bot', 'rgt'), tie('c2', 'rgt', 'top'), tie('c3', 'top', 'lft'), tie('c4', 'lft', 'bot')],
  }
}

const chamferLines = (es: readonly SketchEntity[]) =>
  es.filter((e): e is SketchLineEntity => e.kind === 'line' && e.chamferSetback === true)
const userGeometry = (es: readonly SketchEntity[]) =>
  es.filter((e) => !e.id.startsWith('__')).map((e) => JSON.stringify(e)).sort()

describe('WO-3352 chamfer of four corners is one undo step', () => {
  it('Apply chamfers all four corners; one undo restores the rectangle exactly', async () => {
    useCamStore.getState().setActiveSketch(rectangle())
    await waitUntil(() => useCamStore.getState().sketchSolveStatus !== null, 'open solve')
    const before = userGeometry(useCamStore.getState().activeSketch!.entities)
    const beforeConstraints = useCamStore.getState().activeSketch!.constraints.length

    sketcherTools.armTool('chamfer')
    for (const [x, y] of [[0, 0], [40, 0], [40, 20], [0, 20]]) {
      sketcherTools.click({ x, y }, 0.5, null, false)
    }
    const chain = sketcherToolStore.getState().chain
    expect(chain?.kind === 'chamfer' ? chain.corners.length : 0).toBe(4)
    sketcherToolStore.setState({ chamferSetback: 2 })
    sketcherTools.overlayApply()
    await waitUntil(() => chamferLines(useCamStore.getState().activeSketch!.entities).length === 4 &&
      useCamStore.getState().sketchSolveStatus !== null, 'four chamfers solved')
    expect(useCamStore.getState().sketchSolveStatus?.solveFailed).not.toBe(true)
    expect(useCamStore.getState().sketchNotice ?? '').toMatch(/Chamfered 4 corners/)
    for (const c of chamferLines(useCamStore.getState().activeSketch!.entities)) {
      expect(Math.hypot(c.end.x - c.start.x, c.end.y - c.start.y)).toBeCloseTo(2 * Math.SQRT2, 6)
    }

    useCamStore.getState().undo()
    await waitUntil(() => chamferLines(useCamStore.getState().activeSketch!.entities).length === 0,
      'undo restored')
    const after = useCamStore.getState().activeSketch!
    expect(userGeometry(after.entities)).toEqual(before)
    expect(after.constraints.length).toBe(beforeConstraints)
    expect(after.dimensions).toHaveLength(0)
  })
})
