// P4-41: when the lift-landing gate's clear-air rung picks the tool's own position as the
// landing, processFeature drops the zero-travel 2 mm lift and keeps only its lead. That lead is
// the same bounded engage the lead after a clear-air link is, so it must still run at the
// operator's lead-in feed, not the cutting feed (Fable review on #1782).
import { describe, it, expect } from 'vitest'
import { emitFeature, type EmitContext } from '../../../lib/cam/adaptiveClearing2d/engine/emit'
import type { FeatureResult, AdaptivePass } from '../../../lib/cam/adaptiveClearing2d/engine/processFeature'
import { CLEAR_AIR_STAYED_LEADS } from '../../../lib/cam/adaptiveClearing2d/engine/departureLoad'

const ctx: EmitContext = {
  heights: { clearanceZ: 15, retractZ: 5, feedZ: 1, topZ: 0, bottomZ: -2 },
  feeds: { feedRate: 1000, plungeRate: 300, rampRate: 450, leadInRate: 321, leadOutRate: 1000, fastTraverseRate: 5000, finishRate: 1000 },
  stepdown: 2,
  helixAngleDeg: 3,
}

function result(passes: AdaptivePass[]): FeatureResult {
  return {
    startPoint: { x: 0, y: 0 }, entries: [], passes, cleared: [], cutRegion: [], residual: [],
    stats: { passes: 0, points: 0, cacheHits: 0, cacheMisses: 0, residualArea: 0, residualMaxInscribedR: 0 },
  }
}

const entry: AdaptivePass = { type: 'entry', point: { x: 0, y: 0 }, radius: 0, mode: 'plunge' }
const cut: AdaptivePass = { type: 'cut', points: [{ x: 0, y: 0 }, { x: 3, y: 0 }] }
const leadPoints = [{ x: 3, y: 0 }, { x: 4, y: 1 }, { x: 5, y: 3 }]

function leadMoves(lead: AdaptivePass) {
  const moves = emitFeature(result([entry, cut, lead, { type: 'cut', points: [{ x: 5, y: 3 }, { x: 8, y: 3 }] }]), ctx)
  return moves.filter(m => m.role === 'lead_in')
}

describe('P4-41 stayed-down clear-air lead', () => {
  it('runs at the lead-in feed, as the lead after a clear-air landing link does', () => {
    const lead: AdaptivePass = { type: 'lead', points: leadPoints }
    CLEAR_AIR_STAYED_LEADS.add(lead)
    const moves = leadMoves(lead)
    expect(moves.length).toBeGreaterThan(0)
    expect(moves.every(m => m.feed === 321), JSON.stringify(moves)).toBe(true)
  })

  it('an ordinary lead after a cut keeps the cutting feed', () => {
    const moves = leadMoves({ type: 'lead', points: leadPoints })
    expect(moves.length).toBeGreaterThan(0)
    expect(moves.every(m => m.feed === 1000), JSON.stringify(moves)).toBe(true)
  })
})
