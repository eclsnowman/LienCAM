import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createLocalGeomService, type GeomClient } from '../../geom'
import type { BodyHandle, HoleRequest, OpResult } from '../../geom/geom-service'
import { ElementMap, FeatureDag, applyFeatureDelta } from '../../doc'
import { replayFeaturePattern, validateFeaturePatternPayload } from '../../doc/features/featurePattern'
import { featurePatternRefusalText } from '../../lib/operatorLabels'

let client: GeomClient
beforeAll(async () => { client = createLocalGeomService(); await client.init() }, 60_000)
afterAll(async () => { await client.terminate() })
const point = { x: 70, y: 50, z: 8 }
const axis = { origin: { x: 50, y: 50, z: 0 }, direction: { x: 0, y: 0, z: 2 } }
const distribution = (over = {}) => ({ kind: 'circular', axis, count: 4, angleDeg: 360, extent: 'fullCircle', ...over })
const payload = (d = distribution(), suppressedSlots: number[] = []) => ({ opType: 'featurePattern', version: 1, seedFeatureId: 'H', targetBodyId: 'H', distribution: d, suppressedSlots, name: 'Circular pattern' })
const wall = (slot: number) => `P:PAT:i${slot}:H:HOL:i0:wall`

async function world(diameter = 4, depth: HoleRequest['depth'] = { kind: 'throughAll' }) {
  const box = await client.makeBox('B', { x: 100, y: 100, z: 8 })
  const style = { kind: 'simple' as const, diameter }
  const hole = await client.makeHole({ featureId: 'H', body: box.body!, face: 'B:BOX:zMax', points: [point], style, depth })
  expect(hole.ok).toBe(true)
  const map = new ElementMap()
  applyFeatureDelta(map, box.elementMap!); applyFeatureDelta(map, hole.elementMap!)
  const dag = new FeatureDag()
  dag.insertNode({ id: 'B', kind: 'import', payload: {} })
  dag.insertNode({ id: 'H', kind: 'feature', consumes: ['B'], payload: { opType: 'hole', faceId: 'B:BOX:zMax', points: [point], normal: { x: 0, y: 0, z: 1 }, style, depth, placement: { kind: 'single' } } })
  return { dag, map, body: hole.body! }
}
async function replay(w: Awaited<ReturnType<typeof world>>, p = payload(), opts = {}) {
  return replayFeaturePattern({ id: 'P', payload: p }, { dag: w.dag, map: w.map, client, lookupLiveBody: () => w.body, refusalText: featurePatternRefusalText, ...opts })
}
function centres(r: OpResult, slots: number[]) {
  return slots.map(slot => { const c = r.elementMap!.geometry![wall(slot)].centroid; return [c.x, c.y] })
}
async function volume(body: BodyHandle) { return (await client.measure(body, 'volume')).value }
function expectCentres(actual: number[][], expected: number[][]) {
  actual.forEach((p, i) => p.forEach((v, j) => expect(v).toBeCloseTo(expected[i][j], 6)))
}

describe('WO-3249 circular Hole replay', () => {
  it('full circle cuts three members with no duplicate seed and the exact plate volume', async () => {
    const r = await replay(await world())
    expect(r.ok).toBe(true)
    expectCentres(centres(r, [1, 2, 3]), [[50, 70], [30, 50], [50, 30]])
    expect(r.elementMap!.generated.filter(id => id.endsWith(':wall'))).toHaveLength(3)
    expect(r.elementMap!.generated.some(id => id.includes(':i0:H'))).toBe(false)
    expect(await volume(r.body!)).toBeCloseTo(80000 - 128 * Math.PI, 6)
  })
  it('90 degree arc count 3 includes angles 0, 45, 90', async () => {
    const r = await replay(await world(), payload(distribution({ extent: 'arc', angleDeg: 90, count: 3 })))
    expect(r.ok).toBe(true)
    expectCentres(centres(r, [1, 2]), [[50 + 10 * Math.SQRT2, 50 + 10 * Math.SQRT2], [50, 70]])
    expect(await volume(r.body!)).toBeCloseTo(80000 - 96 * Math.PI, 6)
  })
  it('negative full circle and reversed axis reverse the turn; axis height does not move the plane', async () => {
    const w = await world()
    for (const d of [distribution({ angleDeg: -90 }), distribution({ axis: { origin: { x: 50, y: 50, z: 80 }, direction: { x: 0, y: 0, z: -4 } } })]) {
      const r = await replay(w, payload(d))
      expect(r.ok).toBe(true)
      expectCentres(centres(r, [1, 2, 3]), [[50, 30], [30, 50], [50, 70]])
    }
  })
  it('suppression and angle edits preserve slots; current seed diameter and depth drive every member', async () => {
    const w = await world(6, { kind: 'blind', distance: 3 })
    const r = await replay(w, payload(distribution(), [2, 7]))
    expect(r.ok).toBe(true)
    expect(r.elementMap!.generated).not.toContain(wall(2))
    expect(await volume(r.body!)).toBeCloseTo(80000 - 81 * Math.PI, 6)
    const edited = await replay(w, payload(distribution({ extent: 'arc', angleDeg: -180 }), [2, 7]))
    expect(edited.ok).toBe(true)
    expect(edited.elementMap!.generated).toEqual(r.elementMap!.generated)
    for (const slot of [1, 3]) expect(edited.elementMap!.geometry![`P:PAT:i${slot}:H:HOL:i0:floor`].centroid.z).toBeCloseTo(5, 6)
  })
  it('oblique axis refuses before cutting and leaves the input map and body unchanged', async () => {
    const w = await world()
    const makeHole = vi.fn(client.makeHole.bind(client))
    const before = await volume(w.body)
    const r = await replay(w, payload(distribution({ axis: { ...axis, direction: { x: 1, y: 0, z: 1 } } })), { client: { makeHole, dispose: client.dispose.bind(client) } })
    expect(r.ok).toBe(false)
    expect(r.body).toBeUndefined()
    expect(r.diagnostics[0].params?.reason).toMatch(/parallel to the host face normal/)
    expect(makeHole).not.toHaveBeenCalled()
    expect(await volume(w.body)).toBe(before)
    expect(w.map.resolve(wall(1)).status).not.toBe('exact')
  })
  it('outside-trim and cancelled members publish no partial body', async () => {
    const w = await world()
    const outside = await replay(w, payload(distribution({ axis: { ...axis, origin: { x: 95, y: 50, z: 0 } } })))
    expect(outside.ok).toBe(false)
    expect(outside.body).toBeUndefined()
    // Slot 1 is (95,25), on the plate; slot 2 is (120,50), outside.
    expect(outside.diagnostics[0].params?.member).toBe(2)
    let n = 0
    const cancelled = await replay(w, payload(), { isCancelled: () => ++n > 1 })
    expect(cancelled.ok).toBe(false)
    expect(cancelled.body).toBeUndefined()
    expect(cancelled.diagnostics[0].params?.refusal).toBe('cancelled')
    expect(cancelled.diagnostics[0].params?.member).toBe(2)
  })
  it('circular Extrude refuses without invoking an adapter', async () => {
    const w = await world()
    w.dag.removeNode('H')
    w.dag.insertNode({ id: 'H', kind: 'feature', consumes: ['B'], payload: { opType: 'extrude' } })
    const makeHole = vi.fn()
    const r = await replay(w, payload(), { client: { makeHole, dispose: vi.fn() } })
    expect(r.ok).toBe(false)
    expect(r.diagnostics[0].params?.reason).toMatch(/one planar Hole only/)
    expect(makeHole).not.toHaveBeenCalled()
  })
  it('validates persisted circular axes, counts, extents, signed angles and suppression without repairing them', () => {
    const valid = (d: ReturnType<typeof distribution>, slots: number[] = []) => validateFeaturePatternPayload(payload(d, slots)).ok
    expect(valid(distribution(), [2, 7])).toBe(true)
    expect(valid(distribution({ extent: 'arc', angleDeg: 450 }))).toBe(true)
    for (const over of [{ count: 1 }, { count: 2.5 }, { angleDeg: 0 }, { angleDeg: Infinity }, { extent: 'rectangular' }, { axis: { ...axis, direction: { x: 0, y: 0, z: 0 } } }, { axis: { ...axis, origin: { x: NaN, y: 0, z: 0 } } }]) expect(valid(distribution(over))).toBe(false)
    for (const slots of [[0], [2, 2], [3, 2], [1, 2, 3]]) expect(valid(distribution(), slots)).toBe(false)
  })
})
