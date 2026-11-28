// WO-3239: extrude output intent from schema 10 on.
//
//  - A schema-9 file reopens at schema 10 with its document byte-identical: no
//    extrude gains an output key, so every one still builds the solid (or Thin
//    wall) it always built, and an imported surface body is not rewritten.
//  - A surface extrude saved now round-trips output 'surface' and is stamped
//    schema 10, so a schema-9 build - which ignores the key and would rebuild
//    the sheet as a filled solid - meets it as a future file and refuses it.
//  - The saved intent builds the wire request, never a filled profile; an
//    unknown output refuses by name instead of falling back to a solid.

import { describe, expect, it } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { ZipOptions, Zippable } from 'fflate'
import { FeatureDag } from '../../../doc'
import {
  CURRENT_SCHEMA_VERSION,
  FutureSchemaVersionError,
  createDocumentArchive,
  loadDocumentArchive,
  stableStringify,
} from '../../../doc/persist'
import type { ProfileRegion } from '../../../geom/geom-service'
import { buildExtrudeRequest, type ExtrudeParamsInput } from '../../../components/model3d/workbench/extrudeParams'

const ZIP_OPTIONS: ZipOptions = { level: 0, mtime: new Date(1980, 0, 1, 0, 0, 0), os: 0, attrs: 0 }

function rewriteArchive(
  archive: Uint8Array,
  mutate: (manifest: Record<string, unknown>, document: Record<string, unknown>) => void,
): Uint8Array {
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

const plane = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
const RECT: ProfileRegion = {
  sketchId: 'SK1',
  plane,
  loops: [[
    { kind: 'line', srcId: 'l0', a: [0, 0], b: [40, 0] },
    { kind: 'line', srcId: 'l1', a: [40, 0], b: [40, 20] },
    { kind: 'line', srcId: 'l2', a: [40, 20], b: [0, 20] },
    { kind: 'line', srcId: 'l3', a: [0, 20], b: [0, 0] },
  ]],
}
const CHAIN: ProfileRegion = { sketchId: 'SK2', plane, loops: [[{ kind: 'line', srcId: 'a', a: [0, 0], b: [30, 0] }]] }

function requestFor(featureId: string, payload: Record<string, unknown>, profile = RECT, openChain = false) {
  return buildExtrudeRequest({
    featureId,
    payload: payload as ExtrudeParamsInput,
    profiles: [profile],
    openChain,
    distance: payload.distance as number,
    lookupTarget: () => undefined,
  })
}

const base = { opType: 'extrude', distance: 8, direction: 'up', endCondition: 'blind', boolMode: 'newBody' }

function doc(): FeatureDag {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'SK1', kind: 'sketch', consumes: [], payload: { name: 'Sketch SK1' } })
  dag.insertNode({ id: 'SK2', kind: 'sketch', consumes: [], payload: { name: 'Sketch SK2' } })
  dag.insertNode({ id: 'F1', kind: 'feature', consumes: ['SK1'], payload: { ...base, sketchId: 'SK1', name: 'Solid F1' } })
  dag.insertNode({
    id: 'F2', kind: 'feature', consumes: ['SK1'],
    payload: { ...base, sketchId: 'SK1', wallMode: 'thin', wallThickness: 2, wallSide: 'inside', name: 'Thin F2' },
  })
  // An imported surface body: its payload must come through untouched.
  dag.insertNode({
    id: 'IMP', kind: 'feature', consumes: [],
    payload: { opType: 'importStep', sourceName: 'sheet.step', bodyIndex: 0, name: 'Imported sheet' },
  })
  return dag
}

describe('WO-3239 schema 10: extrude output intent', () => {
  it('is schema 10 or later', () => {
    expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(10)
  })

  it('a schema-9 file reopens at 10 with its document unchanged; its extrudes still build solids and Thin walls', () => {
    const now = createDocumentArchive({ dag: doc(), elementMapDeltas: [] })
    let savedDocument = ''
    const v9 = rewriteArchive(now, (manifest, document) => {
      manifest.schemaVersion = 9
      savedDocument = stableStringify(document)
    })
    const loaded = loadDocumentArchive(v9)
    expect(loaded.manifest.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    expect(loaded.migrationsApplied).toEqual([])
    const reloaded = unzipSync(createDocumentArchive({ dag: loaded.dag, elementMapDeltas: [] }))
    expect(stableStringify(JSON.parse(strFromU8(reloaded['document.json'])))).toBe(savedDocument)
    for (const id of ['F1', 'F2', 'IMP']) expect(loaded.dag.getNode(id)!.payload).toEqual(doc().getNode(id)!.payload)
    expect(loaded.dag.getNode('F1')!.payload.output).toBeUndefined()

    const solid = requestFor('F1', loaded.dag.getNode('F1')!.payload)
    expect(solid.ok && solid.req.output).toBeUndefined()
    expect(solid.ok && solid.req.profiles).toEqual([RECT])
    const thin = requestFor('F2', loaded.dag.getNode('F2')!.payload)
    expect(thin.ok && thin.req.thin).toEqual({ thickness: 2, side: 'inside' })
    expect(thin.ok && thin.req.output).toBeUndefined()
  })

  it('a surface saved now round-trips, is stamped 10, and builds the wire request', () => {
    const dag = doc()
    dag.insertNode({
      id: 'F3', kind: 'feature', consumes: ['SK2'],
      payload: {
        ...base, sketchId: 'SK2', output: 'surface', name: 'Surface F3',
        profileSelector: { kind: 'sketch-chain', sketchId: 'SK2', steps: [{ entityId: 'a', forward: true }] },
      },
    })
    dag.insertNode({ id: 'F4', kind: 'feature', consumes: ['SK1'], payload: { ...base, sketchId: 'SK1', output: 'surface', name: 'Surface F4' } })
    const archive = createDocumentArchive({ dag, elementMapDeltas: [] })
    const manifest = JSON.parse(strFromU8(unzipSync(archive)['manifest.json'])) as Record<string, unknown>
    expect(manifest.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    const loaded = loadDocumentArchive(archive)
    expect(loaded.dag.getNode('F3')!.payload).toEqual(dag.getNode('F3')!.payload)
    expect(loaded.dag.getNode('F4')!.payload.output).toBe('surface')

    const open = requestFor('F3', loaded.dag.getNode('F3')!.payload, CHAIN, true)
    expect(open.ok).toBe(true)
    if (!open.ok) return
    expect(open.req.output).toBe('surface')
    expect(open.req.profiles).toBeUndefined()
    expect(open.req.thin).toBeUndefined()
    expect(open.req.wires).toEqual({ sketchId: 'SK2', plane, chains: [{ segments: CHAIN.loops[0], closed: false }] })

    const closed = requestFor('F4', loaded.dag.getNode('F4')!.payload)
    expect(closed.ok && closed.req.wires).toEqual({ sketchId: 'SK1', plane, chains: [{ segments: RECT.loops[0], closed: true }] })
  })

  it('a schema-9 build meets a schema-10 file as a future version (simulated one step ahead of this build)', () => {
    const archive = createDocumentArchive({ dag: doc(), elementMapDeltas: [] })
    const ahead = rewriteArchive(archive, (manifest) => { manifest.schemaVersion = CURRENT_SCHEMA_VERSION + 1 })
    expect(() => loadDocumentArchive(ahead)).toThrow(FutureSchemaVersionError)
  })

  it('the builder refuses what a surface cannot be, by name; it never falls back to a solid', () => {
    expect(requestFor('F5', { ...base, sketchId: 'SK1', output: 'shell' })).toEqual({ ok: false, reason: expect.stringMatching(/Unknown extrude output "shell"/) })
    expect(requestFor('F5', { ...base, sketchId: 'SK1', output: 'surface', boolMode: 'remove', targetFeatureId: 'F1' })).toEqual({ ok: false, reason: expect.stringMatching(/new body only; remove is a solid Boolean/) })
    expect(requestFor('F5', { ...base, sketchId: 'SK1', output: 'surface', wallMode: 'thin', wallThickness: 2 })).toEqual({ ok: false, reason: expect.stringMatching(/no wall thickness/) })
    // An open chain with no output keeps the Thin-only rule (WO-3237).
    expect(requestFor('F5', { ...base, sketchId: 'SK2' }, CHAIN, true)).toEqual({ ok: false, reason: expect.stringMatching(/only as a Thin wall/) })
    // An edited extrude switched back to Solid writes output 'solid' and builds the solid.
    const back = requestFor('F5', { ...base, sketchId: 'SK1', output: 'solid' })
    expect(back.ok && back.req.profiles).toEqual([RECT])
    expect(back.ok && back.req.wires).toBeUndefined()
  })
})
