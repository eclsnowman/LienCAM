// Design parts (lane D1): a 2D part keeps its id when it gains a body. Promoting a part's sketch
// INTO that part (not into a new model item) keeps the part's record, on the plane the part was
// started on; and the part's own sketch row reads as that part, never as a loose old sketch.
import { makeSketchLayer } from '../../lib/sketch/layers'
import { beforeEach, describe, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { resetDocumentHolder, takePendingDocumentSeed } from '../../doc/documentHolder'
import { partsOf } from '../../lib/project/parts'
import type { ImportedGeometry } from '../../types'

const state = () => useCamStore.getState()

const partRow = (): ImportedGeometry => ({
  id: 'part-row', name: 'Bracket', filename: '', type: 'curves_2d', format: 'sketch',
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 }, size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 } },
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
  layers2d: [{ id: 'lay-1', name: 'Sketch 1', color: '#ffd740', visible: true, sourceType: 'sketch' }],
  loops: [{ id: 'lp-1', layerId: 'lay-1', closed: true, type: 'contour', area: 100, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }],
  sketches: [{
    id: 'sk-1', layers: [makeSketchLayer('lay-1', 'Sketch 1')], currentLayerId: 'lay-1', ownerGeometryId: 'part-row',
    entities: [
      { id: 'e1', construction: false, kind: 'line', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      { id: 'e2', construction: false, kind: 'line', start: { x: 10, y: 0 }, end: { x: 10, y: 10 } },
      { id: 'e3', construction: false, kind: 'line', start: { x: 10, y: 10 }, end: { x: 0, y: 10 } },
      { id: 'e4', construction: false, kind: 'line', start: { x: 0, y: 10 }, end: { x: 0, y: 0 } },
    ],
    constraints: [], dimensions: [], solveStatus: { dof: 0, conflicting: [], redundant: [] },
  }] as ImportedGeometry['sketches'],
  partItemId: 'part-1',
})

beforeEach(() => {
  resetDocumentHolder()
  useCamStore.setState((s) => ({
    project: {
      ...s.project, setups: [], geometry: [partRow()], modelItemPlacements: [], modelItemDocuments: undefined,
      modelItems: [{ id: 'part-1', name: 'Bracket', documentState: 'empty', sketchPlane: 'yz' }],
    },
    workspace: 'cam', activeModal: null, activeModelItemId: null, projectHistory: [], canUndo: false,
  }))
})

describe('Design parts D1: a part keeps its id when it turns 3D', () => {
  it('reads the part\'s own sketch row as the part, not as a loose sketch', () => {
    expect(partsOf(state().project).map(p => [p.id, p.source, p.geometryIds])).toEqual([
      ['part-1', 'model-item', ['part-row']],
    ])
  })

  it('promotes the sketch into the same part, on the part\'s plane', async () => {
    const result = await state().promoteSketchLayerToModel('lay-1', 'part-row', { intoItemId: 'part-1', plane: 'yz' })
    expect(result.ok).toBe(true)
    expect(result.itemId).toBe('part-1')
    expect((state().project.modelItems ?? []).map(m => [m.id, m.name, m.documentState])).toEqual([['part-1', 'Bracket', 'authored']])
    const seed = takePendingDocumentSeed('part-1')!
    const node = seed.dag.nodeIds().map(id => seed.dag.getNode(id)!).find(n => n.kind === 'sketch')!
    expect(node.consumes).toEqual(['datum:YZ'])
  })
})
