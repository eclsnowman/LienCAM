import { afterEach, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher'
import { adaptiveRough } from '../../cam3d/strategies/adaptiveRough'
import type { GeometryKernel, MeshHandle } from '../../cam3d/kernel/types'
import type { AdaptiveRoughRequest, Cam3dResponse } from '../../cam3d/worker/protocol'
import type { ToolpathIR } from '../../cam3d/ir/types'

const clock = vi.hoisted(() => ({ now: 0 }))
vi.mock('../../cam3d/strategies/adaptiveRough', () => typedMock<typeof import('../../cam3d/strategies/adaptiveRough')>({ adaptiveRough: vi.fn() }))
vi.mock('../../lib/cam/loadFeedProbe', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/cam/loadFeedProbe')>()
  return typedMock<typeof import('../../lib/cam/loadFeedProbe')>({ ...actual, loadFeedProbeOnField: (...args: Parameters<typeof actual.loadFeedProbeOnField>) => {
    const probe = actual.loadFeedProbeOnField(...args)
    return { ...probe, measure: (...point: Parameters<typeof probe.measure>) => {
      clock.now += 200 // Simulate expensive real probe samples without sleeping.
      return probe.measure(...point)
    } }
  } })
})
afterEach(() => vi.restoreAllMocks())

it('posts dispatcher feed-scaling pulses within a few seconds, including a long single move', async () => {
  clock.now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now)
  const ir: ToolpathIR = { meta: { strategyId: 'adaptive_rough_zlevel', cutterId: 'flat:2' }, moves: [
    { t: 'rapid', x: 0, y: 0, z: 0 },
    // A single long move tests sample-level pulses as well as move-level pulses.
    { t: 'feed', x: 200, y: 0, z: 0, role: 'cut' },
    ...Array.from({ length: 24 }, (_, i) => ({ t: 'feed' as const, x: 200, y: (i + 1) * 0.5, z: 0, role: 'cut' as const })),
  ] }
  vi.mocked(adaptiveRough).mockImplementation(async (_input, _kernel, options) => {
    options?.onProgress?.(1, { phase: 'Complete', phaseFraction: 1, elapsedMs: 0, phaseElapsedMs: 0, attempt: 1 })
    return ir
  })
  const messages: { at: number; message: Cam3dResponse }[] = []
  let finish!: () => void
  const done = new Promise<void>(resolve => { finish = resolve })
  const kernel: GeometryKernel = {
    name: 'feed-progress', uploadMesh: () => 1 as MeshHandle, releaseMesh: () => {},
    makeCutter: vi.fn(), releaseCutter: vi.fn(), dropGrid: vi.fn(), dropPath: vi.fn(), dropPoints: vi.fn(),
  }
  const dispatcher = new Cam3dDispatcher(kernel, message => {
    messages.push({ at: clock.now, message })
    if (message.kind === 'adaptiveRoughed' || message.kind === 'error') finish()
  })
  const request: AdaptiveRoughRequest = {
    kind: 'adaptiveRough', requestId: 19, wantProgress: true,
    mesh: { positions: new Float32Array(), indices: new Uint32Array(), bounds: { min: [0, 0, 0], max: [0, 0, 0] }, source: 'fixture' },
    cutter: { kind: 'flat', diameter: 2 },
    stockBounds: { minX: -2, minY: -2, minZ: -2, maxX: 204, maxY: 16, maxZ: 2 },
    cellSize: 0.25, maxStepdown: 1, stepover: 0.4, millingDirection: 'climb', intermediateStepdown: false,
    spindleRotation: 'cw', wallLeadInRadius: 0, wallLeadOutRadius: 0, loopbackFilletPct: 0,
    integralWallFollow: false, integralWallFollowLengthFactor: 1, tolerance: 0.1,
    helixDiameter: 1, helixAngleDeg: 3, heights: { clearanceZ: 4, retractZ: 3, feedZ: 2 }, materialTopZ: 2,
  }
  dispatcher.handle(request)
  await done
  expect(messages.at(-1)?.message.kind).toBe('adaptiveRoughed')
  const pulses = messages.filter(({ message }) => message.kind === 'progress' && message.detail?.phase === 'Scaling feeds')
  expect(pulses.length).toBeGreaterThan(3)
  expect(pulses[0].at).toBe(0)
  expect(pulses.at(-1)?.at).toBe(clock.now)
  for (let i = 1; i < pulses.length; i++) expect(pulses[i].at - pulses[i - 1].at).toBeLessThanOrEqual(3000)
  // Completion belongs to the whole request, including its feed-scaling work.
  const progress = messages.flatMap(({ message }) => message.kind === 'progress' ? [message] : [])
  expect(progress.filter(message => message.fraction === 1)).toHaveLength(1)
  expect(progress.at(-1)?.detail?.phase).toBe('Complete')
  expect(pulses[0].message.kind === 'progress' && pulses[0].message.fraction).toBeLessThan(1)
  expect(pulses.some(({ message }) => message.kind === 'progress' && message.fraction > 0.9 && message.fraction < 1)).toBe(true)
  for (let i = 1; i < progress.length; i++) expect(progress[i].fraction).toBeGreaterThanOrEqual(progress[i - 1].fraction)
})
