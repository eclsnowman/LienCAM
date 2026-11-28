// TOOLPATH-SPEC E1-E4: every Adaptive helix is one entry, whether reached by
// rapid/fed air approach or a proved stay-down link (L1/L3). A plunge belongs
// to the complete entry; a zero-length stub must not hide its descent.

import { describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { circleLoop, installRealToolpathWorker, rectLoop, runHeightScenario } from '../helpers/heightScenario'
import { entrySpans } from '../../kernel/entry'

installRealToolpathWorker()

const EPS = 1e-6
const zeroLength = (a: ToolpathMove, b: ToolpathMove) =>
  Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) <= EPS && Math.abs(a.z - b.z) <= EPS

describe('WO-3270 Adaptive 2D entry is counted', () => {
  it('counts every helix once after rapid or fed links, with no uncounted plunge or zero-length feed after rapid', async () => {
    const reading = await runHeightScenario({
      part: { kind: 'sketch_2d', loops: [rectLoop('outline', 0, 0, 60, 40), rectLoop('pocket', 15, 10, 35, 30), circleLoop('hole', 48, 20, 4)], z: 50 },
      stock: { kind: 'auto', offsetXY: 5, offsetZTop: 12, offsetZBottom: 0 },
      operation: 'adaptive_clearing_2d', loopIds: ['pocket'],
    })
    expect(reading.status).toBe('ready')
    const moves = reading.moves
    const helixStarts: number[] = []
    const zeroAfterRapid: number[] = []
    for (let i = 1; i < moves.length; i++) {
      if (moves[i].role === 'helix' && moves[i - 1].role !== 'helix') {
        helixStarts.push(i)
      }
      if (moves[i - 1].type !== 'rapid' || moves[i].type === 'rapid') continue
      if (zeroLength(moves[i - 1], moves[i])) zeroAfterRapid.push(i)
    }
    expect(helixStarts.length).toBeGreaterThan(0)
    expect(zeroAfterRapid).toEqual([])
    const spans = entrySpans(moves)
    const helixSpans = spans.filter(s => s.entryClass === 'helix')
    expect(helixSpans).toHaveLength(helixStarts.length)
    for (const start of helixStarts) {
      const counted = helixSpans.filter(s => s.start <= start && start < s.end)
      expect(counted, `helix at ${start}`).toHaveLength(1)
      expect(counted[0].roles).toContain('helix')
    }
    for (const span of helixSpans) {
      expect(helixStarts.filter(i => span.start <= i && i < span.end)).toHaveLength(1)
    }
    for (let i = 1; i < moves.length; i++) {
      if (moves[i].role === 'plunge') {
        expect(spans.filter(s => s.start <= i && i < s.end), `plunge at ${i}`).toHaveLength(1)
      }
    }
    const resumed = helixSpans.filter(s => moves[s.start - 1].type !== 'rapid')
    // C10a: a configured floor hop can end in a real rapid. A removed
    // zero-distance feed must not masquerade as a fed arrival for coverage.
    console.log(`[entry count] ${helixStarts.length} helices, ${helixSpans.length} counted, ${resumed.length} after fed links`)
  })
})
