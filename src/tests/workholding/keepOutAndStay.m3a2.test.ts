// UI M3 lane A2 (proof): a clamp's extra keep-out reaches the CAM keep-out (store/fixtureObstacles.ts
// resolveWorkholdingObstacles), and a clamp set to Stay keeps its pose when its stock edge moves
// (lib/workholding/clamps.ts followBoundaryClamps, the one the store runs after every change).
// Every expected place is worked out by hand in the comment beside it.

import { describe, expect, it } from 'vitest'
import { resolveWorkholdingObstacles } from '../../store/fixtureObstacles'
import { anchorOnBoundary, followBoundaryClamps, resolveClampBoundary } from '../../lib/workholding/clamps'
import type { LocalMesh, WorkholdingShapeReader } from '../../lib/workholding/shapes'
import type { ImportedGeometry, PhysicalStock, Project, Vec3, WorkholdingDefinition, WorkholdingInstance } from '../../types'

const ZERO = { x: 0, y: 0, z: 0 }

function boxLocal(min: Vec3, max: Vec3): LocalMesh {
  const positions: number[] = []
  for (const z of [min.z, max.z]) for (const y of [min.y, max.y]) for (const x of [min.x, max.x]) positions.push(x, y, z)
  return { positions, indices: [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5] }
}

function bounds(positions: ArrayLike<number>): number[] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], positions[i + k]); hi[k] = Math.max(hi[k], positions[i + k])
  }
  return [lo[0], hi[0], lo[1], hi[1], lo[2], hi[2]]
}

// The clamp body is 8 x 40 x 20: display X -4..4, Y -20..20, Z 0..20.
const row = {
  id: 'clamp-body', name: 'clamp-body', filename: 'clamp-body.stl', type: 'mesh', format: 'stl',
  boundingBox: { min: { x: -4, y: -20, z: 0 }, max: { x: 4, y: 20, z: 20 }, size: { x: 8, y: 40, z: 20 }, center: { x: 0, y: 0, z: 10 } },
  position: { x: 999, y: 0, z: 0 }, rotation: ZERO, loaded: true, workholding: true,
} as ImportedGeometry
const reader: WorkholdingShapeReader = { stl: async () => boxLocal({ x: -4, y: -20, z: 0 }, { x: 4, y: 20, z: 20 }), step: async () => null }
const CLAMP: WorkholdingDefinition = {
  id: 'def-clamp', revision: 1, name: 'Toe clamp', kind: 'clamp',
  components: [{ id: 'body', name: 'Body', geometryId: 'clamp-body', localPose: { position: ZERO, rotation: ZERO } }],
}

describe('UI M3 A2: a clamp\'s extra keep-out reaches CAM', () => {
  it('keep-out 3 mm adds the clamp box grown 3 mm all round (X -7..7, Y -23..23, Z -3..23)', async () => {
    const clamp: WorkholdingInstance = {
      id: 'clamp-1', definitionId: 'def-clamp', definitionRevision: 1, setupScope: { kind: 'all' },
      worldPose: { position: ZERO, rotation: ZERO }, jointValuesMm: {}, keepOutMm: 3,
    }
    const { meshes } = await resolveWorkholdingObstacles([row], [], [], reader, {
      workholding: { definitions: [CLAMP], instances: [clamp] }, setupId: 'A',
    })
    expect(meshes.map((m) => bounds(m.positions))).toEqual([
      [-4, 4, -20, 20, 0, 20],
      [-7, 7, -23, 23, -3, 23],
    ])
  })
})

describe('UI M3 A2: Follow or Stay when the stock changes', () => {
  // Stock X 0..100, Y 0..50, Z 0..10; its outline runs from (0, 0) along +X first, 300 mm round.
  const stockAt = (x: number) => ({
    id: 'stock-1', name: 'Stock', mode: 'explicit', position: { x, y: 0, z: 0 }, bounds: { size: { x: 100, y: 50, z: 10 } },
  } as unknown as PhysicalStock)

  function projectWith(follow: boolean | undefined, stockX: number): Project {
    const before = { geometry: [row], modelItemPlacements: [], stocks: [stockAt(0)], workholding: undefined } as unknown as Project
    const edge = resolveClampBoundary(before, { kind: 'stock', id: 'stock-1', loopId: 'outline' })!
    // A quarter round (75 mm): on the Y-min side at (75, 0).
    const { placement, worldPose } = anchorOnBoundary(edge, 0.25, 0, 0)
    const clamp: WorkholdingInstance = {
      id: 'clamp-1', definitionId: 'def-clamp', definitionRevision: 1, setupScope: { kind: 'all' },
      worldPose, jointValuesMm: {}, placement: follow === undefined ? placement : { ...placement, follow },
    }
    return { ...before, stocks: [stockAt(stockX)], workholding: { definitions: [CLAMP], instances: [clamp] } } as unknown as Project
  }

  it('Follow (the default) moves the clamp 40 mm with the stock; Stay keeps it where it was', () => {
    const followed = followBoundaryClamps(projectWith(undefined, 40))!.instances[0].worldPose.position
    expect(followed.x).toBeCloseTo(115, 9)
    const stayed = followBoundaryClamps(projectWith(false, 40))!.instances[0].worldPose.position
    expect(stayed.x).toBeCloseTo(75, 9)
    expect(stayed.y).toBeCloseTo(0, 9)
  })
})
