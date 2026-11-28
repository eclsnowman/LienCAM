// Tray study 11-14 (spec LK1, H1, HT3, AR5, TH3): a reach-trimmed re-entry ramps down
// from just over the stock under it, along the path's own vertices - not from the link
// height through the air, and not over every 0.25 mm reach sample.
//
// FIXTURE. A 6 mm ball finishes a 60 x 40 block (top Z5) in rows at Z4. A clamp 4 mm wide
// and 15 mm tall stands across the middle rows, so the trim stops each of those rows at
// the clamp and re-enters past it; the link height is raised over the clamp (Z15+).

import { describe, expect, it } from 'vitest'

import type { Tool, ToolpathMove } from '../../types'
import { createStockState } from '../../lib/cam/stockState'
import { buildSolidColumns, trimToolpathToAssemblyReach, type ClearanceMesh } from '../../lib/cam/holderClearance'

type Box = readonly [number, number, number, number, number, number]
const CLAMP: Box = [28, -5, 0, 32, 5, 15]
const TOP = 5, CUT_Z = 4

function meshOf([x0, y0, z0, x1, y1, z1]: Box): ClearanceMesh {
  const positions: number[] = []
  for (const z of [z0, z1]) for (const y of [y0, y1]) for (const x of [x0, x1]) positions.push(x, y, z)
  const indices: number[] = []
  for (const [a, b, c, d] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]])
    indices.push(a, b, c, a, c, d)
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}

const tool = {
  id: 't', name: '6 mm ball', type: 'ball_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60,
  lengthBelowHolder: 40, numberOfFlutes: 2, material: 'carbide', coating: 'none', holderId: '', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 2 } },
} as unknown as Tool

describe('reach trim re-entry ramp (tray study, LK1/AR5)', () => {
  it('starts 1 mm over the stock under it and ramps over the path vertices only', () => {
    const moves: ToolpathMove[] = [{ type: 'rapid', role: 'rapid', x: -4, y: -12, z: 10 }]
    for (let row = 0, y = -12; y <= 12; row++, y += 2) {
      const [a, b] = row % 2 === 0 ? [-4, 64] : [64, -4]
      moves.push({ type: 'rapid', role: 'rapid', x: a, y, z: 10 }, { type: 'rapid', role: 'rapid', x: a, y, z: CUT_Z },
        { type: 'feed', role: 'cut', x: b, y, z: CUT_Z, feed: 1000 }, { type: 'rapid', role: 'rapid', x: b, y, z: 10 })
    }
    const stock = createStockState({ minX: 0, minY: -20, minZ: 0, maxX: 60, maxY: 20, maxZ: TOP }, 0.25)
    const result = trimToolpathToAssemblyReach({ moves, tool, stock, workholding: [buildSolidColumns(meshOf(CLAMP))!], allowanceMm: 0.25 })
    const out = result.moves
    const ramps = out.filter(m => m.role === 'ramp')
    expect(result.stops.length).toBeGreaterThan(0)
    expect(ramps.length).toBeGreaterThan(0)
    // No ramp move above the stock top + the 1 mm gap: the descent to there is a rapid.
    expect(Math.max(...ramps.map(m => m.z))).toBeLessThanOrEqual(TOP + 1 + 0.25 + 1e-9)
    // Straight rows: every ramp leg is one move, so a re-entry is a handful of moves.
    const reentries = out.filter((m, i) => m.role === 'ramp' && out[i - 1]?.role !== 'ramp').length
    expect(ramps.length / reentries).toBeLessThanOrEqual(8)
  })
})

describe('the stopped-short line names the tool that falls short (owner 11-14)', () => {
  it('says which tool and by how much', async () => {
    const { trimToolpathToToolReach } = await import('../../lib/cam/holderClearanceGate')
    // A 6 mm ball on a 20 mm stick-out asked to finish 30 mm down a solid block.
    const short = { ...tool, name: 'Short ball', lengthBelowHolder: 20, fluteLength: 20 } as unknown as Tool
    const block = createStockState({ minX: -20, minY: -20, minZ: 0, maxX: 20, maxY: 20, maxZ: 40 }, 0.5)
    const deep: ToolpathMove[] = [{ type: 'rapid', role: 'rapid', x: -10, y: 0, z: 50 },
      { type: 'feed', role: 'plunge', x: -10, y: 0, z: 10, feed: 300 }, { type: 'feed', role: 'cut', x: 10, y: 0, z: 10, feed: 1000 },
      { type: 'rapid', role: 'rapid', x: 10, y: 0, z: 50 }]
    const result = trimToolpathToToolReach({ operation: 'Parallel', moves: deep, tool: short,
      holder: { id: 'h', name: 'ER20', segments: [{ height: 40, lowerDiameter: 20, upperDiameter: 20 }] },
      remainingStock: block, noEarlierOperations: true, clearanceAllowanceMm: 0.25 })
    expect(result.notices.join('\n')).toMatch(/a tool with a longer reach cuts the rest \(Short ball is \d+\.\d\d mm short of the depth; choose a tool that reaches it\)/)
  })
})

// Tray study 11-14 (E2, HT3, ruling c): the op proved row 2's landing against row 1's cut
// beside it. The trim removed that piece of row 1 at the clamp, so the stock there stands
// again: the landing must not come down into it.
describe('a kept landing is re-proved against the cuts the trim kept', () => {
  it('re-enters by ramp from over the stock where the trimmed cut no longer clears it', () => {
    const r = (x: number, y: number, z: number): ToolpathMove => ({ type: 'rapid', role: 'rapid', x, y, z })
    const cut = (x: number, y: number): ToolpathMove => ({ type: 'feed', role: 'cut', x, y, z: CUT_Z, feed: 1000 })
    const moves = [r(-4, 6.5, 10), r(-4, 6.5, CUT_Z), cut(64, 6.5), r(64, 6.5, 10), r(33, 8.5, 10), r(33, 8.5, CUT_Z), cut(64, 8.5), r(64, 8.5, 10)]
    const stock = createStockState({ minX: 0, minY: -20, minZ: 0, maxX: 60, maxY: 20, maxZ: TOP }, 0.25)
    const out = trimToolpathToAssemblyReach({ moves, tool, stock, workholding: [buildSolidColumns(meshOf(CLAMP))!], allowanceMm: 0.25 }).moves
    const at = out.filter(m => m.x === 33 && m.y === 8.5)
    expect(at.filter(m => m.type === 'rapid').every(m => m.z >= TOP + 1)).toBe(true)
    expect(at.some(m => m.role === 'ramp' && m.z === CUT_Z)).toBe(true)
  })
})
