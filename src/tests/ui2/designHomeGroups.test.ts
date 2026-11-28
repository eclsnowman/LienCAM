// Design home groups and pictures (the owner 11-02): 2D cards draw each line in its own layer colour, as
// the open part shows it; a 3D part's picture is drawn from its body rows and re-drawn when its
// body is re-made.
import { describe, expect, it } from 'vitest'
import type { ImportedGeometry } from '../../types'
import { partOutline } from '../../ui2/model/designHomeModel'
import { bodyRowsOfPart, thumbnailKey } from '../../ui2/model/partThumbnail'
import { partsLibrary, type LibraryPart } from '../../ui2/model/partsLibraryModel'

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const row = (id: string, format: string, over: Record<string, unknown> = {}) => ({
  id, name: id, filename: id, type: 'mesh', format, loaded: true, boundingBox: box,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, ...over,
}) as unknown as ImportedGeometry
const loop = (id: string, layerId: string) => ({ id, layerId, closed: true, type: 'contour', area: 1, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }] })
const part = (id: string, definition: '2d' | '3d', geometryIds: string[], kind: LibraryPart['kind'] = 'geometry') =>
  ({ id, kind, source: 'import', definition, name: id, geometryIds, usedIn: [] }) as unknown as LibraryPart

describe('Design home card pictures', () => {
  it('a 2D card draws each loop in its layer colour; a layer with no colour keeps the card colour', () => {
    const dxf = row('d', 'dxf', {
      layers2d: [{ id: 'red', name: 'Holes', color: '#ff3300', visible: true }, { id: 'odd', name: 'Odd', color: 'red', visible: true }],
      loops: [loop('a', 'red'), loop('b', 'odd'), loop('c', 'none')],
    })
    const lines = partOutline([dxf], part('d', '2d', ['d']))!.lines
    expect(lines.map(l => l.color)).toEqual(['#ff3300', undefined, undefined])
  })

  it('a 3D picture is drawn from the part\'s body rows only, and its key changes when the body is re-made', () => {
    const body = row('mb', 'model', { modelItemId: 'm', modelBody: { ref: { bodyId: 'b', stableIds: [], version: 3 } } })
    const sketch = row('sk', 'sketch', { partItemId: 'm' })
    const p = part('m', '3d', ['mb'], 'model-item')
    expect(bodyRowsOfPart([body, sketch], p).map(g => g.id)).toEqual(['mb'])
    const remade = { ...body, modelBody: { ref: { bodyId: 'b', stableIds: [], version: 4 } } } as ImportedGeometry
    expect(thumbnailKey(p, [body])).not.toBe(thumbnailKey(p, [remade]))
  })
})

// 11-02 live walk: Full Suite's 3D part showed twice on the Design home, once as its body row
// ("Extrude F1", a row saved before body rows named their part). One part, one card.
describe('the Design home lists each part once', () => {
  it('a body row an older project saved without its part id is that part, never a card of its own', () => {
    const project = {
      setups: [], modelItems: [{ id: 'legacy', name: 'Modeled Part' }],
      geometry: [row('body', 'model', { name: 'Extrude F1', modelBody: {} }), row('plate', 'stl', { name: 'Plate' })],
    } as never
    const cards = partsLibrary(project)
    expect(cards.map(c => c.name)).toEqual(['Modeled Part', 'Plate'])
    expect(cards[0].geometryIds).toEqual(['body'])
  })
})
