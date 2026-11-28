import type { ToolpathMove, Vec3 } from '../../types'
import { interpretGcodeProgram, type GcodeInterpretOptions } from '../../lib/gcode/interpret'
import { readGcodeProgram } from '../../lib/gcode/reader'
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling'

export type ReadbackEvent = Record<string, unknown>
export interface ReadbackBudget {
  pathMm: number
  roundingMm: number
  feedMmMin: number
  sampleMm: number
}
/** Independent budget: endpoint quantization, arc-fit allowance, and two
 * sampled arc sagittas (chord <= sampleMm, angle <= 1 degree). */
export function readbackBudget(digits: number, feedDigits: number, units: 'mm' | 'inch', arcFitMm: number): ReadbackBudget {
  const scale = units === 'inch' ? 25.4 : 1
  const roundingMm = Math.sqrt(3) * 0.5 * 10 ** -digits * scale
  const sampleMm = 0.05
  return { roundingMm, sampleMm, pathMm: arcFitMm + 4 * roundingMm + 2 * sampleMm * Math.sin(Math.PI / 720),
    feedMmMin: 0.5 * 10 ** -feedDigits * scale + 1e-8 }
}
const dist = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

/** Ordered directed segment walk, with monotone progress. Both directions are
 * required. Segment endpoints alone are insufficient for an arc or a detour. */
function deviation(points: ToolpathMove[], path: ToolpathMove[], tolerance: number, feedTolerance: number): number {
  let segment = 1, progress = 0, worst = 0
  for (let i = 1; i < points.length; i++) {
    const p = points[i]
    let found = false
    for (; segment < path.length; segment++, progress = 0) {
      const a = path[segment - 1], b = path[segment]
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
      const length2 = dx * dx + dy * dy + dz * dz
      const t = length2 === 0 ? progress : Math.max(progress, Math.min(1,
        ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / length2))
      const d = dist(p, { x: a.x + t * dx, y: a.y + t * dy, z: a.z + t * dz })
      if (d <= tolerance && (p.type === 'rapid') === (b.type === 'rapid')
        && (p.type === 'rapid' || Math.abs((p.feed ?? NaN) - (b.feed ?? NaN)) <= feedTolerance)) {
        worst = Math.max(worst, d); progress = t; found = true; break
      }
    }
    if (!found) return Infinity
  }
  return worst
}
function sampled(moves: ToolpathMove[], budget: ReadbackBudget): ToolpathMove[] {
  return sampleArcMovesForLinearConsumers(moves, { maxChordMm: budget.sampleMm, maxAngleDeg: 1, maxSegmentsPerArc: 1_000_000 })
}
function totals(points: ToolpathMove[]) {
  let cutLengthMm = 0, feedMinutes = 0
  for (let i = 1; i < points.length; i++) {
    if (points[i].type === 'rapid') continue
    const length = dist(points[i - 1], points[i])
    cutLengthMm += length
    feedMinutes += length / (points[i].feed ?? NaN)
  }
  return { cutLengthMm, feedMinutes }
}
export function readbackProgram(text: string, options: GcodeInterpretOptions) {
  const interpreted = interpretGcodeProgram(text, options)
  if (!interpreted.ok) throw new Error(`NOT RUN: interpreter line ${interpreted.refusal.line}: ${interpreted.refusal.message}`)
  // The shared reader retains repeated commands that stages coalesce. Use its
  // typed items for the exact event ledger, after the production interpreter.
  const read = readGcodeProgram(text, { ...options, macroMCodes: 'report' })
  if (!read.ok) throw new Error(`NOT RUN: reader line ${read.refusal.line}: ${read.refusal.message}`)
  const events: ReadbackEvent[] = read.program.items.flatMap((item): ReadbackEvent[] => {
    if (item.kind === 'move') {
      const m = read.program.moves[item.moveIndex]
      return m.type === 'rapid' ? [{ kind: 'rapid', wcs: item.wcs, x: m.x, y: m.y, z: m.z }] : []
    }
    if (['accepted-no-op', 'path-control', 'tool-length-offset'].includes(item.kind)) return []
    const { line: _line, ...event } = item
    return [event]
  })
  return { interpreted: interpreted.program, ...read.program, events }
}
export function compareEvents(expected: ReadbackEvent[], actual: ReadbackEvent[], tolerance: number): string[] {
  const issues: string[] = []
  if (expected.length !== actual.length) issues.push(`events count ${actual.length}, expected ${expected.length}`)
  for (let i = 0; i < Math.min(expected.length, actual.length); i++) {
    const a = expected[i], b = actual[i]
    if (JSON.stringify(Object.keys(a).sort()) !== JSON.stringify(Object.keys(b).sort()) || Object.keys(a).some(k =>
      typeof a[k] === 'number' && typeof b[k] === 'number' ? Math.abs(a[k] as number - (b[k] as number)) > tolerance
        : JSON.stringify(a[k]) !== JSON.stringify(b[k]))) issues.push(`events[${i}]: ${JSON.stringify(b)}, expected ${JSON.stringify(a)}`)
  }
  return issues
}
export function compareReadbackMoves(expected: ToolpathMove[], actual: ToolpathMove[], budget: ReadbackBudget) {
  const issues: string[] = []
  if (expected.length < 2 || actual.length < 2) return { issues: ['path empty'], expected: totals([]), actual: totals([]), forwardMm: Infinity, reverseMm: Infinity }
  if (dist(expected[0], actual[0]) > budget.pathMm || dist(expected.at(-1)!, actual.at(-1)!) > budget.pathMm) issues.push('path endpoints')
  // A lift followed by XY positioning can state the same rapid endpoint
  // twice when the hole is already under the spindle. It has zero path length;
  // keep both in the event ledger, but do not advance the geometry walk past
  // the plunge to find a second copy of that stationary point. Feed moves are
  // never deduplicated, so duplicated cuts remain observable.
  const geometric = (moves: ToolpathMove[]) => moves.filter((m, i) => i === 0 || m.type !== 'rapid'
    || moves[i - 1].type !== 'rapid' || dist(m, moves[i - 1]) > 1e-9)
  const source = sampled(geometric(expected), budget), posted = sampled(geometric(actual), budget)
  const forwardMm = deviation(source, posted, budget.pathMm, Infinity)
  const reverseMm = deviation(posted, source, budget.pathMm, Infinity)
  if (!Number.isFinite(forwardMm) || !Number.isFinite(reverseMm)) issues.push('ordered path deviation')
  if (!Number.isFinite(deviation(source, posted, budget.pathMm, budget.feedMmMin))
    || !Number.isFinite(deviation(posted, source, budget.pathMm, budget.feedMmMin))) issues.push('ordered feed')
  const e = totals(source), a = totals(posted)
  // Sum of endpoint quantization plus fitting error bounds length independently
  // of the point correspondence. This is deliberately reported, not a fixed %.
  const lengthBudget = 2 * budget.pathMm * Math.max(expected.length, actual.length)
  if (Math.abs(e.cutLengthMm - a.cutLengthMm) > lengthBudget) issues.push('cut length')
  const nativeSource = expected.filter(m => m.type === 'arc_cw' || m.type === 'arc_ccw')
  const nativeActual = actual.filter(m => m.type === 'arc_cw' || m.type === 'arc_ccw')
  // Native arcs may split, but the directed path still must agree. Arc fitting
  // of source polylines is measured by the ordered geometric comparison above,
  // so only a posted arc on a native arc's circle (same centre) answers to its
  // direction: a G2 the post fitted to source chords is not a reversed G3.
  const sameCircle = (a: ToolpathMove, b: ToolpathMove) => a.cx !== undefined && a.cy !== undefined && b.cx !== undefined && b.cy !== undefined
    && Math.hypot(a.cx - b.cx, a.cy - b.cy) <= 2 * budget.pathMm
  if (nativeActual.some(m => {
    const circle = nativeSource.filter(s => sameCircle(s, m))
    return circle.length > 0 && !circle.some(s => s.type === m.type)
  })) issues.push('arc direction')
  return { issues, expected: e, actual: a, forwardMm, reverseMm, lengthBudget,
    arcDirections: { expected: nativeSource.map(m => m.type), actual: nativeActual.map(m => m.type) } }
}

/** One-operation final-text oracle. The caller supplies the independently
 * authored program event contract (including post-owned framing), so trimming
 * the operation's approach cannot hide a lost or added rapid command. */
export function postReadback(input: {
  publishedMoves: ToolpathMove[]
  finalText: string
  options: GcodeInterpretOptions
  budget: ReadbackBudget
  expectedEvents: ReadbackEvent[]
}) {
  const decoded = readbackProgram(input.finalText, input.options)
  const expected = input.publishedMoves
  let actual = decoded.moves
  while (actual.length && expected.length && actual[0].type === 'rapid'
    && dist(actual[0], expected[0]) > input.budget.pathMm) actual = actual.slice(1)
  while (actual.length && expected.length && actual.at(-1)!.type === 'rapid'
    && dist(actual.at(-1)!, expected.at(-1)!) > input.budget.pathMm) actual = actual.slice(0, -1)
  const geometry = compareReadbackMoves(expected, actual, input.budget)
  const eventIssues = compareEvents(input.expectedEvents, decoded.events, input.budget.roundingMm * 2)
  return { ...geometry, events: decoded.events, expectedEvents: input.expectedEvents, eventIssues,
    issues: [...geometry.issues, ...eventIssues] }
}
