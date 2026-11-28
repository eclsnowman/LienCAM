// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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
const { resetDocumentHolder, stashLoadedDocument, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { finalizeSeedArchive, newSeededModelDag } = await import('../../doc/seedModelArchive')
const {
  __setModelBodyHeadlessClientFactoryForTests,
  readModelBodyFaceFacts,
  resolveModelReferencesHeadless,
} = await import('../../lib/cam/modelBodyHoleRecognition')
const helpers = await import('../../lib/cam/modelWorkbenchHelpers')
const lineage = await import('../../components/model3d/bodyLineage')

import type { GeomClient } from '../../geom'
import type { BodyHandle, OpResult, TransformBodyRequest } from '../../geom/geom-service'

const IMPORT = 'import:block'

interface Captured { req: TransformBodyRequest; ok: boolean; volume?: number }
const captured: Captured[] = []
function capturingClient(): GeomClient {
  const client = createLocalGeomService()
  const transformBody = client.transformBody!.bind(client)
  client.transformBody = async (req: TransformBodyRequest): Promise<OpResult> => {
    const r = await transformBody(req)
    const rec: Captured = { req, ok: r.ok }
    if (r.ok && r.body !== undefined) rec.volume = (await client.measure(r.body, 'volume')).value
    captured.push(rec)
    return r
  }
  return client
}

let live: GeomClient | null = null

/** The notched block as an imported STEP file, and its live body. */
async function importedBlock(): Promise<BodyHandle> {
  const box = (await live!.makeBox('B', { x: 10, y: 6, z: 4 })).body!
  const notch0 = (await live!.makeBox('N0', { x: 2, y: 3, z: 2 })).body!
  const notch = (await live!.transformBody!({ featureId: 'N1', body: notch0, transform: { kind: 'translate', delta: { x: 0, y: 0, z: 2 } }, identity: 'copy' })).body!
  const block = (await live!.applyBoolean({ featureId: 'B2', op: 'cut', target: box, tools: [notch] })).body!
  cachedStepBytes = await live!.exportStep([block])
  const imported = await live!.importStep(cachedStepBytes, IMPORT)
  expect(imported.bodies.length).toBe(1)
  return imported.bodies[0].handle
}

beforeEach(async () => {
  captured.length = 0
  cachedStepBytes = null
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  __setModelBodyHeadlessClientFactoryForTests(capturingClient)
  live = createLocalGeomService()
  await live.init()
})

afterEach(async () => {
  __setModelBodyHeadlessClientFactoryForTests(null)
  resetDocumentHolder()
  if (live !== null) await live.terminate().catch(() => undefined)
  live = null
})


const { bodyCopiesCommand } = await import('../../doc/features/bodyCopies')
function stashRow(suppressedSlots: number[] = [], count = 4) {
  const dag = newSeededModelDag()
  dag.insertNode({ id: IMPORT, kind: 'import', payload: { fileName: 'Block.step', cacheKey: 'block-key', name: 'Block' } })
  bodyCopiesCommand(dag, 'G', { opType: 'bodyCopies', version: 1, sourceBodyId: IMPORT, direction: { kind: 'vector', value: { x: 1, y: 0, z: 0 } }, spacingMm: 15, count, suppressedSlots, name: 'Row' }).do(dag)
  stashLoadedDocument(finalizeSeedArchive(dag))
  return dag
}
it('WO-3246: saved row replays headless with independent exact references and translated face facts', async () => {
  const source = await importedBlock()
  const snaps = await live!.snapshotsFor(source)
  const faces = Object.keys(snaps).sort()
  const end = faces.find(id => snaps[id].type === 'plane' && Math.abs(snaps[id].centroid[0] - 10) < 1e-6)!
  stashRow()
  const refs = new Map([[IMPORT, faces], ...[1, 2, 3].map(slot => [`G-member-${slot}`, faces.map(id => `G-member-${slot}:PAT:i1:${id}`)] as [string, string[]])])
  const resolved = await resolveModelReferencesHeadless('legacy', refs)
  expect(resolved.length).toBe(4)
  for (const body of resolved) expect(body.resolutions.every(r => r.status === 'exact')).toBe(true)
  const last = await readModelBodyFaceFacts('G-member-3', `G-member-3:PAT:i1:${end}`, 'legacy')
  expect(last.snapshot.centroid[0]).toBeCloseTo(55, 6)
  for (const r of captured) expect(r.volume).toBeCloseTo(228, 6)
  expect(captured.every(r => r.req.identity === 'copy' && r.req.transform.kind === 'translate')).toBe(true)
}, 120_000)
it('WO-3246: suppression never renumbers slot 3 or retargets source lineage on either route', async () => {
  await importedBlock()
  const dag = stashRow([2])
  const refs = new Map([[IMPORT, []], ['G-member-1', []], ['G-member-2', []], ['G-member-3', []]])
  await expect(resolveModelReferencesHeadless('legacy', refs)).rejects.toThrow('G-member-2')
  refs.delete('G-member-2')
  const resolved = await resolveModelReferencesHeadless('legacy', refs)
  expect(resolved.map(r => r.bodyId)).toEqual([IMPORT, 'G-member-1', 'G-member-3'])
  expect(captured.some(r => r.req.featureId === 'G-member-2')).toBe(false)
  expect(captured.some(r => r.req.featureId === 'G-member-3' && r.req.transform.kind === 'translate' && r.req.transform.delta.x === 45)).toBe(true)
  for (const route of [helpers, lineage]) {
    const ids = route.bodyFeatureIds(dag)
    expect(ids).not.toContain('G')
    expect(route.resolveBodyTargetLineage(dag, ids, ['G-member-1', 'G-member-3'], IMPORT)).toEqual({ ok: false, reason: 'lost', candidates: [] })
  }
}, 120_000)

it('WO-3246: shrink and regrow reuse body IDs while old CAM topology references stay lost', async () => {
  const source = await importedBlock()
  const faces = Object.keys(await live!.snapshotsFor(source)).sort()
  const oldKeys = faces.map(id => `G-member-3:PAT:i1:${id}`)
  const dag = stashRow()
  const payload = dag.getNode('G')!.payload
  bodyCopiesCommand(dag, 'G', { ...payload, count: 2 }).do(dag)
  stashLoadedDocument(finalizeSeedArchive(dag))
  const removed = await resolveModelReferencesHeadless('legacy', new Map([['G-member-3', oldKeys]]))
  expect(removed[0].resolutions.every(r => r.status === 'lost')).toBe(true)
  bodyCopiesCommand(dag, 'G', { ...dag.getNode('G')!.payload, count: 4 }).do(dag)
  expect(dag.has('G-member-3')).toBe(true)
  stashLoadedDocument(finalizeSeedArchive(dag))
  const newKeys = faces.map(id => `G-member-3-generation-1:PAT:i1:${id}`)
  const regrown = await resolveModelReferencesHeadless('legacy', new Map([['G-member-3', [...oldKeys, ...newKeys]]]))
  expect(regrown[0].resolutions.slice(0, oldKeys.length).every(r => r.status === 'lost')).toBe(true)
  expect(regrown[0].resolutions.slice(oldKeys.length).every(r => r.status === 'exact')).toBe(true)
}, 120_000)
