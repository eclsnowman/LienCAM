// WO-3343: the tool-reach trim keeps the arcs it walks.
//
// WO-3342 found the reach seam (WO-1678) handing every arc of a trimmed path back
// as its 0.35 mm chords, so the tangent arc joins the operator asked for (WO-3040,
// 2026-10-21) never reached the machine on the Clear all stock default. The trim
// still JUDGES the path as those chords - what it keeps and where it stops are
// unchanged - but what it emits along an arc is that arc: the original move when
// the whole arc is kept, the same circle cut short where a stop falls inside it,
// and the same circle run backwards where it backs out along it.
//
// THE ORACLE for "what is trimmed is unchanged": the same path with its arcs
// already sampled into the chords the trim walks. That is exactly what the trim
// made of an arc before WO-3343, so the stops, raises and words must be equal and
// the two cut paths must lie within a chord's sag of each other.
//
// FIXTURE: a 6 mm cutter, 20 mm of it out of a holder the trim does not know,
// cuts at Z 5 around two circles: a full circle of radius 3 about (-13, 0), then
// four quarter arcs of radius 10 about the origin, all counter-clockwise. A low
// JAW at +X stops the cut either side of (10, 0). A ROOF over +X at Z 30..32 is
// clear of the tool while it cuts (its top is at Z 25) but not on the way up to
// the trim's link height over it, so the tool backs out along the arc to lift
// clear of the roof, and comes down past the roof and works back along the arc.

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

import type { Tool, ToolpathMove } from '../../types'
import { buildSolidColumns, trimToolpathToAssemblyReach, type ClearanceMesh } from '../../lib/cam/holderClearance'
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling'

/** [minX, minY, minZ, maxX, maxY, maxZ] */
type Box = readonly [number, number, number, number, number, number]

const JAW: Box = [12, -3, 0, 20, 3, 6]
const ROOF: Box = [5, -15, 30, 25, 15, 32]
const CUT_Z = 5
const ALLOWANCE = 0.25

function meshOf(boxes: readonly Box[]): ClearanceMesh {
  const positions: number[] = []
  const indices: number[] = []
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    const base = positions.length / 3
    for (const z of [z0, z1]) for (const y of [y0, y1]) for (const x of [x0, x1]) positions.push(x, y, z)
    const faces = [
      [0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5],
    ]
    for (const [a, b, c, d] of faces) indices.push(base + a, base + b, base + c, base + a, base + c, base + d)
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}

const TOOL = {
  id: 'tool-1', name: '6 mm flat end mill', type: 'flat_end_mill',
  diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60,
  lengthBelowHolder: 20, numberOfFlutes: 2, material: 'carbide', coating: 'none',
  holderId: '', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 1.5 } },
} as unknown as Tool

const cut = (x: number, y: number, cx: number, cy: number): ToolpathMove =>
  ({ type: 'arc_ccw', x, y, z: CUT_Z, cx, cy, feed: 1000, role: 'cut' })

const PATH: ToolpathMove[] = [
  { type: 'rapid', role: 'rapid', x: -10, y: 0, z: 10 },
  { type: 'feed', role: 'plunge', x: -10, y: 0, z: CUT_Z, feed: 300 },
  cut(-10, 0, -13, 0), // full circle, far from everything
  cut(0, -10, 0, 0),
  cut(10, 0, 0, 0), // stopped short of the jaw
  cut(0, 10, 0, 0), // resumed past the jaw
  cut(-10, 0, 0, 0),
  { type: 'rapid', role: 'rapid', x: -10, y: 0, z: 10 },
]

const isArc = (move: ToolpathMove) => move.type === 'arc_cw' || move.type === 'arc_ccw'

/** Largest 3D distance from any point of `a` (walked every 0.02 mm) to the segments of `b`. */
function worstDistance(a: readonly ToolpathMove[], b: readonly ToolpathMove[]): number {
  const walk = (moves: readonly ToolpathMove[]) => sampleArcMovesForLinearConsumers(moves, { maxChordMm: 0.02, maxAngleDeg: 0.5 })
  const pb = walk(b)
  let worst = 0
  for (const q of walk(a)) {
    let best = Infinity
    for (let k = 0; k + 1 < pb.length; k++) {
      const s = pb[k], e = pb[k + 1]
      const dx = e.x - s.x, dy = e.y - s.y, dz = e.z - s.z
      const l2 = dx * dx + dy * dy + dz * dz
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((q.x - s.x) * dx + (q.y - s.y) * dy + (q.z - s.z) * dz) / l2)) : 0
      best = Math.min(best, Math.hypot(q.x - s.x - t * dx, q.y - s.y - t * dy, q.z - s.z - t * dz))
    }
    worst = Math.max(worst, best)
  }
  return worst
}

let info: ReturnType<typeof vi.spyOn>
beforeEach(() => { info = vi.spyOn(console, 'info').mockImplementation(() => {}) })
afterEach(() => { info.mockRestore() })

describe('WO-3343 the tool-reach trim keeps the arcs it walks', () => {
  const workholding = [buildSolidColumns(meshOf([JAW, ROOF]))!]
  const trim = (moves: readonly ToolpathMove[]) =>
    trimToolpathToAssemblyReach({ moves, tool: TOOL, workholding, allowanceMm: ALLOWANCE })
  const arcs = trim(PATH)
  const chords = trim(sampleArcMovesForLinearConsumers(PATH))

  it('trims exactly what it trimmed when the arcs were chords: same stops, raises and words', () => {
    expect(arcs.trimmed).toBe(true)
    expect(arcs.stops.length).toBeGreaterThan(0)
    expect(arcs.stops).toEqual(chords.stops)
    expect(arcs.raised).toEqual(chords.raised)
    expect(arcs.warnings).toEqual(chords.warnings)
    // The chord path is the pre-WO-3343 output class: no arcs at all.
    expect(chords.moves.filter(isArc)).toEqual([])
    // Both cut paths lie within a chord's sag of each other (0.35 mm chords on a
    // 3 mm radius sag 0.005 mm), both ways.
    expect(worstDistance(arcs.moves, chords.moves)).toBeLessThan(0.006)
    expect(worstDistance(chords.moves, arcs.moves)).toBeLessThan(0.006)
  })

  it('an arc the trim leaves whole is the original move, unchanged', () => {
    for (const whole of [PATH[2], PATH[3], PATH[6]]) expect(arcs.moves).toContainEqual(whole)
  })

  it('an arc the trim cuts stays an arc on its own circle, and no chord of it is left', () => {
    const out = arcs.moves
    const onCircle = (p: ToolpathMove) => Math.abs(Math.hypot(p.x, p.y) - 10) < 1e-9
    const same = (a: ToolpathMove, b: ToolpathMove) => a.x === b.x && a.y === b.y && a.z === b.z
    // The original arc this move is, start and end both (the whole arc kept).
    const whole = (from: ToolpathMove, move: ToolpathMove) => PATH.some((original, i) =>
      i > 0 && JSON.stringify(original) === JSON.stringify(move) && same(PATH[i - 1], from))
    let cutShort = 0
    let backwards = 0
    for (let k = 1; k < out.length; k++) {
      const move = out[k]
      const from = out[k - 1]
      if (isArc(move)) {
        // Start and end on one circle about the centre it names: never a malformed arc.
        const r0 = Math.hypot(from.x - move.cx!, from.y - move.cy!)
        const r1 = Math.hypot(move.x - move.cx!, move.y - move.cy!)
        expect(Math.abs(r0 - r1)).toBeLessThan(1e-9)
        if (!whole(from, move)) {
          expect([move.cx, move.cy]).toEqual([0, 0])
          expect(Math.abs(r1 - 10)).toBeLessThan(1e-9)
          if (move.type === 'arc_cw') {
            backwards++
            expect(['lead_in', 'lead_out']).toContain(move.role)
          } else {
            cutShort++
          }
        }
      } else if (move.type === 'feed' && move.z === CUT_Z && from.z === CUT_Z && onCircle(move) && onCircle(from)) {
        // A straight move between two points of the circle is a chord: none survives.
        expect(Math.hypot(move.x - from.x, move.y - from.y), `chord into move ${k}`).toBeLessThan(0.01)
      }
    }
    // Arc 2 cut short before the jaw, arc 3 resumed after it.
    expect(cutShort).toBeGreaterThanOrEqual(2)
    // Under the roof it backs out along arc 2 and works back along arc 3: both reversed.
    expect(backwards).toBeGreaterThanOrEqual(2)
  })

  it('every kept or emitted cut point lies on the path the operation planned', () => {
    for (const move of arcs.moves) {
      if (move.type === 'rapid' || move.z !== CUT_Z) continue
      const onBig = Math.abs(Math.hypot(move.x, move.y) - 10) < 1e-9
      const onSmall = Math.abs(Math.hypot(move.x + 13, move.y) - 3) < 1e-9
      expect(onBig || onSmall, `(${move.x}, ${move.y})`).toBe(true)
    }
  })

  it('a path the trim does not touch is returned as the same array', () => {
    const moves = PATH.slice(0, 4)
    const clear = trimToolpathToAssemblyReach({ moves, tool: TOOL, workholding, allowanceMm: ALLOWANCE })
    expect(clear.trimmed).toBe(false)
    expect(clear.moves).toBe(moves)
  })
})
