// @vitest-environment jsdom
//
// WO-3245: a Mirror kept as a New body, seen from CAM. Two routes:
//
// 1. The background replay (CAM opened first, the Model page never mounted):
//    collectDocumentArchive -> loadDocumentArchive -> modelBodyHoleRecognition's
//    headless pass -> headlessFeatureReplay.runHeadlessFeature -> the shared
//    src/doc/features/bodyTransform.ts adapter -> transformBody(identity
//    'copy'). The original's machining references stay exact on the original
//    and the copy's `<node>:PAT:i1:<face>` references resolve on the copy;
//    after a mode edit to Replace original the original's references go LOST
//    - never quietly re-aimed at the reflection.
// 2. The body-target rules both routes share (src/doc/features/
//    bodyDependencies.ts through bodyLineage.ts and the lib/cam copy): a copy
//    replaces nothing and carries no lineage, so a persisted body target never
//    resolves to a copy, and a later feature on either body supersedes only
//    that body.
//
// The block (WO-3175 analytic oracle): [0,10]x[0,6]x[0,4] minus the notch
// [0,2]x[0,3]x[2,4] = 228 mm3. Mirrored in x=20 the copy spans x 30..40.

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
const { resetDocumentHolder, stashLoadedDocument, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { finalizeSeedArchive, newSeededModelDag } = await import('../../doc/seedModelArchive')
const {
  __setModelBodyHeadlessClientFactoryForTests,
  readModelBodyFaceFacts,
  resolveModelReferencesHeadless,
} = await import('../../lib/cam/modelBodyHoleRecognition')
const { BASE_PLANE_YZ_NODE_ID } = await import('../../doc/genesis')
const { buildOffsetPlaneDatumNodeInput } = await import('../../sketch3d/datumPlane')
const { mirrorPayload, bodyTransformConsumes } = await import('../../doc/features/bodyTransform')
const helpers = await import('../../lib/cam/modelWorkbenchHelpers')
const lineage = await import('../../components/model3d/bodyLineage')

import type { GeomClient } from '../../geom'
import type { BodyHandle, OpResult, TransformBodyRequest } from '../../geom/geom-service'
import type { FeatureDag } from '../../doc'

const IMPORT = 'import:block'
const MIRROR = 'F-MIRROR'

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

/** Save-and-reopen: the document the background replay loads. */
function stashMirrorDocument(result: 'copy' | 'replace'): void {
  const dag = newSeededModelDag()
  dag.insertNode({ id: IMPORT, kind: 'import', consumes: [], refs: [], payload: { fileName: 'Block.step', cacheKey: 'block-key', name: 'Block' } })
  const { nodeId: planeId, input } = buildOffsetPlaneDatumNodeInput({ id: 'OP1', parentPlaneNodeId: BASE_PLANE_YZ_NODE_ID, distance: 20 })
  dag.insertNode(input)
  const payload = mirrorPayload({ sourceBodyId: IMPORT, planeNodeId: planeId, name: 'Mirror 1', result })
  dag.insertNode({ id: MIRROR, kind: 'feature', consumes: bodyTransformConsumes(payload), refs: [], payload: { ...payload } })
  stashLoadedDocument(finalizeSeedArchive(dag))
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

describe('WO-3245: a New body Mirror rebuilds headless beside its original', () => {
  it('the original\'s references stay exact on the original and the copy\'s resolve on the copy, never mounting Model', async () => {
    const source = await importedBlock()
    const sourceSnaps = await live!.snapshotsFor(source)
    const sourceFaces = Object.keys(sourceSnaps).sort()
    const copyFaces = sourceFaces.map((id) => `${MIRROR}:PAT:i1:${id}`)

    stashMirrorDocument('copy')
    expect((window as unknown as Record<string, unknown>).__solidsWorkbenchHooks, 'the Model page is not mounted').toBeUndefined()
    const resolved = await resolveModelReferencesHeadless('legacy', new Map([[IMPORT, sourceFaces], [MIRROR, copyFaces]]))
    expect(resolved.map((b) => b.bodyId)).toEqual([IMPORT, MIRROR])
    for (const body of resolved) expect(body.resolutions.filter((r) => r.status !== 'exact'), body.bodyId).toEqual([])

    expect(captured.length).toBeGreaterThan(0)
    for (const rec of captured) {
      expect(rec.ok).toBe(true)
      expect(rec.req.identity).toBe('copy')
      expect(Math.abs(rec.volume! - 228) / 228).toBeLessThan(1e-6)
    }
    // the block's un-notched x=10 end face (6 x 4 = 24 mm2): still at x=10 on
    // the original, at x=30 on the copy
    const endFace = sourceFaces.find((id) => sourceSnaps[id].type === 'plane' && Math.abs(sourceSnaps[id].centroid[0] - 10) < 1e-6)
    expect(endFace, 'the x=10 end face').toBeDefined()
    expect(sourceSnaps[endFace!].area).toBeCloseTo(24, 6)
    const original = await readModelBodyFaceFacts(IMPORT, endFace!, 'legacy')
    expect(original.snapshot.centroid[0]).toBeCloseTo(10, 6)
    const copy = await readModelBodyFaceFacts(MIRROR, `${MIRROR}:PAT:i1:${endFace!}`, 'legacy')
    expect(copy.snapshot.centroid[0]).toBeCloseTo(30, 6)
    expect(copy.snapshot.area).toBeCloseTo(original.snapshot.area, 6)
  }, 120_000)

  it('reopened as Replace original, the original\'s references go lost instead of re-aiming at the reflection; back to New body they are exact again', async () => {
    const source = await importedBlock()
    const sourceFaces = Object.keys(await live!.snapshotsFor(source)).sort()
    const copyFaces = sourceFaces.map((id) => `${MIRROR}:PAT:i1:${id}`)

    stashMirrorDocument('replace')
    const replaced = await resolveModelReferencesHeadless('legacy', new Map([[IMPORT, sourceFaces], [MIRROR, copyFaces]]))
    expect(replaced[0].resolutions.every((r) => r.status === 'lost')).toBe(true)
    expect(replaced[1].resolutions.filter((r) => r.status !== 'exact')).toEqual([])
    expect(captured.every((rec) => rec.req.identity === 'replace')).toBe(true)

    captured.length = 0
    stashMirrorDocument('copy')
    const copied = await resolveModelReferencesHeadless('legacy', new Map([[IMPORT, sourceFaces], [MIRROR, copyFaces]]))
    for (const body of copied) expect(body.resolutions.filter((r) => r.status !== 'exact'), body.bodyId).toEqual([])
    expect(captured.every((rec) => rec.req.identity === 'copy')).toBe(true)
  }, 120_000)
})

// Fix round 3 (audit deepseek-41): the original then gets an ordinary later
// feature. Its id sorts before the Mirror's, so the topological replay builds
// it FIRST and the original is already superseded in the live census when the
// copy replays; the copy reads its source as it stood at its own position.
const LATER = 'F-EDIT-ORIGINAL'

function stashCopyWithLaterFeature(laterPayload: Record<string, unknown>, refs: Array<{ id: string; kind: 'single-face' }> = []): void {
  const dag = newSeededModelDag()
  dag.insertNode({ id: IMPORT, kind: 'import', consumes: [], refs: [], payload: { fileName: 'Block.step', cacheKey: 'block-key', name: 'Block' } })
  const { nodeId: planeId, input } = buildOffsetPlaneDatumNodeInput({ id: 'OP1', parentPlaneNodeId: BASE_PLANE_YZ_NODE_ID, distance: 20 })
  dag.insertNode(input)
  const payload = mirrorPayload({ sourceBodyId: IMPORT, planeNodeId: planeId, name: 'Mirror 1', result: 'copy' })
  dag.insertNode({ id: MIRROR, kind: 'feature', consumes: bodyTransformConsumes(payload), refs: [], payload: { ...payload } })
  dag.insertNode({ id: LATER, kind: 'feature', consumes: [IMPORT], refs, payload: { ownerId: IMPORT, ...laterPayload } })
  expect(dag.topoOrder().indexOf(LATER)).toBeLessThan(dag.topoOrder().indexOf(MIRROR))
  stashLoadedDocument(finalizeSeedArchive(dag))
}

describe('WO-3245 fix round 3: a later feature on the kept original never takes the source from the copy (background replay)', () => {
  it.each(['fillet', 'hole', 'pushPull'] as const)('a %s on the original: the copy still rebuilds, 228 mm3 at x 30..40', async (kind) => {
    const source = await importedBlock()
    const snaps = await live!.snapshotsFor(source)
    const sourceFaces = Object.keys(snaps).sort()
    const copyFaces = sourceFaces.map((id) => `${MIRROR}:PAT:i1:${id}`)
    const planeAt = (axis: 0 | 2, at: number): string => {
      const id = sourceFaces.find((f) => snaps[f].type === 'plane' && Math.abs(snaps[f].centroid[axis] - at) < 1e-6)
      expect(id, `a planar face at ${'xyz'[axis]}=${at}`).toBeDefined()
      return id!
    }
    if (kind === 'fillet') {
      const edges = (await live!.tessellate(source, { deflection: 0.1, angularDeflection: 0.5 })).edgeIds
      const edge = [...edges].sort()[0]
      expect(edge, 'an edge of the original').toBeDefined()
      stashCopyWithLaterFeature({ opType: 'fillet', edges: [edge], radius: 0.5, propagateTangent: true, name: 'Fillet' })
    } else if (kind === 'hole') {
      stashCopyWithLaterFeature({
        opType: 'hole', faceId: planeAt(2, 0), points: [{ x: 6, y: 3, z: 0 }],
        style: { kind: 'simple', diameter: 1 }, depth: { kind: 'blind', distance: 2 },
        seed: { x: 6, y: 3, z: 0 }, normal: { x: 0, y: 0, z: -1 }, placement: { kind: 'single' }, name: 'Hole',
      })
    } else {
      const end = planeAt(0, 10)
      stashCopyWithLaterFeature({ opType: 'pushPull', delta: 1, normal: { x: 1, y: 0, z: 0 }, name: 'Push/Pull' }, [{ id: end, kind: 'single-face' }])
    }

    const resolved = await resolveModelReferencesHeadless('legacy', new Map([[MIRROR, copyFaces]]))
    expect(resolved.map((b) => b.bodyId)).toEqual([MIRROR])
    expect(resolved[0].resolutions.filter((r) => r.status !== 'exact')).toEqual([])
    expect(captured.length).toBeGreaterThan(0)
    for (const rec of captured) {
      expect(rec.ok).toBe(true)
      expect(Math.abs(rec.volume! - 228) / 228).toBeLessThan(1e-6)
    }
    const endFace = planeAt(0, 10)
    const copy = await readModelBodyFaceFacts(MIRROR, `${MIRROR}:PAT:i1:${endFace}`, 'legacy')
    expect(copy.snapshot.centroid[0]).toBeCloseTo(30, 6)
  }, 120_000)
})

// ---------------------------------------------------------------------------
// The shared body-target rules (no kernel): B is a body, M mirrors it, and a
// fillet may follow either one. Asked of BOTH the Model tab module and its
// lib/cam copy, which must agree.
// ---------------------------------------------------------------------------

function modelWith(result: 'copy' | 'replace', filletOn?: 'B' | 'M'): FeatureDag {
  const dag = newSeededModelDag()
  dag.insertNode({ id: 'B', kind: 'import', payload: {} })
  const { nodeId: planeId, input } = buildOffsetPlaneDatumNodeInput({ id: 'MP', parentPlaneNodeId: BASE_PLANE_YZ_NODE_ID, distance: 20 })
  dag.insertNode(input)
  const p = mirrorPayload({ sourceBodyId: 'B', planeNodeId: planeId, name: 'Mirror', result })
  dag.insertNode({ id: 'M', kind: 'feature', consumes: bodyTransformConsumes(p), payload: { ...p } })
  if (filletOn !== undefined) {
    dag.insertNode({ id: 'G', kind: 'feature', consumes: [filletOn], payload: { opType: 'fillet', ownerId: filletOn, edges: ['e'], radius: 1 } })
  }
  return dag
}

const routes = [
  ['Model tab (components/model3d/bodyLineage.ts)', lineage],
  ['background (lib/cam/modelWorkbenchHelpers.ts)', helpers],
] as const

describe.each(routes)('WO-3245: body targets across a New body Mirror - %s', (_name, rules) => {
  const liveOf = (dag: FeatureDag): string[] => rules.liveBodyFeatureIds(dag, () => true).sort()
  const target = (dag: FeatureDag, id: string) => rules.resolveBodyTargetLineage(dag, rules.bodyFeatureIds(dag), liveOf(dag), id)

  it('a copy leaves its source live and is a body of its own', () => {
    const dag = modelWith('copy')
    expect(liveOf(dag)).toEqual(['B', 'M'])
    expect(target(dag, 'B')).toEqual({ ok: true, bodyId: 'B' })
    expect(target(dag, 'M')).toEqual({ ok: true, bodyId: 'M' })
  })

  it('a fillet on the original takes the original\'s targets; the copy is never a candidate', () => {
    const dag = modelWith('copy', 'B')
    expect(liveOf(dag)).toEqual(['G', 'M'])
    expect(target(dag, 'B')).toEqual({ ok: true, bodyId: 'G' })
    expect(target(dag, 'M')).toEqual({ ok: true, bodyId: 'M' })
  })

  it('a fillet on the copy supersedes only the copy', () => {
    const dag = modelWith('copy', 'M')
    expect(liveOf(dag)).toEqual(['B', 'G'])
    expect(target(dag, 'B')).toEqual({ ok: true, bodyId: 'B' })
    expect(target(dag, 'M')).toEqual({ ok: true, bodyId: 'G' })
  })

  it('Replace original keeps the WO-3244 rule: the reflection replaces and continues its source', () => {
    const dag = modelWith('replace')
    expect(liveOf(dag)).toEqual(['M'])
    expect(target(dag, 'B')).toEqual({ ok: true, bodyId: 'M' })
  })

  it('suppressing the source takes the copy with it; suppressing the copy leaves the source', () => {
    const dag = modelWith('copy')
    dag.setSuppressed('B', true)
    expect(liveOf(dag)).toEqual([])
    dag.setSuppressed('B', false)
    dag.setSuppressed('M', true)
    expect(liveOf(dag)).toEqual(['B'])
  })
})

describe('WO-3245: both routes ask one authority', () => {
  it('the lib/cam copy keeps no private replacement or lineage rule', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    for (const path of ['src/lib/cam/modelWorkbenchHelpers.ts', 'src/lib/model3d/bodyLineage.ts']) {
      const text = readFileSync(resolve(process.cwd(), path), 'utf8')
      expect(text, path).toMatch(/from '\.\.\/\.\.\/doc\/features\/bodyDependencies'/)
      expect(text, path).not.toMatch(/function bodyEdgeCarriesMaterial/)
    }
  })
})
