// Beta gate G14 (tray study, spec E2, HT3, L3, S1): a reach trim re-proves every kept
// landing against the cuts it kept, for EVERY cutter shape the product offers, with the
// tool's real profile (buildToolProfile: the same source the trim's own contact checks use).
// #1182 covered ball and flat only; with a bull nose, V-bit, tapered or any other shape a
// kept landing could still drop into standing stock: a rapid into stock (rank 1).
//
// FIXTURE (as reachTrimReentryRampTop.tray): a 60 x 40 block, top Z5, rows at Z4. A clamp
// 4 mm wide and 15 mm tall stands across the middle, so the trim stops row 1 (Y6.5) at the
// clamp. Row 2's landing at X33 Y8.5 was proved by the op against row 1's cut beside it,
// which the trim has now taken out: the stock there stands again.

import { describe, expect, it } from 'vitest'

import type { Tool, ToolpathMove, ToolType } from '../../types'
import { createStockState } from '../../lib/cam/stockState'
import { buildSolidColumns, trimToolpathToAssemblyReach, type ClearanceMesh } from '../../lib/cam/holderClearance'
import { buildToolProfile, tipOffsetAtRadius } from '../../lib/tool/toolProfile'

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

const toolOf = (type: ToolType, extra: Partial<Tool> = {}): Tool => ({
  id: 't-' + type, name: '6 mm ' + type, type, diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60,
  lengthBelowHolder: 40, numberOfFlutes: 2, material: 'carbide', coating: 'none', holderId: '', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 2 } },
  ...extra,
} as unknown as Tool)

// One tool per cutter shape the product offers (toolMeta profileKind), cutting shapes only.
const SHAPES: { shape: string; tool: Tool }[] = [
  { shape: 'bull nose', tool: toolOf('bull_nose', { cornerRadius: 1 }) },
  { shape: 'V-bit (cone)', tool: toolOf('v_bit', { angleFromAxisDeg: 45, tipDiameter: 0.5 }) },
  { shape: 'chamfer mill (cone)', tool: toolOf('chamfer_mill', { angleFromAxisDeg: 45, tipDiameter: 1 }) },
  { shape: 'tapered end mill (frustum)', tool: toolOf('tapered_endmill', { angleFromAxisDeg: 5, tipDiameter: 4 }) },
  { shape: 'drill (drill point)', tool: toolOf('drill', { angleFromAxisDeg: 59 }) },
  { shape: 'lollipop', tool: toolOf('lollipop_mill', { neckDiameter: 3 }) },
  { shape: 'dovetail', tool: toolOf('dovetail_mill', { angleFromAxisDeg: 30, neckDiameter: 3, fluteLength: 4 }) },
  { shape: 'slitting saw (disc)', tool: toolOf('slitting_saw', { neckDiameter: 3, fluteLength: 2 }) },
]

const r = (x: number, y: number, z: number): ToolpathMove => ({ type: 'rapid', role: 'rapid', x, y, z })
const cut = (x: number, y: number): ToolpathMove => ({ type: 'feed', role: 'cut', x, y, z: CUT_Z, feed: 1000 })
const block = () => createStockState({ minX: 0, minY: -20, minZ: 0, maxX: 60, maxY: 20, maxZ: TOP }, 0.25)

/** Deepest the cutter's real bottom surface reaches into the block's standing top at a
 *  vertical descent's end (X, Y, Z) - the block is untouched there by any kept cut. */
function bottomBelowTop(tool: Tool, z: number): number {
  const profile = buildToolProfile(tool)
  let worst = Number.NEGATIVE_INFINITY
  for (let d = 0; d <= tool.diameter / 2 - 1e-3; d += 0.05) worst = Math.max(worst, TOP - (z + tipOffsetAtRadius(profile, d)))
  return worst
}

describe('G14: a kept landing is re-proved with the real cutter profile, every shape', () => {
  for (const { shape, tool } of SHAPES) {
    it(`${shape}: no rapid comes down into the stock the trimmed cut no longer clears`, () => {
      // The fixture really is a landing into stock for this shape: its bottom surface at Z4
      // reaches below the block top somewhere under the cutter.
      expect(bottomBelowTop(tool, CUT_Z)).toBeGreaterThan(0.05)
      const moves = [r(-4, 6.5, 10), r(-4, 6.5, CUT_Z), cut(64, 6.5), r(64, 6.5, 10),
        r(33, 8.5, 10), r(33, 8.5, CUT_Z), cut(64, 8.5), r(64, 8.5, 10)]
      const out = trimToolpathToAssemblyReach({ moves, tool, stock: block(), workholding: [buildSolidColumns(meshOf(CLAMP))!], allowanceMm: 0.25 }).moves
      const at = out.filter(m => m.x === 33 && m.y === 8.5)
      // Every rapid at the landing stops at least one gap over the stock top.
      expect(at.filter(m => m.type === 'rapid').every(m => m.z >= TOP + 1)).toBe(true)
      // And the cutter reaches the cut by ramp, not by a rapid or fed link straight down.
      expect(at.some(m => m.role === 'ramp' && m.z === CUT_Z)).toBe(true)
    })
  }

  it('a landing in air beside the block is kept as it was (no needless ramp)', () => {
    const tool = SHAPES[0].tool
    // Row 2 lands at X-10, off the block (minX 0): nothing stands under the cutter.
    const moves = [r(-4, 6.5, 10), r(-4, 6.5, CUT_Z), cut(64, 6.5), r(64, 6.5, 10),
      r(-10, 8.5, 10), r(-10, 8.5, CUT_Z), cut(64, 8.5), r(64, 8.5, 10)]
    const out = trimToolpathToAssemblyReach({ moves, tool, stock: block(), workholding: [buildSolidColumns(meshOf(CLAMP))!], allowanceMm: 0.25 }).moves
    const at = out.filter(m => m.x === -10 && m.y === 8.5)
    expect(at.some(m => m.type === 'rapid' && m.z === CUT_Z)).toBe(true)
    expect(at.some(m => m.role === 'ramp')).toBe(false)
  })
})
