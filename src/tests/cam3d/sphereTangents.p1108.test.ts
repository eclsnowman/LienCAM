import { describe, expect, it, vi } from 'vitest'

import { ADAPTIVE_ARC_JOIN_POLICY, TANGENT_CORNER_DEG } from '../../cam3d/rough/smoothPath'
import type { IrMove } from '../../cam3d/ir/types'
import { planChain } from '../benchmark/chainRunner'
import { alpha3Chains } from '../benchmark/alpha3Registry'
import { pathMetrics } from '../benchmark/metrics'
import type { ToolpathMove } from '../../types'

// P1-108 owns this regression; P4-75 retains the shared WO-3040 oracle.
// Record every real fitter call, including the fixed stock-edge chords.
const recorded = vi.hoisted(() => ({ calls: [] as { tolerance: number; input: IrMove[]; output: IrMove[]; fixed: number[]; fixedTolerance?: number; preserveEndHeading?: boolean }[] }))
vi.mock('../../cam3d/rough/smoothPath', async () => {
  const actual = await vi.importActual<typeof import('../../cam3d/rough/smoothPath')>('../../cam3d/rough/smoothPath')
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../cam3d/rough/smoothPath')>({
    ...actual,
    smoothAdaptiveIr: (moves, tolerance, ...rest) => {
      const result = actual.smoothAdaptiveIr(moves, tolerance, ...rest)
      const fixedTolerance = rest.at(2)
      const preserveEndHeading = rest.at(3)
      recorded.calls.push({ tolerance, input: [...moves], output: result.moves, fixed: moves.flatMap((m, k) => rest[1]?.has(m) ? [k] : []), fixedTolerance: typeof fixedTolerance === 'number' ? fixedTolerance : undefined, preserveEndHeading: typeof preserveEndHeading === 'boolean' ? preserveEndHeading : undefined })
      return result
    },
  })
})

/** A join turning by no more than this, degrees, is tangent. */
const JOIN_TANGENT_DEG = 0.01
/** Below this planner turn, degrees, every join is tangent: no arc is too tight there. */
const TIGHT_FROM_DEG = 10
const fitToleranceOf = (tolerance: number) => Math.max(0.002, tolerance * 0.5)

interface Heading { x: number; y: number }
const unit = (x: number, y: number): Heading | null => {
  const l = Math.hypot(x, y)
  return l > 1e-9 ? { x: x / l, y: y / l } : null
}
const turnDeg = (a: Heading, b: Heading) =>
  (Math.abs(Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y)) * 180) / Math.PI

/** Entry and exit heading of an in-plane feed or arc move (null for anything else). */
function headings(from: IrMove, move: IrMove): { entry: Heading; exit: Heading } | null {
  if (Math.abs(move.z - from.z) > 1e-9) return null
  if (move.t === 'arc') {
    const cx = from.x + (move.i ?? 0)
    const cy = from.y + (move.j ?? 0)
    const side = move.cw ? -1 : 1
    const entry = unit(-side * (from.y - cy), side * (from.x - cx))
    const exit = unit(-side * (move.y - cy), side * (move.x - cx))
    return entry && exit ? { entry, exit } : null
  }
  if (move.t !== 'feed') return null
  const d = unit(move.x - from.x, move.y - from.y)
  return d ? { entry: d, exit: d } : null
}

interface Join { at: number; kink: number; lines: boolean }
/** Every join between two consecutive in-plane moves, with the heading change there. */
function joins(moves: readonly IrMove[]): Join[] {
  const out: Join[] = []
  for (let k = 1; k + 1 < moves.length; k++) {
    const a = headings(moves[k - 1], moves[k])
    const b = headings(moves[k], moves[k + 1])
    if (a && b) out.push({ at: k, kink: turnDeg(a.exit, b.entry), lines: moves[k].t === 'feed' && moves[k + 1].t === 'feed' })
  }
  return out
}

/** Sample points along a move list (arcs walked), every `step` mm or closer. */
function samples(moves: readonly IrMove[], step: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  for (let k = 1; k < moves.length; k++) {
    const from = moves[k - 1]
    const move = moves[k]
    if (move.t === 'arc') {
      const cx = from.x + (move.i ?? 0)
      const cy = from.y + (move.j ?? 0)
      const r = Math.hypot(from.x - cx, from.y - cy)
      const a0 = Math.atan2(from.y - cy, from.x - cx)
      let sweep = Math.atan2(move.y - cy, move.x - cx) - a0
      if (move.cw) { while (sweep > 0) sweep -= 2 * Math.PI } else { while (sweep < 0) sweep += 2 * Math.PI }
      const count = Math.max(2, Math.ceil((Math.abs(sweep) * r) / step))
      for (let i = 0; i <= count; i++) out.push({ x: cx + r * Math.cos(a0 + (sweep * i) / count), y: cy + r * Math.sin(a0 + (sweep * i) / count) })
    } else {
      const count = Math.max(1, Math.ceil(Math.hypot(move.x - from.x, move.y - from.y) / step))
      for (let i = 0; i <= count; i++) out.push({ x: from.x + ((move.x - from.x) * i) / count, y: from.y + ((move.y - from.y) * i) / count })
    }
  }
  return out
}

/** Largest XY distance from any of `points` to the nearest of the move lists `paths`. */
function worstDistance(points: readonly { x: number; y: number }[], ...paths: (readonly IrMove[])[]): number {
  // Segments of the paths, arcs walked finely, bucketed on a grid for speed.
  const pts: { x: number; y: number }[] = []
  const joined: boolean[] = []
  for (const path of paths) {
    const walked = samples(path, 0.01)
    walked.forEach((p, k) => { pts.push(p); joined.push(k > 0) })
  }
  const cell = 0.5
  const grid = new Map<string, number[]>()
  for (let k = 0; k + 1 < pts.length; k++) {
    if (!joined[k + 1]) continue
    const x0 = Math.floor(Math.min(pts[k].x, pts[k + 1].x) / cell), x1 = Math.floor(Math.max(pts[k].x, pts[k + 1].x) / cell)
    const y0 = Math.floor(Math.min(pts[k].y, pts[k + 1].y) / cell), y1 = Math.floor(Math.max(pts[k].y, pts[k + 1].y) / cell)
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
      const key = `${gx},${gy}`
      const list = grid.get(key) ?? []
      list.push(k)
      grid.set(key, list)
    }
  }
  let worst = 0
  for (const p of points) {
    let best = Infinity
    const gx = Math.floor(p.x / cell), gy = Math.floor(p.y / cell)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const k of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
        const a = pts[k], b = pts[k + 1]
        const ex = b.x - a.x, ey = b.y - a.y
        const l2 = ex * ex + ey * ey
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2)) : 0
        best = Math.min(best, Math.hypot(p.x - a.x - t * ex, p.y - a.y - t * ey))
      }
    }
    worst = Math.max(worst, best)
  }
  return worst
}

/**
 * Neighbours of a dense point closer than this, mm, are the same place: their
 * heading is float dust, not the planner's. WO-3343: under Clear all stock the
 * planner ends a cut 0.00007 mm short of where its lead-in turns 113 deg away;
 * read from that stub the corner was a 1.9 deg turn the fit "should" have
 * rounded. Far below the fit tolerance (0.025 mm), so no real turn is skipped.
 */
const SAME_PLACE_MM = 1e-3

/** The dense path's own turn at each of its points, degrees (NaN where a neighbour leaves the plane). */
function denseTurns(input: readonly IrMove[]): Map<string, number> {
  const out = new Map<string, number>()
  for (let k = 1; k + 1 < input.length; k++) {
    let p = k - 1
    while (p > 0 && Math.hypot(input[p].x - input[k].x, input[p].y - input[k].y) <= SAME_PLACE_MM) p--
    let q = k + 1
    while (q + 1 < input.length && Math.hypot(input[q].x - input[k].x, input[q].y - input[k].y) <= SAME_PLACE_MM) q++
    const flat = Math.abs(input[p].z - input[k].z) <= 1e-9 && Math.abs(input[q].z - input[k].z) <= 1e-9
    const a = unit(input[k].x - input[p].x, input[k].y - input[p].y)
    const b = unit(input[q].x - input[k].x, input[q].y - input[k].y)
    const key = `${input[k].x},${input[k].y},${input[k].z}`
    const turn = flat && a && b && input[k].t === 'feed' && input[q].t === 'feed' ? turnDeg(a, b) : Number.NaN
    // A point the path passes twice keeps its sharpest turn.
    if (!(out.get(key)! >= turn)) out.set(key, turn)
  }
  return out
}

/**
 * Is a line-to-line kink too tight for a fillet of the fit's smallest radius
 * (0.2 mm) passing within half the fit tolerance of the corner? The fit rounds a
 * corner with tangent length d = min(half of either simplified segment,
 * (fit / 2) / tan(turn / 4)) and radius d / tan(turn / 2); each output line is
 * at most its simplified segment and at least half of it, so half the output
 * line is a lower bound on the half-segment the fit had.
 */
function tooTightToRound(output: readonly IrMove[], join: Join, fit: number): boolean {
  const p = output[join.at]
  const before = Math.hypot(p.x - output[join.at - 1].x, p.y - output[join.at - 1].y)
  const after = Math.hypot(output[join.at + 1].x - p.x, output[join.at + 1].y - p.y)
  const turn = (join.kink * Math.PI) / 180
  const d = Math.min(before / 2, after / 2, fit / 2 / Math.tan(turn / 4))
  return d / Math.tan(turn / 2) < 0.2
}

/** Classify every non-tangent join of a fitted path against the dense path it came from. */
function judge(input: readonly IrMove[], output: readonly IrMove[], tolerance = 0.05) {
  const turns = denseTurns(input)
  const counts = { joins: 0, tangent: 0, corner: 0, offPlane: 0, tight: 0, runChange: 0 }
  const unexplained: string[] = []
  for (const join of joins(output)) {
    counts.joins++
    if (join.kink <= JOIN_TANGENT_DEG) { counts.tangent++; continue }
    const p = output[join.at]
    const turn = turns.get(`${p.x},${p.y},${p.z}`)
    if (turn === undefined) unexplained.push(`a ${join.kink.toFixed(3)} deg kink at (${p.x}, ${p.y}) where the planner drew no vertex`)
    else if (Number.isNaN(turn)) counts.offPlane++
    else if (turn > TANGENT_CORNER_DEG) counts.corner++
    // A feed or role change between two lines stays sharp (no fillet moves it).
    else if (join.lines && (output[join.at].f !== output[join.at + 1].f || output[join.at].role !== output[join.at + 1].role)) counts.runChange++
    else if (turn >= TIGHT_FROM_DEG && join.lines && tooTightToRound(output, join, fitToleranceOf(tolerance))) counts.tight++
    else unexplained.push(`a ${join.kink.toFixed(3)} deg kink at (${p.x}, ${p.y}) where the planner turns ${turn.toFixed(3)} deg`)
  }
  return { counts, unexplained }
}

describe('P1-108 production sphere tangent boundaries', () => {
  it.skipIf(process.env.LIENCAM_SLOW_TESTS !== '1')('keeps the retained tangent and both-way tolerance predicates', async () => {
    expect(ADAPTIVE_ARC_JOIN_POLICY.tangentJoins).toBe(true)
    recorded.calls.length = 0
    const chain = alpha3Chains().find(c => c.id === 'form-sphere-default')!
    const planned = await planChain({ ...chain, steps: chain.steps.filter(step => step.type === 'adaptive_3d').slice(0, 1) })
    const step = planned.steps[0]
    expect(step.status).toBe('ready')
    expect(recorded.calls.some(call => call.fixed.length > 0)).toBe(true)
    const totals = { joins: 0, tangent: 0, corner: 0, offPlane: 0, tight: 0 }
    for (const call of recorded.calls) {
      const verdict = judge(call.input, call.output, call.tolerance)
      expect(verdict.unexplained).toEqual([])
      for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += verdict.counts[key]
      // Within the fit tolerance of the dense path, both ways, plane by plane.
      const fit = fitToleranceOf(call.tolerance)
      const byZ = (moves: readonly IrMove[]) => {
        const groups = new Map<number, IrMove[][]>()
        let run: IrMove[] = []
        const flush = () => { if (run.length > 1) groups.set(run[0].z, [...(groups.get(run[0].z) ?? []), run]); run = [] }
        for (const move of moves) {
          if ((move.t === 'feed' || move.t === 'arc') && run.length && Math.abs(move.z - run[0].z) <= 1e-9) run.push(move)
          else { flush(); run = [move] }
        }
        flush()
        return groups
      }
      const inputByZ = byZ(call.input)
      const outputByZ = byZ(call.output)
      for (const [z, runs] of outputByZ) {
        const reference = inputByZ.get(z)
        expect(reference, `fitted moves at z ${z} the planner never drew`).toBeDefined()
        for (const run of runs) expect(worstDistance(samples(run, 0.02), ...reference!)).toBeLessThanOrEqual(fit + 1e-6)
      }
      for (const [z, runs] of inputByZ) {
        const fitted = outputByZ.get(z)
        expect(fitted, `planner moves at z ${z} the fit dropped`).toBeDefined()
        for (const run of runs) expect(worstDistance(run, ...fitted!)).toBeLessThanOrEqual(fit + 1e-6)
      }
    }
    // Every join where the planner turns under 10 deg is tangent; the corners
    // over 30 deg and the off-plane joins keep the planner's corner; the tight
    // 10-30 deg turns are a small share (87 of 2,796 joins, 3.1 %, when written).
    expect(totals.tangent).toBeGreaterThan(0.75 * totals.joins)
    expect(totals.tight).toBeLessThan(0.04 * totals.joins)

    // The published path (world coordinates) reads the same: no join between two
    // in-plane moves jogs by more than 0.01 deg and less than 10 deg, except
    // where the feed or role changes (kept sharp, counted above).
    const published = step.moves.map((move: ToolpathMove, index: number, all: ToolpathMove[]): IrMove => move.type === 'arc_cw' || move.type === 'arc_ccw'
      ? { t: 'arc', x: move.x, y: move.y, z: move.z, i: move.cx! - all[index - 1].x, j: move.cy! - all[index - 1].y, cw: move.type === 'arc_cw' }
      : { t: move.type, x: move.x, y: move.y, z: move.z })
    const runChange = (k: number) => step.moves[k].feed !== step.moves[k + 1].feed || step.moves[k].role !== step.moves[k + 1].role
    const jogs = joins(published).filter(join => join.kink > JOIN_TANGENT_DEG && join.kink < TIGHT_FROM_DEG && !runChange(join.at))
    expect(jogs.map(join => `${join.kink.toFixed(3)} deg at move ${join.at}`)).toEqual([])
    expect(pathMetrics(step.moves).turns).toBeGreaterThan(0)
  }, 1_800_000)
})
