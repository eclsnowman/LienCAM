// UI M3 lane C1 evidence and tests: Shop library entries made of boxes, as a .workholding.json file
// holds them (each shape a binary STL, base64): a 150 mm vise with a moving jaw, a fixture plate,
// and a toe clamp.
import { WORKHOLDING_FILE_FORMAT, WORKHOLDING_FILE_VERSION, type WorkholdingFile } from '../../../lib/workholding/reuse'
import type { WorkholdingComponent, WorkholdingDefinition } from '../../../types'
import type { ShopItem } from '../../../ui2/shop-library/library'

type V = [number, number, number]

/** A binary STL of the box [lo, hi], base64. */
export function boxStl(lo: V, hi: V): string {
  const [x0, y0, z0] = lo
  const [x1, y1, z1] = hi
  const p: V[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
  const buf = new ArrayBuffer(84 + faces.length * 50)
  const view = new DataView(buf)
  view.setUint32(80, faces.length, true)
  faces.forEach((f, t) => f.forEach((corner, k) => p[corner].forEach((v, a) => view.setFloat32(84 + t * 50 + 12 + k * 12 + a * 4, v, true))))
  let raw = ''
  for (const b of new Uint8Array(buf)) raw += String.fromCharCode(b)
  return btoa(raw)
}

const pose = (x = 0, y = 0, z = 0) => ({ position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 } })

function file(definition: WorkholdingDefinition, shapes: Record<string, string>, placedAt?: WorkholdingFile['placedAt']): WorkholdingFile {
  return {
    format: WORKHOLDING_FILE_FORMAT,
    version: WORKHOLDING_FILE_VERSION,
    definition,
    shapes: Object.fromEntries(Object.entries(shapes).map(([k, stl]) => [k, { name: k, stl }])),
    ...(placedAt ? { placedAt } : {}),
  }
}

/** A 150 mm vise: body, fixed jaw, and a jaw that slides along +X from 0 to 150 mm. Shapes are
 *  drawn recentred (centre X/Y, bottom Z), so each component's pose puts its box back. */
export function viseFile(name = 'Vise 150'): WorkholdingFile {
  const components: WorkholdingComponent[] = [
    { id: 'body', name: 'Body', geometryId: 'body', localPose: pose(0, 0, 0) },
    { id: 'fixed', name: 'Fixed jaw', geometryId: 'fixed', localPose: pose(-110, 0, 60) },
    {
      id: 'moving', name: 'Moving jaw', geometryId: 'moving', localPose: pose(-60, 0, 60),
      joint: { kind: 'linear', axis: { x: 1, y: 0, z: 0 }, minMm: 0, maxMm: 150, closedAtMm: 0 },
    },
  ]
  return file(
    { id: 'def-vise', revision: 1, name, kind: 'vise', components },
    { body: boxStl([0, 0, 0], [260, 150, 60]), fixed: boxStl([0, 0, 0], [30, 150, 40]), moving: boxStl([0, 0, 0], [40, 150, 40]) },
    { worldPose: pose(180, 130, 0), jointValuesMm: { moving: 84 } },
  )
}

export function plateFile(name = 'Fixture plate 400'): WorkholdingFile {
  return file(
    { id: 'def-plate', revision: 1, name, kind: 'fixture', components: [{ id: 'plate', name: 'Plate', geometryId: 'plate', localPose: pose() }] },
    { plate: boxStl([0, 0, 0], [400, 300, 19]) },
    { worldPose: pose(200, 150, 0), jointValuesMm: {} },
  )
}

export function clampFile(name = 'Toe clamp M8'): WorkholdingFile {
  return file(
    { id: 'def-clamp', revision: 1, name, kind: 'clamp', components: [{ id: 'clamp', name: 'Clamp', geometryId: 'clamp', localPose: pose() }] },
    { clamp: boxStl([0, 0, 0], [60, 20, 25]) },
  )
}

export function shopItem(id: string, f: WorkholdingFile, addedAt = '2026-10-30T12:00:00.000Z'): ShopItem {
  return { id, name: f.definition.name, kind: f.definition.kind, file: f, addedAt }
}

/** The library the pictures and tests start from. */
export function sampleShop(): ShopItem[] {
  return [
    shopItem('shop-vise-150', viseFile()),
    shopItem('shop-vise-100', viseFile('Vise 100 (drill press)')),
    shopItem('shop-plate', plateFile()),
    shopItem('shop-clamp', clampFile()),
    shopItem('shop-strap', clampFile('Strap clamp 120')),
  ]
}
