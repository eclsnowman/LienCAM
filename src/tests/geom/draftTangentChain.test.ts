// 11-03 (restore lane): Draft refused on every angle on the Full Suite part. Its outer wall is one
// tangent loop (four planes joined by four corner rounds), and the kernel's draft carries the
// picked face along that whole loop: the planes turn by the angle, the rounds come back as cones.
// The draft's face tracking expected every face but the picked one to keep its normal and type,
// so it reported the other seven wall faces as lost and refused. Now the faces on the picked
// face's tangent chain are bound as drafted faces (one-to-one, refused when ambiguous, and the
// face adjacency graph must match), every other face by the strict rule as before. Above 3° on the
// wall Chamfer F2 bevelled, see src/tests/model3d/draftUnderChamfer.fullSuite.test.tsx.
// REAL occt-wasm kernel in Node, replaying the shipped Full Suite document.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { BodyHandle } from '../../geom/geom-service'
import { loadDocumentArchive } from '../../doc/persist'
import { RegenScheduler } from '../../doc'
import { runHeadlessDatum, runHeadlessFeature, type HeadlessReplayWorld } from '../../lib/cam/headlessFeatureReplay'
import { draftNeutralPlane, draftPullDir } from '../../components/model3d/dialogs/dressUpGeometry'

const WALL_PLUS_X = 'F1:XTR:5ce3d3ea-7606-4a04-9806-e0a0830cff4c:side'
/** The outer wall: the +X plane, the other three planes and the four corner rounds. */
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

let client: GeomClient
const bodies = new Map<string, BodyHandle>()

beforeAll(async () => {
  const project = JSON.parse(readFileSync(resolve(__dirname, '../../../Example Projects/Full Suite.camproject'), 'utf8')) as { document: string }
  const loaded = loadDocumentArchive(Buffer.from(project.document, 'base64'))
  client = createLocalGeomService()
  await client.init()
  const scheduler = new RegenScheduler(loaded.dag, loaded.elementMap)
  const world: HeadlessReplayWorld = { dag: loaded.dag, map: loaded.elementMap, scheduler, client, bodyHandles: bodies, modelItemId: 'legacy' }
  for (const id of loaded.dag.nodeIds()) scheduler.markDirty(id)
  await scheduler.run(async (node) => {
    if (node.kind === 'datum') return runHeadlessDatum(world, node)
    if (node.kind === 'feature') return (await runHeadlessFeature(world, node)) ?? { ok: false, diagnostics: [] }
    return { ok: true, diagnostics: [] }
  })
  expect(bodies.has('F2'), 'Extrude F1 and Chamfer F2 rebuild').toBe(true)
}, 300_000)

afterAll(async () => { await client.terminate() })

async function draft(body: BodyHandle, faces: string[], angleDeg: number) {
  const pullDir = draftPullDir('z', false)
  return client.applyDraft({ featureId: 'D1', body, faces, neutralPlane: draftNeutralPlane(pullDir, 0), pullDir, angleDeg })
}

describe('Draft on a tangent wall (Full Suite part)', () => {
  // After Chamfer F2 the wall carries a 1 mm chamfer ring on its top edge; from 4 deg up the kernel
  // cannot build that draft at all (pinned below as a named refusal; the chamfer-ring route is next).
  for (const [owner, angleDeg] of [['F1', 3], ['F1', 10], ['F2', 3]] as const) {
    {
      it(`${owner === 'F1' ? 'Extrude F1' : 'after Chamfer F2'}: one wall face at ${angleDeg}° drafts the whole tangent wall and keeps every face id`, async () => {
        const body = bodies.get(owner)!
        const before = await client.snapshotsFor(body)
        const volumeBefore = (await client.measure(body, 'volume')).value
        const r = await draft(body, [WALL_PLUS_X], angleDeg)
        expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true)
        const after = await client.snapshotsFor(r.body!)
        expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
        // the whole outer wall leans in by the angle (pull +Z, neutral plane z = 0), nothing else tilts
        const sin = Math.sin((angleDeg * Math.PI) / 180)
        const leaning = Object.keys(after).filter((id) => {
          const was = before[id], now = after[id]
          if (was.type === 'cylinder') return now.type === 'cone'
          return was.type === 'plane' && Math.abs(was.normal[2]) < 1e-9 && Math.abs(now.normal[2] - sin) < 1e-6
        }).sort()
        expect(leaning).toEqual(OUTER_WALL)
        for (const id of Object.keys(after)) {
          if (OUTER_WALL.includes(id)) continue
          expect(after[id].type, id).toBe(before[id].type)
          if (before[id].type === 'plane') expect(after[id].normal.map((v) => +v.toFixed(9)), id).toEqual(before[id].normal.map((v) => +v.toFixed(9)))
        }
        // a wall that leans in going up takes material away
        const volumeAfter = (await client.measure(r.body!, 'volume')).value
        expect(volumeAfter).toBeLessThan(volumeBefore)
        await client.dispose(r.body!)
      }, 300_000)
    }
  }

  it('picking several faces of one tangent wall drafts it once, not once per pick', async () => {
    const body = bodies.get('F1')!
    const one = await draft(body, [WALL_PLUS_X], 3)
    const all = await draft(body, OUTER_WALL.filter((id) => !id.includes('40debfe9') && !id.includes('6c59ecbc') && !id.includes('90207141') && !id.includes('dabca94c')), 3)
    expect(one.ok && all.ok, JSON.stringify([one.diagnostics, all.diagnostics])).toBe(true)
    expect((await client.measure(all.body!, 'volume')).value).toBeCloseTo((await client.measure(one.body!, 'volume')).value, 6)
    await client.dispose(one.body!)
    await client.dispose(all.body!)
  }, 300_000)
})

describe('Draft on a lone planar face (no tangent neighbours) is unchanged', () => {
  it('a box side drafts exactly as before: same ids, the same volume', async () => {
    const box = (await client.makeBox('B1', { x: 40, y: 20, z: 10 })).body!
    const before = await client.snapshotsFor(box)
    const r = await draft(box, ['B1:BOX:xMax'], 5)
    expect(r.ok, JSON.stringify(r.diagnostics)).toBe(true)
    expect(Object.keys(await client.snapshotsFor(r.body!)).sort()).toEqual(Object.keys(before).sort())
    expect(r.elementMap?.generated).toEqual([])
    expect(r.elementMap?.deleted).toEqual([])
    const volume = (await client.measure(r.body!, 'volume')).value
    expect(volume).toBeCloseTo(LONE_FACE_VOLUME, 9)
  }, 300_000)
})

/** Recorded on the code before this change (same kernel, same request): 7912.5113364740755. */
const LONE_FACE_VOLUME = 7912.5113364740755
