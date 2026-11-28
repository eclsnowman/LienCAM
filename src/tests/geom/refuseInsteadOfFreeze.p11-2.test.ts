import { afterAll, beforeAll, expect, it } from 'vitest'
import { createLocalGeomService } from '../../geom'
import type { OpResult } from '../../geom/geom-service'
import { holeReplayResult, plainDiagnosticText } from '../../components/model3d/runtime/workbenchDiagnostics'
import { rectLoop, xyPlane } from './fixtures/profiles'

const client = createLocalGeomService()
const profile = (x = 0) => ({ sketchId: 'SK1', plane: xyPlane(), loops: [rectLoop('SK1', x, 0, x + 40, 20)] })

beforeAll(async () => { await client.init() }, 60_000)
afterAll(async () => { await client.terminate() })

async function refusal(label: string, run: () => Promise<OpResult>, words: RegExp): Promise<void> {
  const start = performance.now()
  const result = await run()
  const message = plainDiagnosticText(result.diagnostics)
  const ms = performance.now() - start
  console.log(JSON.stringify({ label, ms, ok: result.ok, message }))
  expect.soft(ms).toBeLessThan(2_000)
  expect.soft(result.ok).toBe(false)
  expect.soft(result.body).toBeUndefined()
  expect.soft(result.elementMap).toBeUndefined()
  expect.soft(message).toMatch(words)
}

it('refuses a 1e9 mm extrude before constructing a body, within two seconds', async () => {
  await refusal('absurd extrude', () => client.makeExtrude({
    featureId: 'HUGE', profiles: [profile()], end: { kind: 'blind', distance: 1e9 }, op: 'newBody',
  }), /extrude.*too long.*limit.*mm.*shorter/i)
  // A usable extrusion immediately afterwards proves the service is still usable.
  const next = await client.makeExtrude({ featureId: 'NEXT', profiles: [profile()], end: { kind: 'blind', distance: 10 }, op: 'newBody' })
  expect(next.ok).toBe(true)
  expect((await client.measure(next.body!, 'volume')).value).toBeCloseTo(8_000, 5)
}, 60_000)

it('refuses empty body and extrude intersections in plain words within two seconds, retaining the target', async () => {
  const target = (await client.makeBox('BOX', { x: 40, y: 20, z: 10 })).body!
  const tool = (await client.makeExtrude({ featureId: 'TOOL', profiles: [profile(100)], end: { kind: 'blind', distance: 10 }, op: 'newBody' })).body!
  await refusal('empty boolean intersect', () => client.applyBoolean({ featureId: 'INT', target, tools: [tool], op: 'intersect' }), /do not overlap.*move/i)
  await refusal('empty extrude intersect', () => client.makeExtrude({
    featureId: 'XINT', target, profiles: [profile(100)], end: { kind: 'blind', distance: 10 }, op: 'intersect',
  }), /do not overlap.*move/i)
  expect((await client.measure(target, 'volume')).value).toBeCloseTo(8_000, 5)
}, 60_000)

it('refuses a hole that cuts nothing in plain words within two seconds, retaining the body', async () => {
  const body = (await client.makeBox('BLOCK', { x: 40, y: 20, z: 10 })).body!
  await refusal('hole cuts nothing', async () => holeReplayResult(await client.makeHole({
    featureId: 'HOLE', body, face: 'BLOCK:BOX:zMax', points: [{ x: 100, y: 10, z: 10 }],
    style: { kind: 'simple', diameter: 6 }, depth: { kind: 'blind', distance: 5 },
  }), 'BLOCK:BOX:zMax'), /hole.*cuts nothing.*place.*face/i)
  expect((await client.measure(body, 'volume')).value).toBeCloseTo(8_000, 5)
}, 60_000)
