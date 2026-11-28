// The owner 2026-11-18 17:35Z (wo3104 card): "there is no problem with ramping around a curve ... The
// big thing is ensuring you overlap your ramps so they do not always stack directly on top of
// each other. It needs to travel past the end of the old ramp to ensure depth has cleared from
// the previous ramp before ramping again. Which inherently causes it to progress around the
// perimeter/contour/path in the direction of the cutting."
//
// RAMP STAGGER: each level's ramp starts past the end of the previous level's ramp, moving along
// the path in the cutting direction, by at least one tool diameter, so the new ramp's cutter
// never sits where the old ramp's cutter landed. The ramp may run along a curve or round a corner.
// And the first ramp starts where the tool comes down: no air ride below Retract (wo3104).
import { describe, it, expect } from 'vitest'
import { buildContourToolpath } from '../../lib/cam/contour2d'
import { ensureClipperReady } from '../../lib/cam/face2d/clipperOffset'
import type { ContourWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'

await ensureClipperReady()

const RAMP_DEG = 3
const DIAMETER = 6
const tool = {
  id: 't1', name: 'O6 flat', type: 'flat_end_mill',
  diameter: DIAMETER, fluteLength: 30, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 800, plungeRate: 150, depthOfCut: 2, stepover: 1.5 } },
} as Tool

const plate: LoopData = {
  id: 'plate', closed: true, type: 'contour',
  points: [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 80 }, { x: 0, y: 80 }],
}
const ell: LoopData = {
  id: 'ell', closed: true, type: 'contour',
  points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 40 }, { x: 0, y: 40 }],
}
// No straight edge at all: a 40 mm disc.
const disc: LoopData = {
  id: 'disc', closed: true, type: 'contour',
  points: Array.from({ length: 72 }, (_, i) => ({
    x: 20 * Math.cos(i * Math.PI / 36), y: 20 * Math.sin(i * Math.PI / 36),
  })),
}

function build(loop: LoopData, bottom: number, overlapMm: number): ToolpathMove[] {
  const payload = {
    opId: 'op', setupId: 'su',
    params: { side: 'outer', direction: 'climb', geometryId: 'g', loopIds: [], tabs: false },
    heights: {
      clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: bottom, bottomHeightMode: 'absolute',
    },
    passes: { stepdown: 0.5, stepover: 1.5, stockToLeave: 0, finishPasses: 1, springPasses: 0, overlapMm },
    linking: { entryType: 'ramp_linear', rampAngle: RAMP_DEG, rampLength: 10, leadInRadius: 0, leadOutRadius: 0 },
    tool, loops: [loop], wcsOrigin: { x: 0, y: 0, z: 0 },
  } as unknown as ContourWorkerPayload
  return buildContourToolpath(payload)
}

interface Span { start: number; end: number; firstMove: number }

/** Ramp spans in path position: XY distance fed along the profile since the first ramp began. */
function rampSpans(moves: ToolpathMove[]): { spans: Span[]; lap: number } {
  const first = moves.findIndex(m => m.type === 'feed' && m.role === 'ramp')
  const spans: Span[] = []
  let u = 0, open: Span | null = null
  for (let i = first; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type !== 'feed') { open = null; continue }
    const d = Math.hypot(b.x - a.x, b.y - a.y)
    if (b.role === 'ramp' && a.z - b.z > 1e-9) {
      if (!open) { open = { start: u, end: u, firstMove: i }; spans.push(open) }
      u += d
      open.end = u
    } else { u += d; open = null }
  }
  // One lap: from the last ramp's landing round to the same point again.
  const last = moves.findLastIndex(m => m.type === 'feed' && m.role === 'ramp')
  const landing = moves[last]
  let lap = 0
  for (let i = last + 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    if (b.type !== 'feed') break
    lap += Math.hypot(b.x - a.x, b.y - a.y)
    if (Math.hypot(b.x - landing.x, b.y - landing.y) < 1e-6) break
  }
  return { spans, lap }
}

describe.each([
  ['120 x 80 plate', plate, -3, 0],
  ['120 x 80 plate', plate, -3, 3],
  ['L-shaped part (inside corner)', ell, -20, 0],
  ['40 mm disc (no straight edge)', disc, -3, 0],
] as const)('Contour ramp stagger: %s, bottom %d, overlap %d mm', (_name, loop, bottom, overlapMm) => {
  const moves = build(loop, bottom, overlapMm)
  const { spans, lap } = rampSpans(moves)
  const levels = Math.round(-bottom / 0.5)

  it('ramps once per level', () => {
    expect(spans.length).toBe(levels)
  })

  it('each ramp starts past the end of the previous one, by at least one tool diameter', () => {
    for (let k = 1; k < spans.length; k++) {
      // One full lap lies between them; what is left is how far past the old ramp the new one starts.
      const past = spans[k].start - spans[k - 1].end - lap
      expect(past, `ramp ${k + 1} starts ${past.toFixed(2)} mm past ramp ${k}`).toBeGreaterThan(DIAMETER - 0.05)
      // ... and no further than it has to go (the overlap may already carry it there).
      expect(past).toBeLessThan(Math.max(DIAMETER, overlapMm) + 0.15)
    }
  })

  it('consecutive ramps never overlap in path position', () => {
    for (let k = 1; k < spans.length; k++) {
      const a = spans[k - 1], b = spans[k]
      // b, folded back one lap, lies wholly after a and does not wrap round onto a.
      expect(b.start - lap).toBeGreaterThan(a.end)
      expect(b.end - lap).toBeLessThan(a.start + lap)
    }
  })

  it('the first ramp starts where the tool came down: nothing fed below Retract before it', () => {
    const first = spans[0].firstMove
    const before = moves[first - 1]
    expect(before.type).toBe('rapid')
    for (let i = 0; i < first; i++) expect(moves[i].type, `move ${i}`).toBe('rapid')
  })

  it('still descends at the set angle, round corners and curves included', () => {
    for (let k = 0; k < spans.length; k++) {
      let length = 0, drop = 0
      for (let i = spans[k].firstMove; moves[i]?.type === 'feed' && moves[i].role === 'ramp'; i++) {
        length += Math.hypot(moves[i].x - moves[i - 1].x, moves[i].y - moves[i - 1].y)
        drop += moves[i - 1].z - moves[i].z
      }
      const angle = Math.atan2(drop, length) * 180 / Math.PI
      expect(angle).toBeGreaterThan(RAMP_DEG - 0.05)
      expect(angle).toBeLessThan(RAMP_DEG + 0.05)
    }
  })
})
