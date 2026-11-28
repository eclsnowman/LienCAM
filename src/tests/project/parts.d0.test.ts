// Design parts contract (D0): 2D and 3D parts read as one list; a model item is 2D until it has
// a body and 3D after, with the same id; workholding bodies are not parts.
import { describe, expect, it } from 'vitest'
import type { Project } from '../../types'
import { definitionOfModelItem, partsOf } from '../../lib/project/parts'

const row = (id: string, format: string, extra: Record<string, unknown> = {}) => ({ id, name: id, format, ...extra })
const project = (geometry: unknown[], extra: Partial<Project> = {}) => ({
  geometry,
  modelItems: [{ id: 'mi-1', name: 'Gasket' }],
  workholding: { definitions: [{ id: 'vise', components: [{ id: 'body', geometryId: 'vise-body' }] }], instances: [] },
  ...extra,
}) as unknown as Project

describe('parts contract (Design D0)', () => {
  it('lists Design parts, imported files and old sketch layers together, 2D and 3D', () => {
    const p = project([
      row('dxf-1', 'dxf'),
      row('step-1', 'step'),
      row('vise-body', 'stl'),
      row('sketch-container', 'sketch', { layers2d: [{ id: 'L1', name: 'Plate' }] }),
    ])
    expect(partsOf(p).map(v => [v.id, v.source, v.definition, v.linkKind])).toEqual([
      ['mi-1', 'model-item', '2d', 'model-item'],
      ['dxf-1', 'geometry', '2d', 'geometry'],
      ['step-1', 'geometry', '3d', 'geometry'],
      ['sketch-container/L1', 'sketch-layer', '2d', 'geometry'],
    ])
  })

  it('a Design part turns 3D when it gains a body, keeping its id', () => {
    const before = project([row('mi-1-row', 'model', { modelItemId: 'mi-1' })])
    const after = project([row('mi-1-row', 'model', { modelItemId: 'mi-1', modelBody: {} })])
    expect(definitionOfModelItem(before, 'mi-1')).toBe('2d')
    expect(definitionOfModelItem(after, 'mi-1')).toBe('3d')
    expect(partsOf(after)[0]).toMatchObject({ id: 'mi-1', definition: '3d', geometryIds: ['mi-1-row'] })
  })
})
