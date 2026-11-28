// @vitest-environment node
//
// #1410 (Architect 11-19, census classes A/D and B; Seam 3): two shared-linker rules.
// - A Waterline piece whose start is under standing stock is entered at the lowest height proved
//   clear of the stock along the travel line (one link hop over it), never at the safe plane.
// - A same-Z level step no longer than 0.05 mm feeds straight on as a cut (the knob hopped 5.85 mm
//   for a 0.013 mm step).
import { describe, expect, it } from 'vitest'
import { linkWaterlinePasses } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import { standoffMm } from '../../kernel/linking/standoffs'
import type { WaterlinePass } from '../../kernel/linking/waterlineLinker'

type Move = { x: number; y: number; z: number; t: string; role?: string }
const C = { x: 40, y: 40 }, BALL = { kind: 'ball' as const, diameter: 6 }
const R0 = 10, LEVEL = 10, TERRACE = 12, SKIN = 6
const MOTION = { rapidRate: 8000, feedRate: 800, plungeRate: 300 }
const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 80, maxY: 80, maxZ: 22 }
const HEIGHTS = { clearanceZ: 30, retractZ: 27, feedZ: 26, materialTopZ: 22 }

/** A shoulder: the rough's terrace still stands to TERRACE over the part's top and its wall (r <= R0+SKIN);
 * outside it the rough cleared to the floor. `open` clears everything (no standing stock). */
function linking(open = false) {
  const remaining = createStockState(BOX, 0.25)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++) {
    const r = Math.hypot(BOX.minX + (i + 0.5) * 0.25 - C.x, BOX.minY + (j + 0.5) * 0.25 - C.y)
    remaining.topZ[j * remaining.nx + i] = !open && r <= R0 + SKIN ? TERRACE : 0
  }
  return { remaining, stockBounds: BOX, motion: MOTION }
}
/** An open arc of the level's offset contour (cutter centre at R0 + ball radius) from a0 to a1 degrees. */
function arc(a0: number, a1: number, z = LEVEL, r = R0 + 3): WaterlinePass {
  const n = 40, xy = new Float64Array(2 * (n + 1))
  for (let k = 0; k <= n; k++) { const a = (a0 + (a1 - a0) * k / n) * Math.PI / 180; xy[2 * k] = C.x + r * Math.cos(a); xy[2 * k + 1] = C.y + r * Math.sin(a) }
  return { xy, z, closed: false, level: 0, materialInside: true, region: 0 }
}
const policy = () => ({ cutter: BALL, linking: linking(), stepdown: 1, cutterRadiusMm: 3, rampAngleDeg: 3 })

describe('#1410 shared Waterline linking: entries hop low, short steps feed on', () => {
  it('enters a piece under the terrace one link hop over the stock under the line, not at the safe plane', () => {
    const moves = linkWaterlinePasses([arc(0, 80), arc(100, 180)], HEIGHTS, policy()) as Move[]
    const firstCutEnd = moves.findIndex((m, k) => k > 0 && m.role === 'cut' && moves[k + 1]?.role !== 'cut')
    const nextCut = moves.findIndex((m, k) => k > firstCutEnd && m.role === 'cut')
    expect(firstCutEnd).toBeGreaterThan(0)
    expect(nextCut).toBeGreaterThan(firstCutEnd)
    const peak = Math.max(...moves.slice(firstCutEnd, nextCut).map(m => m.z))
    // Only the terrace stands under the line: one link hop over it, far under the safe plane.
    expect(peak, JSON.stringify(moves.slice(firstCutEnd, firstCutEnd + 4))).toBeLessThanOrEqual(TERRACE + standoffMm('link_hop') + 0.6)
    expect(peak).toBeLessThan(HEIGHTS.retractZ)
  })

  it('feeds a 0.013 mm same-level step on as a cut', () => {
    const a = arc(0, 60, LEVEL, R0 + 3 + 3), b = arc(60, 120, LEVEL, R0 + 3 + 3 + 0.013)
    const moves = linkWaterlinePasses([a, b], HEIGHTS, { ...policy(), linking: linking(true) }) as Move[]
    const end = moves.findIndex((m, k) => k > 0 && m.role === 'cut' && Math.abs(m.x - a.xy[a.xy.length - 2]) < 1e-9 && Math.abs(m.y - a.xy[a.xy.length - 1]) < 1e-9)
    expect(end).toBeGreaterThan(0)
    const next = moves[end + 1]
    expect(next.role, JSON.stringify(moves.slice(end, end + 4))).toBe('cut')
    expect(Math.hypot(next.x - b.xy[0], next.y - b.xy[1])).toBeLessThan(1e-9)
    expect(next.z).toBe(LEVEL)
  })
})
