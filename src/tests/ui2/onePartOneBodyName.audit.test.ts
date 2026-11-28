// Part editor audit (11-04), item (c), Architect YES as a label change: the Parts list named a new
// part's only body "Part 2 - Extrude F1". A part with ONE body is named by the part alone; with two
// or more bodies each row keeps its feature suffix. Display only: the stored names never change.
import { describe, expect, it } from 'vitest'
import { geometryDisplayName } from '../../lib/operatorLabels'
import { useCamStore } from '../../store'
import { buildSetupBrowserModel } from '../../store/slices/setup'
import type { ImportedGeometry, Project } from '../../types'

const items = [{ id: 'p2', name: 'Part 2' }, { id: 'p3', name: 'Part 3' }]
const body = (id: string, name: string, modelItemId: string) => ({ id, name, format: 'model', modelItemId })

describe('a part with one body is named by the part', () => {
  const rows = [body('a', 'Extrude F1', 'p2'), body('b', 'Extrude F1', 'p3'), body('c', 'Extrude F2', 'p3'), { id: 'd', name: 'Plate.step', format: 'step' }]

  it('one body: the part name; two bodies: each keeps its feature', () => {
    expect(geometryDisplayName(rows[0], items, rows)).toBe('Part 2')
    expect(geometryDisplayName(rows[1], items, rows)).toBe('Part 3 - Extrude F1')
    expect(geometryDisplayName(rows[2], items, rows)).toBe('Part 3 - Extrude F2')
    expect(geometryDisplayName(rows[3], items, rows)).toBe('Plate.step')
  })

  it('never rewrites the stored name, and without the rows reads as before', () => {
    expect(rows[0].name).toBe('Extrude F1')
    expect(geometryDisplayName(rows[0], items)).toBe('Part 2 - Extrude F1')
  })
})

describe('the Setup Parts list', () => {
  it('names a new part\'s only body by the part (fails before the fix: "Part 2 - Extrude F1")', () => {
    const base = useCamStore.getState().project
    const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 }, size: { x: 1, y: 1, z: 1 }, center: { x: 0, y: 0, z: 0 } }
    const project = { ...base, modelItems: items, geometry: [{ ...body('a', 'Extrude F1', 'p2'), boundingBox: box } as unknown as ImportedGeometry] } as Project
    const names = (rows: readonly { name: string; refId?: string; children?: readonly unknown[] }[]): string[] =>
      rows.flatMap(r => [r.name, ...names((r.children ?? []) as never)])
    expect(names(buildSetupBrowserModel(project).parts as never)).toContain('Part 2')
    expect(names(buildSetupBrowserModel(project).parts as never)).not.toContain('Part 2 - Extrude F1')
  })
})
