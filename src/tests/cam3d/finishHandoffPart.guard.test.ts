// Guard (seam 5 Proof): the worker dispatcher hands the part mesh to the finish linker for
// Parallel, Scallop and Pencil. Each strategy is replaced by a recorder, so removing the
// `finishRidePart` hand-off for any one of them turns that test red. Without the mesh the
// finish transition refuses (`no-part`) and the planned route is kept, silently.
import { beforeEach, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

const seen = vi.hoisted(() => ({ parallel: [] as unknown[], scallop: [] as unknown[], pencil: [] as unknown[] }))
vi.mock('../../cam3d/strategies/parallel', async importOriginal => {
  const actual = await importOriginal<typeof import('../../cam3d/strategies/parallel')>()
  return typedMock<typeof actual>({ ...actual,
    parallelFinish: (async (_k: unknown, input: { linking?: unknown }) => { seen.parallel.push(input.linking); return { moves: [] } }) as unknown as typeof actual.parallelFinish,
  })
})
vi.mock('../../cam3d/strategies/scallop', async importOriginal => {
  const actual = await importOriginal<typeof import('../../cam3d/strategies/scallop')>()
  return typedMock<typeof actual>({ ...actual,
    scallopFinish: (async (_k: unknown, input: { linking?: unknown }) => { seen.scallop.push(input.linking); return { moves: [] } }) as unknown as typeof actual.scallopFinish,
  })
})
vi.mock('../../cam3d/strategies/pencil', async importOriginal => {
  const actual = await importOriginal<typeof import('../../cam3d/strategies/pencil')>()
  return typedMock<typeof actual>({ ...actual,
    pencilFinish: (async (_k: unknown, input: { linking?: unknown }) => { seen.pencil.push(input.linking); return { moves: [] } }) as unknown as typeof actual.pencilFinish,
  })
})

const { Cam3dDispatcher } = await import('../../cam3d/worker/dispatcher')

const mesh = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) }
const cutter = { kind: 'flat', diameter: 3 }
const heights = { clearance: 10, retract: 5, safe: 20 }
const linking = { motion: { rapidRate: 1000, feedRate: 1000, plungeRate: 300 } }

function run(msg: Record<string, unknown>): Promise<void> {
  const posted: { kind: string }[] = []
  const kernel = { uploadMesh: () => ({}), releaseMesh: () => {} }
  const d = new Cam3dDispatcher(kernel as never, m => { posted.push(m as { kind: string }) })
  d.handle(msg as never)
  return vi.waitFor(() => { expect(posted.some(m => m.kind.endsWith('Finished') || m.kind === 'error')).toBe(true) })
}

beforeEach(() => { seen.parallel.length = 0; seen.scallop.length = 0; seen.pencil.length = 0 })

const base = { requestId: 1, mesh, cutter, heights, zSeed: 0, tolerance: 0.01, wantProgress: false, linking }

it('Parallel finish passes the part mesh to its linker', async () => {
  await run({ ...base, kind: 'parallelFinish', stepover: 1, angleDeg: 0 })
  expect(seen.parallel).toHaveLength(1)
  expect((seen.parallel[0] as { finishRidePart?: unknown }).finishRidePart).toBe(mesh)
})

it('Scallop finish passes the part mesh to its linker', async () => {
  await run({ ...base, kind: 'scallopFinish', scallopHeight: 0.02, direction: 'climb' })
  expect(seen.scallop).toHaveLength(1)
  expect((seen.scallop[0] as { finishRidePart?: unknown }).finishRidePart).toBe(mesh)
})

it('Pencil finish passes the part mesh to its linker', async () => {
  await run({ ...base, kind: 'pencilFinish', direction: 'climb' })
  expect(seen.pencil).toHaveLength(1)
  expect((seen.pencil[0] as { finishRidePart?: unknown }).finishRidePart).toBe(mesh)
})
