import { BufferGeometry, Float32BufferAttribute } from 'three'
import { frameRef } from '../../../lib/geometry/coordinateFrames'
import { OperationStockAuthority, type OperationStockInputs, type StockSurface } from '../../../lib/cam/operationStockAuthority'
import type { Project, ImportedGeometry } from '../../../types'

export const world = frameRef({ kind: 'world', projectEpoch: 'fixture-epoch', entityId: 'project-world', revision: 'scene-mm-v1' })
export function inputs(): OperationStockInputs {
  return { projectEpoch: world.projectEpoch, changeRevision: 1, setupId: 'setup', stockId: 'stock', frame: world,
    initial: { revision: 'initial', bounds: { minX: 10, minY: 20, minZ: 0, maxX: 12, maxY: 22, maxZ: 8 }, resolutionMm: 1, maxColumns: 100 },
    operations: [
      { id: 'first', enabled: true, stockId: 'stock', inputRevision: 'a', toolRevision: 'tool', removal: {
        status: 'ready', resultRevision: 'a', inputRevision: 'a', toolRevision: 'tool', frame: world,
        cuts: [{ cutter: { kind: 'flat', diameter: 40 }, move: { x0: 11, x1: 11, y0: 21, y1: 21, z0: 5, z1: 5 } }] } },
      { id: 'last', enabled: true, stockId: 'stock', inputRevision: 'b', toolRevision: 'tool', removal: {
        status: 'ready', resultRevision: 'b', inputRevision: 'b', toolRevision: 'tool', frame: world,
        cuts: [{ cutter: { kind: 'flat', diameter: 40 }, move: { x0: 11, x1: 11, y0: 21, y1: 21, z0: 3, z1: 3 } }] } },
      { id: 'canonical-end', enabled: false, stockId: 'stock', inputRevision: 'end', toolRevision: 'end', removal: { status: 'missing' } },
    ] }
}
export async function settle(authority: OperationStockAuthority, end = 'canonical-end') {
  const request = { beforeOperationId: end, frame: world, maxCellMm: Number.MAX_VALUE }
  for (let i = 0; i < 30; i++) {
    const read = authority.readBefore(request)
    if (read.status !== 'recomputing') {
      if (read.status !== 'ready') throw new Error(read.reason)
      return read
    }
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  throw new Error('Fixture did not settle')
}
export async function surface(): Promise<StockSurface> {
  const data = inputs(), authority = new OperationStockAuthority(() => data)
  const ready = await settle(authority)
  const read = authority.exportSurface(ready.token)
  if (read.status !== 'ready') throw new Error(read.reason)
  return read.surface
}
export function plane(z = 4) {
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new Float32BufferAttribute([0, 0, z, 2, 0, z, 2, 2, z, 0, 0, z, 2, 2, z, 0, 2, z], 3))
  return mesh
}
export function intendedProject(): Project {
  const positions = Array.from(plane().getAttribute('position').array)
  const geo = { id: 'part', name: 'Target', format: 'model', stockId: 'stock', modelItemId: 'item',
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    modelBody: { ref: { bodyId: 'body', version: 1 }, display: { positions, indices: [0, 1, 2, 3, 4, 5], normals: [],
      edgePositions: [], edgeOffsets: [], bbox: { min: [0, 0, 4], max: [2, 2, 4] } } },
  } as unknown as ImportedGeometry
  return { id: 'fixture-project', geometry: [geo], stocks: [{ id: 'stock' }], nests: [], activeSetupId: 'setup',
    modelItemPlacements: [{ modelItemId: 'item', position: { x: 10, y: 20, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }],
    setups: [{ id: 'setup', operations: [], wcs: { stockId: 'stock',
      origin: { x: 91, y: 67, z: 23 }, originBinding: { kind: 'stock_corner', stockId: 'stock', cornerIndex: 4 } } }],
  } as unknown as Project
}
