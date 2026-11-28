// P4-22: a MOVED body's PLAIN old face names survive save/restore.
//
// transformBody identity:'replace' keeps an in-memory alias old -> new for
// every face of the source, so each old face id resolves on the live moved
// body. Before P4-22 only the INHERITED (healed) aliases got the live-survivor
// marker modified[new]=[new] that aliasesFromDelta needs, so after
// serializeBody + restoreBody(move's delta) every plain old id came back
// 'lost' while the live body still answered it. Edit previews restore a moved
// owner from exactly that delta, so the two answers must agree.
//
// The invariant (aliasLineageMatrix): for EVERY old face id of the source,
// resolve() gives the same answer on the live moved body and on the restored
// one, and that answer is the face the material moved to (checked by
// POSITION). Also pinned: a second move of the restored body still carries
// names from before the first move, and a COPY still answers to none of them.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { GeomEngine } from '../../geom/worker/geom-engine.ts'
import type { BodyHandle, StableId } from '../../geom/geom-service.ts'
import { healedStep } from './fixtures/healedStep.ts'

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
const liveIds = (body: BodyHandle) => Object.keys(engine.snapshotsFor(body)) as StableId[]

/** The live face id `id` resolves to on `body`, or null when it is lost. */
async function faceFor(body: BodyHandle, id: StableId): Promise<StableId | null> {
  const [r] = await engine.resolve(body, [id])
  if (r.status === 'lost' || r.localIndex === undefined) return null
  const byIndex = await engine.resolve(body, liveIds(body))
  return byIndex.find((x) => x.status === 'exact' && x.localIndex === r.localIndex)?.id ?? null
}

const roundTrip = async (body: BodyHandle, map: Parameters<GeomEngine['restoreBody']>[1]) =>
  engine.restoreBody(await engine.serializeBody(body), map)

/** Every PLAIN old name (a live face of the source that no heal touched),
 *  with where its material sits. */
type Name = { id: StableId; at: Vec3 }
async function plainNames(): Promise<{ body: BodyHandle; names: Name[] }> {
  const h = await healedStep(engine)
  const names = liveIds(h.body)
    .filter((id) => id !== h.merge.winner)
    .map((id) => ({ id, at: centroidOf(h.body, id) }))
  expect(names.length, 'non-vacuity: the source has plain faces').toBeGreaterThanOrEqual(4)
  return { body: h.body, names }
}

async function expectSameAnswerOnMovedFace(live: BodyHandle, restored: BodyHandle, names: Name[], map: (p: Vec3) => Vec3, when: string) {
  for (const n of names) {
    const a = await faceFor(live, n.id)
    const b = await faceFor(restored, n.id)
    expect(a, `${when}: plain name ${n.id} must find a face on the live moved body`).not.toBeNull()
    expect(b, `${when}: plain name ${n.id} must give the live answer (${a}) after save/restore, not lost`).toBe(a)
    expect(near(centroidOf(restored, b!), map(n.at)),
      `${when}: ${n.id} resolves to ${b} at ${centroidOf(restored, b!)} but its material moved to ${map(n.at)}`).toBe(true)
  }
}

describe('P4-22: a moved body keeps its plain face names after save/restore', () => {
  for (const kind of ['translate', 'mirror'] as const) {
    it(`${kind} REPLACE: every plain old name gives the same answer live and restored, through a second move`, async () => {
      const { body, names } = await plainNames()
      const { move, map } = MOVES[kind]

      const moved = await engine.transformBody({ featureId: 'P422M', body, transform: move, identity: 'replace' })
      expect(moved.ok, JSON.stringify(moved.diagnostics)).toBe(true)
      const delta = moved.elementMap!
      // The delta states each rename AND each result's survivor marker.
      for (const n of names) {
        const next = delta.modified[n.id]
        expect(next?.length, `modified[${n.id}] names one moved face`).toBe(1)
        expect(delta.modified[next![0]], `survivor marker for ${next![0]}`).toEqual([next![0]])
      }
      expect(delta.generated, 'a replace generates nothing').toEqual([])
      expect(delta.deleted, 'a replace deletes nothing').toEqual([])

      const restored = await roundTrip(moved.body!, delta)
      await expectSameAnswerOnMovedFace(moved.body!, restored, names, map, `${kind} first move`)

      const again = await engine.transformBody({ featureId: 'P422N', body: restored, transform: move, identity: 'replace' })
      expect(again.ok, JSON.stringify(again.diagnostics)).toBe(true)
      const twice = (p: Vec3) => map(map(p))
      await expectSameAnswerOnMovedFace(again.body!, await roundTrip(again.body!, again.elementMap!), names, twice, `${kind} second move`)
    })

    it(`${kind} COPY: the copy still answers to none of the source's plain names`, async () => {
      const { body, names } = await plainNames()
      const copy = await engine.transformBody({ featureId: 'P422C', body, transform: MOVES[kind].move, identity: 'copy' })
      expect(copy.ok, JSON.stringify(copy.diagnostics)).toBe(true)
      expect(copy.elementMap!.modified, 'a copy replaces nothing').toEqual({})
      const restored = await roundTrip(copy.body!, copy.elementMap!)
      for (const b of [copy.body!, restored]) {
        for (const n of names) expect(await faceFor(b, n.id), `the copy must not answer to ${n.id}`).toBeNull()
      }
    })
  }
})
