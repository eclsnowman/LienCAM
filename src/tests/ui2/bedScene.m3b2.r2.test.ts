// UI M3 lane B2, round 2: a right-click in the 3D view names the tree object under the pointer (a
// linked part, table gear on the bed, a hold-down, the setup's stock, or an unlinked part), so the
// view opens that object's own menu; and a fixture plate other gear is mated to shows its holes.
import { describe, expect, it, vi } from 'vitest'
import type { Project, Setup, WorkholdingInstance } from '../../types'
import type { PartLink } from '../../types/beds'
import { planBedScene } from '../../ui2/view/bedScene'
import { viewPickTarget } from '../../ui2/view/viewMenu'
import { drawMissingGear } from '../../ui2/view/gearDrawing'

vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined })

const zero = { x: 0, y: 0, z: 0 }
const setup = (id: string, extra: Partial<Setup> = {}): Setup =>
  ({ id, name: id, operations: [], notes: '', wcs: { origin: zero }, stock: {}, ...extra } as unknown as Setup)
const instance = (id: string, definitionId: string, extra: Partial<WorkholdingInstance> = {}): WorkholdingInstance => ({
  id, definitionId, definitionRevision: 1, setupScope: { kind: 'all' },
  worldPose: { position: zero, rotation: zero }, jointValuesMm: {}, ...extra,
})
const comp = (id: string, geometryId: string) => ({ id, name: id, geometryId, localPose: { position: zero, rotation: zero } })
const link: PartLink = { id: 'l1', partId: 'bracket', partKind: 'geometry', pose: { position: zero, rotation: zero }, turn: 'none' }

function project(extra: Partial<Project> = {}): Project {
  return {
    machine: { id: 'm', travel: { x: 600, y: 400, z: 100 } },
    activeSetupId: 'A',
    setups: [setup('A', { partLinks: [link] }), setup('B')],
    sceneStock: { mode: 'auto', autoStocks: [], fixedStocks: [] },
    stocks: [],
    geometry: [
      { id: 'bracket', name: 'Bracket', format: 'stl', position: zero, rotation: zero },
      { id: 'cover', name: 'Cover', format: 'stl', position: zero, rotation: zero },
      { id: 'vise-body', name: 'Vise', format: 'stl', position: zero, rotation: zero },
      { id: 'plate-body', name: 'Plate', format: 'stl', position: zero, rotation: zero,
        boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 100, z: 12 } } },
    ],
    workholding: {
      definitions: [
        { id: 'vise', revision: 1, name: 'Vise', kind: 'vise', components: [comp('body', 'vise-body')] },
        { id: 'plate', revision: 1, name: 'Fixture plate', kind: 'fixture', components: [comp('top', 'plate-body')] },
        { id: 'clamp', revision: 1, name: 'Clamp', kind: 'clamp', components: [comp('toe', 'toe-shape')] },
      ],
      instances: [
        instance('p1', 'plate'),
        instance('v1', 'vise', { tableMate: { target: { kind: 'grid-hole', hole: 'B2', onEquipmentId: 'p1' }, locked: true } }),
        instance('c1', 'clamp', { setupScope: { kind: 'setups', setupIds: ['A'] } }),
      ],
    },
    ...extra,
  } as unknown as Project
}

describe('right-click in the 3D view (UI M3 B2)', () => {
  it('names the linked part, table gear, a clamp, the stock and an unlinked part in the active setup', () => {
    const p = project()
    expect(viewPickTarget(p, { kind: 'part', id: 'bracket' })).toEqual({ kind: 'part-link', setupId: 'A', linkId: 'l1' })
    expect(viewPickTarget(p, { kind: 'part', id: 'vise-body' })).toEqual({ kind: 'table-item', bedId: 'bed-1', instanceId: 'v1', setupId: 'A' })
    expect(viewPickTarget(p, { kind: 'part', id: 'wh-clamp:c1/toe' })).toEqual({ kind: 'hold-down', setupId: 'A', instanceId: 'c1' })
    expect(viewPickTarget(p, { kind: 'stock', id: 's1' })).toEqual({ kind: 'stock', setupId: 'A' })
    expect(viewPickTarget(p, { kind: 'part', id: 'cover' })).toEqual({ kind: 'part', partId: 'cover', partKind: 'geometry' })
    expect(viewPickTarget(p, { kind: null, id: null })).toBeNull()
  })
})

describe('fixture plate holes (UI M3 B2)', () => {
  it('draws the hole grid on gear another piece of gear is mated to, and none when nothing sits on it', () => {
    const plan = planBedScene(project())
    expect(plan.holes).toEqual(expect.arrayContaining([{ x: 25, y: 25, z: 12 }, { x: 75, y: 75, z: 12 }]))
    const free = project()
    free.workholding!.instances[1] = instance('v1', 'vise')
    expect(planBedScene(free).holes).toEqual([])
  })
})

describe('gear placed from the Shop library or a machine kit (UI M3 B2)', () => {
  it('draws a workholding shape row the view does not have yet, from its cached STL, once', async () => {
    const drawn = new Set(['vise-body'])
    const added: string[] = []
    const vp = {
      hasPart: (id: string) => drawn.has(id),
      addSTL: async (_b: ArrayBuffer, id: string) => { drawn.add(id); added.push(id); return { min: zero, max: zero } },
      setPartWorkholding: () => undefined, setPartTransform: () => undefined, setSTLVisible: () => undefined,
      addBrepModel: () => undefined, addModelBody: () => undefined, removeSTL: () => undefined, partPointToScreen: () => null,
    }
    const p = project()
    const load = async (id: string) => (id === 'plate-body' ? new ArrayBuffer(84) : null)
    await drawMissingGear(vp, p, load)
    expect(added).toEqual(['plate-body'])
    await drawMissingGear(vp, p, load)
    expect(added).toEqual(['plate-body'])
  })
})
