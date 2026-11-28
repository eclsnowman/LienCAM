import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// Review A-13: an imported OBJ could not be edited. Edit part had no entry for it and a
// double-click did nothing, because "Edit as model" took STEP and STL rows only. An OBJ is a mesh
// like an STL: its import already re-emits it as binary STL and caches those bytes under the row
// (objImporter.ts, importGeometryFile.ts). So an OBJ now takes the STL's own routes, end to end:
// - a prismatic OBJ wraps into an editable part (an item is minted, the row waits on it);
// - a curved OBJ (a plate with a dome) opens on the mesh route, and an edit made there
//   (Push/Pull of the top face) lands in the row's journal and replays on its bytes.
// Every step runs through the production entry points: the design tree's Edit as model gate (the
// row's context menu, built as DesignTree builds it), the store's wrapImportedGeometryAsModelItem
// and addMeshEdit. WO-3399 ports this ui/m2 test to main's routes.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

const cache = new Map<string, ArrayBuffer>()
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: async (id: string, buf: ArrayBuffer) => { cache.set(id, buf) },
  loadCachedSTL: async (id: string) => cache.get(id) ?? null,
  removeCachedSTL: async (id: string) => { cache.delete(id) },
}))

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, clear: () => memory.clear(), key: (i: number) => [...memory.keys()][i] ?? null,
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, String(v)) },
  removeItem: (k: string) => { memory.delete(k) },
} })

const { useCamStore } = await import('../../store')
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const { buildTreeContextMenu } = await import('../../lib/tree/treeContextMenu')
const { isWrappableGeometryRow, resolveOwningModelItemId } = await import('../../lib/cam/modelOrigin')
const { objToBinaryStl } = await import('../../lib/import/objImporter')
const { importStl } = await import('../../mesh/stl')
const { measureMesh } = await import('../../mesh/analysis')
const { unitCube } = await import('./fixtures')
const { buildStlModelBodyModel } = await import('../../components/model3d/workbench/stlModelBody')
const { planStlFeatureEdits } = await import('../../components/model3d/workbench/stlFeatureEdits')
import type { ImportedGeometry } from '../../types'
import type { MeshBuffers } from '../../mesh/types'

/** The mesh as Wavefront OBJ text: what an operator's mesh tool would save. */
function objText(mesh: MeshBuffers): string {
  const lines: string[] = ['# exported for review A-13']
  for (let i = 0; i < mesh.positions.length; i += 3) lines.push(`v ${mesh.positions[i]} ${mesh.positions[i + 1]} ${mesh.positions[i + 2]}`)
  for (let t = 0; t < mesh.indices.length; t += 3) lines.push(`f ${mesh.indices[t] + 1} ${mesh.indices[t + 1] + 1} ${mesh.indices[t + 2] + 1}`)
  return lines.join('\n')
}

/** Import the OBJ as the product does: parsed, re-emitted as binary STL, cached under the row. */
function importObj(id: string, mesh: MeshBuffers): ArrayBuffer {
  const { bytes } = objToBinaryStl(objText(mesh), `${id}.obj`)
  cache.set(id, bytes)
  const { min: [x0, y0, z0], max: [x1, y1, z1] } = measureMesh(importStl(bytes).mesh).bbox
  const row = {
    id, name: id, filename: `${id}.obj`, type: 'mesh', format: 'obj', loaded: true,
    boundingBox: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 }, size: { x: x1 - x0, y: y1 - y0, z: z1 - z0 },
      center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2 } },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  } as unknown as ImportedGeometry
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [...s.project.geometry, row] } }))
  return bytes
}

const state = () => useCamStore.getState()
const rowOf = (id: string) => state().project.geometry.find(g => g.id === id)!
/** The design tree's right-click menu on the row offers Edit as model (the targets DesignTree passes). */
const editAsModelOffered = (id: string) => buildTreeContextMenu({
  kind: 'geometry', geoId: id, canToggleVisibility: true, hidden: false,
  modelItemId: resolveOwningModelItemId(rowOf(id)), wrappable: isWrappableGeometryRow(rowOf(id)),
}).some(item => item.action === 'geo-edit-as-model')

beforeEach(() => {
  resetDocumentHolder()
  cache.clear()
  state().newProject()
  useCamStore.setState(s => ({ project: { ...s.project, setups: [], geometry: [], modelItems: [], modelItemPlacements: [] }, brepImportError: null }))
})

describe('review A-13: an OBJ part is edited the way an STL part is', () => {
  it('a prismatic OBJ offers Edit part and wraps into an editable part', async () => {
    importObj('box', unitCube(10))
    expect(editAsModelOffered('box'), 'Edit as model is offered on the OBJ row').toBe(true)
    const result = await state().wrapImportedGeometryAsModelItem('box')
    expect(result, `refused: ${state().brepImportError ?? ''}`).toMatchObject({ ok: true })
    const itemId = (result as { itemId?: string }).itemId
    expect(itemId).toBeTypeOf('string')
    expect((state().project.modelItems ?? []).map(m => m.id)).toEqual([itemId])
    expect(rowOf('box').pendingModelItemId).toBe(itemId)
  }, 60_000)

  it('a curved OBJ (a plate with a dome) opens on the mesh route and a Push/Pull of its plate top lands and replays', async () => {
    const yieldToRunner = () => new Promise<void>(resolve => setTimeout(resolve, 20))
    const stl = readFileSync(fixturePath(new URL('../fixtures/WO-2763/dome_on_plate.stl', import.meta.url)))
    const bytes = importObj('dome', importStl(stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength) as ArrayBuffer).mesh)
    expect(editAsModelOffered('dome')).toBe(true)
    const result = await state().wrapImportedGeometryAsModelItem('dome')
    expect(result, `refused: ${state().brepImportError ?? ''}`).toEqual({ ok: true })
    expect(state().modelStlGeoId, 'the OBJ is open on the mesh route').toBe('dome')
    await yieldToRunner()

    // the Model screen's Push/Pull plans on the row's own body and hands the store the edit
    const body = buildStlModelBodyModel({ geoId: 'dome', name: 'dome.obj', bytes, meshEdits: [] })
    const top = body.features.filter(f => f.target.family === 'flat' && f.target.face.plane.normal[2] > 0.999)
      .sort((a, b) => (b.target.family === 'flat' ? b.target.face.plane.point[2] : 0) - (a.target.family === 'flat' ? a.target.face.plane.point[2] : 0))[0]
    await yieldToRunner()
    const planned = planStlFeatureEdits(body, [{ tool: 'push-pull', feature: top, distanceMm: 3 }])
    if (!planned.ok) throw new Error(planned.reason)
    await yieldToRunner()
    await state().addMeshEdit('dome', planned.edits[0].edit)

    const journal = rowOf('dome').meshEdits ?? []
    expect(journal, 'the edit is in the OBJ row\'s journal').toHaveLength(1)
    await yieldToRunner()
    const replayed = buildStlModelBodyModel({ geoId: 'dome', name: 'dome.obj', bytes, meshEdits: journal })
    expect(measureMesh(replayed.mesh).volume, 'the replayed part grew').toBeGreaterThan(measureMesh(body.mesh).volume + 1)
  }, 240_000)
})
