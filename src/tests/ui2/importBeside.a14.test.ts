// Workflow review A-14: a second import landed on top of the first, at the same spot in the same
// setup and stock; the same file twice gave two identical rows stacked at one spot. Now an import
// into a setup that already holds parts lands to their right with a 10 mm gap, and a name the
// project already has gets " (2)".
import { beforeEach, describe, expect, it } from 'vitest'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const wf = await import('../../ui2/setup/setupWorkflow')
const { geometryWorldBounds } = await import('../../store/dispatchGeo')

const plate = (id: string, name: string): ImportedGeometry => ({
  id, name, filename: `${name}.dxf`, type: 'curves_2d', format: 'dxf', loaded: true,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 60, y: 40, z: 0 }, size: { x: 60, y: 40, z: 0 }, center: { x: 30, y: 20, z: 0 } },
  loops: [{ id: `${id}-l`, closed: true, type: 'contour', area: 2400, points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }] }],
} as unknown as ImportedGeometry)
const state = () => useCamStore.getState()
const geo = (id: string) => state().project.geometry.find(g => g.id === id)!

beforeEach(() => { state().newProject() })

describe('A-14 a second import lands beside the first', () => {
  it('the same DXF twice: the second sits 10 mm to the right, named "(2)"', () => {
    state().addGeometry(plate('a', 'bracket'))
    expect(wf.placeImportedParts([{ partId: 'a', partKind: 'geometry' }])).not.toBeNull()
    state().addGeometry(plate('b', 'bracket'))
    wf.placeImportedParts([{ partId: 'b', partKind: 'geometry' }])
    const a = geometryWorldBounds(geo('a'))!, b = geometryWorldBounds(geo('b'))!
    expect(b.min.x).toBeCloseTo(a.max.x + wf.IMPORT_GAP_MM, 6)
    expect(geo('b').name).toBe('bracket (2)')
    expect(geo('a').name).toBe('bracket')
    expect(state().project.setups).toHaveLength(1)
  })

  it('a third lands right of the second, named "(3)"', () => {
    for (const id of ['a', 'b', 'c']) { state().addGeometry(plate(id, 'bracket')); wf.placeImportedParts([{ partId: id, partKind: 'geometry' }]) }
    expect(geometryWorldBounds(geo('c'))!.min.x).toBeCloseTo(geometryWorldBounds(geo('b'))!.max.x + wf.IMPORT_GAP_MM, 6)
    expect(geo('c').name).toBe('bracket (3)')
  })

  it('the first import into an empty project stays where it is', () => {
    state().addGeometry(plate('a', 'bracket'))
    wf.placeImportedParts([{ partId: 'a', partKind: 'geometry' }])
    expect(geo('a').position.x).toBe(0)
  })
})
