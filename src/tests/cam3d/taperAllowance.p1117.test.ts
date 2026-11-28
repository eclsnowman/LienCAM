import { expect, it, vi } from 'vitest'
import type { IrMove } from '../../cam3d/ir/types'
import type { ToolpathMove } from '../../types'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { measurePartSafety } from '../../lib/analysis/toolpathPartSafety'
import { typedMock } from '../support/typedMock'

const recorded = vi.hoisted(() => ({ dense: [] as IrMove[][] }))
vi.mock('../../cam3d/rough/smoothPath', async importOriginal => {
  const actual = await importOriginal<typeof import('../../cam3d/rough/smoothPath')>()
  return typedMock<typeof actual>({ ...actual, smoothAdaptiveIr: (...args) => {
    recorded.dense.push(args[0].map(move => ({ ...move })))
    return actual.smoothAdaptiveIr(...args)
  } })
})
const { chainScene, planChain } = await import('../benchmark/chainRunner')
const { chainsForTier } = await import('../benchmark/registry')

it('retains authored Boss taper skin in dense planning and fitted publication', { timeout: 240_000 }, async () => {
  const authored = chainsForTier('full').find(chain => chain.id === 'boss-taper-step-rough-finish')!
  const chain = { ...authored, steps: authored.steps.slice(0, 1) }
  const scene = await chainScene(chain)
  recorded.dense.length = 0
  const planned = await planChain(chain)
  const operation = scene.setups[0].operations[0]
  const tool = scene.tools.find(tool => tool.id === operation.toolId)!
  expect(recorded.dense.length).toBeGreaterThan(0)
  expect(planned.steps[0].moves.some(move => move.type === 'arc_cw' || move.type === 'arc_ccw')).toBe(true)

  const kernel = new BvhKernel()
  const mesh = kernel.uploadMesh(scene.mesh)
  const dense: ToolpathMove[][] = recorded.dense.map(moves => moves.map((move, index) => ({
    type: move.t === 'arc' ? move.cw ? 'arc_cw' : 'arc_ccw' : move.t,
    x: move.x, y: move.y, z: move.z, role: move.role, motionRole: move.motionRole,
    ...(move.t === 'arc' ? { cx: moves[index - 1].x + move.i!, cy: moves[index - 1].y + move.j! } : {}),
  })))
  try {
    for (const [stage, paths] of [['dense', dense], ['published', [planned.steps[0].moves]]] as const) {
      for (const moves of paths) for (const step of [.05, .25]) {
        const safety = await measurePartSafety(kernel, mesh, { kind: 'flat', diameter: tool.diameter }, moves,
          step, scene.box.minZ - 1000, Number(operation.params.radialStockToLeave), Number(operation.params.axialStockToLeave), scene.box.maxZ)
        expect(safety, `${stage}, ${step} mm ruler`).toEqual({ partContactMoves: 0, maxGougeMm: 0, allowanceViolationMm: 0 })
      }
    }
  } finally { kernel.releaseMesh(mesh) }
})
