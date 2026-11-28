// One Part type (WO-3356 wired): every part's record is a PartDefinition on Project.parts, its
// history the part's own document. Configurations are saved on it, a write-back from the part
// editor bumps its revision, removing the part removes it, and 2D/3D is derived, never stored.
// Old-fail: on the base, Project.parts does not exist and configurations live only in the session.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { buildPromotedSketchModelArchive } from '../../doc/promoteSketchModel'
import { definitionOfModelItem, partRecordOf } from '../../lib/project/parts'
import { wholeSketchOfRow, writePartSketchesToRow } from '../../store/slices/partEditor'
import { configState, resetConfigurations } from '../../ui2/model/configurations/state'
import { newConfiguration } from '../../ui2/model/configurations/actions'
import type { ImportedGeometry } from '../../types'

const base = useCamStore.getState()
beforeEach(() => resetConfigurations())
afterEach(() => { resetConfigurations(); useCamStore.setState(base, true) })
const state = () => useCamStore.getState()

const BBOX = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 }, size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 } }
const row = (): ImportedGeometry => ({
  id: 'r1', name: 'Plate', filename: '', type: 'curves_2d', format: 'sketch', loaded: true, partItemId: 'p1',
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: BBOX,
  layers2d: [{ id: 'L1', name: 'Layer 1', color: '#00ffff', visible: true }],
  loops: [{ id: 'a', layerId: 'L1', closed: true, type: 'contour', area: 100, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] }],
} as ImportedGeometry)

function seed(): void {
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [row()], modelItems: [{ id: 'p1', name: 'Plate', documentState: 'authored' }] } }))
}

describe('one Part type: the part record (WO-3356 PartDefinition)', () => {
  it('a part with no record reads as one configuration whose history is its own document', () => {
    seed()
    const r = partRecordOf(state().project, 'p1', 'Default')
    expect(r).toMatchObject({ id: 'p1', name: 'Plate', history: { modelItemId: 'p1' }, defaultConfigurationId: 'default', revision: 0 })
    expect(r.configurations).toHaveLength(1)
    expect(r, '2D or 3D is never stored on the record').not.toHaveProperty('definition')
    expect(definitionOfModelItem(state().project, 'p1'), 'derived from the rows: no body, so 2D').toBe('2d')
  })

  it('a new configuration is saved on the project, so undo and the project file carry it', () => {
    seed()
    const id = newConfiguration('p1')
    const record = state().project.parts?.find(p => p.id === 'p1')
    expect(record?.configurations.map(c => c.id)).toContain(id)
    expect(configState().parts.p1.configurations).toHaveLength(2)
    state().undo()
    expect(state().project.parts?.find(p => p.id === 'p1')?.configurations ?? [], 'undo takes it back').toHaveLength(0)
    expect(configState().parts.p1).toBeUndefined()
  })

  it("a write-back from the part editor is a change to the part's history: the revision goes up", async () => {
    seed()
    const bytes = (await buildPromotedSketchModelArchive(wholeSketchOfRow(row())!)).bytes
    expect(writePartSketchesToRow('p1', bytes)).toBe(true)
    expect(state().project.parts?.find(p => p.id === 'p1')?.revision).toBe(1)
    expect(writePartSketchesToRow('p1', bytes)).toBe(false)
    expect(state().project.parts?.find(p => p.id === 'p1')?.revision, 'nothing changed: same revision').toBe(1)
  })
})
