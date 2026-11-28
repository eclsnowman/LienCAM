// E2E audit (11-04): New part on a bed, extrude, Done: the setup listed the part twice ("Part 2 -
// Extrude F1" and "Part 2"). The setup held its stock's parts; linking the new part wrote them out
// as links, and the new part's body row was by then in that stock too. A part's own rows are the
// part, never links of their own.
import { describe, it, expect, beforeEach } from 'vitest'
import { useCamStore } from '../../store'
import { linkPartToSetup } from '../../store/slices/setup'
import type { ImportedGeometry, Setup } from '../../types'

const zero = { x: 0, y: 0, z: 0 }
const bbox = { min: zero, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const row = (id: string, extra: Partial<ImportedGeometry> = {}) =>
  ({ id, name: id, filename: '', type: 'model', format: 'dxf', loaded: true, position: zero, rotation: zero, boundingBox: bbox, ...extra }) as ImportedGeometry

beforeEach(() => {
  useCamStore.getState().newProject()
  useCamStore.setState(s => ({ project: { ...s.project,
    modelItems: [{ id: 'mi', name: 'Part 2' } as never],
    geometry: [row('plate'), row('body', { format: 'model', modelItemId: 'mi' } as Partial<ImportedGeometry>)],
    // no stock named: the setup holds every part row (it lists no links of its own yet)
    setups: [{ id: 'sa', name: 'Setup 1', wcs: { label: 'G54' }, stock: {}, operations: [], notes: '' } as unknown as Setup],
  } }))
})

describe('linking a part made in Design to a setup that held its stock\'s parts', () => {
  it('links the part once, as the part, and keeps the other parts', () => {
    linkPartToSetup('sa', { partId: 'mi', partKind: 'model-item' })
    const links = useCamStore.getState().project.setups[0].partLinks ?? []
    expect(links.map(l => `${l.partKind}:${l.partId}`)).toEqual(['geometry:plate', 'model-item:mi'])
  })
})
