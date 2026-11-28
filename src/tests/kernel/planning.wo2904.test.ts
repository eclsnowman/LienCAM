import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEngineRouter, kernelPlanners, type KernelPlan, type PlanningInput } from '../../kernel/planning'
import { generationFingerprint, setGenerationEngineResolver } from '../../lib/cam/generationFingerprint'
import type { GenerationFingerprintInput } from '../../lib/cam/generationFingerprint'
import type { Operation } from '../../types'
import '../../kernel/registry'
import { generationVariantFor, setGenerationVariant } from '../../lib/cam/generationVariant'
import { ADAPTIVE_3D_MODE_KEY } from '../../kernel/ops/adaptive/mode'

const input = { operation: { type: 'pocket_2d' } } as PlanningInput
const plan = { moves: [], computeTimeMs: 1 } as unknown as KernelPlan
const fixture = {
  operation: { type: 'pocket_2d', params: {}, heights: {}, passes: {}, linking: {} },
  setup: { id: 'setup', wcs: {}, stock: {} }, geometry: [], stocks: [], machine: {},
} as unknown as GenerationFingerprintInput

afterEach(() => setGenerationEngineResolver(() => 'current'))

describe('WO-2904 engine selection', () => {
  it('isolates Adaptive method claims and restores the original claim when the method is off', () => {
    expect(generationVariantFor('adaptive_3d')).toBe(ADAPTIVE_3D_MODE_KEY)
    // Re-pin: 76646a5a28 stamped both Adaptive families; P1-A3D now scopes that method to 3D.
    expect(generationVariantFor('adaptive_clearing_2d')).toBeUndefined()
    const rough = { ...fixture, operation: { ...fixture.operation, type: 'adaptive_3d' as const } }
    const saved = generationVariantFor('adaptive_3d')
    try {
      setGenerationVariant('adaptive_3d', undefined)
      const main = generationFingerprint(rough), other = generationFingerprint(fixture)
      setGenerationVariant('adaptive_3d', ADAPTIVE_3D_MODE_KEY ?? 'adaptive-3d-test-method')
      expect(generationFingerprint(rough)).not.toBe(main)
      expect(generationFingerprint(fixture)).toBe(other)
      setGenerationVariant('adaptive_3d', undefined)
      expect(generationFingerprint(rough)).toBe(main)
    } finally { setGenerationVariant('adaptive_3d', saved) }
  })
  it.each([undefined, 'unknown', '', 'CURRENT'])('defaults %s to current without preparing kernel inputs', async setting => {
    const kernel = vi.fn(async () => plan)
    const router = createEngineRouter({ pocket_2d: kernel }, () => setting)
    const current = vi.fn(async () => {})
    await router.plan(input, current, vi.fn(), vi.fn())
    expect(router.engineId('pocket_2d')).toBe('current')
    expect(current).toHaveBeenCalledOnce()
    expect(kernel).not.toHaveBeenCalled()
  })
  it.each(['kernel', 'both'])('cannot switch an unregistered type to %s', async setting => {
    const router = createEngineRouter(kernelPlanners, () => setting)
    const current = vi.fn(async () => {})
    await router.plan(input, current, vi.fn(), vi.fn())
    expect(router.engineId('pocket_2d')).toBe('current')
    expect(current).toHaveBeenCalledOnce()
  })
  it('prepares and plans only the selected kernel path once', async () => {
    const kernel = vi.fn(async () => plan)
    const current = vi.fn(async () => {})
    const publish = vi.fn()
    const router = createEngineRouter({ pocket_2d: kernel }, () => 'current', { pocket_2d: 'kernel' })
    await router.plan(input, current, publish, vi.fn())
    expect(kernel).toHaveBeenCalledExactlyOnceWith(input)
    expect(current).not.toHaveBeenCalled()
    expect(publish).toHaveBeenCalledExactlyOnceWith(plan)
  })
  it('both compares once and retains the current result without publishing kernel moves', async () => {
    const kernel = vi.fn(async () => plan)
    const current = vi.fn(async () => {})
    const publish = vi.fn(), compare = vi.fn()
    await createEngineRouter({ pocket_2d: kernel }, () => 'both').plan(input, current, publish, compare)
    expect(kernel).toHaveBeenCalledOnce()
    expect(current).toHaveBeenCalledOnce()
    expect(publish).not.toHaveBeenCalled()
    expect(compare).toHaveBeenCalledExactlyOnceWith(plan)
  })
  it('changes the canonical fingerprint when a registered engine flips and restores on rollback', () => {
    let setting = 'current'
    const router = createEngineRouter({ pocket_2d: async () => plan }, () => setting)
    setGenerationEngineResolver(router.engineId)
    const before = generationFingerprint(fixture)
    setting = 'kernel'
    expect(generationFingerprint(fixture)).not.toBe(before)
    setting = 'both'
    expect(generationFingerprint(fixture)).not.toBe(before)
    setting = 'current'
    expect(generationFingerprint(fixture)).toBe(before)
    expect(router.engineId('drill' as Operation['type'])).toBe('current')
  })
})
