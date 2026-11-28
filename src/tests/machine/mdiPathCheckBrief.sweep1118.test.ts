// @vitest-environment node

/**
 * SimUC100 main sweep 11-18, O-a (Architect addition 1): a short `G53 G0 Z100`
 * typed in MDI printed "Path check: CANNOT ASSESS - too few status frames could
 * be matched to a commanded move". After one ordinary MDI move no
 * failure-sounding line may appear: the console says a departure the frames
 * measured, and nothing else. The full report stays in `pathFidelityReport()`.
 */

import { describe, expect, it } from 'vitest'
import { analysePathFidelity, briefPathFidelityConsoleLine, type PathFidelitySample } from '../../lib/machine/pathFidelity'
import type { QueuedMove } from '../../lib/machine/controller'

const START = { x: 0, y: 0, z: 0 }
const oneRapid: QueuedMove[] = [{ id: 1, kind: 'line', to: { x: 0, y: 0, z: 15 }, feedMmMin: 8000, rapid: true }]

function frames(count: number, offMm = 0, id: number | null = 1): PathFidelitySample[] {
  return Array.from({ length: count }, (_, i) => {
    const t = count === 1 ? 1 : i / (count - 1)
    const off = i > 0 && i < count - 1 ? offMm : 0
    const p = { x: 0, y: off, z: 15 * t }
    return { atMs: 1_000 + i * 33, machinePos: p, workPos: p, executingMoveId: id }
  })
}

const analyse = (samples: PathFidelitySample[]) => analysePathFidelity({
  moves: oneRapid, startPos: START, samples, reportsExecutingMoveId: true, toleranceMm: 0.03, commandedFrame: 'machine',
})

describe('O-a: one MDI move prints a path-check line only for a measured departure', () => {
  it('too few frames (a short move): CANNOT ASSESS stays in the report, the console says nothing', () => {
    const report = analyse(frames(2))
    expect(report.verdict).toBe('unknown')
    expect(report.headline).toContain('CANNOT ASSESS')
    expect(briefPathFidelityConsoleLine(report)).toBeNull()
  })

  it('a clean move says nothing', () => {
    const report = analyse(frames(40))
    expect(report.verdict).toBe('clean')
    expect(briefPathFidelityConsoleLine(report)).toBeNull()
  })

  it('NEGATIVE CONTROL: a move flown 2 mm off still prints its red line', () => {
    const report = analyse(frames(40, 2))
    expect(report.verdict).toBe('divergence')
    const line = briefPathFidelityConsoleLine(report)
    expect(line?.severity).toBe('error')
    expect(line?.text).toContain('LEFT THE COMMANDED PATH')
  })
})
