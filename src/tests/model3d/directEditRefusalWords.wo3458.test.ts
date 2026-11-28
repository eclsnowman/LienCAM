import { afterAll, beforeAll, expect, it } from 'vitest'
import { GeomEngine } from '../../geom/worker/geom-engine'
import type { BodyHandle } from '../../geom/geom-service'

let engine: GeomEngine
let body: BodyHandle
let hole: string
beforeAll(async () => {
  engine = new GeomEngine(); await engine.init()
  body = (await engine.makeBox('BOX', { x: 50, y: 50, z: 3 })).body!
  body = (await engine.makeHole({ featureId: 'HOLE', body, face: 'BOX:BOX:zMax', points: [{ x: 25, y: 25, z: 3 }], style: { kind: 'simple', diameter: 14 }, depth: { kind: 'throughAll' } })).body!
  hole = (await engine.recognizeFeatures(body)).find(f => f.featureClass === 'throughHole')!.featureKey
}, 60_000)
afterAll(async () => { await engine?.disposeKernel() })

it.each([
  ['faceOffset', 'missing', 2, undefined],
  ['faceOffset', 'BOX:BOX:zMax', 0, undefined],
  ['faceOffset', 'BOX:BOX:zMax', NaN, undefined],
  ['holeDiameter', 'missing', 2, undefined],
  ['holeDiameter', 'hole', -20, undefined],
  ['holeMove', 'hole', 0, [0, 0, 0]],
  ['holeMove', 'hole', 0, [0, 0, 2]],
] as const)('%s refusal for %s (%s) has actionable words and console detail', async (kind, key, delta, translation) => {
  const result = await engine.editFeature({ featureId: 'EDIT', body, kind, featureKey: key === 'hole' ? hole : key, delta, translation: translation ? [...translation] : undefined })
  expect(result.ok).toBe(false)
  const params = result.diagnostics[0].params!
  expect(params.reason).not.toMatch(/faceOffset|holeDiameter|valid=|volumeDelta|positive.volume|feature.*not found|isSolid/)
  expect(params.reason).toMatch(/try|pick|enter|choose|use|move .*along/i)
  expect(params.detail).toBeTypeOf('string')
  expect(String(params.detail).length).toBeGreaterThan(0)
})

it('Defeature heal refusal has actionable words, while the console retains the failed feature detail', async () => {
  engine.debugSetDefeatureFault(0)
  try {
    const result = await engine.defeatureBatch({ featureId: 'REMOVE', body, featureKeys: [hole] })
    expect(result.ok).toBe(false)
    expect(result.diagnostics[0].params!.reason).toMatch(/try|pick|choose/i)
    expect(result.diagnostics[0].params!.reason).not.toMatch(/debug fault|0 of|volumeDelta|valid=/)
    expect(result.diagnostics[0].params!.detail).toContain('debug fault')
    expect(result.report!.items[0].reason).not.toMatch(/debug fault/)
  } finally { engine.debugSetDefeatureFault(null) }
})

it('partial Defeature success retains the technical failure in console detail', async () => {
  const two = (await engine.makeHole({ featureId: 'SECOND', body, face: 'BOX:BOX:zMax', points: [{ x: 10, y: 10, z: 3 }], style: { kind: 'simple', diameter: 6 }, depth: { kind: 'throughAll' } })).body!
  const features = (await engine.recognizeFeatures(two)).filter(f => f.featureClass === 'throughHole')
  expect(features).toHaveLength(2)
  engine.debugSetDefeatureFault(0)
  try {
    const result = await engine.defeatureBatch({ featureId: 'PARTIAL', body: two, featureKeys: features.map(f => f.featureKey) })
    expect(result.ok).toBe(true)
    expect(result.report).toMatchObject({ healed: 1, failed: 1 })
    expect(result.diagnostics[0].params!.detail).toContain('debug fault')
    expect(result.report!.items.find(item => !item.healed)!.reason).toMatch(/try|choose/i)
  } finally { engine.debugSetDefeatureFault(null) }
})
