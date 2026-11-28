// WO-3247: the Feature Pattern payload persists as plain JSON through the
// modeling archive, which takes the next schema (10) by a pure identity step.
// A schema 9 file opens unchanged and restamped; a newer file is refused,
// never shown as complete history. The pattern replaces only its explicit
// target; its seed edge is a recipe dependency (bodyDependencies.ts), so the
// Model screen and the background replay agree on which body is live and
// who owns its lineage.

import { describe, expect, it, vi } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { ZipOptions, Zippable } from 'fflate'
import { CommandHistory, FeatureDag } from '../../doc'
import { newSeededModelDag } from '../../doc/seedModelArchive'
import {
  CURRENT_SCHEMA_VERSION,
  FutureSchemaVersionError,
  createDocumentArchive,
  loadDocumentArchive,
  stableStringify,
} from '../../doc/persist'
import {
  featurePatternConsumes,
  featurePatternStructureRefusal,
  linearFeaturePatternPayload,
  parseFeaturePatternPayload,
  replayFeaturePattern,
} from '../../doc/features/featurePattern'
import { bodyEdgeCarriesMaterial, replacedProducerIds } from '../../doc/features/bodyDependencies'
import { liveBodyFeatureIds, lineageIdOf, bodyFeatureIds } from '../../components/model3d/bodyLineage'
import { liveBodyFeatureIds as headlessLiveBodyFeatureIds } from '../../lib/cam/modelWorkbenchHelpers'
import { EditFeaturePayloadCommand } from '../../components/model3d/dialogs/EditFeaturePayloadCommand'
import { featurePatternRefusalText } from '../../lib/operatorLabels'
import { ElementMap } from '../../doc/element-map'
import type { BodyHandle } from '../../geom/geom-service'

const ZIP_OPTIONS: ZipOptions = { level: 0, mtime: new Date(1980, 0, 1, 0, 0, 0), os: 0, attrs: 0 }

function rewriteArchive(archive: Uint8Array, mutate: (manifest: Record<string, unknown>, document: Record<string, unknown>) => void): Uint8Array {
  const files = unzipSync(archive)
  const manifest = JSON.parse(strFromU8(files['manifest.json'])) as Record<string, unknown>
  const document = JSON.parse(strFromU8(files['document.json'])) as Record<string, unknown>
  mutate(manifest, document)
  files['manifest.json'] = strToU8(stableStringify(manifest))
  files['document.json'] = strToU8(stableStringify(document))
  const zippable: Zippable = {}
  for (const path of Object.keys(files).sort()) zippable[path] = [files[path], ZIP_OPTIONS]
  return zipSync(zippable, ZIP_OPTIONS)
}

const holePayload = (ownerId: string) => ({
  opType: 'hole', ownerId, faceId: 'B1:BOX:zMax', points: [{ x: 10, y: 10, z: 8 }], style: { kind: 'simple', diameter: 4 },
  depth: { kind: 'throughAll' }, seed: { x: 10, y: 10, z: 8 }, normal: { x: 0, y: 0, z: 1 }, placement: { kind: 'single' }, name: `Hole on ${ownerId}`,
})

/** plate B1 -> seed hole H1 -> fillet F2 (the target) -> pattern P3 */
function patternDoc(withPattern = true, targetBodyId = 'F2'): FeatureDag {
  const dag = newSeededModelDag()
  dag.insertNode({ id: 'SK1', kind: 'sketch', consumes: ['datum:XY'], payload: { name: 'Sketch SK1' } })
  dag.insertNode({ id: 'B1', kind: 'feature', consumes: ['SK1'], payload: { opType: 'extrude', sketchId: 'SK1', distance: 8, name: 'Extrude B1' } })
  dag.insertNode({ id: 'H1', kind: 'feature', consumes: ['B1'], payload: holePayload('B1') })
  dag.insertNode({ id: 'F2', kind: 'feature', consumes: ['H1'], payload: { opType: 'fillet', ownerId: 'H1', edges: ['e'], radius: 1, name: 'Fillet F2' } })
  if (!withPattern) return dag
  const payload = linearFeaturePatternPayload({ seedFeatureId: 'H1', targetBodyId, direction: { x: 1, y: 0, z: 0 }, spacingMm: 15, count: 5, suppressedSlots: [2], name: 'Pattern P3' })
  dag.insertNode({ id: 'P3', kind: 'feature', consumes: featurePatternConsumes(payload), payload: { ...payload } })
  return dag
}

describe('WO-3247 Feature Pattern persistence', () => {
  it('the modeling schema is 12 (WO-3246 body-copy groups)', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(12)
  })

  it('round-trips the payload at schema 12 with no migration applied', () => {
    const loaded = loadDocumentArchive(createDocumentArchive({ dag: patternDoc(), elementMapDeltas: [] }))
    expect(loaded.manifest.schemaVersion).toBe(12)
    expect(loaded.migrationsApplied).toEqual([])
    const node = loaded.dag.getNode('P3')!
    expect(node.payload).toEqual({
      opType: 'featurePattern', version: 1, seedFeatureId: 'H1', targetBodyId: 'F2',
      distribution: { kind: 'linear', direction: { x: 1, y: 0, z: 0 }, spacingMm: 15, count: 5 },
      suppressedSlots: [2], name: 'Pattern P3',
    })
    expect([...node.consumes].sort()).toEqual(['F2', 'H1'])
    expect(parseFeaturePatternPayload(node.payload)).toEqual(node.payload)
  })

  it('opens a schema 10 file unchanged, restamped to 12 by the identity steps', () => {
    let v9Document = ''
    const v9 = rewriteArchive(createDocumentArchive({ dag: patternDoc(false), elementMapDeltas: [] }), (manifest, document) => {
      manifest.schemaVersion = 10
      v9Document = stableStringify(document)
    })
    const loaded = loadDocumentArchive(v9)
    expect(loaded.manifest.schemaVersion).toBe(12)
    expect(loaded.migrationsApplied).toEqual([])
    expect(stableStringify(JSON.parse(loaded.dag.serialize()))).toBe(stableStringify((JSON.parse(v9Document) as { dag: unknown }).dag))
  })

  it('refuses a file from a newer loader rather than showing part of its history', () => {
    const newer = rewriteArchive(createDocumentArchive({ dag: patternDoc(), elementMapDeltas: [] }), (manifest) => {
      manifest.schemaVersion = 13
    })
    expect(() => loadDocumentArchive(newer)).toThrow(FutureSchemaVersionError)
  })

  it('consumes the target and the seed once each', () => {
    expect(featurePatternConsumes({ seedFeatureId: 'H1', targetBodyId: 'F2' })).toEqual(['F2', 'H1'])
    expect(featurePatternConsumes({ seedFeatureId: 'H1', targetBodyId: 'H1' })).toEqual(['H1'])
  })

  it('replaces only its target: the seed edge is a dependency, never a replacement or lineage edge', () => {
    const dag = patternDoc()
    expect(replacedProducerIds(dag, 'P3')).toEqual(['F2'])
    expect(bodyEdgeCarriesMaterial(dag, 'P3', 'F2')).toBe(true)
    expect(bodyEdgeCarriesMaterial(dag, 'P3', 'H1')).toBe(false)
    const has = (id: string) => ['B1', 'H1', 'F2', 'P3'].includes(id)
    // the Model screen and the background replay agree: the pattern is the one live body
    expect(liveBodyFeatureIds(dag, has)).toEqual(['P3'])
    expect(headlessLiveBodyFeatureIds(dag, has)).toEqual(['P3'])
    // and it carries the plate's identity forward through its target alone
    expect(lineageIdOf(dag, bodyFeatureIds(dag), 'P3')).toBe('B1')
  })

  it('a suppressed member and the dormant slots above the count survive an edit and its undo', () => {
    const dag = patternDoc()
    const history = new CommandHistory(dag)
    const before = dag.getNode('P3')!.payload
    const shrunk = { ...before, distribution: { ...(before.distribution as object), count: 3 }, suppressedSlots: [2, 4] }
    history.execute(new EditFeaturePayloadCommand('P3', shrunk, ['F2', 'H1']))
    expect(parseFeaturePatternPayload(dag.getNode('P3')!.payload)?.suppressedSlots).toEqual([2, 4])
    const regrown = { ...shrunk, distribution: { ...(before.distribution as object), count: 6 } }
    history.execute(new EditFeaturePayloadCommand('P3', regrown, ['F2', 'H1']))
    expect(parseFeaturePatternPayload(dag.getNode('P3')!.payload)?.suppressedSlots).toEqual([2, 4])
    history.undo()
    history.undo()
    expect(dag.getNode('P3')!.payload).toEqual(before)
  })

  it('history checks: a target without the seed and a body built from the pattern refuse by name', () => {
    const dag = patternDoc()
    expect(featurePatternStructureRefusal(dag, 'P3', { seedFeatureId: 'H1', targetBodyId: 'B1' })?.kind).toBe('nonDescendantTarget')
    dag.insertNode({ id: 'F4', kind: 'feature', consumes: ['P3'], payload: { opType: 'fillet', ownerId: 'P3', edges: [], radius: 1 } })
    expect(featurePatternStructureRefusal(dag, 'P3', { seedFeatureId: 'H1', targetBodyId: 'F4' })?.kind).toBe('cycle')
    expect(featurePatternStructureRefusal(dag, 'P3', { seedFeatureId: 'F2', targetBodyId: 'F2' })?.kind).toBe('badSourceKind')
    expect(featurePatternStructureRefusal(dag, 'P3', { seedFeatureId: 'H1', targetBodyId: 'F2' })).toBeUndefined()
  })

  it.each([
    ['wrong version', { version: 2 }, /is missing its seed, body or row and was not rebuilt/],
    ['no seed', { seedFeatureId: '' }, /is missing its seed, body or row/],
    ['slot 0 suppressed', { suppressedSlots: [0] }, /suppressed members are not a list of member numbers/],
    ['fractional count', { distribution: { kind: 'linear', direction: { x: 1, y: 0, z: 0 }, spacingMm: 15, count: 2.5 } }, /count must be a whole number, 2 or more/],
    ['zero spacing', { distribution: { kind: 'linear', direction: { x: 1, y: 0, z: 0 }, spacingMm: 0, count: 3 } }, /spacing must be more than 0 mm/],
    ['zero direction', { distribution: { kind: 'linear', direction: { x: 0, y: 0, z: 0 }, spacingMm: 5, count: 3 } }, /direction has no length/],
  ])('a malformed payload (%s) names its feature and calls no kernel', async (_label, patch, words) => {
    const dag = patternDoc()
    const node = { ...dag.getNode('P3')!, payload: { ...dag.getNode('P3')!.payload, ...patch } }
    const makeHole = vi.fn()
    const r = await replayFeaturePattern(node, {
      dag, map: new ElementMap(), client: { makeHole, dispose: vi.fn() },
      lookupLiveBody: () => 1 as BodyHandle, refusalText: featurePatternRefusalText,
    })
    expect(r.ok).toBe(false)
    expect(makeHole).not.toHaveBeenCalled()
    expect(String(r.diagnostics[0].params?.reason)).toMatch(words)
    expect(String(r.diagnostics[0].params?.reason)).toMatch(/^Pattern /)
  })

  it('a consumed target refuses by name and calls no kernel', async () => {
    const dag = patternDoc()
    const makeHole = vi.fn()
    const r = await replayFeaturePattern(dag.getNode('P3')!, {
      dag, map: new ElementMap(), client: { makeHole, dispose: vi.fn() },
      lookupLiveBody: () => undefined, refusalText: featurePatternRefusalText,
    })
    expect(makeHole).not.toHaveBeenCalled()
    expect(String(r.diagnostics[0].params?.reason)).toMatch(/the body .* is gone or was already used by a later feature/)
  })

  it('a member refusal names the member', () => {
    expect(featurePatternRefusalText({ kind: 'pointOutsideTrim', nodeId: 'P3', member: 4 })).toBe('Pattern P3, member 4: its centre is off the face the seed is drilled in.')
  })
})
