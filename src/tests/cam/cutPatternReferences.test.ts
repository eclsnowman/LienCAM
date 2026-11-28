// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

let cachedStepBytes: ArrayBuffer | null = null
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => cachedStepBytes),
  removeCachedStep: vi.fn(async () => {}),
}))
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => null), removeCachedSTL: vi.fn(async () => {}),
}))

const { createLocalGeomService } = await import('../../geom')
const { resetDocumentHolder, stashLoadedDocument, setDocumentStorage, collectDocumentArchive } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage, loadDocumentArchive } = await import('../../doc/persist')
const { finalizeSeedArchive, newSeededModelDag } = await import('../../doc/seedModelArchive')
const {
  __setModelBodyHeadlessClientFactoryForTests,
  readModelBodyFaceFacts,
  recognizeModelBodyHoles,
  resolveModelReferencesHeadless,
} = await import('../../lib/cam/modelBodyHoleRecognition')
const { featurePatternConsumes, linearFeaturePatternPayload } = await import('../../doc/features/featurePattern')

import type { GeomClient } from '../../geom'
import type { ExtrudeRequest, OpResult } from '../../geom/geom-service'

import { cutProfile, insertCut } from '../fixtures/WO-3248/fixture'
const IMPORT = 'PLATE'
const PATTERN = 'PAT'
const captured: Array<{ req: ExtrudeRequest; result: OpResult; volume?: number }> = []
function capturingClient(): GeomClient {
  const client = createLocalGeomService()
  const extrude = client.makeExtrude.bind(client)
  client.makeExtrude = async req => {
    const result = await extrude(req)
    captured.push({ req, result, volume: result.body === undefined ? undefined : (await client.measure(result.body, 'volume')).value })
    return result
  }
  return client
}
let live: GeomClient
beforeEach(async () => {
  captured.length = 0
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  __setModelBodyHeadlessClientFactoryForTests(capturingClient)
  live = createLocalGeomService(); await live.init()
})
afterEach(async () => { __setModelBodyHeadlessClientFactoryForTests(null); resetDocumentHolder(); await live.terminate() })

describe('WO-3248 archive to CAM background cut replay', () => {
  it('native control: four ordinary Extrude cuts use the existing small-depression classification', async () => {
    const box = await live.makeBox('B', { x: 100, y: 40, z: 8 })
    cachedStepBytes = await live.exportStep([box.body!])
    const dag = newSeededModelDag()
    dag.insertNode({ id: IMPORT, kind: 'import', payload: { fileName: 'Plate.step', cacheKey: 'plate-key', name: 'Plate' } })
    let target = IMPORT
    for (let slot = 0; slot < 4; slot++) {
      const sketchId = `SK-${slot}`
      const id = `NATIVE-${slot}`
      const p = cutProfile()
      const profile = { ...p, sketchId, plane: { ...p.plane, origin: { ...p.plane.origin, x: slot * 15 } } }
      dag.insertNode({ id: sketchId, kind: 'sketch', payload: { regions: [profile] } })
      dag.insertNode({ id, kind: 'feature', consumes: [target,sketchId], payload: { opType: 'extrude', sketchId, distance: 3, direction: 'down', boolMode: 'remove', targetFeatureIds: [target] } })
      target = id
    }
    stashLoadedDocument(finalizeSeedArchive(dag))
    const verdicts = await recognizeModelBodyHoles(target)
    console.info('native cut control', JSON.stringify(verdicts.map(v => [v.featureClass,v.params])))
    expect(verdicts.map(v => v.featureClass)).toEqual(Array(4).fill('engravedText'))
    expect(verdicts.map(v => v.params.centerX).sort((a,b) => Number(a)-Number(b))).toEqual([10,25,40,55])
    expect(captured.at(-1)!.volume).toBeCloseTo(31712, 6)
  }, 180_000)

  it('reopens the current recipe, cuts exact pockets and resolves member faces', async () => {
    const box = await live.makeBox('B', { x: 100, y: 40, z: 8 })
    cachedStepBytes = await live.exportStep([box.body!])
    const dag = newSeededModelDag()
    dag.insertNode({ id: IMPORT, kind: 'import', payload: { fileName: 'Plate.step', cacheKey: 'plate-key', name: 'Plate' } })
    insertCut(dag)
    const payload = linearFeaturePatternPayload({ seedFeatureId: 'CUT', targetBodyId: 'CUT', direction: { x: 1, y: 0, z: 0 }, spacingMm: 15, count: 4, name: 'Cuts' })
    dag.insertNode({ id: PATTERN, kind: 'feature', consumes: featurePatternConsumes(payload), payload: { ...payload } })
    stashLoadedDocument(finalizeSeedArchive(dag))
    const reopened = loadDocumentArchive(collectDocumentArchive('legacy')!)
    expect(reopened.dag.getNode(PATTERN)!.payload).toMatchObject({ version: 1, seedFeatureId: 'CUT' })
    expect((window as unknown as Record<string, unknown>).__solidsWorkbenchHooks).toBeUndefined()
    const verdicts = await recognizeModelBodyHoles(PATTERN)
    const members = captured.filter(c => c.req.featureId.startsWith('PAT:PAT:'))
    expect(members.map(c => c.req.featureId)).toEqual([1,2,3].map(i => `PAT:PAT:i${i}:CUT`))
    expect(members.map(c => c.req.profiles![0].plane.origin.x)).toEqual([15,30,45])
    expect(members.at(-1)!.volume).toBeCloseTo(31712, 6)
    const floors = members.map(c => c.result.elementMap!.generated.find(id => {
      const s = c.result.elementMap!.geometry?.[id]
      return s !== undefined && Math.abs(s.centroid.z - 5) < 1e-6 && Math.abs(s.area - 24) < 1e-6
    })!)
    expect(floors.every(Boolean)).toBe(true)
    const resolved = await resolveModelReferencesHeadless('legacy', new Map([[PATTERN, floors]]))
    expect(resolved[0].resolutions.map(r => r.status)).toEqual(['exact','exact','exact'])
    const { snapshot } = await readModelBodyFaceFacts(PATTERN, floors[1], 'legacy')
    expect(snapshot.type).toBe('plane')
    expect(snapshot.centroid).toEqual([40,20,5])
    expect(snapshot.area).toBeCloseTo(24, 6)
    // The shared recognizer receives the patterned body rather than a seed mesh.
    // defeature.ts tagEngravedText labels three or more pockets on one host.
    // The pinned-baseline native control below is the classification oracle.
    const pockets = verdicts.filter(v => v.featureClass === 'engravedText')
    expect(pockets.length, JSON.stringify(verdicts.map(v => [v.featureClass,v.params]))).toBe(4)
    for (const floor of floors) expect(pockets.some(p => p.faceIds.includes(floor))).toBe(true)
  }, 180_000)
})
