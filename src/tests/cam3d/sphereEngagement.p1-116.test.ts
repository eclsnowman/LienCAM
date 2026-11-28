import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { Operation, MachineConfig } from '../../types'

const captured = vi.hoisted(() => ({ operation: undefined as Operation | undefined, machine: undefined as MachineConfig | undefined }))
vi.mock('../../lib/machine/sampleMachine', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/machine/sampleMachine')>()
  return typedMock<typeof import('../../lib/machine/sampleMachine')>({ ...actual, createSampleMachine: () => {
    return JSON.parse(readFileSync('docs/machine/profiles/LienCNCV2.machine.json', 'utf8')) as MachineConfig
  } })
})

const { planChain, chainScene } = await import('../benchmark/chainRunner')
const { alpha3Chains } = await import('../benchmark/registry')
const { captureToolpathQuality } = await import('../../lib/analysis/toolpathQualityCapture')
const { Cam3dClient } = await import('../../cam3d/worker/client')

it('judges sphere nominal entry circles separately from their backed-off radial exits', { timeout: 1_200_000 }, async () => {
  const chain = alpha3Chains().find(c => c.id === 'form-sphere-default')!
  const recipe = { ...chain, steps: chain.steps.filter(s => !/-tool\d+$/.test(s.id))
    .map(s => ({ ...s, params: { ...s.params, useStockBoundary: false } })) }
  const scene = await chainScene(recipe)
  // A replay input for real browser Generate, never a stored program injection.
  if (process.env.P1116_FIXTURE) writeFileSync(process.env.P1116_FIXTURE, JSON.stringify({ chain: recipe, box: scene.box,
    project: { id: 'project-benchmark', name: 'Form sphere V2 / P1-116', geometry: [scene.geometry],
      setups: scene.setups, stocks: [scene.physicalStock], sceneStock: scene.sceneStock,
      modelItemPlacements: scene.modelItemPlacements, toolLibrary: scene.tools, activeSetupId: scene.setups[0].id } }))
  const dispose = Cam3dClient.prototype.dispose
  vi.spyOn(Cam3dClient.prototype, 'dispose').mockImplementation(async function (this: import('../../cam3d/worker/client').Cam3dClient) {
    const { useCamStore } = await import('../../store')
    const state = useCamStore.getState()
    captured.operation = state.project.setups.flatMap(s => s.operations).find(o => o.status === 'ready')
    captured.machine = state.project.machine
    return dispose.call(this)
  })
  const planned = await planChain(recipe)
  const step = planned.steps[0]
  expect(step.status, step.operatorText).toBe('ready')
  const op = captured.operation!, tool = scene.tools[0], machine = captured.machine!
  const positions = Float32Array.from(Array.from(scene.mesh.indices).flatMap(i => Array.from(scene.mesh.positions.slice(i * 3, i * 3 + 3))))
  const input = { operation: op, tool, machine, stockBounds: scene.box, positions,
    fixture: 'P1-101 Form sphere / LienCNC V2', family: 'adaptive_3d', cellMm: .25, retainPerMove: true }
  const score = await captureToolpathQuality(input)
  const hash = createHash('sha256').update(JSON.stringify(step.moves)).digest('hex')
  if (process.env.P1116_CAPTURE) writeFileSync(process.env.P1116_CAPTURE, JSON.stringify({ input, score, hash }))
  expect(score.helixEntries!.length).toBeGreaterThan(0)
  expect(score.helixEntries!.filter(entry => !entry.accepted)).toEqual([])
  // The same-role radial handoff is outside every accepted bore, and remains
  // visible to the cutting-stream scorer rather than gaining entry credit.
  const handoffs = score.helixEntries!.filter(entry => step.moves[entry.lastMove + 1]?.role === 'ramp')
  expect(handoffs.length).toBeGreaterThan(0)
  for (const entry of handoffs) {
    const a = step.moves[entry.lastMove], b = step.moves[entry.lastMove + 1]
    expect(b.z).toBe(a.z)
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(.01, 6)
  }
})
