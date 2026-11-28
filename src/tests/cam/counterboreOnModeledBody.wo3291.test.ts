import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs'
import { typedMock } from '../support/typedMock'
import { afterEach, expect, it, vi } from 'vitest'
import { createLocalGeomService } from '../../geom'
import { resetDocumentHolder } from '../../doc/documentHolder'
import { useCamStore } from '../../store'
import { __setModelBodyHeadlessClientFactoryForTests, readModelBodyBoreFeatureResult } from '../../lib/cam/modelBodyHoleRecognition'
import { deriveModelBodyBoreCandidates, deriveModelBodyBoreTarget } from '../../lib/cam/modelBodyDerive'
import { geometry, placement, snapshots, verdicts } from '../fixtures/WO-3169/fixture'
import { bindModelBodyFeatures } from '../../lib/geometry/partFeatureBinding'


const stepBytes = new Map<string, ArrayBuffer>()
vi.mock('../../lib/stepCache', async original => typedMock<typeof import('../../lib/stepCache')>({
  ...await original<typeof import('../../lib/stepCache')>(),
  cacheStep: async (id: string, bytes: ArrayBuffer) => { stepBytes.set(id, bytes) },
  loadCachedStep: async (id: string) => stepBytes.get(id) ?? null,
}))
afterEach(() => {
  __setModelBodyHeadlessClientFactoryForTests(null)
  resetDocumentHolder()
  stepBytes.clear()
})

it('Detect holes after Edit as model includes both measured counterbore walls', async () => {
  useCamStore.getState().newProject()
  __setModelBodyHeadlessClientFactoryForTests(() => createLocalGeomService())
  const bytes = readFileSync(fixturePath('src/tests/fixtures/WO-2757/stepped_holes.step'))
  stepBytes.set('step', bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  const step = { ...geometry(), id: 'step', type: 'brep' as const, format: 'step' as const,
    modelBody: undefined, modelItemId: undefined, name: 'stepped_holes.step' }
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [step] } }))
  const converted = await useCamStore.getState().wrapImportedGeometryAsModelItem('step')
  expect(converted.ok).toBe(true)
  useCamStore.getState().syncModelBodies({ modelItemId: converted.itemId!,
    live: [{ bodyId: 'IMP1', lineageId: 'IMP1', name: 'Stepped holes' }],
    derived: [{ bodyId: 'IMP1', lineageId: 'IMP1', version: 2, stableIds: [], display: geometry().modelBody!.display! }] })
  const geo = useCamStore.getState().project.geometry.find(g => g.modelBody)!
  const result = await readModelBodyBoreFeatureResult(geo.modelBody!.ref.bodyId, converted.itemId!)
  const unsupported: string[] = []
  const candidates = deriveModelBodyBoreCandidates(geo, useCamStore.getState().project.modelItemPlacements ?? [], result, unsupported)
  const rows = candidates.map(c => ({ diameter: Number(c.derived.cylinder.diameter.toFixed(3)),
    topZ: Number(c.derived.cylinder.topZ.toFixed(3)), bottomZ: Number(c.derived.cylinder.bottomZ.toFixed(3)),
    center: c.derived.cylinder.center.map(n => Number(n.toFixed(3))) }))
  writeFileSync('.test-scratch/src/tests/evidence/WO-3291/detection.json', JSON.stringify({ rows, unsupported, verdicts: result.verdicts }, null, 2))
  expect(rows).toContainEqual({ diameter: 11, topZ: 15, bottomZ: 8.5, center: [15, 20] })
  expect(rows).toContainEqual({ diameter: 6.6, topZ: 8.5, bottomZ: 0, center: [15, 20] })
  expect(rows).toHaveLength(4)
  expect(unsupported).toEqual([])
  const placements = useCamStore.getState().project.modelItemPlacements ?? []
  // Saved bindings must re-derive the same wall, including after a modal reopen.
  for (const candidate of candidates) {
    const binding = candidate.binding
    expect(deriveModelBodyBoreTarget(geo, placements, binding.faceStableId,
      result.snapshots[binding.faceStableId], result.verdicts, binding.wallRim, result.snapshots))
      .toEqual(candidate.derived)
  }
  expect(candidates.filter(c => c.derived.cylinder.center[0] === 15)
    .every(c => c.binding.wallRim === true)).toBe(true)
  expect(rows.filter(r => r.center[0] !== 15)).toEqual([
    { diameter: 5, topZ: 15, bottomZ: 0, center: [55, 20] },
    { diameter: 6.6, topZ: 15, bottomZ: 0, center: [35, 20] },
  ])
}, 60000)

it('keeps seam aliases from duplicating a discovered counterbore wall', () => {
  const v = verdicts()[0]
  const counterbore = { ...v, featureClass: 'counterboreStack' as const,
    faceIds: ['major', 'wall-a', 'wall-a-seam'], counterboreFaceIds: ['major'],
    params: { ...v.params, counterboreDiameter: 12, counterboreDepth: 2 } }
  const result = bindModelBodyFeatures({ binderVersion: 'test', route: 'transient',
    modelItemId: 'legacy', bodyId: 'F1', revision: 0 }, [counterbore], {
    ...snapshots,
    'wall-a': { ...snapshots['wall-a'], centroid: [10, 12, 6], area: 32 * Math.PI },
    'wall-a-seam': { ...snapshots['wall-a'], centroid: [10, 12, 6], area: 32 * Math.PI },
    major: { ...snapshots['wall-a'], radius: 6, centroid: [10, 12, 9], area: 24 * Math.PI },
  })
  const candidates = deriveModelBodyBoreCandidates(geometry(), [placement], result)
  expect(candidates.map(c => c.derived.cylinder.diameter)).toEqual([12, 8])
})