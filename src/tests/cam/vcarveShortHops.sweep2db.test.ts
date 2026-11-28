// 2D-B spec sweep (2026-11-17, PR #1261 report row 3): V-carve 05 Name sign lifted 69 times, 36 of
// them to hop less than 3 mm sideways (21 under 1 mm), each a rise to 1 mm over the stock and a
// 150 mm/min plunge back. L1: stay down when it is faster or similar; L-rules rank 3: no needless
// lifts. A link now rides over the carved groove onto the next cut, counting the plunge it comes
// down into as cut, when that is quicker than the hop. Such a ride touches only what that plunge
// removes, so the carve itself must not change by a hair.
import { beforeAll, describe, expect, it } from 'vitest'
import { buildVCarveToolpath, ensureVCarveClipperReady } from '../../lib/cam/vcarve2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import { outlineTextToContours } from '../../lib/sketch/textOutline'
import type { LoopData, VCarveWorkerPayload } from '../../lib/cam/types'
import { planChain } from '../benchmark/chainRunner'
import { alpha3Chains } from '../benchmark/registry'
import type { Tool, ToolpathMove } from '../../types'

/** XY distance of every straight-up rapid lift to where the next fed move starts. */
function hops(moves: readonly ToolpathMove[]): number[] {
  const out: number[] = []
  for (let i = 1; i < moves.length; i++) {
    const p = moves[i - 1], m = moves[i]
    if (m.type !== 'rapid' || !(m.z > p.z + 0.2) || m.x !== p.x || m.y !== p.y) continue
    let j = i + 1
    while (j < moves.length && moves[j].type === 'rapid') j++
    if (j < moves.length) out.push(Math.hypot(moves[j].x - p.x, moves[j].y - p.y))
  }
  return out
}

/** The surface a V-bit leaves (exact cone stamps a quarter cell apart; WO-2855's measure). */
function carve(moves: readonly ToolpathMove[], tool: Tool, grid: { minX: number; minY: number; nx: number; ny: number; cell: number; topZ: number }, skip?: ReadonlySet<number>) {
  const { minX, minY, nx, ny, cell, topZ } = grid
  const tanHalf = Math.tan((tool.angleFromAxisDeg! * Math.PI) / 180)
  const tipR = (tool.tipDiameter ?? 0) / 2
  const top = new Float64Array(nx * ny).fill(topZ)
  const stamp = (x: number, y: number, z: number) => {
    if (z >= topZ) return
    const R = tipR + (topZ - z) * tanHalf
    const i0 = Math.max(0, Math.floor((x - R - minX) / cell)), i1 = Math.min(nx - 1, Math.ceil((x + R - minX) / cell))
    const j0 = Math.max(0, Math.floor((y - R - minY) / cell)), j1 = Math.min(ny - 1, Math.ceil((y + R - minY) / cell))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const h = z + Math.max(0, Math.hypot(minX + (i + 0.5) * cell - x, minY + (j + 0.5) * cell - y) - tipR) / tanHalf
      if (h < top[j * nx + i]) top[j * nx + i] = h
    }
  }
  for (let k = 1; k < moves.length; k++) {
    if (skip?.has(k) || moves[k].type === 'rapid') continue
    const a = moves[k - 1], b = moves[k]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / (cell / 4)))
    for (let s = 1; s <= n; s++) stamp(a.x + (b.x - a.x) * s / n, a.y + (b.y - a.y) * s / n, a.z + (b.z - a.z) * s / n)
  }
  return top
}

/** The rides: a fed move at one height that is followed, at its end, by a plunge (the lift to
 *  it, if any, included). With the rides left out the plunges alone must leave the same carve. */
function rides(moves: readonly ToolpathMove[]): Set<number> {
  const out = new Set<number>()
  moves.forEach((m, i) => {
    const next = moves[i + 1], prev = moves[i - 1]
    if (m.role !== 'stepover' || next?.role !== 'plunge' || next.x !== m.x || next.y !== m.y || !prev || prev.z !== m.z) return
    out.add(i)
    const before = moves[i - 2]
    if (prev.role === 'stepover' && before && prev.x === before.x && prev.y === before.y && prev.z > before.z) out.add(i - 1)
  })
  return out
}

describe('2D-B sweep: V-carve rides short links instead of hopping', () => {
  beforeAll(async () => {
    await ensureVCarveClipperReady()
    await ensureClipperReady()
  })

  const vbit = { id: 'v60', name: '60 deg V-bit', type: 'v_bit', diameter: 6, fluteLength: 10, shankDiameter: 6, overallLength: 50,
    angleFromAxisDeg: 30, tipDiameter: 0, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1200, plungeRate: 150 } } } as unknown as Tool
  const text = (t: string, h: number): LoopData[] =>
    outlineTextToContours(t, h).map((c, i) => ({ id: `t${i}`, closed: true, type: 'closed', points: c.points }))

  // Measured at main 426f7ac36: one pass 44 lifts, 16 of them hops under 3 mm; two passes 109
  // and 53. What is left hops because the line crosses metal standing at Material Start (the
  // ride's proof rises to it), which the shared linker's 1 mm hop is right for.
  for (const [stepdown, maxLifts, maxShort] of [[0, 28, 2], [0.5, 47, 4]] as const) {
    it(`letters with counters${stepdown ? ', two depth passes' : ''}: at most ${maxShort} lifts hop under 3 mm, the same carve`, () => {
      const payload = {
        opId: 'op', setupId: 'setup', tool: vbit, loops: text('BOX8eag', 14), wcsOrigin: { x: 0, y: 0, z: 0 },
        params: { geometryId: 'g', loopIds: [], role: 'carve', flatDepthMm: 1, startDepthMm: 0, allowanceMm: 0,
          flatClearing: { mode: 'vbit', stepoverMm: 0.3 }, tolerance: 0.01 },
        heights: { clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 2,
          topHeight: 0, topHeightMode: 'absolute', bottomHeight: -1, bottomHeightMode: 'absolute' },
        passes: { stepdown, stepover: 1, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
        linking: { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
      } as unknown as VCarveWorkerPayload
      const moves = buildVCarveToolpath(payload)
      const lifted = hops(moves)
      expect(lifted.length).toBeLessThanOrEqual(maxLifts)
      expect(lifted.filter(d => d < 3).length).toBeLessThanOrEqual(maxShort)
      const ridden = rides(moves)
      expect(ridden.size).toBeGreaterThan(0)
      const xs = moves.map(m => m.x), ys = moves.map(m => m.y), cell = 0.1
      const minX = Math.min(...xs) - 2, minY = Math.min(...ys) - 2
      const grid = { minX, minY, nx: Math.ceil((Math.max(...xs) + 2 - minX) / cell), ny: Math.ceil((Math.max(...ys) + 2 - minY) / cell), cell, topZ: 0 }
      const all = carve(moves, vbit, grid), without = carve(moves, vbit, grid, ridden)
      let worst = 0
      for (let k = 0; k < all.length; k++) worst = Math.max(worst, without[k] - all[k], all[k] - without[k])
      expect(worst).toBeLessThan(1e-9)
    }, 120_000)
  }

  it('05 Name sign, through the app\'s own compute: at most 4 of its lifts hop under 3 mm (was 36 of 67)', async () => {
    const chain = alpha3Chains().find(c => c.id === 'ex05-name-sign-declared')!
    const step = chain.steps.find(s => s.type === 'vcarve')!
    const done = (await planChain({ ...chain, steps: [step] })).steps[0]
    expect(done.status, done.operatorText).toBe('ready')
    const short = hops(done.moves).filter(d => d < 3)
    expect(short.length).toBeLessThanOrEqual(4)
  }, 120_000)
})
