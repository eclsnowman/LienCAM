// WO-3247: a linear Feature Pattern of one planar Hole, replayed through the
// shared adapter (src/doc/features/featurePattern.ts -> holePattern.ts) on the
// REAL occt-wasm kernel - the step the Model screen executor and the
// background replay both call.
//
// The order's measuring stick: plate 100 x 40 x 8, a through hole D4 at
// (10, 10, 8), +X spacing 15 count 5 -> centres x = 10, 25, 40, 55, 70.
// Suppress member 2 -> four holes, 32000 - 128 pi mm3. Spacing 12 -> the
// active centres are 10, 22, 46, 58 under the same ids. Seed diameter 6 ->
// 32000 - 288 pi. Member 3 keeps its id through every edit. Blind D4 depth 3,
// four holes -> 31849.2035526277 mm3, floor at Z = 5 (Z = 4 material, Z = 6
// void); depth 5 puts the floor at Z = 3. Tolerances 1e-6 mm / 1e-6 relative.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { BodyHandle, HoleRequest, OpResult } from '../../geom/geom-service'
import { ElementMap, FeatureDag, applyFeatureDelta, type DagNodeSnapshot } from '../../doc'
import {
  activePatternSlots,
  composeElementMapDeltas,
  featurePatternConsumes,
  linearFeaturePatternPayload,
  replayFeaturePattern,
  validateFeaturePatternPayload,
  type FeaturePatternRefusal,
} from '../../doc/features/featurePattern'
import { featurePatternRefusalText } from '../../lib/operatorLabels'

const TOP = 'F1:BOX:zMax'
const PLATE = 'F1'
const SEED = 'H1'
const PATTERN = 'P1'
const X = { x: 1, y: 0, z: 0 }
const TOL = 1e-6

let client: GeomClient

beforeAll(async () => {
  client = createLocalGeomService()
  await client.init()
}, 60_000)

afterAll(async () => {
  await client.terminate().catch(() => undefined)
})

interface World {
  dag: FeatureDag
  map: ElementMap
  seedBody: BodyHandle
  handles: BodyHandle[]
}

type SeedHole = Pick<HoleRequest, 'style' | 'depth'>
const THROUGH_D4: SeedHole = { style: { kind: 'simple', diameter: 4 }, depth: { kind: 'throughAll' } }

/** The plate, the seed hole on its top face, the live map after both, and the
 *  history holding them - the pattern's position in a real document. */
async function plateWithSeed(seed: SeedHole = THROUGH_D4): Promise<World> {
  const box = await client.makeBox(PLATE, { x: 100, y: 40, z: 8 })
  const holeReq: HoleRequest = { featureId: SEED, body: box.body!, face: TOP, points: [{ x: 10, y: 10, z: 8 }], ...seed }
  const hole = await client.makeHole(holeReq)
  expect(hole.ok).toBe(true)
  const map = new ElementMap()
  applyFeatureDelta(map, box.elementMap!)
  applyFeatureDelta(map, hole.elementMap!)
  const dag = new FeatureDag()
  dag.insertNode({ id: PLATE, kind: 'import', payload: { name: 'Plate' } })
  dag.insertNode({
    id: SEED, kind: 'feature', consumes: [PLATE],
    payload: { opType: 'hole', ownerId: PLATE, faceId: TOP, points: holeReq.points, style: seed.style, depth: seed.depth, seed: holeReq.points[0], normal: { x: 0, y: 0, z: 1 }, placement: { kind: 'single' }, name: 'Hole 1' },
  })
  return { dag, map, seedBody: hole.body!, handles: [box.body!, hole.body!] }
}

function patternNode(world: World, payload: Record<string, unknown>): DagNodeSnapshot {
  if (world.dag.has(PATTERN)) world.dag.removeNode(PATTERN)
  const consumes = typeof payload.seedFeatureId === 'string' && typeof payload.targetBodyId === 'string'
    ? featurePatternConsumes(payload as { seedFeatureId: string; targetBodyId: string }).filter((id) => id !== PATTERN)
    : [SEED]
  world.dag.insertNode({ id: PATTERN, kind: 'feature', consumes, payload })
  return world.dag.getNode(PATTERN)!
}

const refusals: FeaturePatternRefusal[] = []
async function replay(world: World, payload: Record<string, unknown>, opts: { isCancelled?: () => boolean } = {}): Promise<OpResult> {
  return replayFeaturePattern(patternNode(world, payload), {
    dag: world.dag,
    map: world.map,
    client,
    lookupLiveBody: (id) => (id === SEED ? world.seedBody : undefined),
    refusalText: (r) => { refusals.push(r); return featurePatternRefusalText(r) },
    ...opts,
  })
}

const row = (over: Partial<Parameters<typeof linearFeaturePatternPayload>[0]> = {}) =>
  ({ ...linearFeaturePatternPayload({ seedFeatureId: SEED, targetBodyId: SEED, direction: X, spacingMm: 15, count: 5, name: 'Pattern 1', ...over }) }) as unknown as Record<string, unknown>

const volumeOf = async (body: BodyHandle): Promise<number> => (await client.measure(body, 'volume')).value
const memberId = (slot: number): string => `${PATTERN}:PAT:i${slot}:${SEED}:HOL:i0`

/** The member hole centres, read from each member's own wall face. */
function memberCentres(result: OpResult): Map<number, { x: number; y: number }> {
  const out = new Map<number, { x: number; y: number }>()
  for (const id of result.elementMap!.generated) {
    const m = /^P1:PAT:i(\d+):H1:HOL:i0:wall$/.exec(id)
    if (m === null) continue
    const c = result.elementMap!.geometry![id].centroid
    out.set(Number(m[1]), { x: c.x, y: c.y })
  }
  return out
}

function floorZ(result: OpResult, slot: number): number {
  return result.elementMap!.geometry![`${memberId(slot)}:floor`].centroid.z
}

describe('WO-3247: linear Hole pattern on the real kernel', () => {
  it('+X spacing 15 count 5 cuts members at x = 25, 40, 55, 70 beside the seed at 10', async () => {
    const world = await plateWithSeed()
    const r = await replay(world, row())
    expect(r.ok).toBe(true)
    const centres = memberCentres(r)
    expect([...centres.keys()].sort()).toEqual([1, 2, 3, 4])
    for (const [slot, c] of centres) {
      expect(Math.abs(c.x - (10 + 15 * slot))).toBeLessThan(TOL)
      expect(Math.abs(c.y - 10)).toBeLessThan(TOL)
    }
    const v = await volumeOf(r.body!)
    expect(Math.abs(v - (32000 - 160 * Math.PI)) / v).toBeLessThan(TOL)
    // The seed's own hole is untouched and is not replayed (no slot 0).
    expect(r.elementMap!.generated.some((id) => id.includes(':PAT:i0:'))).toBe(false)
  }, 120_000)

  it('suppressing member 2 leaves four holes; spacing 12 moves them under the same ids; diameter 6 follows the seed', async () => {
    const world = await plateWithSeed()
    const suppressed = await replay(world, row({ suppressedSlots: [2] }))
    expect(suppressed.ok).toBe(true)
    const v1 = await volumeOf(suppressed.body!)
    expect(Math.abs(v1 - 31597.8761403405) / v1).toBeLessThan(TOL)
    expect([...memberCentres(suppressed).keys()].sort()).toEqual([1, 3, 4])
    const ids1 = [...suppressed.elementMap!.generated].sort()

    const respaced = await replay(world, row({ suppressedSlots: [2], spacingMm: 12 }))
    const centres = memberCentres(respaced)
    expect([10, ...[...centres.values()].map((c) => c.x)].map((x) => Math.round(x * 1e6) / 1e6).sort((a, b) => a - b)).toEqual([10, 22, 46, 58])
    expect([...respaced.elementMap!.generated].sort()).toEqual(ids1)
    expect(Math.abs((await volumeOf(respaced.body!)) - 31597.8761403405) / 31597.8761403405).toBeLessThan(TOL)

    // A seed diameter edit: the seed rebuilt at D6 and the pattern replays it.
    const wider = await plateWithSeed({ style: { kind: 'simple', diameter: 6 }, depth: { kind: 'throughAll' } })
    const widened = await replay(wider, row({ suppressedSlots: [2], spacingMm: 12 }))
    expect(widened.ok).toBe(true)
    const v3 = await volumeOf(widened.body!)
    expect(Math.abs(v3 - 31095.2213157661) / v3).toBeLessThan(TOL)
    expect([...widened.elementMap!.generated].sort()).toEqual(ids1)
    for (const result of [suppressed, respaced, widened]) {
      expect(result.elementMap!.generated).toContain(`${memberId(3)}:wall`)
    }
  }, 180_000)

  it('a blind D4 depth 3 seed: four holes 31849.2035526277 mm3, floor at Z 5; depth 5 moves it to Z 3', async () => {
    const shallow = await plateWithSeed({ style: { kind: 'simple', diameter: 4 }, depth: { kind: 'blind', distance: 3 } })
    const r = await replay(shallow, row({ suppressedSlots: [2] }))
    expect(r.ok).toBe(true)
    const v = await volumeOf(r.body!)
    expect(Math.abs(v - 31849.2035526277) / v).toBeLessThan(TOL)
    for (const slot of [1, 3, 4]) {
      const z = floorZ(r, slot)
      expect(Math.abs(z - 5)).toBeLessThan(TOL)
      // Z = 4 below the floor is material, Z = 6 above it is the hole.
      expect(4 < z && z < 6).toBe(true)
    }
    const deeper = await plateWithSeed({ style: { kind: 'simple', diameter: 4 }, depth: { kind: 'blind', distance: 5 } })
    const d = await replay(deeper, row({ suppressedSlots: [2] }))
    for (const slot of [1, 3, 4]) expect(Math.abs(floorZ(d, slot) - 3)).toBeLessThan(TOL)
  }, 180_000)

  it('the one published delta carries the support face to the end and names every member face', async () => {
    const world = await plateWithSeed()
    const r = await replay(world, row({ count: 3 }))
    const delta = r.elementMap!
    expect(delta.featureId).toBe(PATTERN)
    expect(delta.modified[TOP]).toEqual([TOP])
    applyFeatureDelta(world.map, delta)
    expect(world.map.resolve(TOP).boundTo).toEqual([TOP])
    for (const slot of [1, 2]) {
      expect(world.map.resolve(`${memberId(slot)}:wall`).status).toBe('exact')
    }
  }, 120_000)

  it('a direction out of the face plane refuses member 1 by name and publishes nothing', async () => {
    const world = await plateWithSeed()
    refusals.length = 0
    const r = await replay(world, row({ direction: { x: 1, y: 0, z: 0.001 } }))
    expect(r.ok).toBe(false)
    expect(r.body).toBeUndefined()
    expect(refusals.at(-1)).toMatchObject({ kind: 'outOfPlaneDirection', member: 1 })
    expect(r.diagnostics[0].params?.reason).toMatch(/member 1: the direction leaves the face/)
  }, 120_000)

  it('a member off the face refuses that member (makeHole trim check) and publishes nothing', async () => {
    const world = await plateWithSeed()
    refusals.length = 0
    const r = await replay(world, row({ spacingMm: 30, count: 5 }))
    expect(r.ok).toBe(false)
    expect(r.body).toBeUndefined()
    expect(refusals.at(-1)).toMatchObject({ kind: 'pointOutsideTrim', member: 4 })
  }, 120_000)

  it('a member that removes nothing (over the seed hole) refuses as no new material', async () => {
    const world = await plateWithSeed()
    refusals.length = 0
    // spacing 0.5 along +X puts member 1 inside the seed's own D4 hole
    const r = await replay(world, row({ spacingMm: 0.5, count: 2 }))
    expect(r.ok).toBe(false)
    expect(['noNewMaterial', 'pointOutsideTrim']).toContain(refusals.at(-1)?.kind)
    expect(refusals.at(-1)?.member).toBe(1)
  }, 120_000)

  it('cancellation after member 1 publishes nothing', async () => {
    const world = await plateWithSeed()
    refusals.length = 0
    let calls = 0
    const r = await replay(world, row(), { isCancelled: () => ++calls > 1 })
    expect(r.ok).toBe(false)
    expect(refusals.at(-1)).toMatchObject({ kind: 'cancelled', member: 2 })
  }, 120_000)

  it('refuses a seed that is not a Hole, a suppressed seed, a target without the seed, and a cycle', async () => {
    const world = await plateWithSeed()
    refusals.length = 0
    expect((await replay(world, row({ seedFeatureId: PLATE, targetBodyId: SEED }))).ok).toBe(false)
    expect(refusals.at(-1)?.kind).toBe('badSourceKind')
    expect((await replay(world, row({ targetBodyId: PLATE }))).ok).toBe(false)
    expect(refusals.at(-1)?.kind).toBe('nonDescendantTarget')
    expect((await replay(world, row({ targetBodyId: PATTERN }))).ok).toBe(false)
    expect(refusals.at(-1)?.kind).toBe('cycle')
    world.dag.setSuppressed(SEED, true)
    expect((await replay(world, row())).ok).toBe(false)
    expect(refusals.at(-1)?.kind).toBe('suppressedSource')
  }, 120_000)
})

describe('WO-3247: pattern payload validation', () => {
  const problem = (over: Record<string, unknown>) => {
    const p = { ...row(), ...over }
    const v = validateFeaturePatternPayload(p)
    return v.ok ? 'ok' : v.problem
  }
  const dist = (over: Record<string, unknown>) => ({ distribution: { kind: 'linear', direction: X, spacingMm: 15, count: 5, ...over } })

  it('accepts sorted unique positive slots, dormant slots above the count included', () => {
    expect(problem({ suppressedSlots: [2, 7] })).toBe('ok')
    expect(activePatternSlots(5, [2, 7])).toEqual([1, 3, 4])
    expect(activePatternSlots(8, [2, 7])).toEqual([1, 3, 4, 5, 6])
  })

  it('refuses slot 0, fractions, NaN, duplicates and unsorted slots', () => {
    for (const slots of [[0], [1.5], [Number.NaN], [2, 2], [3, 2], ['1']]) {
      expect(problem({ suppressedSlots: slots })).toBe('badSuppressedSlots')
    }
  })

  it('refuses a zero direction, a fractional or low count, a nonpositive spacing, and nothing left to cut', () => {
    expect(problem(dist({ direction: { x: 0, y: 0, z: 0 } }))).toBe('zeroDirection')
    expect(problem(dist({ count: 2.5 }))).toBe('badCount')
    expect(problem(dist({ count: 1 }))).toBe('badCount')
    expect(problem(dist({ spacingMm: 0 }))).toBe('badSpacing')
    expect(problem(dist({ spacingMm: -3 }))).toBe('badSpacing')
    expect(problem({ ...dist({ count: 3 }), suppressedSlots: [1, 2] })).toBe('noActiveMember')
    expect(problem({ version: 2 })).toBe('malformed')
  })

  it('composes member deltas: a face evolving twice maps once, intermediate ids are dropped', () => {
    const composed = composeElementMapDeltas('P', [
      { featureId: 'a', modified: { T: ['T'], S: ['S1'] }, generated: ['A'], deleted: ['D'] },
      { featureId: 'b', modified: { T: ['T'], S1: ['S2'], A: ['A2'] }, generated: ['B'], deleted: [] },
    ])
    expect(composed.featureId).toBe('P')
    expect(composed.modified).toEqual({ T: ['T'], S: ['S2'] })
    expect([...composed.generated].sort()).toEqual(['A2', 'B'])
    expect(composed.deleted).toEqual(['D'])
  })
})
