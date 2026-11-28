import { describe, expect, it } from 'vitest'
import { buildBoreToolpath } from '../../lib/cam/bore2d'
import type { BoreWorkerPayload } from '../../lib/cam/types'
import type { ToolpathMove } from '../../types'

// The approved pitch is half the cutter diameter, or the authored angle if steeper.
function payload(diameter = 2, hole = 6, rampAngle = 3): BoreWorkerPayload {
  return {
    opId: 'bore', setupId: 'setup',
    params: { geometryId: 'g', loopIds: [], direction: 'climb', sortStrategy: 'by_x',
      geometrySource: 'loop', heightReference: 'geometry_face', planeOffset: 0 },
    heights: { clearanceHeight: 30, clearanceHeightMode: 'absolute', retractHeight: 26,
      feedHeight: 23, topHeight: 21, topHeightMode: 'absolute', bottomHeight: 0, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 0.7, stockToLeave: 0.1, floorStockToLeave: 0,
      finishPasses: 1, springPasses: 0, overlapMm: 0 },
    linking: { entryType: 'ramp_helical', rampAngle, rampLength: 0, leadInRadius: 0,
      leadOutRadius: 0, },
    tool: { id: 't', name: 'Flat', type: 'flat_end_mill', diameter, fluteLength: 30,
      shankDiameter: diameter, overallLength: 60, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
      feedsAndSpeeds: { default: { rpm: 10000, feedRate: 300, plungeRate: 120,
        rampFeedrate: 180, finishFeedrate: 250, depthOfCut: 2, stepover: 1 } } },
    loops: [{ id: 'hole', closed: true, type: 'contour', points: Array.from({ length: 96 }, (_, i) => ({
      x: hole / 2 * Math.cos(i * Math.PI / 48), y: hole / 2 * Math.sin(i * Math.PI / 48),
    })) }], wcsOrigin: { x: 0, y: 0, z: 0 },
  } as BoreWorkerPayload
}

function pitches(moves: ToolpathMove[]): number[] {
  return moves.flatMap((m, i) => {
    if (!i || m.role !== 'helix' || (m.type !== 'arc_cw' && m.type !== 'arc_ccw')) return []
    const a = moves[i - 1]
    let sweep = Math.atan2(m.y - m.cy!, m.x - m.cx!) - Math.atan2(a.y - m.cy!, a.x - m.cx!)
    if (m.type === 'arc_ccw') { while (sweep <= 1e-9) sweep += 2 * Math.PI }
    else { while (sweep >= -1e-9) sweep -= 2 * Math.PI }
    return [Math.abs(m.z - a.z) * 2 * Math.PI / Math.abs(sweep)]
  })
}

function finishSegment(moves: ToolpathMove[]): ToolpathMove[] {
  const firstFinish=moves.findIndex(m=>m.role==='finish')
  const entry=moves.findLastIndex((m,i)=>i<firstFinish&&m.role==='cut')
  return moves.slice(entry+1).filter(m=>m.type!=='rapid')
}

describe('WO-3403 Bore pitch and one finish descent', () => {
  it.each([[2, 3], [2, 6], [2, 10], [3, 8], [6, 14], [6, 30]])(
    'floors every rough helix at half D: tool %s, hole %s', (diameter, hole) => {
      const p = payload(diameter, hole)
      p.passes.finishPasses = 0
      const measured = pitches(buildBoreToolpath(p))
      expect(measured.length).toBeGreaterThan(0)
      for (const pitch of measured) expect(pitch).toBeGreaterThanOrEqual(diameter / 2 - 1e-6)
    },
  )

  it.each(['climb', 'conventional'] as const)('keeps a steeper authored angle and %s sense', direction => {
    const p = payload(2, 3, 30)
    p.params.direction = direction
    p.passes.finishPasses = 0
    const moves = buildBoreToolpath(p)
    const r = (3 - 2) / 2 - 0.1
    const expected = 2 * Math.PI * r * Math.tan(Math.PI / 6)
    for (const pitch of pitches(moves)) expect(pitch).toBeCloseTo(expected, 6)
    expect(moves.filter(m => m.role === 'helix' && m.type !== 'feed').every(m =>
      m.type === (direction === 'climb' ? 'arc_ccw' : 'arc_cw'))).toBe(true)
  })

  // Owner 2026-11-10: the finish follows the initial descent without another lift/plunge.
  it.each(['ramp_helical', 'plunge'] as const)('finishes the whole wall after one continuous descent: %s', entryType => {
    const p = payload()
    p.linking.entryType = entryType
    p.passes.finishPasses = 2
    p.passes.springPasses = 2
    const moves = buildBoreToolpath(p)
    const finish = finishSegment(moves)
    expect(finish.filter(m => m.role === 'helix')).toHaveLength(0)
    const down = finish.filter(m => m.role === 'plunge')
    expect(down).toHaveLength(0)
    const descent = moves.slice(1).reduce((sum, m, i) => sum + (m.type === 'rapid' ? 0 : Math.max(0, moves[i].z - m.z)), 0)
    expect(descent).toBeCloseTo(22, 6)
    const first = moves.findIndex(m => m.type !== 'rapid')
    const last = moves.findLastIndex(m => m.role === 'finish')
    expect(moves.slice(first, last + 1).some(m => m.type === 'rapid')).toBe(false)
    const circles = finish.filter(m => m.role === 'finish')
    expect(circles).toHaveLength(8)
    for (const m of circles) {
      expect(m.z).toBe(0)
      expect(m.feed).toBe(250)
      expect(Math.hypot(m.x, m.y)).toBeCloseTo(2, 6)
      expect(m.z + p.tool.fluteLength).toBeGreaterThanOrEqual(21)
    }
  })

  it('does not plunge through uncleared stock when the finish is the only cutting pass', () => {
    const p = payload()
    p.passes.stockToLeave = 2
    const moves = buildBoreToolpath(p)
    expect(moves.some(m => m.role === 'plunge')).toBe(false)
    for (const pitch of pitches(moves)) expect(pitch).toBeGreaterThanOrEqual(1 - 1e-6)
    expect(moves.some(m => m.role === 'finish' && m.z === 0)).toBe(true)
  })

  it('retains depth coverage when the flutes cannot span the whole wall in one bottom circle', () => {
    const p = payload()
    p.tool.fluteLength = 5
    const finish = finishSegment(buildBoreToolpath(p))
    expect(finish.some(m => m.role === 'helix' && m.z > 5)).toBe(true)
    for (const pitch of pitches(finish)) expect(pitch).toBeGreaterThanOrEqual(1 - 1e-6)
  })

  // Owner 11-13 (no auto-plunge, binding): a tiny orbit gets no manufactured helix and no plunge
  // unless the operator chose Plunge; otherwise the hole is skipped with one line.
  it('keeps tiny-orbit entry as a plunge only when Plunge is chosen, without manufacturing a helix', () => {
    const p = payload(6, 6.08)
    p.passes.stockToLeave = 0
    p.passes.finishPasses = 0
    const notes: string[] = []
    const auto = buildBoreToolpath(p, undefined, m => notes.push(m))
    expect(auto.some(m => m.role === 'helix' || m.role === 'plunge')).toBe(false)
    expect(notes.filter(m => /choose Plunge entry/.test(m))).toHaveLength(1)
    p.linking.entryType = 'plunge'
    const moves = buildBoreToolpath(p)
    expect(moves.some(m => m.role === 'helix')).toBe(false)
    expect(moves.some(m => m.role === 'plunge')).toBe(true)
  })
})
