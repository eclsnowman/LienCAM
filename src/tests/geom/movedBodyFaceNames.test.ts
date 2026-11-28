// P4-21 (from WO-3406): a MOVED body keeps every face name it inherited.
//
// A move (transformBody identity:'replace') re-builds the same material in a
// new place. Every name a later feature may hold for that material -- the
// body's own live face ids AND the merged-away ids a heal folded into a
// survivor -- must still find the face that material moved to, on the live
// body and again after a serialize/restore round trip, and again after a
// SECOND move of the restored body. A copy (identity:'copy') is new material:
// it answers to none of the source's names, and the source keeps all of them.
//
// Scope (the WO-3406 ruling in transformBody): the INHERITED names -- the
// merged-away loser and the survivor it resolves through -- are carried by the
// move's delta, so they survive save/restore. The body's other old face ids
// are plain renames: the move's delta states each as modified[old]=[new] for
// callers to migrate, and they resolve on the live moved body only.
//
// "Finds the moved face" is checked by POSITION, not by "some face came back":
// the face an old name resolves to must be the face whose centroid is the
// source face's centroid carried through the same rigid move.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { GeomEngine } from '../../geom/worker/geom-engine.ts'
import type { BodyHandle, StableId } from '../../geom/geom-service.ts'
import { healedStep, type HealedStep } from './fixtures/healedStep.ts'

type Vec3 = [number, number, number]
type Move = { kind: 'translate'; delta: { x: number; y: number; z: number } }
  | { kind: 'mirror'; plane: { origin: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number }; xDir: { x: number; y: number; z: number } } }

const MOVES: Record<'translate' | 'mirror', { move: Move; map: (p: Vec3) => Vec3 }> = {
  translate: {
    move: { kind: 'translate', delta: { x: 2, y: -3, z: 5 } },
    map: ([x, y, z]) => [x + 2, y - 3, z + 5],
  },
  mirror: {
    move: { kind: 'mirror', plane: { origin: { x: 70, y: 0, z: 0 }, normal: { x: 1, y: 0, z: 0 }, xDir: { x: 0, y: 1, z: 0 } } },
    map: ([x, y, z]) => [140 - x, y, z],
  },
}

let engine: GeomEngine
beforeAll(async () => { engine = new GeomEngine(); await engine.init() })
afterAll(async () => { await engine.disposeKernel() })

const centroidOf = (body: BodyHandle, id: StableId): Vec3 => {
  const s = engine.snapshotsFor(body)[id] as { centroid: number[] } | undefined
  if (!s) throw new Error(`no snapshot for ${id}`)
  return [s.centroid[0], s.centroid[1], s.centroid[2]]
}
const near = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-6

/** Every name the healed source answers to, with WHERE its material sits:
 *  each live face id at its own centroid, and the merged-away loser at the
 *  centroid of the survivor that absorbed it. */
type Name = { id: StableId; at: Vec3; inherited: boolean }
function namesOf(h: HealedStep): Name[] {
  const live = Object.keys(engine.snapshotsFor(h.body)) as StableId[]
  expect(live, 'the merged-away loser must not be a live face (the fixture must really heal)').not.toContain(h.merge.loser)
  expect(live, 'the survivor must be a live face').toContain(h.merge.winner)
  const winnerAt = centroidOf(h.body, h.merge.winner)
  return [
    ...live.map((id) => ({ id, at: centroidOf(h.body, id), inherited: id === h.merge.winner })),
    { id: h.merge.loser, at: winnerAt, inherited: true },
  ]
}
const inheritedOf = (names: Name[]) => names.filter((n) => n.inherited)

/** The live face id that `id` resolves to on `body`, or null when it is lost. */
async function faceFor(body: BodyHandle, id: StableId): Promise<StableId | null> {
  const [r] = await engine.resolve(body, [id])
  if (r.status === 'lost' || r.localIndex === undefined) return null
  const live = Object.keys(engine.snapshotsFor(body)) as StableId[]
  const byIndex = await engine.resolve(body, live)
  return byIndex.find((x) => x.status === 'exact' && x.localIndex === r.localIndex)?.id ?? null
}

async function expectEveryNameOnMovedFace(body: BodyHandle, names: Name[], map: (p: Vec3) => Vec3, when: string) {
  expect(names.filter((n) => n.inherited).length, 'non-vacuity: the loser and its survivor are both checked').toBeGreaterThanOrEqual(2)
  for (const n of names) {
    const face = await faceFor(body, n.id)
    expect(face, `${when}: ${n.inherited ? 'inherited' : 'live'} name ${n.id} must still find a face`).not.toBeNull()
    expect(near(centroidOf(body, face!), map(n.at)),
      `${when}: ${n.id} resolves to ${face} at ${centroidOf(body, face!)} but its material moved to ${map(n.at)}`).toBe(true)
  }
}

const roundTrip = async (body: BodyHandle, map: Parameters<GeomEngine['restoreBody']>[1]) =>
  engine.restoreBody(await engine.serializeBody(body), map)

describe('P4-21: a moved body keeps its inherited face names', () => {
  for (const kind of ['translate', 'mirror'] as const) {
    it(`${kind} REPLACE: every inherited name resolves to the moved face, before and after save/restore, and through a second move`, async () => {
      const h = await healedStep(engine)
      const names = namesOf(h)
      const { move, map } = MOVES[kind]

      const moved = await engine.transformBody({ featureId: 'P421M', body: h.body, transform: move, identity: 'replace' })
      expect(moved.ok, JSON.stringify(moved.diagnostics)).toBe(true)
      await expectEveryNameOnMovedFace(moved.body!, names, map, `${kind} live`)

      const restored = await roundTrip(moved.body!, moved.elementMap!)
      await expectEveryNameOnMovedFace(restored, inheritedOf(names), map, `${kind} after save/restore`)

      // The restored body moves again: names from BEFORE the first move must
      // follow the material through both moves (lineage survived the restore).
      const again = await engine.transformBody({ featureId: 'P421N', body: restored, transform: move, identity: 'replace' })
      expect(again.ok, JSON.stringify(again.diagnostics)).toBe(true)
      const twice = (p: Vec3) => map(map(p))
      await expectEveryNameOnMovedFace(again.body!, inheritedOf(names), twice, `${kind} second move`)
      await expectEveryNameOnMovedFace(await roundTrip(again.body!, again.elementMap!), inheritedOf(names), twice, `${kind} second move after save/restore`)
    })

    it(`${kind} COPY: the copy answers to none of the source's names; the source keeps all of them`, async () => {
      const h = await healedStep(engine)
      const names = namesOf(h)
      const { move } = MOVES[kind]

      const copy = await engine.transformBody({ featureId: 'P421C', body: h.body, transform: move, identity: 'copy' })
      expect(copy.ok, JSON.stringify(copy.diagnostics)).toBe(true)
      expect(copy.body).not.toBe(h.body)
      expect(copy.elementMap!.modified, 'a copy replaces nothing').toEqual({})
      expect(copy.elementMap!.deleted, 'a copy deletes nothing').toEqual([])

      const restored = await roundTrip(copy.body!, copy.elementMap!)
      for (const body of [copy.body!, restored]) {
        for (const n of names) {
          expect(await faceFor(body, n.id), `the copy must not answer to the source name ${n.id}`).toBeNull()
        }
      }
      await expectEveryNameOnMovedFace(h.body, names, (p) => p, `${kind} source after copy`)
    })
  }
})
