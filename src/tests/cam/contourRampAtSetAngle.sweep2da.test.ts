// Spec sweep 2D-A, item 1 (H3, EN2, P5): a ramp-linear Contour descends at the operator's ramp
// angle and then cuts at the cutting feed. Before the fix the ramp was stretched to the next
// path vertex, so on a long straight edge the whole edge ran at the ramp feed (the fixture
// plate: 86 to 121 mm of ramp per 0.5 mm level where 9.5 mm is 3 degrees).
import { describe, it, expect } from 'vitest'
import { buildContourToolpath } from '../../lib/cam/contour2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import type { ContourWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'

await ensureClipperReady()

const RAMP_DEG = 3
const tool = {
  id: 't1', name: 'O6 flat', type: 'flat_end_mill',
  diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 800, plungeRate: 150, depthOfCut: 2, stepover: 1.5 } },
} as Tool

// A 120 x 80 plate: every edge is far longer than one level's ramp.
const plate: LoopData = {
  id: 'plate', closed: true, type: 'contour',
  points: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 80 }, { x: 0, y: 80 }],
}

function build(overlapMm: number): ToolpathMove[] {
  const payload = {
    opId: 'op', setupId: 'su',
    params: { side: 'outer', direction: 'climb', geometryId: 'g', loopIds: [], tabs: false },
    heights: {
      clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -3, bottomHeightMode: 'absolute',
    },
    passes: { stepdown: 0.5, stepover: 1.5, stockToLeave: 0, finishPasses: 1, springPasses: 0, overlapMm },
    linking: { entryType: 'ramp_linear', rampAngle: RAMP_DEG, rampLength: 10, leadInRadius: 0, leadOutRadius: 0 },
    tool, loops: [plate], wcsOrigin: { x: 0, y: 0, z: 0 },
  } as unknown as ContourWorkerPayload
  return buildContourToolpath(payload)
}

/** Each run of consecutive 'ramp' moves: its XY length and its drop. */
function rampRuns(moves: ToolpathMove[]): { length: number; drop: number }[] {
  const runs: { length: number; drop: number }[] = []
  let open: { length: number; drop: number } | null = null
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type === 'feed' && b.role === 'ramp') {
      if (!open) { open = { length: 0, drop: 0 }; runs.push(open) }
      open.length += Math.hypot(b.x - a.x, b.y - a.y)
      open.drop += a.z - b.z
    } else open = null
  }
  return runs
}

describe.each([0, 3])('Contour ramp at the set angle (overlap %d mm)', overlapMm => {
  const moves = build(overlapMm)
  const runs = rampRuns(moves).filter(r => r.drop > 1e-6)

  it('descends at the ramp angle the operator set, not a shallower one', () => {
    expect(runs.length).toBe(6)
    for (const run of runs) {
      const angle = Math.atan2(run.drop, run.length) * 180 / Math.PI
      expect(angle).toBeGreaterThan(RAMP_DEG - 0.05)
      expect(angle).toBeLessThan(RAMP_DEG + 0.05)
    }
  })

  it('spends only the ramp itself at the ramp feed', () => {
    const rampLength = runs.reduce((sum, r) => sum + r.length, 0)
    // Six levels: the first starts 1 mm above the top (EN1), so 3.5 + 0.5 x 5... in all
    // (start height - bottom) / tan(3 deg).
    const startZ = moves.find(m => m.role === 'ramp') ? moves[moves.findIndex(m => m.role === 'ramp') - 1].z : 0
    expect(rampLength).toBeCloseTo((startZ + 3) / Math.tan(RAMP_DEG * Math.PI / 180), 0)
  })

  it('cuts one full lap of the profile at every level, closed on its own start', () => {
    const perimeter = (() => {
      // The tool-centre profile: the first full lap's own length.
      const levels = new Map<string, number>()
      for (let i = 1; i < moves.length; i++) {
        const a = moves[i - 1], b = moves[i]
        if (b.type !== 'feed' || b.role !== 'cut' || Math.abs(a.z - b.z) > 1e-9) continue
        const key = b.z.toFixed(3)
        levels.set(key, (levels.get(key) ?? 0) + Math.hypot(b.x - a.x, b.y - a.y))
      }
      return levels
    })()
    // Deepest level last: it alone has no next ramp to stagger toward.
    const levels = [...perimeter.entries()].sort((a, b) => Number(b[0]) - Number(a[0])).map(e => e[1])
    expect(levels.length).toBe(6)
    // 120 x 80 offset by the 3 mm radius with rounded corners: 400 + 2 pi 3.
    const lap = 400 + 2 * Math.PI * 3
    levels.forEach((length, k) => {
      // Ramp stagger (owner 11-18): before the next ramp the tool feeds on, on this level's own
      // track, until it is one tool diameter (6 mm) past this level's ramp; the overlap counts.
      const after = k < levels.length - 1 ? Math.max(overlapMm, 6) : overlapMm
      expect(length).toBeGreaterThan(lap + after - 0.5)
      expect(length).toBeLessThan(lap + after + 0.5)
    })
  })

  it('emits no zero-length or sliver feed move', () => {
    for (let i = 1; i < moves.length; i++) {
      const a = moves[i - 1], b = moves[i]
      if (b.type !== 'feed') continue
      expect(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)).toBeGreaterThan(0.002)
    }
  })

  it('never leaves the profile: every cutting move lies on the tool-centre path', () => {
    for (const m of moves) {
      if (m.type !== 'feed') continue
      // Distance from the 120 x 80 rectangle is the tool radius everywhere on the path.
      const dx = Math.max(0 - m.x, 0, m.x - 120), dy = Math.max(0 - m.y, 0, m.y - 80)
      expect(Math.hypot(dx, dy)).toBeGreaterThan(3 - 0.02)
      expect(Math.hypot(dx, dy)).toBeLessThan(3 + 0.02)
    }
  })
})

// The old Architect ruling here (a ramp never crosses a sharp corner) is superseded by the owner
// 2026-11-18: "there is no problem with ramping around a curve ... do not get overly worked up
// about ramping along a curve." Ramps round corners and curves, and their stagger, are proved in
// contourRampStagger.wo3104.test.ts.
