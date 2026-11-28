// BETA-PLAN S8 (Pencil stock stamping): the deferred stock replay replays a ball sweep only over
// the window rows it might lower, and skips it when there are none. That must leave exactly the
// tops (and row bounds) a whole-window replay leaves.
import { describe, expect, it } from 'vitest'
import { ZDexelField } from '../../cam3d/stock/zdexel'
import { removeSweep, type LinearMove } from '../../cam3d/stock/removeSweep'
import { ballSweepRows } from '../../cam3d/stock/ballSweepBound'

let seed = 11
const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32
const frame = { originX: -3, originY: -2, nx: 48, ny: 40, cell: 0.13 }

function tops(): Float32Array {
  // A bumpy remaining surface (valley, ridges, noise) so window rows differ.
  const out = new Float32Array(frame.nx * frame.ny)
  const phase = rnd() * 6
  for (let j = 0; j < frame.ny; j++) for (let i = 0; i < frame.nx; i++) {
    const x = frame.originX + (i + 0.5) * frame.cell, y = frame.originY + (j + 0.5) * frame.cell
    out[j * frame.nx + i] = 1.5 + 0.4 * Math.sin(x * 1.7 + phase) * Math.cos(y * 1.3) + 0.3 * Math.abs(x - 2) - 0.05 * rnd()
  }
  return out
}
function move(): LinearMove {
  const x0 = frame.originX + rnd() * frame.nx * frame.cell, y0 = frame.originY + rnd() * frame.ny * frame.cell
  const kind = rnd(), len = rnd() < 0.7 ? 0.05 * rnd() : 2 * rnd(), a = rnd() * 2 * Math.PI
  const plunge = kind < 0.05, z0 = 0.6 + 1.6 * rnd()
  return { x0, y0, z0, x1: plunge ? x0 : x0 + len * Math.cos(a), y1: plunge ? y0 : y0 + len * Math.sin(a), z1: kind < 0.4 ? z0 : z0 + (rnd() - 0.5) * 0.6 }
}
function windowMaxima(f: ZDexelField, i0: number, i1: number, j0: number): Float64Array {
  const m = new Float64Array(16)
  for (let k = 0; k < 16; k++) { let v = -Infinity; for (let i = i0; i <= i1; i++) v = Math.max(v, f.top[(j0 + k) * f.nx + i]); m[k] = v }
  return m
}

describe('S8 ball sweep rows', () => {
  for (const rampMode of ['sampled', 'analytic'] as const) it(`a ${rampMode} replay over only the rows it might lower equals the whole window`, () => {
    let narrowed = 0, skipped = 0, lowered = 0
    for (let t = 0; t < 4000; t++) {
      const start = tops()
      const whole = ZDexelField.fromColumnTops(frame, start.slice(), -5), part = ZDexelField.fromColumnTops(frame, start.slice(), -5)
      const i0 = Math.floor(rnd() * 33), j0 = Math.floor(rnd() * 25), i1 = i0 + 15, j1 = j0 + 15
      const m = move(), cutter = { kind: 'ball' as const, diameter: 0.4 + 2.5 * rnd() }
      const wholeMax = windowMaxima(whole, i0, i1, j0), partMax = windowMaxima(part, i0, i1, j0)
      removeSweep(whole, m, cutter, rampMode, false, { i0, i1, j0, j1, rowMaxima: wholeMax }, false, true)
      const rows = ballSweepRows(part, m, cutter.diameter / 2, i0, i1, j0, partMax)
      if (!rows) skipped++
      else {
        if (rows[0] > 0 || rows[1] < 15) narrowed++
        removeSweep(part, m, cutter, rampMode, false, { i0, i1, j0: j0 + rows[0], j1: j0 + rows[1], rowMaxima: partMax.subarray(rows[0], rows[1] + 1) }, false, true)
      }
      if (whole.top.some((v, i) => v !== start[i])) lowered++
      expect(part.top).toEqual(whole.top)
      expect(partMax).toEqual(wholeMax)
    }
    // The random cases exercise all three outcomes.
    expect(skipped).toBeGreaterThan(100)
    expect(narrowed).toBeGreaterThan(100)
    expect(lowered).toBeGreaterThan(100)
  })
})
