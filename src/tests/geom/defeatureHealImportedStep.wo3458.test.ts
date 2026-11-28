import { afterAll, beforeAll, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { OcctKernel } from 'occt-wasm'
import { GeomEngine } from '../../geom/worker/geom-engine'
import { channelStep, importedBrep } from '../fixtures/WO-3458/channel'

let engine: GeomEngine
let step: string
beforeAll(async () => {
  step = await channelStep()
  writeFileSync('.test-scratch/src/tests/evidence/WO-3458/channel.step', step)
  const k = await OcctKernel.init()
  try { writeFileSync('.test-scratch/src/tests/evidence/WO-3458/imported.brep', importedBrep(k, k.importStep(step))) } finally { k[Symbol.dispose]() }
  engine = new GeomEngine(); await engine.init()
}, 60_000)
afterAll(async () => { await engine?.disposeKernel() })

it('removes one imported 14 mm hole, preserving sibling holes and analytic volume', async () => {
  const bytes = new TextEncoder().encode(step).buffer
  const { bodies } = await engine.importStep(bytes, 'CHANNEL')
  const body = bodies[0].handle
  const started = performance.now()
  const features = await engine.recognizeFeatures(body)
  const holes = features.filter(f => f.featureClass === 'throughHole' && Math.abs(Number(f.params.diameter) - 14) < 0.01)
  expect(holes).toHaveLength(3)
  const before = (await engine.measure(body, 'volume')).value
  const ready = performance.now()
  const result = await engine.defeatureBatch({ featureId: 'REMOVE', body, featureKeys: [holes[1].featureKey] })
  console.log('WO-3458 timing', JSON.stringify({ recognitionMs: ready - started, applyMs: performance.now() - ready, diagnostics: result.diagnostics }))
  expect(result.ok, JSON.stringify(result)).toBe(true)
  const after = (await engine.measure(result.body!, 'volume')).value
  expect(Math.abs((after - before) / (Math.PI * 7 * 7 * 3) - 1)).toBeLessThan(0.001)
  const remaining = await engine.recognizeFeatures(result.body!)
  expect(remaining.filter(f => f.featureClass === 'throughHole' && Math.abs(Number(f.params.diameter) - 14) < 0.01)).toHaveLength(2)
  const k = await OcctKernel.init()
  try { expect(k.isValid(k.importStep(await engine.exportStep([result.body!])))).toBe(true) } finally { k[Symbol.dispose]() }
}, 120_000)


it('Push/Pull +2 mm on the imported flat outer wall makes a valid body', async () => {
  const { bodies } = await engine.importStep(new TextEncoder().encode(step).buffer, 'PUSH')
  const body = bodies[0].handle
  const mesh = await engine.tessellate(body, { deflection: 0.1 })
  let face
  for (let t = 0; t < mesh.triFace.length; t++) {
    const zs = [0, 1, 2].map(i => mesh.position[mesh.index[t * 3 + i] * 3 + 2])
    if (zs.every(z => Math.abs(z) < 1e-5)) { face = mesh.faceIds[mesh.triFace[t]]; break }
  }
  expect(face).toBeDefined()
  const started = performance.now()
  const result = await engine.editFeature({ featureId: 'PULL', body, featureKey: face!, kind: 'faceOffset', delta: 2 })
  console.log('WO-3458 push timing', performance.now() - started, JSON.stringify(result.diagnostics))
  expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
  const k = await OcctKernel.init()
  try { expect(k.isValid(k.importStep(await engine.exportStep([result.body!])))).toBe(true) } finally { k[Symbol.dispose]() }
}, 120_000)

