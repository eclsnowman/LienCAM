// P1-130: the emitter's lazily refreshed tile maxima never change a clearance answer.
import { expect, it } from 'vitest'
import { ZDexelField } from '../../../cam3d/stock/zdexel'
import { removeSweep, type LinearMove } from '../../../cam3d/stock/removeSweep'
import { isTraverseClear } from '../../../cam3d/stock/traverseClearance'
import type { CutterSpec } from '../../../cam3d/kernel/types'
import { LazyTopTiles } from '../../../lib/cam/adaptiveClearing2d/engine/lazyTopTiles'

// Small deterministic generator: the same moves every run.
const lcg = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32

it('answers every traverse exactly as the untiled scan while cuts interleave with queries', () => {
  const field = ZDexelField.fromBox({ minX: 0, minY: 0, minZ: -3, maxX: 40, maxY: 30, maxZ: 0 }, 0.05)
  const lazy = new LazyTopTiles(field)
  const cutter: CutterSpec = { kind: 'flat', diameter: 3.1 }
  const gap: CutterSpec = { kind: 'flat', diameter: 5.1 }
  const rnd = lcg(1130)
  const at = (): number => 2 + rnd() * 36
  let skipped = 0, checked = 0
  for (let step = 0; step < 400; step++) {
    if (rnd() < 0.4) {
      const cut: LinearMove = { x0: at(), y0: at() * 0.7, z0: -2, x1: at(), y1: at() * 0.7, z1: -2 }
      removeSweep(field, cut, cutter)
      lazy.touch(cut, cutter.diameter / 2)
      continue
    }
    const z = -2 + Math.floor(rnd() * 3) * 0.15
    const move: LinearMove = { x0: at(), y0: at() * 0.7, z0: z, x1: at(), y1: at() * 0.7, z1: rnd() < 0.2 ? z + 0.3 : z }
    for (const c of [cutter, gap]) {
      const ignore = rnd() < 0.3 ? (x: number) => x < 10 : undefined
      const plain = isTraverseClear(field, move, c, 0.001, ignore)
      const tiled = isTraverseClear(field, move, c, 0.001, ignore, lazy.for(move, c.diameter / 2))
      expect(tiled).toBe(plain)
      checked++
      if (plain) skipped++
    }
  }
  // The walk exercised both answers.
  expect(skipped).toBeGreaterThan(20)
  expect(checked - skipped).toBeGreaterThan(20)
})

it('a cut the tiles were never told about only makes them skip less, never answer wrong', () => {
  const field = ZDexelField.fromBox({ minX: 0, minY: 0, minZ: -3, maxX: 20, maxY: 20, maxZ: 0 }, 0.05)
  const lazy = new LazyTopTiles(field)
  const cutter: CutterSpec = { kind: 'flat', diameter: 3 }
  const cut: LinearMove = { x0: 3, y0: 10, z0: -2, x1: 17, y1: 10, z1: -2 }
  removeSweep(field, cut, cutter) // untold: the tiles still hold the uncut top
  const inside: LinearMove = { x0: 5, y0: 10, z0: -2, x1: 15, y1: 10, z1: -2 }
  expect(isTraverseClear(field, inside, { kind: 'flat', diameter: 2 }, 0.001, undefined, lazy.for(inside, 1)))
    .toBe(isTraverseClear(field, inside, { kind: 'flat', diameter: 2 }, 0.001))
  lazy.touch(cut, 1.5)
  expect(isTraverseClear(field, inside, { kind: 'flat', diameter: 2 }, 0.001, undefined, lazy.for(inside, 1))).toBe(true)
})
