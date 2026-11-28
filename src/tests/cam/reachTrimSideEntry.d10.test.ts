// P1 D10 (Owner 11-12: "drop to the height along the side and then enter with the side
// of the tool"): when the reach trim stops a facing row at a clamp and picks it up on
// the far side, the re-entry drops beside the restart, where this path already cut,
// and feeds in sideways - it does not plunge a flat end mill into standing stock.
//
// FIXTURE. A 6 mm flat end mill faces a 60 x 40 block 1 mm deep (top Z5, cut Z4) in
// zigzag rows 2 mm apart. A clamp 4 mm wide stands across the middle rows only.

import { describe, expect, it } from 'vitest'

import type { Tool, ToolpathMove } from '../../types'
import { createStockState } from '../../lib/cam/stockState'
import {appendFileSync} from 'node:fs'
import { buildSolidColumns, trimToolpathToAssemblyReach, type ClearanceMesh } from '../../lib/cam/holderClearance'

type Box = readonly [number, number, number, number, number, number]
const CLAMP: Box = [28, -5, 0, 32, 5, 15]
const TOP = 5, CUT_Z = 4, R = 3

function meshOf([x0, y0, z0, x1, y1, z1]: Box): ClearanceMesh {
  const positions: number[] = []
  for (const z of [z0, z1]) for (const y of [y0, y1]) for (const x of [x0, x1]) positions.push(x, y, z)
  const indices: number[] = []
  for (const [a, b, c, d] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]])
    indices.push(a, b, c, a, c, d)
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}

const tool = {
  id: 't', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60,
  lengthBelowHolder: 40, numberOfFlutes: 2, material: 'carbide', coating: 'none', holderId: '', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 2 } },
} as unknown as Tool

describe('reach trim re-entry into a facing row (P1 D10)', () => {
  it('drops beside the restart in cut stock and feeds in, plunging only where no side spot exists', () => {
    const moves: ToolpathMove[] = [{ type: 'rapid', role: 'rapid', x: -4, y: -12, z: 10 }]
    for (let row = 0, y = -12; y <= 12; row++, y += 2) {
      const [a, b] = row % 2 === 0 ? [-4, 64] : [64, -4]
      moves.push({ type: 'rapid', role: 'rapid', x: a, y, z: 10 }, { type: 'rapid', role: 'rapid', x: a, y, z: CUT_Z },
        { type: 'feed', role: 'cut', x: b, y, z: CUT_Z, feed: 1000 }, { type: 'rapid', role: 'rapid', x: b, y, z: 10 })
    }
    const stock = createStockState({ minX: 0, minY: -20, minZ: 0, maxX: 60, maxY: 20, maxZ: TOP }, 0.25)
    const out = trimToolpathToAssemblyReach({ moves, tool, stock, workholding: [buildSolidColumns(meshOf(CLAMP))!], allowanceMm: 0.25 }).moves

    // Material under the cutter at a plunge: block stock no earlier feed at Z4 passed within R of.
    const intoStock = out.filter((m, i) => {
      if (m.role !== 'plunge') return false
      const cuts = out.slice(0, i).flatMap((b, k) => k > 0 && b.type === 'feed' && b.z <= CUT_Z && out[k - 1].z <= CUT_Z ? [[out[k - 1], b]] : [])
      for (let ring = 0; ring <= 6; ring++) for (let k = 0; k < 6 * Math.max(1, ring); k++) {
        const rr = (R - 0.05) * ring / 6, ang = 2 * Math.PI * k / (6 * Math.max(1, ring))
        const x = m.x + rr * Math.cos(ang), y = m.y + rr * Math.sin(ang)
        if (x < 0 || x > 60 || y < -20 || y > 20) continue
        const swept = cuts.some(([a, b]) => {
          const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy
          const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0
          return Math.hypot(x - a.x - t * dx, y - a.y - t * dy) <= R
        })
        if (!swept) return true
      }
      return false
    })
    const restarts = out.filter(m => m.role === 'plunge' && m.x > 0 && m.x < 60)
    if(process.env.P1T_ENTRY_COUNTS)appendFileSync(process.env.P1T_ENTRY_COUNTS,JSON.stringify({site:'reach-trim-restart',plungesIntoMaterial:intoStock.length})+'\n')
    const side = out.filter((m, i) => m.role === 'plunge' && out[i + 1]?.role === 'lead_in')
    // Every restart beside the clamp but one drops in cut stock. The one left is the
    // row whose cleared neighbour the clamp itself shuts and whose other neighbour is
    // not cut yet: no side spot exists, so the plunge stays the fallback.
    expect(restarts.length).toBeGreaterThan(4)
    // Owner 2026-11-13: the last unproved restart now ramps or stays uncut.
    expect(side.length).toBe(restarts.length)
    expect(intoStock).toEqual([])
  })
})
