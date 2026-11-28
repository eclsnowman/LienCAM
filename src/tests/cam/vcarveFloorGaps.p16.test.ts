// P16 T4 (P1-GOALS 11-18, Architect YES 11-18): V-bit flat clearing leaves no floor uncut.
// The floor is cleared by concentric rings a stepover apart plus a pass down the middle of
// what the rings leave. On the plate the middle pass ran only on the last ring level, so a
// floor strip narrower than two stepovers (an island 0.85 mm from the wall at the floor) or a
// part of the floor whose rings ran out early kept a ridge up to 0.41 mm high. With a sharp
// 90 degree bit the ridge height equals the distance to the nearest floor cut, so every floor
// point must be within half a stepover of a cut.

import { describe, it, expect, beforeAll } from 'vitest'
import { buildVCarveToolpath, cutsStayInside, ensureVCarveClipperReady, buildRegions } from '../../lib/cam/vcarve2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import type { VCarveParams, VCarveWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool, HeightParams, PassParams, LinkingParams, ToolpathMove } from '../../types'

// ── Fixtures ──────────────────────────────────────────────────────────────────

function vbit(over: Partial<Tool> = {}): Tool {
  return {
    id: 'v90', name: '90 deg V-bit', type: 'v_bit',
    diameter: 12, fluteLength: 10, shankDiameter: 6, overallLength: 50,
    angleFromAxisDeg: 45, tipDiameter: 0,
    numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1200, plungeRate: 300 } },
    ...over,
  } as unknown as Tool
}

function heights(top = 0, maxDepth = 6): HeightParams {
  return {
    clearanceHeight: 15, clearanceHeightMode: 'absolute',
    retractHeight: 5, feedHeight: 2,
    topHeight: top, topHeightMode: 'absolute',
    bottomHeight: top - maxDepth, bottomHeightMode: 'absolute',
  }
}

const passes = (stepdown = 0): PassParams => ({
  stepdown, stepover: 1, stockToLeave: 0, finishPasses: 0, springPasses: 0,
})

const linking: LinkingParams = {
  entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0,

}

function params(over: Partial<VCarveParams> = {}): VCarveParams {
  return {
    geometryId: 'g', loopIds: [], role: 'carve',
    flatDepthMm: undefined, startDepthMm: 0, allowanceMm: 0,
    flatClearing: { mode: 'vbit', stepoverMm: 0.5 },
    tolerance: 0.01,
    ...over,
  }
}

const rectLoop = (id: string, w: number, h: number, x0 = 0, y0 = 0): LoopData => ({
  id, closed: true, type: 'closed',
  points: [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }],
})

function payload(over: Partial<VCarveWorkerPayload> = {}): VCarveWorkerPayload {
  return {
    opId: 'op', setupId: 'setup',
    params: params(), heights: heights(), passes: passes(), linking,
    tool: vbit(), loops: [rectLoop('r', 40, 10)], wcsOrigin: { x: 0, y: 0, z: 0 },
    ...over,
  }
}

const minZ = (moves: ToolpathMove[]) => Math.min(...moves.filter(m => m.type === 'feed').map(m => m.z))

/** Segments cut at exactly depth z: consecutive feed moves both at that z. */
function floorSegments(moves: ToolpathMove[], z: number): Array<[ToolpathMove, ToolpathMove]> {
  const segs: Array<[ToolpathMove, ToolpathMove]> = []
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (a.type !== 'feed' || b.type !== 'feed' || b.role !== 'cut') continue
    if (Math.abs(a.z - z) > 1e-9 || Math.abs(b.z - z) > 1e-9) continue
    segs.push([a, b])
  }
  return segs
}
function distToSegments(x: number, y: number, segs: Array<[ToolpathMove, ToolpathMove]>): number {
  let best = Infinity
  for (const [a, b] of segs) {
    const dx = b.x - a.x, dy = b.y - a.y
    const l2 = dx * dx + dy * dy
    let t = l2 > 0 ? ((x - a.x) * dx + (y - a.y) * dy) / l2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    best = Math.min(best, Math.hypot(a.x + t * dx - x, a.y + t * dy - y))
  }
  return best
}

beforeAll(async () => {
  await ensureVCarveClipperReady()
  await ensureClipperReady()
})


// Outer 40 x 20 with a standing island. Flat depth 2 with a sharp 90 degree bit puts the
// floor's walls 2 mm inside every outline, so the island edge at y = 4.85 leaves a floor
// strip 0.85 mm wide (y 2 .. 2.85) between the outer wall and the island's wall.
const outer = rectLoop('outer', 40, 20)
const island = rectLoop('island', 20, 10.15, 10, 4.85)
const floorPayload = (stepoverMm = 0.5) => payload({
  loops: [outer, island],
  params: params({ flatDepthMm: 2, flatClearing: { mode: 'vbit', stepoverMm } }),
  heights: heights(0, 2),
})
const inFloor = (x: number, y: number) =>
  x > 2 && x < 38 && y > 2 && y < 18 && !(x > 8 && x < 32 && y > 2.85 && y < 17)

describe('P16: V-bit flat clearing leaves no floor uncut', () => {
  it('the 0.85 mm strip between the wall and the island is cut down its middle', () => {
    const moves = buildVCarveToolpath(floorPayload())
    const floor = [...floorSegments(moves, -2), ...floorSegments(moves.map(m => m.role === 'stepover' ? { ...m, role: 'cut' as const } : m), -2)]
    let worst = 0, at = ''
    for (let x = 2.05; x < 38; x += 0.1) for (let y = 2.05; y < 18; y += 0.1) {
      if (!inFloor(x, y)) continue
      const d = distToSegments(x, y, floor)
      if (d > worst) { worst = d; at = `${x.toFixed(2)},${y.toFixed(2)}` }
    }
    // Half the 0.5 mm stepover, plus the 0.01 mm arc tolerance the rings are drawn to.
    expect(worst, `floor point ${at} is ${worst.toFixed(3)} mm from any cut`).toBeLessThanOrEqual(0.25 + 0.02)
  })

  it('every floor cut stays inside the drawn region and never below the floor', () => {
    const moves = buildVCarveToolpath(floorPayload())
    const regions = buildRegions([outer.points, island.points])
    expect(cutsStayInside(moves, regions, 1e-3)).toBe(true)
    expect(minZ(moves)).toBeGreaterThanOrEqual(-2 - 1e-9)
  })
})
