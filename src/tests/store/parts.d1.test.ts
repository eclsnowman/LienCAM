// Design parts (lane D1), through the real store: New part makes a model item whose first sketch
// opens on its own row; a part left empty is not kept; an imported drawing or an old sketch becomes
// a part on its first edit (same row and loops, or its own row with its operations following it);
// Make 3D moves the sketch into the SAME part's model on the plane it was started on; Split into
// parts makes one part per outline.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { resetDocumentHolder, takePendingDocumentSeed } from '../../doc/documentHolder'
import { BASE_PLANE_XZ_NODE_ID } from '../../doc/genesis'
import { sketch3dNodeId } from '../../sketch3d'
import { partsOf } from '../../lib/project/parts'
import {
  adoptAsPart, addSketchToPart, canSplitPart, editPart, makePart3d, newPart, splitPart,
} from '../../store/slices/parts'
import type { ImportedGeometry, Loop2D, Operation, Setup } from '../../types'
import type { SketchEntity } from '../../lib/sketch/types'

// Opening an imported drawing solves it once; the solver's worker is not run here (a worker that
// never answers leaves the open sketch unsolved, which is all these tests read).
let OrigWorker: unknown
beforeAll(() => {
  OrigWorker = (globalThis as { Worker?: unknown }).Worker
  ;(globalThis as { Worker?: unknown }).Worker = class {
    onmessage: unknown = null
    onerror: unknown = null
    postMessage(): void {}
    terminate(): void {}
  }
})
afterAll(() => { (globalThis as { Worker?: unknown }).Worker = OrigWorker })

const state = () => useCamStore.getState()
const geom = () => state().project.geometry
const items = () => state().project.modelItems ?? []

function reset(): void {
  if (state().activeSketch !== null) state().setActiveSketch(null)
  resetDocumentHolder()
  useCamStore.setState((s) => ({
    project: { ...s.project, setups: [], geometry: [], modelItems: [], modelItemPlacements: [], modelItemDocuments: undefined },
    workspace: 'cam', activeModal: null, activeModelItemId: null, sketchEntrySnapshot: null,
    projectHistory: [], projectFuture: [], sketchHistory: [], canUndo: false,
  }))
  state().setViewerMode('setup')
}

const squareEntities = (x = 0, size = 10): SketchEntity[] => [
  { id: 'e1', construction: false, kind: 'line', start: { x, y: 0 }, end: { x: x + size, y: 0 } },
  { id: 'e2', construction: false, kind: 'line', start: { x: x + size, y: 0 }, end: { x: x + size, y: size } },
  { id: 'e3', construction: false, kind: 'line', start: { x: x + size, y: size }, end: { x, y: size } },
  { id: 'e4', construction: false, kind: 'line', start: { x, y: size }, end: { x, y: 0 } },
] as SketchEntity[]

/** Draw a square into the open sketch and press Finish. */
function drawSquareAndFinish(): void {
  useCamStore.setState((s) => ({ activeSketch: { ...s.activeSketch!, entities: [...s.activeSketch!.entities, ...squareEntities()] } }))
  state().finishSketch()
}

const square = (id: string, x: number, layerId: string): Loop2D => ({
  id, layerId, closed: true, type: 'contour', area: 100,
  points: [{ x, y: 0 }, { x: x + 10, y: 0 }, { x: x + 10, y: 10 }, { x, y: 10 }],
})
const flatRow = (id: string, format: ImportedGeometry['format'], layers: string[], loops: Loop2D[]): ImportedGeometry => ({
  id, name: `${id}.${format}`, filename: '', type: 'curves_2d', format,
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 }, size: { x: 0, y: 0, z: 0 }, center: { x: 0, y: 0, z: 0 } },
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
  layers2d: layers.map(l => ({ id: l, name: l, color: '#fff', visible: true, sourceType: format === 'sketch' ? 'sketch' : 'import' })),
  loops,
})
const op = (id: string, geometryId: string, picks: string[]): Operation => ({
  id, name: id, type: 'contour_2d', enabled: true, status: 'ready', toolId: 't', geometrySelections: picks,
  params: { geometryId }, toolpathMoves: [{ type: 'rapid', x: 0, y: 0, z: 5 }],
}) as unknown as Operation
const withSetup = (ops: Operation[]) => useCamStore.setState((s) => ({
  project: { ...s.project, setups: [{ id: 'setup-1', name: 'Setup 1', operations: ops, notes: '' } as unknown as Setup] },
}))
const opById = (id: string) => state().project.setups.flatMap(s => s.operations).find(o => o.id === id)

describe('Design parts D1: New part', () => {
  beforeEach(reset)

  it('makes a part with its first sketch open on its own row; Finish keeps it as a 2D part', () => {
    const id = newPart('xz')!
    expect(items()).toEqual([expect.objectContaining({ id, name: 'Part 1', documentState: 'empty', sketchPlane: 'xz' })])
    const row = geom().find(g => g.partItemId === id)!
    expect(row.format).toBe('sketch')
    expect(row.name).toBe('Part 1')
    expect(state().activeSketch?.currentLayerId).toBe(row.layers2d![0].id)
    expect(state().viewer.mode).toBe('sketch')

    drawSquareAndFinish()
    expect(state().activeSketch).toBeNull()
    const parts = partsOf(state().project)
    expect(parts).toEqual([expect.objectContaining({ id, source: 'model-item', definition: '2d', geometryIds: [row.id], sketchPlane: 'xz' })])
    expect(geom().find(g => g.id === row.id)!.loops!.filter(l => l.closed)).toHaveLength(1)
  })

  it('a new part left empty is not kept', () => {
    newPart()
    state().finishSketch()
    expect(geom()).toEqual([])
    expect(items()).toEqual([])
  })

  it('names the next part after the ones there are', () => {
    newPart(); drawSquareAndFinish()
    newPart(); drawSquareAndFinish()
    expect(items().map(m => m.name)).toEqual(['Part 1', 'Part 2'])
  })

  it('a second sketch of a 2D part goes on the same row', () => {
    const id = newPart()!; drawSquareAndFinish()
    addSketchToPart(id)
    const rows = geom().filter(g => g.partItemId === id)
    expect(rows).toHaveLength(1)
    expect(rows[0].layers2d).toHaveLength(2)
    expect(state().activeSketch?.ownerGeometryId).toBe(rows[0].id)
    drawSquareAndFinish()
    expect(geom().filter(g => g.partItemId === id)[0].loops!.map(l => l.layerId)).toEqual(rows[0].layers2d!.map(l => l.id))
  })
})

describe('Design parts D1: old sketches and imported drawings become parts on first edit', () => {
  beforeEach(reset)

  it('an imported drawing becomes a part in place: same row, same loops, operations untouched', () => {
    useCamStore.setState((s) => ({ project: { ...s.project, geometry: [flatRow('dxf-1', 'dxf', ['L0'], [square('a', 0, 'L0')])] } }))
    withSetup([op('cut', 'dxf-1', ['a'])])
    expect(editPart('dxf-1')).toBe(true)
    const part = items()[0]
    expect(geom().map(g => [g.id, g.partItemId])).toEqual([['dxf-1', part.id]])
    expect(opById('cut')).toMatchObject({ status: 'ready', params: { geometryId: 'dxf-1' } })
    // one part editor: the drawing opens as a part, never the CAM sketch editor
    expect(state().activeSketch).toBeNull()
    expect(partsOf(state().project).map(v => v.id)).toEqual([part.id])
  })

  it('one layer of an old shared sketch row moves to its own part; its operations follow it', () => {
    useCamStore.setState((s) => ({
      project: { ...s.project, geometry: [flatRow('sketch-container', 'sketch', ['A', 'B'], [square('a', 0, 'A'), square('b', 20, 'B')])] },
    }))
    withSetup([op('cut-b', 'sketch-container', ['b']), op('cut-a', 'sketch-container', ['a'])])
    const id = adoptAsPart('sketch-container', 'B')!
    const own = geom().find(g => g.partItemId === id)!
    expect(own.id).not.toBe('sketch-container')
    expect(own.loops!.map(l => l.id)).toEqual(['b'])
    expect(geom().find(g => g.id === 'sketch-container')!.loops!.map(l => l.id)).toEqual(['a'])
    expect(opById('cut-b')).toMatchObject({ status: 'ready', params: { geometryId: own.id } })
    expect(opById('cut-a')).toMatchObject({ status: 'ready', params: { geometryId: 'sketch-container' } })
    state().undo()
    expect(geom().map(g => g.id)).toEqual(['sketch-container'])
    expect(items()).toEqual([])
  })
})

describe('Design parts D1: Make 3D keeps the part', () => {
  beforeEach(reset)

  it('moves the sketch into the same part\'s model, on the plane the part was started on', async () => {
    const id = newPart('xz')!; drawSquareAndFinish()
    const result = await makePart3d(id)
    expect(result).toEqual({ ok: true })
    expect(items()).toEqual([expect.objectContaining({ id, name: 'Part 1', documentState: 'authored', sketchPlane: 'xz' })])
    expect(geom().filter(g => g.partItemId === id)).toEqual([])
    expect(state().activeModelItemId).toBe(id)
    const seed = takePendingDocumentSeed(id)!
    const sketchNode = seed.dag.nodeIds().map(nid => seed.dag.getNode(nid)!).find(n => n.kind === 'sketch')!
    expect((sketchNode.payload as { planeNodeId: string }).planeNodeId).toBe(BASE_PLANE_XZ_NODE_ID)
    expect(sketchNode.consumes).toEqual([BASE_PLANE_XZ_NODE_ID])
    expect(sketchNode.id.startsWith(sketch3dNodeId(''))).toBe(true)
  })

  it('an imported drawing turns 3D as a part, and its emptied row goes', async () => {
    useCamStore.setState((s) => ({ project: { ...s.project, geometry: [flatRow('dxf-1', 'dxf', ['L0'], [square('a', 0, 'L0')])] } }))
    const result = await makePart3d('dxf-1')
    expect(result.ok).toBe(true)
    expect(items()).toHaveLength(1)
    expect(geom()).toEqual([])
    expect(state().activeModelItemId).toBe(items()[0].id)
  })
})

describe('Design parts D1: Split into parts', () => {
  beforeEach(reset)

  it('makes one part per outline, in place, with operations following their outline; one undo step', () => {
    useCamStore.setState((s) => ({
      project: { ...s.project, geometry: [flatRow('dxf-1', 'dxf', ['L0'], [square('a', 0, 'L0'), square('b', 20, 'L0'), square('c', 40, 'L0')])] },
    }))
    withSetup([op('cut-c', 'dxf-1', ['c'])])
    expect(canSplitPart('dxf-1')).toBe(true)
    const made = splitPart('dxf-1')
    expect(made).toHaveLength(2)
    const parts = partsOf(state().project)
    expect(parts.map(p => [p.source, p.definition, p.name])).toEqual([
      ['model-item', '2d', 'dxf-1.dxf'],
      ['model-item', '2d', 'dxf-1.dxf 2'],
      ['model-item', '2d', 'dxf-1.dxf 3'],
    ])
    expect(geom().map(g => (g.loops ?? []).map(l => l.id))).toEqual([['a'], ['b'], ['c']])
    const cRow = geom().find(g => g.loops?.[0].id === 'c')!
    expect(opById('cut-c')).toMatchObject({ status: 'ready', params: { geometryId: cRow.id } })
    state().undo()
    expect(geom().map(g => [g.id, g.partItemId])).toEqual([['dxf-1', undefined]])
    expect(items()).toEqual([])
  })
})
