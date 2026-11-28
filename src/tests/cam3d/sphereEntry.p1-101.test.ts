import { writeFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type * as Engagement from '../../cam3d/rough/pathEngagement'
import type * as Geometry from '../../kernel/geometry'

const replay: { result: Engagement.PathEngagementResult; hits: unknown[] }[] = []
const route = vi.hoisted(() => ({ native: false, calls: 0 }))

vi.mock('../../cam3d/rough/pathEngagement', async importOriginal => {
  const actual = await importOriginal<typeof Engagement>()
  return typedMock<typeof Engagement>({ ...actual, measurePathEngagement: (...args) => {
    if (args[4]?.sampling === 'move-boundaries') return actual.measurePathEngagement(...args)
    const hits: unknown[] = []
    const result = actual.measurePathEngagement(args[0], args[1], args[2], args[3], {
      ...args[4], onOverCap: hit => { hits.push(hit); args[4]?.onOverCap?.(hit) },
    })
    replay.push({ result, hits })
    if (process.env.P1101_CAPTURE) writeFileSync(process.env.P1101_CAPTURE, JSON.stringify({
      replay, moves: args[0], bounds: args[1], cell: args[2], cutter: args[3],
    }))
    // Check the actual final replay before a planner retry can hide the
    // segmentation error by choosing a different path.
    expect(result.capFraction).toBe(0.75)
    expect(args[4]?.sampling).toBe('spatial')
    expect(result.longestOverCapRunMm).toBeLessThanOrEqual(2)
    return result
  } })
})

vi.mock('../../kernel/geometry', async importOriginal => {
  const actual = await importOriginal<typeof Geometry>()
  const geom = await import('../../cam3d/geom2d')
  return typedMock<typeof Geometry>({ ...actual, createGeometryService: backend => {
    const service = actual.createGeometryService(backend)
    return { ...service,
      offset: (...args: Parameters<typeof service.offset>) => {
        if (!route.native || backend.profile.id !== 'cam3d') return service.offset(...args)
        route.calls++
        const [paths, delta, options] = args
        return { status: 'supported' as const, profile: backend.profile, diagnostics: [], value: actual.fromRings(
          geom.offset(actual.toRings(paths.map(p => p.points)), delta,
            { joinType: options?.join ?? 'round', arcTolerance: options?.arcTolerance })) }
      },
      boolean: (...args: Parameters<typeof service.boolean>) => {
        if (!route.native || backend.profile.id !== 'cam3d') return service.boolean(...args)
        route.calls++
        const [subject, clip, op] = args
        return { status: 'supported' as const, profile: backend.profile, diagnostics: [], value: actual.fromRings(
          geom.boolean(actual.toRings(subject.map(p => p.points)), actual.toRings(clip.map(p => p.points)), op)) }
      },
    }
  } })
})

const { planChain, chainScene } = await import('../benchmark/chainRunner')
const { alpha3Chains } = await import('../benchmark/registry')

it('sphere around-part enters within the sustained cap through facade and native geometry', { timeout: 1_200_000 }, async () => {
  const chain = alpha3Chains().find(c => c.id === 'form-sphere-default')!
  const recipe = { ...chain, steps: chain.steps.filter(s => !/-tool\d+$/.test(s.id))
    .map(s => ({ ...s, params: { ...s.params, useStockBoundary: false } })) }
  let facade: unknown
  for (const native of [false, true]) {
    route.native = native
    replay.length = 0
    const planned = await planChain(recipe)
    expect(planned.steps[0].status, planned.steps[0].operatorText).toBe('ready')
    expect(planned.steps[0].moves.length).toBeGreaterThan(1000)
    expect(replay.length).toBeGreaterThan(0)
    expect(replay.at(-1)!.result.longestOverCapRunMm).toBeLessThanOrEqual(2)
    if (process.env.P1101_PROJECT && !native) {
      writeFileSync(process.env.P1101_PROJECT, JSON.stringify({ scene: await chainScene(recipe), planned }))
    }
    if (!native) facade = planned.steps[0].moves
    else expect(planned.steps[0].moves).toEqual(facade)
  }
  expect(route.calls).toBeGreaterThan(0)
})
