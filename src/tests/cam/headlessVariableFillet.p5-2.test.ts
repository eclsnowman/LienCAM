// P5-2: a saved variable fillet replays in the background (no Model tab) -
// what CAM rebuilds a cold document's bodies with - to the same solid the
// Model screen's replay builds from the same saved payload. Old main drops
// radiusEnd here and builds a constant fillet instead.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createLocalGeomService, type GeomClient } from '../../geom'
import { newSeededModelDag } from '../../doc/seedModelArchive'
import { runHeadlessFeature, type HeadlessReplayWorld } from '../../lib/cam/headlessFeatureReplay'
import { filletShapeOf } from '../../geom/filletShape'

let client: GeomClient
beforeAll(async () => { client = createLocalGeomService(); await client.init() }, 60_000)
afterAll(async () => { await client.disposeAll?.() })

const K = 1 - Math.PI / 4
const lawOff = (r0: number, r1: number, L: number) => K * L * (r0 * r0 + r0 * r1 + r1 * r1) / 3

async function replay(stored: Record<string, unknown>) {
  const box = (await client.makeBox('B', { x: 30, y: 20, z: 40 })).body!
  const tess = await client.tessellate(box, { deflection: 0.1, angularDeflection: 0.5 })
  const edge = tess.edgeIds.find((id) => id.includes('B:BOX:xMin') && id.includes('B:BOX:yMin'))!
  const dag = newSeededModelDag()
  dag.insertNode({ id: 'B', kind: 'import', payload: {} })
  const payload = { opType: 'fillet', ownerId: 'B', edges: [edge], propagateTangent: true, name: 'Fillet F', ...stored }
  // the save: the payload goes through JSON and back
  dag.insertNode({ id: 'F', kind: 'feature', consumes: ['B'], payload: JSON.parse(JSON.stringify(payload)) })
  const world = { dag, client, bodyHandles: new Map([['B', box]]), scheduler: { statusOf: () => 'ok' }, modelItemId: 'p5-2' } as unknown as HeadlessReplayWorld
  const headless = await runHeadlessFeature(world, dag.getNode('F')!)
  expect(headless?.ok, JSON.stringify(headless?.diagnostics)).toBe(true)
  // the Model screen's request for the same saved payload (useReplayExecutor's fillet branch)
  const saved = dag.getNode('F')!.payload as { edges: string[]; radius: number; radiusEnd?: number; flip?: boolean }
  const model = await client.applyFillet({ featureId: 'F', body: box, edges: saved.edges, radius: saved.radius, ...filletShapeOf(saved), propagateTangent: true })
  expect(model.ok).toBe(true)
  return {
    headless: (await client.measure(headless!.body!, 'volume')).value,
    model: (await client.measure(model.body!, 'volume')).value,
    names: [headless!.elementMap!.generated.sort(), model.elementMap!.generated.sort()],
  }
}

describe('P5-2 headless replay of a saved variable fillet', () => {
  it('2 -> 5 mm replays to the law volume, the same as the Model screen', async () => {
    const r = await replay({ radius: 2, radiusEnd: 5 })
    expect(Math.abs((30 * 20 * 40 - r.headless) - lawOff(2, 5, 40))).toBeLessThan(1e-2)
    expect(r.headless).toBeCloseTo(r.model, 9)
    expect(r.names[0]).toEqual(r.names[1])
  }, 60_000)

  it('Swap ends replays the same as the Model screen', async () => {
    const r = await replay({ radius: 2, radiusEnd: 5, flip: true })
    expect(r.headless).toBeCloseTo(r.model, 9)
  }, 60_000)
})
