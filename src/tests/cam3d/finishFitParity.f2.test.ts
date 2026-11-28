// F2 parity (TOOLPATH-CORE seam 4 Fit; the linkingParity.wo3026 pattern): production finishes call the shared
// finishing fit and do no fitting of their own. Every call Parallel makes to fitFinishFeedRuns is recorded (its input
// moves, tolerance and every probe answer); replaying each recorded call through the real service with the recorded
// probe answers must give exactly what the finish returned.
import { describe, expect, it, vi } from 'vitest'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { hemisphereOnSlab, wave } from '../../cam3d/fixtures'
import type { IrMove } from '../../cam3d/ir/types'
import { typedMock } from '../support/typedMock'

type Probe = { xy: Float64Array; z: Float64Array }
type Recorded = { moves: IrMove[]; tolerance: number; probes: Probe[]; output: IrMove[] }
const recorded = vi.hoisted(() => [] as Recorded[])

vi.mock('../../cam3d/rough/smoothPath', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../cam3d/rough/smoothPath')>()
  return typedMock<typeof import('../../cam3d/rough/smoothPath')>({
    ...real,
    fitFinishFeedRuns: async <M extends Parameters<typeof real.fitFinishFeedRuns>[0][number]>(moves: readonly M[], tolerance: number,
      dropAt: (xy: Float64Array) => Promise<ArrayLike<number>>, roles?: ReadonlySet<string>) => {
      const entry: Recorded = { moves: structuredClone(moves) as unknown as IrMove[], tolerance, probes: [], output: [] }
      const output = await real.fitFinishFeedRuns(moves, tolerance, async xy => {
        const z = Float64Array.from(await dropAt(xy))
        entry.probes.push({ xy: xy.slice(), z })
        return z
      }, roles)
      entry.output = structuredClone(output) as unknown as IrMove[]
      recorded.push(entry)
      return output
    },
  })
})

const { parallelFinish } = await import('../../cam3d/strategies/parallel')
const { fitFinishFeedRuns } = await vi.importActual<typeof import('../../cam3d/rough/smoothPath')>('../../cam3d/rough/smoothPath')

const kernel = new BvhKernel()
const BALL6 = { kind: 'ball', diameter: 6 } as const
const bounds = { minX: 0, minY: 0, maxX: 100, maxY: 100 }

describe('F2 finishing fit parity (Parallel)', () => {
  for (const [name, mesh, heights] of [
    ['wave(100, 121)', wave(100, 121), { clearanceZ: 25, retractZ: 16, feedZ: 16 }],
    ['hemisphereOnSlab', hemisphereOnSlab(20, { x: 100, y: 100, t: 10 }), { clearanceZ: 40, retractZ: 35, feedZ: 35 }],
  ] as const) it(`${name}: the finish's output is the shared fit's, replayed byte for byte`, { timeout: 120_000 }, async () => {
    recorded.length = 0
    const ir = await parallelFinish(kernel, {
      mesh: kernel.uploadMesh(mesh), cutter: BALL6, stepover: 4, angleDeg: 0, tolerance: 0.05,
      xyBounds: bounds, heights, zSeed: 0,
    })
    // Parallel fits exactly once, and its result is what the finish emits.
    expect(recorded).toHaveLength(1)
    const call = recorded[0]
    expect(JSON.stringify(ir.moves)).toBe(JSON.stringify(call.output))
    expect(call.probes.length).toBeGreaterThan(0)
    // Replay through the real service with the recorded probe answers (the same probes, in the same order).
    let next = 0
    const replay = await fitFinishFeedRuns(call.moves, call.tolerance, async xy => {
      const p = call.probes[next++]
      expect(Array.from(xy)).toEqual(Array.from(p.xy))
      return p.z
    })
    expect(next).toBe(call.probes.length)
    expect(JSON.stringify(replay)).toBe(JSON.stringify(call.output))
    // The fit did something: fewer moves out than in.
    expect(call.output.length).toBeLessThan(call.moves.length)
  })
})
