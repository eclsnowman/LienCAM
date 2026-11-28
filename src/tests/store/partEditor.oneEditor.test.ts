// One part editor: what the part editor writes back for CAM. A part's sketches bake onto its 2D
// row with the SAME layer ids (WO-3357's Finish rule), so the loops Setup and Toolpath picked stay
// linked after the part is edited in the part editor.
import { afterEach, describe, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { buildPromotedSketchModelArchive } from '../../doc/promoteSketchModel'
import { sketchesOfArchive, wholeSketchOfRow, writePartSketchesToRow } from '../../store/slices/partEditor'
import type { ImportedGeometry, Loop2D } from '../../types'

const base = useCamStore.getState()
afterEach(() => { useCamStore.setState(base, true) })
const state = () => useCamStore.getState()

const BBOX = { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 40, z: 0 }, size: { x: 40, y: 40, z: 0 }, center: { x: 20, y: 20, z: 0 } }
const square = (id: string, layerId: string, x: number): Loop2D => ({
  id, layerId, closed: true, type: 'contour', area: 100,
  points: [{ x, y: 0 }, { x: x + 10, y: 0 }, { x: x + 10, y: 10 }, { x, y: 10 }],
})
const row = (): ImportedGeometry => ({
  id: 'mount', name: 'Mount', filename: 'mount.svg', type: 'curves_2d', format: 'svg', loaded: true, partItemId: 'p1',
  position: { x: -80, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: BBOX,
  layers2d: [{ id: 'color-0', name: 'Layer 1', color: '#00ffff', visible: true }, { id: 'color-1', name: 'Layer 2', color: '#ff00ff', visible: true }],
  loops: [square('h1', 'color-0', 0), square('o1', 'color-1', 20)],
} as ImportedGeometry)

describe('one part editor: Done writes the part back for CAM', () => {
  it("a drawing's whole sketch keeps every layer id, in the part's own coordinates", () => {
    const sk = wholeSketchOfRow(row())!
    expect(sk.layers.map(l => l.id)).toEqual(['color-0', 'color-1'])
    // the row sits at x = -80 on the bed; the sketch is in the part's own space
    const xs = sk.entities.flatMap(e => e.kind === 'line' ? [e.start.x, e.end.x] : [])
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0)
  })

  it('an edited sketch bakes onto the same row with the same layer ids; an unchanged one writes nothing', async () => {
    useCamStore.setState(s => ({ project: { ...s.project, geometry: [row()], modelItems: [{ id: 'p1', name: 'Mount', documentState: 'authored' }] } }))
    const sk = wholeSketchOfRow(row())!
    const bytes = (await buildPromotedSketchModelArchive(sk)).bytes
    expect(sketchesOfArchive(bytes)).toHaveLength(1)
    expect(writePartSketchesToRow('p1', bytes)).toBe(true)
    const after = state().project.geometry.find(g => g.id === 'mount')!
    expect(after.layers2d?.map(l => l.id)).toEqual(['color-0', 'color-1'])
    expect(new Set(after.loops?.map(l => l.layerId))).toEqual(new Set(['color-0', 'color-1']))
    expect(after.loops?.filter(l => l.closed)).toHaveLength(2)
    expect(writePartSketchesToRow('p1', bytes), 'nothing changed: nothing written').toBe(false)
  })

  it('a part drawn in the part editor with no 2D row yet gets one, so CAM can cut it', async () => {
    useCamStore.setState(s => ({ project: { ...s.project, geometry: [], modelItems: [{ id: 'p2', name: 'Bracket', documentState: 'authored' }] } }))
    const sk = wholeSketchOfRow({ ...row(), partItemId: 'p2' })!
    expect(writePartSketchesToRow('p2', (await buildPromotedSketchModelArchive(sk)).bytes)).toBe(true)
    const made = state().project.geometry.find(g => g.partItemId === 'p2')
    expect(made?.name).toBe('Bracket')
    expect(made?.loops?.length).toBe(2)
  })

  // 11-02 live walk (Architect's conditions): Done with no edits changes nothing, 2D and 3D alike.
  // A 3D part's Done used to add a second, 2D copy of the part (a new "sketch" row named after it).
  describe('Done with no edits leaves the project unchanged', () => {
    const ids = () => state().project.geometry.map(g => g.id)
    const body = (over: Partial<ImportedGeometry>): ImportedGeometry =>
      ({ id: 'body', name: 'Extrude F1', filename: '', type: 'mesh', format: 'model', loaded: true, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: BBOX, ...over }) as ImportedGeometry

    it('a 2D part: same geometry ids, same row count', async () => {
      useCamStore.setState(s => ({ project: { ...s.project, geometry: [row()], modelItems: [{ id: 'p1', name: 'Mount', documentState: 'authored' }] } }))
      const bytes = (await buildPromotedSketchModelArchive(wholeSketchOfRow(row())!)).bytes
      writePartSketchesToRow('p1', bytes) // the open put the history's sketch on the row
      const before = ids()
      expect(writePartSketchesToRow('p1', bytes)).toBe(false)
      expect(ids()).toEqual(before)
    })

    it.each([
      ['a 3D part whose body row names it', 'p3', { modelItemId: 'p3' }],
      ['a 3D part saved before body rows named their part', 'legacy', {}],
    ])('%s: no 2D copy is added', async (_name, id, over) => {
      useCamStore.setState(s => ({ project: { ...s.project, geometry: [body(over as Partial<ImportedGeometry>)], modelItems: [{ id, name: 'Modeled Part', documentState: 'authored' }] } }))
      const bytes = (await buildPromotedSketchModelArchive(wholeSketchOfRow({ ...row(), partItemId: id })!)).bytes
      expect(writePartSketchesToRow(id, bytes)).toBe(false)
      expect(ids(), 'same geometry ids, same row count').toEqual(['body'])
    })
  })
})
