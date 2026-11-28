// WO-3399 (review A-01, 11-03): an imported DXF's holes open in the sketch editor as real circles,
// so Dimension sizes a hole with one click and one number. The review saw them arrive as 21-57
// line polylines with 205 coincident joints: the per-layer Edit sketch lifted the raw sampled
// points. The first open now fits them back (ui/m2's FIRST_OPEN_FIT_MM, port of PR 393's
// first-open fit). Main's route, end to end on the review's own file: the store's
// openSketchForLayer (each layer still arrives as one locked block, SKC-BLOCKS Stage 3), Explode,
// a diameter dimension typed to 5, the solve.
import { readFileSync } from 'node:fs'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry } from '../../types'
import type { SketchBlockEntity, SketchEntity } from '../../lib/sketch/types'

class StubWorker {
  onmessage: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(): void {}
  terminate(): void {}
}
vi.stubGlobal('Worker', StubWorker)
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })

let useCamStore: typeof import('../../store').useCamStore
let importDXF: typeof import('../../lib/import/dxfImporter').importDXF
let createGcsWrapper: typeof import('../../lib/planegcs/planegcsLoader').createGcsWrapper
let solveSketchOnWrapper: typeof import('../../lib/sketch/solver/gcsMapping').solveSketchOnWrapper

beforeAll(async () => {
  ;({ useCamStore } = await import('../../store'))
  ;({ importDXF } = await import('../../lib/import/dxfImporter'))
  ;({ createGcsWrapper } = await import('../../lib/planegcs/planegcsLoader'))
  ;({ solveSketchOnWrapper } = await import('../../lib/sketch/solver/gcsMapping'))
})

function mountRow(): ImportedGeometry {
  const r = importDXF(readFileSync('Sample Parts/Leadscrew_Stepper_Mount.DXF', 'utf8'))
  return {
    id: 'g', name: 'Leadscrew_Stepper_Mount', filename: 'Leadscrew_Stepper_Mount.dxf', type: 'curves_2d', format: 'dxf', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: r.boundingBox, layers2d: r.layers, loops: r.loops,
  } as unknown as ImportedGeometry
}

beforeEach(() => {
  useCamStore.setState((s) => ({
    activeSketch: null, sketchSolveStatus: null, sketchSelectedIds: [], sketchTool: 'select' as const, sketchToolChain: null,
    sketchNotice: null, lastNonSketchMode: 'setup' as const, sketchEntrySnapshot: null,
    viewer: { ...s.viewer, mode: 'setup' as const, selectedGeometryId: null },
    project: { ...s.project, geometry: [mountRow()] }, projectHistory: [], sketchHistory: [],
  }))
})

const state = () => useCamStore.getState()
const layerId = (name: string) => state().project.geometry[0].layers2d!.find((l) => l.name === name)!.id
/** The layer's block, exploded the way the operator does it (open the layer, select its block, Explode). */
function explodeLayer(name: string): SketchEntity[] {
  expect(state().openSketchForLayer(layerId(name), 'g')).toBe(true)
  const block = state().activeSketch!.entities.find((e) => e.kind === 'block' && e.layerId === layerId(name)) as SketchBlockEntity
  expect(block, `${name} arrives as one block`).toBeDefined()
  useCamStore.setState({ sketchSelectedIds: [block.id] })
  state().explodeSketchSelectedBlock()
  return state().activeSketch!.entities.filter((e) => e.layerId === layerId(name) && !e.construction)
}
const diameter = (e: SketchEntity) => (e.kind === 'circle' ? +(e.radius * 2).toFixed(2) : 0)

describe('review A-01: a DXF hole opens as a circle and Dimension sizes it', () => {
  it('every hole on the Holes layer is one circle with the drawing diameter, no lines', () => {
    expect(state().openSketchForLayer(layerId('Holes'), 'g')).toBe(true)
    const holes = explodeLayer('Holes')
    expect(holes.map((e) => e.kind)).toEqual(Array(7).fill('circle'))
    expect(holes.map(diameter).sort((a, b) => a - b)).toEqual([3.2, 3.2, 3.2, 3.2, 5.05, 5.05, 9])
  })

  it('the outline keeps its arcs as arcs and the pocket is one circle', () => {
    expect(state().openSketchForLayer(layerId('Outer Contour'), 'g')).toBe(true)
    const outline = explodeLayer('Outer Contour')
    expect(outline.filter((e) => e.kind === 'arc')).toHaveLength(10)
    expect(outline.filter((e) => e.kind === 'line')).toHaveLength(11)
    expect(explodeLayer('Pocket').map((e) => e.kind)).toEqual(['circle'])
  })

  it('dimension a 3.2 mm hole, type 5: it solves to 5 mm and the other holes stay as drawn', async () => {
    expect(state().openSketchForLayer(layerId('Holes'), 'g')).toBe(true)
    const holes = explodeLayer('Holes')
    const hole = holes.find((e) => diameter(e) === 3.2)!
    state().addDimension({ id: 'dia-a01', kind: 'diameter', entityId: hole.id, driving: true, value: 5 })
    const gcs = await createGcsWrapper()
    try {
      const out = solveSketchOnWrapper(gcs, state().activeSketch!)
      expect(out.ok, out.ok ? '' : out.message).toBe(true)
      if (!out.ok) return
      const solved = out.entities.filter((e) => e.layerId === layerId('Holes') && !e.construction)
      expect(diameter(solved.find((e) => e.id === hole.id)!)).toBe(5)
      expect(solved.filter((e) => e.id !== hole.id).map(diameter).sort((a, b) => a - b)).toEqual([3.2, 3.2, 3.2, 5.05, 5.05, 9])
    } finally {
      gcs.destroy_gcs_module()
    }
  })
})
