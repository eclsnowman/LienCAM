// @vitest-environment jsdom
//
// 11-03 (Architect B): Draft above 3° on the Full Suite part's outer wall. Chamfer F2 bevels the
// wall's top edge, and the kernel cannot draft a tangent wall through that chamfer ring from 4°
// up. The replay drafts the body before the Chamfer and re-runs the Chamfer's own edges:
// chamfer(draft(Extrude F1)). Both routes run the one shared function (draftUnderChamfer): the
// Model tab's replay executor and the background (headless) rebuild, and they must make the same
// body. A draft that works directly today never takes this route.
// REAL occt-wasm kernel, replaying the shipped Full Suite document.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { BodyHandle, OpResult } from '../../geom/geom-service'
import { loadDocumentArchive } from '../../doc/persist'
import { RegenScheduler, type DagNodeSnapshot, type FeatureDag } from '../../doc'
import { runHeadlessDatum, runHeadlessFeature, type HeadlessReplayWorld } from '../../lib/cam/headlessFeatureReplay'
import { useReplayExecutor } from '../../components/model3d/runtime/useReplayExecutor'
import type { ReplayWorld } from '../../components/model3d/runtime/previewTypes'
import { textFor } from '../../i18n'

const WALL_PLUS_X = 'F1:XTR:5ce3d3ea-7606-4a04-9806-e0a0830cff4c:side'
const OUTER_WALL = [
  WALL_PLUS_X,
  'F1:XTR:a16245d0-77fd-4272-8499-3c2c2376a1a3:side',
  'F1:XTR:ac8d382d-4440-4cd2-94b2-c888cf70c8cf:side',
  'F1:XTR:d48a19ad-f07a-4fbd-b002-18c0d3ee0d64:side',
  'F1:XTR:40debfe9-46a4-48c8-bcdf-8071d27c0561:side',
  'F1:XTR:6c59ecbc-2977-4c78-a0b2-540a3dc384b1:side',
  'F1:XTR:90207141-f350-43ef-b6c7-ee423adcff04:side',
  'F1:XTR:dabca94c-ec3d-43eb-bf53-81faec007b80:side',
].sort()
const HEX_FACE = 'F1:XTR:20e04ee7-6324-42e5-af07-0305b6c6095a:side'

/** Chamfer F2's 14 faces as the Full Suite document names them today (pinned, never renamed). */
const F2_CHAMFER_FACES = [
  'F2:CHM:(F1:XTR:20e04ee7-6324-42e5-af07-0305b6c6095a:side∧F1:XTR:6a34730b-386f-425b-8c94-a53eccfa8e6a:side)',
  'F2:CHM:(F1:XTR:20e04ee7-6324-42e5-af07-0305b6c6095a:side∧F1:XTR:a3ff5f19-61da-4efd-b463-e567dc3789b9:side)',
  'F2:CHM:(F1:XTR:40debfe9-46a4-48c8-bcdf-8071d27c0561:side∧F1:XTR:SK1:capEnd)',
  'F2:CHM:(F1:XTR:4ad2c5c7-d6a7-40e7-9393-8d97d6636c5e:side∧F1:XTR:6638cd0f-1aea-410c-9ae2-4caea492fa4f:side)',
  'F2:CHM:(F1:XTR:4ad2c5c7-d6a7-40e7-9393-8d97d6636c5e:side∧F1:XTR:93205dff-d3d5-4c47-bb46-0db4a59b50d1:side)',
  'F2:CHM:(F1:XTR:5ce3d3ea-7606-4a04-9806-e0a0830cff4c:side∧F1:XTR:SK1:capEnd)',
  'F2:CHM:(F1:XTR:6638cd0f-1aea-410c-9ae2-4caea492fa4f:side∧F1:XTR:6a34730b-386f-425b-8c94-a53eccfa8e6a:side)',
  'F2:CHM:(F1:XTR:6c59ecbc-2977-4c78-a0b2-540a3dc384b1:side∧F1:XTR:SK1:capEnd)',
  'F2:CHM:(F1:XTR:90207141-f350-43ef-b6c7-ee423adcff04:side∧F1:XTR:SK1:capEnd)',
  'F2:CHM:(F1:XTR:93205dff-d3d5-4c47-bb46-0db4a59b50d1:side∧F1:XTR:a3ff5f19-61da-4efd-b463-e567dc3789b9:side)',
  'F2:CHM:(F1:XTR:SK1:capEnd∧F1:XTR:a16245d0-77fd-4272-8499-3c2c2376a1a3:side)',
  'F2:CHM:(F1:XTR:SK1:capEnd∧F1:XTR:ac8d382d-4440-4cd2-94b2-c888cf70c8cf:side)',
  'F2:CHM:(F1:XTR:SK1:capEnd∧F1:XTR:d48a19ad-f07a-4fbd-b002-18c0d3ee0d64:side)',
  'F2:CHM:(F1:XTR:SK1:capEnd∧F1:XTR:dabca94c-ec3d-43eb-bf53-81faec007b80:side)',
]

let client: GeomClient

function loadFullSuite(): { dag: FeatureDag; map: ReturnType<typeof loadDocumentArchive>['elementMap'] } {
  const project = JSON.parse(readFileSync(resolve(__dirname, '../../../Example Projects/Full Suite.camproject'), 'utf8')) as { document: string }
  const loaded = loadDocumentArchive(Buffer.from(project.document, 'base64'))
  return { dag: loaded.dag, map: loaded.elementMap }
}

function draftNode(faces: string[], angleDeg: number, id = 'D1'): DagNodeSnapshot {
  return {
    id, kind: 'feature', consumes: ['F2'], refs: [], hidden: false, suppressed: false, degraded: false, diagnostics: [], lastGoodBoundTo: {},
    payload: { opType: 'draft', ownerId: 'F2', faces, angleDeg, pullAxis: 'z', pullFlip: false, offset: 0, name: `Draft ${id}` },
  } as unknown as DagNodeSnapshot
}

/** The background rebuild: the headless replay of the document, then the draft node. */
async function headless(node: DagNodeSnapshot): Promise<OpResult> {
  const { dag, map } = loadFullSuite()
  const scheduler = new RegenScheduler(dag, map)
  const bodyHandles = new Map<string, BodyHandle>()
  const world: HeadlessReplayWorld = { dag, map, scheduler, client, bodyHandles, modelItemId: 'legacy' }
  for (const id of dag.nodeIds()) scheduler.markDirty(id)
  await scheduler.run(async (n) => {
    if (n.kind === 'datum') return runHeadlessDatum(world, n)
    if (n.kind === 'feature') return (await runHeadlessFeature(world, n)) ?? { ok: false, diagnostics: [] }
    return { ok: true, diagnostics: [] }
  })
  return (await runHeadlessFeature(world, node))!
}

/** The Model tab: the workbench's own replay executor over the same document, then the draft node. */
async function modelTab(node: DagNodeSnapshot): Promise<OpResult> {
  const { dag, map } = loadFullSuite()
  const scheduler = new RegenScheduler(dag, map)
  const workbenchText = textFor('sketch-and-model-workbench')
  const { result } = renderHook(() => useReplayExecutor({
    clientRef: { current: client },
    // the real finalizer publishes the body under its node; nothing here has face edits
    makeReplayFinalizer: (world: ReplayWorld) => async (n: DagNodeSnapshot, r: OpResult) => {
      if (r.ok && r.body !== undefined) world.bodyHandles.set(n.id, r.body)
      return r
    },
    modelItemId: 'legacy',
    solveServiceRef: { current: null },
    workbenchText,
  } as never))
  const world: ReplayWorld = {
    dag, map, scheduler, bodyHandles: new Map(),
    setFeatureVisible: () => undefined, disposePriorReplayHandle: async () => undefined, disposeHandle: async () => undefined,
    ownHandle: () => undefined, inheritBodyAppearance: () => undefined, publishBody: async () => undefined,
    migrateFaceIds: () => undefined, recomputeSketchProfile: async () => [],
  }
  const executor = result.current.makeReplayExecutor(world)
  for (const id of dag.nodeIds()) scheduler.markDirty(id)
  await scheduler.run(executor)
  return executor(node)
}

async function facts(r: OpResult) {
  expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true)
  const snaps = await client.snapshotsFor(r.body!)
  const volume = (await client.measure(r.body!, 'volume')).value
  return { ids: Object.keys(snaps).sort(), snaps, volume }
}

beforeAll(async () => {
  client = createLocalGeomService()
  await client.init()
}, 120_000)

afterAll(async () => { await client.terminate() })

describe('Draft above 3° on a wall Chamfer F2 bevelled (Full Suite part)', () => {
  it('10° on one wall face: the whole wall drafts, Chamfer F2 is rebuilt, every face id is kept, on both routes alike', async () => {
    const [bg, tab] = [await headless(draftNode([WALL_PLUS_X], 10)), await modelTab(draftNode([WALL_PLUS_X], 10))]
    const a = await facts(bg), b = await facts(tab)
    // the same body on the Model tab and in the background rebuild
    expect(b.ids).toEqual(a.ids)
    expect(b.volume).toBeCloseTo(a.volume, 9)
    // the faces of the chamfered part, every one kept: Chamfer F2's 14 faces under today's names
    expect(a.ids.filter((id) => id.startsWith('F2:CHM:'))).toEqual(F2_CHAMFER_FACES)
    // the whole outer wall leans in by 10°, the hex pocket stays straight
    const sin = Math.sin((10 * Math.PI) / 180)
    const leaning = a.ids.filter((id) => {
      const s = a.snaps[id]
      return s.type === 'cone' ? OUTER_WALL.includes(id) : s.type === 'plane' && Math.abs(s.normal[2] - sin) < 1e-6
    }).sort()
    expect(leaning).toEqual(OUTER_WALL)
    expect(Math.abs(a.snaps[HEX_FACE].normal[2])).toBeLessThan(1e-9)
    // the draft's own delta: nothing generated or deleted
    expect(bg.elementMap?.generated).toEqual([])
    expect(bg.elementMap?.deleted).toEqual([])
  }, 600_000)

  it('drafts that work directly today come back unchanged (same ids, same volume as the direct draft)', async () => {
    // 3° and 1° on the outer wall (picked from two of its faces) both build directly on Chamfer F2's body
    for (const [faces, angle] of [[[WALL_PLUS_X], 3], [['F1:XTR:a16245d0-77fd-4272-8499-3c2c2376a1a3:side'], 1]] as const) {
      const node = draftNode([...faces], angle)
      const viaReplay = await facts(await headless(node))
      // the same request straight to the kernel, on the same rebuilt body
      const { dag, map } = loadFullSuite()
      const scheduler = new RegenScheduler(dag, map)
      const bodyHandles = new Map<string, BodyHandle>()
      const world: HeadlessReplayWorld = { dag, map, scheduler, client, bodyHandles, modelItemId: 'legacy' }
      for (const id of dag.nodeIds()) scheduler.markDirty(id)
      await scheduler.run(async (n) => n.kind === 'datum' ? runHeadlessDatum(world, n) : n.kind === 'feature' ? (await runHeadlessFeature(world, n))! : { ok: true, diagnostics: [] })
      const direct = await facts(await client.applyDraft({
        featureId: 'D1', body: bodyHandles.get('F2')!, faces: [...faces], angleDeg: angle,
        neutralPlane: { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 } }, pullDir: { x: 0, y: 0, z: 1 },
      }))
      expect(viaReplay.ids).toEqual(direct.ids)
      expect(viaReplay.volume).toBe(direct.volume)
    }
  }, 600_000)
})
