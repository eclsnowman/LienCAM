// UI M3 lane A2 (proof): the keep-out CAM is given follows each setup's vise opening, gear turned
// off in a setup, and the bed the gear is on - through the existing store entry point
// (store/fixtureObstacles.ts resolveWorkholdingObstacles). A project with none of the new fields
// keeps today's keep-out.
//
// Shapes are plain boxes served through the resolver's reader seam; every expected place is worked
// out by hand in the comment beside it.

import { describe, expect, it } from 'vitest'
import { resolveWorkholdingObstacles } from '../../store/fixtureObstacles'
import type { LocalMesh, WorkholdingShapeReader } from '../../lib/workholding/shapes'
import type { ImportedGeometry, Setup, Vec3, WorkholdingDefinition, WorkholdingInstance, WorkholdingModel } from '../../types'
import type { Bed } from '../../types/beds'
const ZERO = { x: 0, y: 0, z: 0 }

function boxLocal(min: Vec3, max: Vec3): LocalMesh {
  const positions: number[] = []
  for (const z of [min.z, max.z]) for (const y of [min.y, max.y]) for (const x of [min.x, max.x]) positions.push(x, y, z)
  return { positions, indices: [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5] }
}

function xRange(positions: ArrayLike<number>): [number, number] {
  let lo = Infinity, hi = -Infinity
  for (let i = 0; i < positions.length; i += 3) { lo = Math.min(lo, positions[i]); hi = Math.max(hi, positions[i]) }
  return [lo, hi]
}

// Every body is 8 x 40 x 20, display frame X -4..4, Y -20..20, Z 0..20.
function row(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl',
    boundingBox: { min: { x: -4, y: -20, z: 0 }, max: { x: 4, y: 20, z: 20 }, size: { x: 8, y: 40, z: 20 }, center: { x: 0, y: 0, z: 10 } },
    position: { x: 999, y: 0, z: 0 }, rotation: ZERO, loaded: true, workholding: true,
  } as ImportedGeometry
}

const BOX = boxLocal({ x: -4, y: -20, z: 0 }, { x: 4, y: 20, z: 20 })
const reader: WorkholdingShapeReader = { stl: async () => BOX, step: async () => null }

// Instance at X -40 (the fixed body), jaw local X 38, slide +X:
// opening 20 -> jaw centre X -40 + 38 + 20 = 18 (X 14..22); opening 50 -> X 48 (X 44..52).
const VISE: WorkholdingDefinition = {
  id: 'def-vise', revision: 1, name: 'Vise', kind: 'vise',
  components: [
    { id: 'fixed', name: 'Fixed', geometryId: 'vise-fixed', localPose: { position: ZERO, rotation: ZERO } },
    {
      id: 'moving', name: 'Jaw', geometryId: 'vise-jaw', localPose: { position: { x: 38, y: 0, z: 0 }, rotation: ZERO },
      joint: { kind: 'linear', axis: { x: 1, y: 0, z: 0 }, minMm: 0, maxMm: 100, closedAtMm: 0 },
    },
  ],
}

function vise(opening: number, extra: Partial<WorkholdingInstance> = {}): WorkholdingInstance {
  return {
    id: 'vise-1', definitionId: 'def-vise', definitionRevision: 1, setupScope: { kind: 'all' },
    worldPose: { position: { x: -40, y: 0, z: 0 }, rotation: ZERO }, jointValuesMm: { moving: opening }, ...extra,
  }
}

const setup = (id: string, extra: Partial<Setup> = {}): Setup =>
  ({ id, name: id, operations: [], notes: '', wcs: { stockId: 'stock-1' }, ...extra } as unknown as Setup)
const model = (instances: WorkholdingInstance[]): WorkholdingModel => ({ definitions: [VISE], instances })
const geometry = [row('vise-fixed'), row('vise-jaw')]

async function jawX(setups: Setup[] | undefined, setupId: string, instances: WorkholdingInstance[], beds?: Bed[]) {
  const { meshes } = await resolveWorkholdingObstacles(geometry, [], [], reader, {
    workholding: model(instances), setupId, ...(setups ? { setups } : {}), ...(beds ? { beds } : {}),
  })
  return meshes.map((m) => xRange(m.positions))
}

describe('UI M3 A2: table gear follows its bed and each setup\'s opening', () => {
  it('a project with none of the new fields keeps today\'s keep-out, setups passed or not', async () => {
    const today = await jawX(undefined, 'A', [vise(20)])
    expect(today).toEqual([[-44, -36], [14, 22]])
    expect(await jawX([setup('A'), setup('B')], 'A', [vise(20)])).toEqual(today)
    expect(await jawX([setup('A'), setup('B')], 'B', [vise(20)])).toEqual(today)
  })

  it('setup B opens the vise to 50 (jaw X 44..52) while setup A keeps the vise\'s own 20 (X 14..22)', async () => {
    const setups = [setup('A'), setup('B', { gear: [{ equipmentId: 'vise-1', jointValuesMm: { moving: 50 } }] })]
    expect(await jawX(setups, 'A', [vise(20)])).toEqual([[-44, -36], [14, 22]])
    expect(await jawX(setups, 'B', [vise(20)])).toEqual([[-44, -36], [44, 52]])
  })

  it('gear turned off in setup B is not kept clear of there, and still is in A', async () => {
    const setups = [setup('A'), setup('B', { gear: [{ equipmentId: 'vise-1', off: true }] })]
    expect(await jawX(setups, 'A', [vise(20)])).toEqual([[-44, -36], [14, 22]])
    expect(await jawX(setups, 'B', [vise(20)])).toEqual([])
  })

  it('gear on bed 2 is not on bed 1\'s table', async () => {
    const setups = [setup('A'), setup('B')]
    const beds: Bed[] = [
      { id: 'b1', name: 'Bed 1', setupIds: ['A'], tableItemIds: [] },
      { id: 'b2', name: 'Bed 2', setupIds: ['B'], tableItemIds: ['vise-1'] },
    ]
    expect(await jawX(setups, 'A', [vise(20)], beds)).toEqual([])
    expect(await jawX(setups, 'B', [vise(20)], beds)).toEqual([[-44, -36], [14, 22]])
  })

})
