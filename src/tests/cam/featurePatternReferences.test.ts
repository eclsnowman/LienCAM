// @vitest-environment jsdom
//
// WO-3247: a project whose Model holds a Feature Pattern of one Hole rebuilds
// the SAME member holes in the background - CAM opened first, the Model page
// never mounted - and the CAM hole consumers see every member with its depth
// and its own ids. The route is the production one: collectDocumentArchive ->
// loadDocumentArchive -> modelBodyHoleRecognition's headless pass ->
// headlessFeatureReplay.runHeadlessFeature -> the shared
// src/doc/features/featurePattern.ts adapter -> GeomClient.makeHole.
//
// The plate is an imported STEP solid 100 x 40 x 8; the seed a through D4 hole
// at (10, 10, 8); the pattern +X spacing 15 count 5 with member 2 suppressed:
// holes at x = 10, 25, 55, 70, volume 32000 - 128 pi mm3.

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
  holeFeatureIdOfFace,
  readModelBodyFaceFacts,
  recognizeModelBodyHoles,
  resolveModelReferencesHeadless,
} = await import('../../lib/cam/modelBodyHoleRecognition')
const { featurePatternConsumes, linearFeaturePatternPayload } = await import('../../doc/features/featurePattern')

import type { GeomClient } from '../../geom'
import type { HoleRequest, OpResult, Vec3 } from '../../geom/geom-service'

const IMPORT = 'import:plate'
const SEED = 'F-HOLE'
const PATTERN = 'F-PATTERN'

interface Captured { req: HoleRequest; ok: boolean; volume?: number }
const captured: Captured[] = []
function capturingClient(): GeomClient {
  const client = createLocalGeomService()
  const makeHole = client.makeHole.bind(client)
  client.makeHole = async (req: HoleRequest): Promise<OpResult> => {
    const r = await makeHole(req)
    const rec: Captured = { req, ok: r.ok }
    if (r.ok && r.body !== undefined) rec.volume = (await client.measure(r.body, 'volume')).value
    captured.push(rec)
    return r
  }
  return client
}

let live: GeomClient | null = null

/** The plate as an imported STEP file; returns its top face id. */
async function importedPlate(): Promise<string> {
  const box = (await live!.makeBox('B', { x: 100, y: 40, z: 8 })).body!
  cachedStepBytes = await live!.exportStep([box])
  const imported = await live!.importStep(cachedStepBytes, IMPORT)
  expect(imported.bodies.length).toBe(1)
  const snaps = await live!.snapshotsFor(imported.bodies[0].handle)
  const top = Object.keys(snaps).find((id) => snaps[id].type === 'plane' && Math.abs(snaps[id].centroid[2] - 8) < 1e-9)
  expect(top).toBeDefined()
  return top!
}

function stashPatternDocument(topFace: string, direction: Vec3 = { x: 1, y: 0, z: 0 }): void {
  const dag = newSeededModelDag()
  dag.insertNode({ id: IMPORT, kind: 'import', consumes: [], refs: [], payload: { fileName: 'Plate.step', cacheKey: 'plate-key', name: 'Plate' } })
  const point = { x: 10, y: 10, z: 8 }
  dag.insertNode({
    id: SEED, kind: 'feature', consumes: [IMPORT], refs: [],
    payload: { opType: 'hole', ownerId: IMPORT, faceId: topFace, points: [point], style: { kind: 'simple', diameter: 4 }, depth: { kind: 'throughAll' }, seed: point, normal: { x: 0, y: 0, z: 1 }, placement: { kind: 'single' }, name: 'Hole 1' },
  })
  const payload = linearFeaturePatternPayload({ seedFeatureId: SEED, targetBodyId: SEED, direction, spacingMm: 15, count: 5, suppressedSlots: [2], name: 'Pattern 1' })
  dag.insertNode({ id: PATTERN, kind: 'feature', consumes: featurePatternConsumes(payload), refs: [], payload: { ...payload } })
  stashLoadedDocument(finalizeSeedArchive(dag))
}

const wall = (slot: number): string => `${PATTERN}:PAT:i${slot}:${SEED}:HOL:i0:wall`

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

describe('WO-3247: Feature Pattern replays headless and CAM sees every member', () => {
  it('saves, reopens and rebuilds the members on the background route with their own ids', async () => {
    const top = await importedPlate()
    stashPatternDocument(top)
    expect((window as unknown as Record<string, unknown>).__solidsWorkbenchHooks, 'the Model page is not mounted').toBeUndefined()

    // save -> reopen: the archive holds the pattern payload as written
    const reopened = loadDocumentArchive(collectDocumentArchive('legacy')!)
    expect(reopened.dag.getNode(PATTERN)?.payload).toMatchObject({ opType: 'featurePattern', version: 1, seedFeatureId: SEED, targetBodyId: SEED, suppressedSlots: [2] })

    const resolved = await resolveModelReferencesHeadless('legacy', new Map([[PATTERN, [wall(1), wall(3), wall(4)]]]))
    expect(resolved[0].resolutions.map((r) => r.status)).toEqual(['exact', 'exact', 'exact'])

    // the seed hole once, then one makeHole per active member, under its slot's virtual id
    const memberCalls = captured.filter((c) => c.req.featureId.startsWith(`${PATTERN}:PAT:`))
    expect(memberCalls.map((c) => c.req.featureId)).toEqual([1, 3, 4].map((slot) => `${PATTERN}:PAT:i${slot}:${SEED}`))
    expect(memberCalls.map((c) => c.req.points[0].x)).toEqual([25, 55, 70])
    expect(memberCalls.every((c) => c.ok)).toBe(true)
    const last = memberCalls.at(-1)!.volume!
    expect(Math.abs(last - (32000 - 128 * Math.PI)) / last).toBeLessThan(1e-6)

    const { snapshot } = await readModelBodyFaceFacts(PATTERN, wall(3), 'legacy')
    expect(snapshot.type).toBe('cylinder')
    expect(snapshot.centroid[0]).toBeCloseTo(55, 6)
    expect(snapshot.centroid[1]).toBeCloseTo(10, 6)
  }, 180_000)

  it('the CAM hole recognizer finds the seed and three members, each D4 through 8 mm, members naming the seed hole', async () => {
    const top = await importedPlate()
    stashPatternDocument(top)
    const verdicts = await recognizeModelBodyHoles(PATTERN)
    const holes = verdicts.filter((v) => v.featureClass === 'throughHole')
    expect(holes.length, JSON.stringify(verdicts.map((v) => [v.featureClass, v.params]))).toBe(4)
    for (const hole of holes) {
      expect(Number(hole.params.diameter)).toBeCloseTo(4, 6)
      expect(Number(hole.params.depth)).toBeCloseTo(8, 6)
    }
    const memberFaces = holes.flatMap((h) => h.faceIds).filter((id) => id.includes(':PAT:'))
    expect(memberFaces.sort()).toEqual([wall(1), wall(3), wall(4)].sort())
    // a member's face names its seed hole to the drill/tapped-thread consumers
    for (const id of memberFaces) expect(holeFeatureIdOfFace(id)).toBe(SEED)
  }, 180_000)

  it('a direction out of the face plane refuses by member and builds nothing past the seed', async () => {
    const top = await importedPlate()
    stashPatternDocument(top, { x: 1, y: 0, z: 1 })
    let message = ''
    try {
      await resolveModelReferencesHeadless('legacy', new Map([[PATTERN, [wall(1)]]]))
    } catch (err) {
      message = err instanceof Error ? err.message : String(err)
    }
    expect(captured.filter((c) => c.req.featureId.startsWith(`${PATTERN}:PAT:`))).toEqual([])
    expect(message).toMatch(/member 1: the direction leaves the face the seed is drilled in/)
  }, 180_000)
})
