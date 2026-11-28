// Design parts (lane D1), the pure half: a Design part's 2D row counts as that part (not as an
// imported drawing or an old sketch), a drawing's outlines group into one island per part, a
// split keeps every loop id, and operations follow the loops they cut.
import { makeSketchLayer } from '../../lib/sketch/layers'
import { describe, expect, it } from 'vitest'
import type { ImportedGeometry, Loop2D, Operation, Project, Setup } from '../../types'
import { canSplitRow, islandsOf, partsOf, profileRowOfPart, retargetOperations, splitRow } from '../../lib/project/parts'

const square = (id: string, x: number, y: number, size: number, layerId = 'L0', type: Loop2D['type'] = 'contour'): Loop2D => ({
  id, layerId, closed: true, type, area: size * size,
  points: [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }],
})
const line = (id: string, x: number, y: number): Loop2D => ({
  id, layerId: 'L0', closed: false, type: 'open', area: 0, points: [{ x, y }, { x: x + 1, y }],
})
const row = (id: string, format: ImportedGeometry['format'], extra: Partial<ImportedGeometry> = {}): ImportedGeometry => ({
  id, name: id, filename: '', type: 'curves_2d', format,
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 }, size: { x: 0, y: 0, z: 0 }, center: { x: 0, y: 0, z: 0 } },
  position: { x: 5, y: 6, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
  layers2d: [{ id: 'L0', name: 'Layer 0', color: '#fff', visible: true }],
  ...extra,
})
const project = (geometry: ImportedGeometry[], extra: Partial<Project> = {}) => ({
  geometry,
  modelItems: [{ id: 'part-1', name: 'Bracket', sketchPlane: 'xz' as const }],
  workholding: { definitions: [], instances: [] },
  ...extra,
}) as unknown as Project

describe('Design parts D1: a 2D part is its model item, with its sketch row', () => {
  it('lists a tagged sketch row under its part, never again as an old sketch or a drawing', () => {
    const p = project([
      row('part-1-row', 'sketch', { partItemId: 'part-1' }),
      row('drawing', 'dxf'),
      row('old-sketch', 'sketch'),
    ])
    expect(partsOf(p).map(v => [v.id, v.source, v.definition, v.geometryIds.join(',')])).toEqual([
      ['part-1', 'model-item', '2d', 'part-1-row'],
      ['drawing', 'geometry', '2d', 'drawing'],
      ['old-sketch/L0', 'sketch-layer', '2d', 'old-sketch'],
    ])
    expect(partsOf(p)[0].sketchPlane).toBe('xz')
    expect(profileRowOfPart(p, 'part-1')?.id).toBe('part-1-row')
  })

  it('a part reads 3D once its model has a body, same id, and its body row comes first', () => {
    const p = project([
      row('part-1-row', 'sketch', { partItemId: 'part-1' }),
      row('body', 'model', { modelItemId: 'part-1', modelBody: {} as ImportedGeometry['modelBody'] }),
    ])
    expect(partsOf(p)[0]).toMatchObject({ id: 'part-1', definition: '3d', geometryIds: ['body', 'part-1-row'] })
  })
})

describe('Design parts D1: Split into parts', () => {
  // Two plates side by side; the left one has a hole with a small island inside it and an
  // engraving line; one loose line outside both.
  const loops = [
    square('left', 0, 0, 100),
    square('right', 200, 0, 50),
    square('hole', 10, 10, 40, 'L0', 'hole'),
    square('island', 20, 20, 10),
    line('engrave', 70, 70),
    line('loose', 500, 500),
  ]

  it('groups outlines into islands: holes go with their outline, an island in a hole is its own part', () => {
    const { islands, loose } = islandsOf(loops)
    expect(islands.map(i => [i.outer.id, i.loops.map(l => l.id)])).toEqual([
      ['left', ['left', 'hole', 'engrave']],
      ['right', ['right']],
      ['island', ['island']],
    ])
    expect(loose.map(l => l.id)).toEqual(['loose'])
  })

  it('splits a drawing into one row per outline, keeping loop ids, pose and layers, dropping stored sketches', () => {
    const drawing = row('dxf-1', 'dxf', { loops, sketches: [] })
    expect(canSplitRow(drawing)).toBe(true)
    const rows = splitRow(drawing, ['r2', 'r3'], n => `Bracket ${n}`)
    expect(rows.map(r => [r.id, r.name, (r.loops ?? []).map(l => l.id)])).toEqual([
      ['dxf-1', 'dxf-1', ['left', 'hole', 'engrave', 'loose']],
      ['r2', 'Bracket 2', ['right']],
      ['r3', 'Bracket 3', ['island']],
    ])
    expect(rows[1].position).toEqual({ x: 5, y: 6, z: 0 })
    expect(rows[1].boundingBox.size).toEqual({ x: 50, y: 50, z: 0 })
    expect(rows[1].layers2d?.map(l => l.id)).toEqual(['L0'])
    expect(rows.every(r => r.sketches === undefined)).toBe(true)
  })

  it('offers no split for one outline, or for a sketch with typed dimensions', () => {
    expect(canSplitRow(row('one', 'dxf', { loops: [square('a', 0, 0, 10)] }))).toBe(false)
    const dimensioned = row('sk', 'sketch', {
      loops,
      sketches: [{ id: 's', layers: [makeSketchLayer('L0', 'L0')], currentLayerId: 'L0', entities: [], constraints: [], dimensions: [{} as never], solveStatus: null }],
    })
    expect(canSplitRow(dimensioned)).toBe(false)
  })
})

describe('Design parts D1: operations follow the loops they cut', () => {
  const op = (id: string, geometryId: string, picks: string[]): Operation => ({
    id, name: id, type: 'contour_2d', enabled: true, status: 'ready', toolId: 't', geometrySelections: picks,
    params: { geometryId }, toolpathMoves: [{ type: 'rapid', x: 0, y: 0, z: 5 }],
  }) as unknown as Operation
  const setups = [{
    id: 's1', operations: [
      op('moves', 'dxf-1', ['right']),
      op('stays', 'dxf-1', ['left']),
      op('both', 'dxf-1', ['left', 'right']),
      op('whole', 'dxf-1', ['dxf-1']),
      op('other', 'elsewhere', ['x']),
    ],
  }] as unknown as Setup[]

  it('points a one-outline operation at its new row, keeps its toolpath, and outdates mixed or whole-row picks', () => {
    const after = retargetOperations(setups, 'dxf-1', new Map([['right', 'r2']]))[0].operations
    const byId = new Map(after.map(o => [o.id, o]))
    expect(byId.get('moves')!.params.geometryId).toBe('r2')
    expect(byId.get('moves')!.status).toBe('ready')
    expect(byId.get('moves')!.toolpathMoves).toHaveLength(1)
    expect(byId.get('stays')).toBe(setups[0].operations[1])
    expect(byId.get('both')!.status).toBe('outdated')
    expect(byId.get('whole')!.status).toBe('outdated')
    expect(byId.get('other')).toBe(setups[0].operations[4])
  })
})
