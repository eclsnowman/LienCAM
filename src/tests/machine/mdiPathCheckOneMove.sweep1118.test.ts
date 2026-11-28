// @vitest-environment node

/**
 * SimUC100 main sweep 11-18, O-a: every plain MDI rapid (`G53 G0 ...`,
 * `G0 Z15`) ended with "Path check: CANNOT CONFIRM - ... no status frame named
 * the move being executed, so the order it was flown in is unchecked."
 *
 * Over ONE commanded move there is no order to check: the nearest point on the
 * whole path IS the nearest point on that move, so the frames that did arrive
 * measure it exactly. A clean single move is clean (and a brief MDI run then
 * prints nothing); a real departure on it still goes red; a path of two or more
 * moves without ids keeps the honest CANNOT CONFIRM.
 */

import { describe, expect, it } from 'vitest'
import { analysePathFidelity, createPathFidelityStreamingAnalysis, type PathFidelitySample } from '../../lib/machine/pathFidelity'
import type { QueuedMove } from '../../lib/machine/controller'

const START = { x: 0, y: 0, z: 0 }

/** Frames along a straight flight from START to `end`, with no move id, `offMm` off in Y mid-run. */
function frames(end: { x: number; y: number; z: number }, offMm = 0, from = START): PathFidelitySample[] {
  const out: PathFidelitySample[] = []
  const n = 60
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const off = i > 15 && i < 45 ? offMm : 0
    const p = { x: from.x + t * (end.x - from.x), y: from.y + t * (end.y - from.y) + off, z: from.z + t * (end.z - from.z) }
    out.push({ atMs: 1_000 + i * 33, machinePos: p, workPos: p, executingMoveId: null })
  }
  return out
}

const oneRapid: QueuedMove[] = [{ id: 1, kind: 'line', to: { x: 0, y: 0, z: 15 }, feedMmMin: 8000, rapid: true }]

const input = (moves: QueuedMove[], samples: PathFidelitySample[]) => ({
  moves, startPos: START, samples, reportsExecutingMoveId: true, toleranceMm: 0.03, commandedFrame: 'machine' as const,
})

describe('O-a: one MDI move without move ids', () => {
  it('a clean single rapid is clean, not CANNOT CONFIRM', () => {
    const report = analysePathFidelity(input(oneRapid, frames({ x: 0, y: 0, z: 15 })))
    expect(report.verdict, report.headline).toBe('clean')
    expect(report.headline).not.toContain('CANNOT CONFIRM')
  })

  it('the live (streaming) check says the same', async () => {
    const { samples: _none, ...streaming } = input(oneRapid, [])
    void _none
    const live = createPathFidelityStreamingAnalysis(streaming)
    for (const s of frames({ x: 0, y: 0, z: 15 })) live.addSample(s)
    const report = await live.finish()
    expect(report.verdict, report.headline).toBe('clean')
  })

  it('NEGATIVE CONTROL: the same move flown 2 mm off still goes red', () => {
    const report = analysePathFidelity(input(oneRapid, frames({ x: 0, y: 0, z: 15 }, 2)))
    expect(report.verdict, report.headline).toBe('divergence')
  })

  it('two moves without ids keep CANNOT CONFIRM: their order really is unchecked', () => {
    const two: QueuedMove[] = [
      { id: 1, kind: 'line', to: { x: 0, y: 0, z: 15 }, feedMmMin: 8000, rapid: true },
      { id: 2, kind: 'line', to: { x: 50, y: 0, z: 15 }, feedMmMin: 8000, rapid: true },
    ]
    const samples = [...frames({ x: 0, y: 0, z: 15 }), ...frames({ x: 50, y: 0, z: 15 }, 0, { x: 0, y: 0, z: 15 })
      .map((s) => ({ ...s, atMs: s.atMs + 3_000 }))]
    const report = analysePathFidelity(input(two, samples))
    expect(report.verdict, report.headline).toBe('unknown')
    expect(report.headline).toContain('CANNOT CONFIRM')
  })
})
