// SPDX-License-Identifier: LGPL-2.1-or-later
// FreeCAD Adaptive2d module; Copyright (c) 2018 Kresimir Tusek.
import type { Loops } from './clipperEngine'

// Offset construction is pure, but its callers own and sometimes edit the returned
// loops. Keep private copies and key every coordinate, winding, offset and sagitta
// exactly. No tolerance matching, topology changes or skipped load proofs.
const MAX_ENTRIES = 512
const MAX_UNITS = 2_000_000
const cache = new Map<string, { loops: Loops; units: number }>()
let units = 0
const copy = (loops: Loops): Loops => loops.map(loop => loop.map(p => ({ ...p })))
const numberKey = (v: number): string => Object.is(v, -0) ? '-0' : String(v)

export function memoizedOffset(kind: 'closed' | 'open', loops: Loops, delta: number,
  arcTol: number, compute: () => Loops): Loops {
  const key = `${kind}/${numberKey(delta)}/${numberKey(arcTol)}|` + loops.map(loop =>
    loop.map(p => `${numberKey(p.x)},${numberKey(p.y)}`).join(';')).join('|')
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return copy(hit.loops)
  }
  const result = compute()
  const weight = key.length + result.reduce((sum, loop) => sum + loop.length * 4 + 1, 0)
  if (weight <= MAX_UNITS) {
    while (cache.size >= MAX_ENTRIES || units + weight > MAX_UNITS) {
      const first = cache.keys().next().value!
      units -= cache.get(first)!.units
      cache.delete(first)
    }
    cache.set(key, { loops: copy(result), units: weight })
    units += weight
  }
  return result
}
