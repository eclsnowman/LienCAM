// 2D-B spec sweep (2026-11-17, PR #1261 report row 6): 40 % of the Tool storage bar Bore 2's fed
// length cut nothing. Two of the causes are the Bore's own motion:
//  - a through bore cut a whole level (inner circle, step out, rings) under the bottom of the bar;
//  - each level went back to the inner orbit by half a turn of the mean radius through the disc
//    it had just cleared (7.1 mm of air a level on the Gear pair).
// O67 stays: a helix at every level, no lift between levels, the same rings and orbits.
import { describe, expect, it } from 'vitest'
import { buildBoreToolpath } from '../../lib/cam/bore2d'
import type { BoreWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'

const TOP = 21

function circleLoop(dia: number, n = 96): LoopData {
  const points = []
  for (let i = 0; i < n; i++) points.push({ x: (dia / 2) * Math.cos((i / n) * 2 * Math.PI), y: (dia / 2) * Math.sin((i / n) * 2 * Math.PI) })
  return { id: 'b1', closed: true, type: 'contour', points }
}

function boreOf(dia: number, opts: { stockBottomZ?: number; direction?: 'climb' | 'conventional' } = {}): ToolpathMove[] {
  const tool = {
    id: 't1', name: 'D6 flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
    numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: { rpm: 10000, feedRate: 300, plungeRate: 100, rampFeedrate: 180, finishFeedrate: 250, depthOfCut: 2, stepover: 2.1 } },
  } as Tool
  const payload = {
    opId: 'op', setupId: 'su', tool, loops: [circleLoop(dia)], wcsOrigin: { x: 0, y: 0, z: 0 },
    params: { geometryId: 'g1', loopIds: [], direction: opts.direction ?? 'climb', sortStrategy: 'by_x', geometrySource: 'loop', heightReference: 'geometry_face', planeOffset: 0 },
    heights: { clearanceHeight: TOP + 10, clearanceHeightMode: 'absolute', retractHeight: TOP + 5, feedHeight: TOP + 2,
      topHeight: TOP, topHeightMode: 'absolute', bottomHeight: 0, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 0.7, stockToLeave: 0.1, floorStockToLeave: 0, finishPasses: 1, springPasses: 0, overlapMm: 0 },
    linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 },
    ...(opts.stockBottomZ !== undefined ? { stockBlock: { min: { x: -50, y: -50, z: opts.stockBottomZ }, max: { x: 50, y: 50, z: TOP } } } : {}),
  } as unknown as BoreWorkerPayload
  return buildBoreToolpath(payload)
}

const isArc = (m: ToolpathMove) => m.type === 'arc_cw' || m.type === 'arc_ccw'

/** The heights at which the roughing cuts its outer ring. */
function ringLevels(moves: ToolpathMove[], outer: number): number[] {
  return [...new Set(moves.filter(m => isArc(m) && m.role === 'cut' && Math.abs(Math.hypot(m.x, m.y) - outer) < 1e-4).map(m => m.z))].sort((a, b) => b - a)
}

/** Points along a move list (arcs sampled), each with its distance from the hole centre. */
function sampled(from: ToolpathMove, path: ToolpathMove[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  let a = from
  for (const m of path) {
    if (isArc(m)) {
      const r = Math.hypot(a.x - m.cx!, a.y - m.cy!)
      const a0 = Math.atan2(a.y - m.cy!, a.x - m.cx!), a1 = Math.atan2(m.y - m.cy!, m.x - m.cx!)
      const s = m.type === 'arc_ccw' ? 1 : -1
      const sweep = ((s * (a1 - a0)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
      for (let k = 1; k <= 64; k++) out.push({ x: m.cx! + r * Math.cos(a0 + s * sweep * k / 64), y: m.cy! + r * Math.sin(a0 + s * sweep * k / 64) })
    } else out.push({ x: m.x, y: m.y })
    a = m
  }
  return out
}

describe('2D-B sweep: Bore cuts no level under the stock', () => {
  it('a through bore goes on to its bottom from the level that reaches the stock bottom', () => {
    // 30 mm hole: orbits 3.9, 7.8 and 11.9 (WO-3362). Levels 19, 17, ... 3, 1, then the bottom 0.
    const open = boreOf(30)
    expect(ringLevels(open, 11.9)).toEqual([19, 17, 15, 13, 11, 9, 7, 5, 3, 1, 0])
    // The bar ends at Z 1: the level at 0 would cut its whole band (0 to 1) in air.
    const through = boreOf(30, { stockBottomZ: 1 })
    const levels = ringLevels(through, 11.9)
    expect(levels).toEqual([19, 17, 15, 13, 11, 9, 7, 5, 3, 0])
    for (let i = 1; i < levels.length; i++) expect(levels[i - 1], `level ${levels[i]}`).toBeGreaterThan(1)
    expect(Math.min(...through.map(m => m.z))).toBe(0)
    // Still one descent, no lift: the helix goes straight on from 3 to 0.
    let descent = 0
    for (let i = 1; i < through.length; i++) if (through[i].role === 'helix') descent += through[i - 1].z - through[i].z
    expect(descent).toBeCloseTo(TOP + 1, 6)
  })

  it('a stock that ends on a level, or below the bore, changes nothing', () => {
    expect(boreOf(30, { stockBottomZ: 0 })).toEqual(boreOf(30))
    expect(boreOf(30, { stockBottomZ: -5 })).toEqual(boreOf(30))
  })
})

describe('2D-B sweep: Bore goes back to the inner orbit the short way', () => {
  for (const direction of ['climb', 'conventional'] as const) {
    it(`${direction}: each return is tangent, inside the outer ring, and well under half a turn`, () => {
      // 14 mm hole: orbits 1.3 and 3.9; a half turn of the mean radius is 8.17 mm.
      const moves = boreOf(14, { direction })
      const helixAt = moves.map((m, i) => ({ m, i })).filter(({ m, i }) => m.role === 'helix' && moves[i - 1]?.role !== 'helix').map(({ i }) => i)
      expect(helixAt.length).toBe(11)
      for (const h of helixAt.slice(1)) {
        // The return: every move from the end of the outer ring to the helix start.
        let start = h - 1
        while (start > 0 && Math.abs(Math.hypot(moves[start].x, moves[start].y) - 3.9) > 1e-6) start--
        const path = moves.slice(start + 1, h)
        const z = moves[start].z
        for (const m of path) expect(m.z).toBe(z)
        const pts = sampled(moves[start], path)
        let length = 0
        for (let k = 0, a = moves[start] as { x: number; y: number }; k < pts.length; a = pts[k++]) length += Math.hypot(pts[k].x - a.x, pts[k].y - a.y)
        expect(length).toBeLessThan(0.75 * Math.PI * (1.3 + 3.9) / 2)
        for (const p of pts) expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(3.9 + 1e-9)
        expect(Math.hypot(moves[h - 1].x, moves[h - 1].y)).toBeCloseTo(1.3, 9)
        // Tangent all the way: the heading turns by under 6 degrees from one sample to the next.
        const all = sampled(moves[start - 1], [moves[start], ...path, moves[h], moves[h + 1]])
        for (let k = 2; k < all.length; k++) {
          const h0 = Math.atan2(all[k - 1].y - all[k - 2].y, all[k - 1].x - all[k - 2].x)
          const h1 = Math.atan2(all[k].y - all[k - 1].y, all[k].x - all[k - 1].x)
          const turn = Math.abs(((h1 - h0 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)
          if (Math.hypot(all[k].x - all[k - 1].x, all[k].y - all[k - 1].y) > 1e-3 && Math.hypot(all[k - 1].x - all[k - 2].x, all[k - 1].y - all[k - 2].y) > 1e-3)
            expect(turn, `level ${z} sample ${k}`).toBeLessThan(6 * Math.PI / 180)
        }
      }
    })
  }
})
