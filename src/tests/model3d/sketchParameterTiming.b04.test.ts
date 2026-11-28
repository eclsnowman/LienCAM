// B-04 slice 2, Architect condition: a named dimension adds nothing to a replay when nothing changed.
//
// The plate is the NEMA17 motor plate as a sketch (42.3 mm square, four 3.4 mm holes on a 31 mm
// square, a 22 mm boss bore), on XY. What slice 2 adds to a replay is the sketch node's step: the
// parameter check, then the profile read it always did.
//
// Rule 7 repin (Architect, from #489): this used to time that step with and without a named width and
// compare the two within 5%. A wall-clock ratio of a step under a millisecond fails on a busy machine
// (it failed once in an 80-file run) and says nothing about what B-04 promises. What it promises is
// counted without a clock: the solver is not called when no size is named, or when a named size still
// has its own value, and a named size that moved is solved exactly once. A hang guard, sized from the
// measured time of the plain step, still catches an unbounded loop.
import { beforeAll, describe, expect, it } from 'vitest'
import type { GcsWrapper } from '@salusoft89/planegcs'
import type { FeatureDag } from '../../doc'
import { ParameterTable, RegenScheduler, ElementMap } from '../../doc'
import { createGcsWrapper } from '../../lib/planegcs/planegcsLoader'
import type { Sketch } from '../../lib/sketch/types'
import { resolveSketchNodeParameters } from '../../components/model3d/workbench/sketchParameters'
import { extractSketchProfile } from '../../components/model3d/workbench/sketchProfile'
import { ID, XY, nema17Plate, partWith } from './nema17Plate.fixture'

/** The real solver with a counter on every call: how many times a step engaged it. One re-solve of a
 *  sketch is many solver passes (the size passes, then the main solve), so a re-solve is counted at the
 *  one call the main solve makes once, the conflicting-constraints read; `passes` is every solve call. */
function countingSolver(real: GcsWrapper): { wrapper: GcsWrapper; resolves: () => number; passes: () => number } {
  const calls: Record<string, number> = {}
  const wrapper = new Proxy(real, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown
      if (typeof value !== 'function') return value
      const fn = value as (...a: unknown[]) => unknown
      return (...args: unknown[]) => { calls[String(prop)] = (calls[String(prop)] ?? 0) + 1; return fn.apply(target, args) }
    },
  })
  return { wrapper, resolves: () => calls.get_gcs_conflicting_constraints ?? 0, passes: () => calls.solve ?? 0 }
}

/** The sketch node's whole replay step: the parameter check, then the profile read. */
async function sketchStep(dag: FeatureDag, wrapper: GcsWrapper): Promise<{ changed: boolean; regions: number }> {
  const params = resolveSketchNodeParameters(dag, ID, XY, wrapper, { cache: null })
  if (!params.ok) throw new Error('the plate must stay solvable')
  const sketch = dag.getNode(ID)?.payload.sketch as Sketch
  const profile = await extractSketchProfile(sketch, XY, 'NEMA17')
  if (!profile.ok) throw new Error(profile.refusal.message)
  return { changed: params.changed, regions: profile.regions.length }
}

let real: GcsWrapper
beforeAll(async () => {
  real = await createGcsWrapper()
})

describe('B-04 slice 2: a named dimension adds no re-solve to a replay when nothing changed', () => {
  it('no named size: the replay step never calls the solver', async () => {
    const { wrapper, passes } = countingSolver(real)
    const plain = await partWith(nema17Plate(undefined))
    for (let i = 0; i < 5; i++) expect((await sketchStep(plain, wrapper)).changed).toBe(false)
    expect(passes()).toBe(0)
  })

  it('one named size that still has its value: the same profile, and still zero solver calls', async () => {
    const { wrapper, passes, resolves } = countingSolver(real)
    const plain = await partWith(nema17Plate(undefined))
    const named = await partWith(nema17Plate('=w'))
    const expected = await sketchStep(plain, wrapper)
    for (let i = 0; i < 5; i++) {
      const step = await sketchStep(named, wrapper)
      expect(step.changed).toBe(false)
      expect(step.regions).toBe(expected.regions)
    }
    expect(passes()).toBe(0)
    expect(resolves()).toBe(0)
  })

  it('one named size that moved: exactly one re-solve, then none while it holds', async () => {
    const moveAndStep = async () => {
      const counted = countingSolver(real)
      const named = await partWith(nema17Plate('=w'))
      await new ParameterTable(named, new RegenScheduler(named, new ElementMap())).setExpression('w', '50')
      return { ...counted, named, first: await sketchStep(named, counted.wrapper) }
    }
    const a = await moveAndStep()
    expect(a.first.changed).toBe(true)
    expect(a.resolves()).toBe(1)
    expect(a.passes()).toBeGreaterThan(0)
    const solvedPasses = a.passes()
    // the same move on a fresh part is again exactly one re-solve (its passes may be fewer: the solver
    // memoises a sketch it has already solved, so only the re-solve count is pinned, not the passes)
    const b = await moveAndStep()
    expect(b.resolves()).toBe(1)
    expect(b.passes()).toBeGreaterThan(0)
    // once the sketch holds the new value, a replay no longer calls the solver
    for (let i = 0; i < 5; i++) expect((await sketchStep(a.named, a.wrapper)).changed).toBe(false)
    expect(a.resolves()).toBe(1)
    expect(a.passes()).toBe(solvedPasses)
  })

  it('hang guard: repeated replay steps finish within a budget sized from the plain step', async () => {
    const plain = await partWith(nema17Plate(undefined))
    const named = await partWith(nema17Plate('=w'))
    await sketchStep(plain, real)
    await sketchStep(named, real)
    const t0 = performance.now()
    for (let i = 0; i < 20; i++) await sketchStep(plain, real)
    const alone = (performance.now() - t0) / 20
    // 100 steps may take up to 1000 times the measured alone time per step (never under 5 s): the guard
    // only catches a hang or an unbounded loop, never a slow machine, and is not a ratio of two timings.
    const budget = Math.max(5_000, alone * 1000 * 100)
    const t1 = performance.now()
    for (let i = 0; i < 100; i++) await sketchStep(named, real)
    expect(performance.now() - t1).toBeLessThan(budget)
  })
})
