// P1-42: the toolpath worker's Math gives the same bits on every JavaScript engine.
//
// Chrome 153 and Node 22 disagree in the last bit of Math.sin/cos/atan2/exp/... on 1 in 20 to
// 1 in 4 inputs, and Full Suite Adaptive Clearing 1 came out 50,555 moves under vitest and 50,472
// in the app from the same worker request. The pins below are digests of 20,000 results per
// function; inputs are built from + - * / only, so every engine feeds the same arguments.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as D from '../../../lib/math/deterministicMath'

const f64 = new Float64Array(1)
const u32 = new Uint32Array(f64.buffer)
const SCALES = [1e-3, 1e-2, 1e-1, 1, 10, 100, 1000]

function digest(fn: (a: number, b: number) => number, gen: (r: () => number) => [number, number]): string {
  let seed = 12345
  const r = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  let h = 0x811c9dc5
  for (let i = 0; i < 20000; i++) {
    const [a, b] = gen(r)
    f64[0] = fn(a, b)
    for (const w of [u32[0], u32[1]]) { h ^= w; h = Math.imul(h, 0x01000193) >>> 0 }
  }
  return h.toString(16)
}
const scaled = (r: () => number) => (r() - 0.5) * SCALES[Math.floor(r() * SCALES.length)]

const CASES: Record<string, [(a: number, b: number) => number, (r: () => number) => [number, number]]> = {
  sin: [D.sin, r => [scaled(r), 0]],
  cos: [D.cos, r => [scaled(r), 0]],
  tan: [D.tan, r => [scaled(r), 0]],
  atan: [D.atan, r => [scaled(r) * 10, 0]],
  atan2: [D.atan2, r => [scaled(r), scaled(r)]],
  asin: [D.asin, r => [r() * 2 - 1, 0]],
  acos: [D.acos, r => [r() * 2 - 1, 0]],
  exp: [D.exp, r => [(r() - 0.5) * 60, 0]],
  log: [D.log, r => [Math.abs(scaled(r)) * 1000, 0]],
  cbrt: [D.cbrt, r => [scaled(r) * 1000, 0]],
}

// Digests of fdlibm 5.3 (V8's src/base/ieee754.cc, which Node 22's Math also uses).
const PINS: Record<string, string> = {
  sin: 'a6154aaf', cos: '23bc3b7a', tan: '96d786bd', atan: 'ad77b30c', atan2: 'a3e99a4a',
  asin: '4bcd05d8', acos: 'c67cbec', exp: 'b7ac5b53', log: '688bbd88', cbrt: '62cab0f4',
}

describe('P1-42 deterministic Math', () => {
  it('gives the pinned fdlibm bits for 20,000 arguments per function', () => {
    const got = Object.fromEntries(Object.entries(CASES).map(([name, [fn, gen]]) => [name, digest(fn, gen)]))
    expect(got).toEqual(PINS)
  })

  it('matches fdlibm on the edge cases', () => {
    expect(Object.is(D.atan2(0, -0), Math.PI)).toBe(true)
    expect(Object.is(D.atan2(-0, -0), -Math.PI)).toBe(true)
    expect(Object.is(D.atan2(-0, 1), -0)).toBe(true)
    expect(D.atan2(1, 0)).toBe(Math.PI / 2)
    expect(D.atan2(Infinity, -Infinity)).toBe(3 * Math.PI / 4)
    expect(D.sin(Infinity)).toBeNaN()
    expect(D.cos(NaN)).toBeNaN()
    expect(D.exp(1)).toBe(Math.E)
    expect(D.exp(-Infinity)).toBe(0)
    expect(D.log(0)).toBe(-Infinity)
    expect(D.log(-1)).toBeNaN()
    expect(D.acos(-1)).toBe(Math.PI)
    expect(D.asin(2)).toBeNaN()
    expect(Object.is(D.cbrt(-0), -0)).toBe(true)
    expect(D.cbrt(-27)).toBe(-3)
  })

  it('sinCosInto gives the same bits as sin and cos', () => {
    const c = new Float64Array(1)
    const s = new Float64Array(1)
    let seed = 7
    const r = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    for (let i = 0; i < 50000; i++) {
      const x = scaled(r) * 20
      D.sinCosInto(x, c, s, 0)
      expect([c[0], s[0]]).toEqual([D.cos(x), D.sin(x)])
    }
  })

  it('is the toolpath worker\'s first import, so every engine module evaluates with it', () => {
    const worker = readFileSync(path.resolve(__dirname, '../../../lib/cam/toolpathWorker.ts'), 'utf8')
    const firstImport = worker.split('\n').find(line => line.startsWith('import '))
    expect(firstImport).toBe("import '../math/installDeterministicMath'")
  })
})
