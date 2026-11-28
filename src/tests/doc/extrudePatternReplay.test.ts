import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createLocalGeomService, type GeomClient } from '../../geom'
import { ElementMap, FeatureDag, applyFeatureDelta, paramNodeId, resolveDrivenField } from '../../doc'
import { featurePatternConsumes, linearFeaturePatternPayload, replayFeaturePattern, composeElementMapDeltas } from '../../doc/features/featurePattern'
import { resolveExtrudePatternRecipe } from '../../doc/features/extrudePattern'
import { buildExtrudeRequest, resolveExtrudeSelection } from '../../lib/cam/modelWorkbenchHelpers'
import { featurePatternRefusalText } from '../../lib/operatorLabels'
import { insertCut } from '../fixtures/WO-3248/fixture'

let client: GeomClient
beforeAll(async () => { client = createLocalGeomService(); await client.init() }, 60_000)
afterAll(async () => { await client.terminate() })
const builders = { buildExtrudeRequest, resolveDrivenField, resolveExtrudeSelection }
async function world(depth = 3) {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'PLATE', kind: 'import', payload: {} })
  insertCut(dag, depth)
  const box = await client.makeBox('PLATE', { x: 100, y: 40, z: 8 })
  const recipe = resolveExtrudePatternRecipe(dag, dag.getNode('CUT')!, box.body!, builders)
  if (!recipe.ok) throw new Error(recipe.detail)
  const seed = await client.makeExtrude(recipe.request)
  expect(seed.ok).toBe(true)
  const map = new ElementMap()
  applyFeatureDelta(map, box.elementMap!)
  applyFeatureDelta(map, seed.elementMap!)
  const row = (spacingMm = 15, suppressedSlots: number[] = []) => linearFeaturePatternPayload({ seedFeatureId: 'CUT', targetBodyId: 'CUT', direction: { x: 1, y: 0, z: 0 }, count: 4, spacingMm, suppressedSlots, name: 'Cuts' })
  const replay = async (spacing = 15, suppressed: number[] = [], isCancelled?: () => boolean) => {
    const payload = row(spacing, suppressed)
    if (dag.has('PAT')) dag.removeNode('PAT')
    dag.insertNode({ id: 'PAT', kind: 'feature', consumes: featurePatternConsumes(payload), payload: { ...payload } })
    return replayFeaturePattern(dag.getNode('PAT')!, { dag, map, client, lookupLiveBody: id => id === 'CUT' ? seed.body : undefined, refusalText: featurePatternRefusalText, resolveExtrudeRecipe: (node, target) => resolveExtrudePatternRecipe(dag, node, target, builders), isCancelled })
  }
  return { dag, map, replay, seed }
}
const volume = async (body: NonNullable<Awaited<ReturnType<GeomClient['makeBox']>>['body']>) => (await client.measure(body, 'volume')).value

describe('WO-3248 blind Extrude pattern', () => {
  it('cuts 4x6x3 at x 10,25,40,55; suppression and spacing retain virtual member IDs', async () => {
    const w = await world()
    const all = await w.replay()
    expect(all.ok, JSON.stringify(all.diagnostics)).toBe(true)
    expect(await volume(all.body!)).toBeCloseTo(31712, 6)
    const off = await w.replay(15, [2])
    expect(await volume(off.body!)).toBeCloseTo(31784, 6)
    const moved = await w.replay(12, [2])
    expect(await volume(moved.body!)).toBeCloseTo(31784, 6)
    expect(moved.elementMap!.generated.slice().sort()).toEqual(off.elementMap!.generated.slice().sort())
    expect(moved.elementMap!.generated.some(id => id.includes('PAT:PAT:i3:CUT:'))).toBe(true)
    expect(moved.elementMap!.generated.some(id => id.includes(':i2:'))).toBe(false)
    applyFeatureDelta(w.map, moved.elementMap!)
    for (const id of moved.elementMap!.generated) expect(w.map.resolve(id).status).toBe('exact')
    const snaps = await client.snapshotsFor(all.body!)
    const floors = Object.values(snaps).filter(s => Math.abs(s.centroid[2] - 5) < 1e-8 && Math.abs(s.normal?.[2] ?? 0) > .9)
    expect(floors.length).toBe(4)
    expect(floors.map(s => s.centroid[0]).sort((a,b) => a-b)).toEqual([10,25,40,55])
    for (const floor of floors) expect(floor.area).toBeCloseTo(24, 6)
  }, 120_000)

  it('depth 5 follows the current driven recipe and leaves a foreign body unchanged', async () => {
    const w = await world(5)
    const foreign = await client.makeBox('FOREIGN', { x: 9, y: 7, z: 5 })
    const result = await w.replay(15, [2])
    expect(result.ok).toBe(true)
    expect(await volume(result.body!)).toBeCloseTo(31640, 6)
    expect(await volume(foreign.body!)).toBeCloseTo(315, 6)
    w.dag.insertNode({ id: paramNodeId('depth'), kind: 'parameter', payload: { value: 2 } })
    const node = w.dag.getNode('CUT')!
    // Rule 7 repin (sync #479): B-04 replaced the single `payload.expression` with the per-field
    // `payload.expressions` map (src/doc/params/driven.ts, ADR-0040), so the formula binds `distance`.
    w.dag.setPayload('CUT', { ...node.payload, expressions: { distance: 'depth' } })
    const recipe = resolveExtrudePatternRecipe(w.dag, w.dag.getNode('CUT')!, w.seed.body!, builders)
    expect(recipe.ok && recipe.request.end).toEqual({ kind: 'blind', distance: -2 })
  }, 120_000)

  it.each(['toFace','toPart','upToNext','throughAll','toVertex','symmetric'])('names unsupported %s without publishing geometry', async endCondition => {
    const w = await world()
    w.dag.setPayload('CUT', { ...w.dag.getNode('CUT')!.payload, endCondition })
    const result = await w.replay()
    expect(result.ok).toBe(false)
    expect(result.body).toBeUndefined()
    expect(String(result.diagnostics[0].params?.reason)).toContain(endCondition)
    expect(await volume(w.seed.body!)).toBeCloseTo(31928, 6)
  }, 120_000)

  it.each([
    { boolMode: 'add' }, { boolMode: 'intersect' }, { boolMode: 'newBody' },
    { targetFeatureIds: ['PLATE','FOREIGN'] }, { wallMode: 'thin' }, { output: 'surface' },
    { opType: 'fillet' }, { opType: 'chamfer' }, { opType: 'pushPull' },
    { profileSelector: { kind: 'region', signature: ['missing-edge'] } },
  ])('refuses the unsupported recipe %j', async patch => {
    const w = await world()
    w.dag.setPayload('CUT', { ...w.dag.getNode('CUT')!.payload, ...patch })
    const result = await w.replay()
    expect(result.ok).toBe(false)
    expect(result.body).toBeUndefined()
    expect(result.diagnostics[0].params?.reason).toBeTruthy()
  }, 120_000)

  it('a no-material member and cancellation publish nothing and retain the source', async () => {
    const w = await world()
    const r = await w.replay(100)
    expect(r.ok).toBe(false)
    expect(r.diagnostics[0].params).toMatchObject({ refusal: 'noNewMaterial', member: 1 })
    let calls = 0
    const cancelled = await w.replay(15, [], () => ++calls > 1)
    expect(cancelled.ok).toBe(false)
    expect(cancelled.diagnostics[0].params).toMatchObject({ refusal: 'cancelled', member: 2 })
    expect(await volume(w.seed.body!)).toBeCloseTo(31928, 6)
  }, 120_000)

  it('accepts partial overlapping cuts and resolves their surviving faces through ElementMap', async () => {
    const w = await world()
    const result = await w.replay(3)
    expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
    expect(await volume(result.body!)).toBeCloseTo(31766, 6)
    applyFeatureDelta(w.map, result.elementMap!)
    const snapshots = await client.snapshotsFor(result.body!)
    for (const id of [...result.elementMap!.generated, ...Object.values(result.elementMap!.modified).flat()]) {
      expect(w.map.resolve(id, 'face-set').boundTo.every(face => snapshots[face] !== undefined)).toBe(true)
    }
    expect(w.map.resolve('PLATE:BOX:zMax', 'face-set').boundTo.every(face => snapshots[face] !== undefined)).toBe(true)
  }, 120_000)

  it('composes split and merged cut lineage through ElementMap', () => {
    const delta = composeElementMapDeltas('PAT', [
      { featureId: 'A', generated: ['member'], modified: { top: ['left','right'] }, deleted: [] },
      { featureId: 'B', generated: [], modified: { left: ['merged'], right: ['merged'], member: ['member-final'] }, deleted: [] },
    ])
    const map = new ElementMap()
    applyFeatureDelta(map, { featureId: 'base', generated: ['top'], modified: {}, deleted: [] })
    applyFeatureDelta(map, delta)
    expect(map.resolve('top', 'face-set').boundTo).toEqual(['merged'])
    expect(map.resolve('member-final').status).toBe('exact')
    expect(delta.generated).toEqual(['member-final'])
  })
})
