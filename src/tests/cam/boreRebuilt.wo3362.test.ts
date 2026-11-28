// WO-3362: Bore rebuilt as a real bore (src/tests/evidence/WO-3319/REPORT.md sections 2-4).
// WO-3398 supersedes the per-orbit descent: enter each level on the inner orbit, then cut
// every needed ring without lifting. One-ring holes keep the continuous descent.
// WO-3403, owner ruling 2026-11-03: "Min 1 mm per turn + single finish descent (Recommended)".
// Finish descends once at the rough radius and steps out to the finished wall at the bottom.
import { describe, it, expect } from 'vitest'
import { buildBoreToolpath } from '../../lib/cam/bore2d'
import type { BoreParams, BoreWorkerPayload, LoopData } from '../../lib/cam/types'
import type { HeightParams, LinkingParams, PassParams, Tool, ToolpathMove } from '../../types'

const ENTRY_CLEARANCE_MM = 1

function makeTool(diameter = 6): Tool {
  return {
    id: 't1', name: `D${diameter} flat`, type: 'flat_end_mill', diameter,
    fluteLength: 25, shankDiameter: diameter, overallLength: 60,
    numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: {
      rpm: 10000, feedRate: 300, plungeRate: 100, rampFeedrate: 180,
      finishFeedrate: 300, depthOfCut: 2, stepover: 2.1,
    } },
  } as Tool
}

function makeHeights(top = 21, bottom = 0): HeightParams {
  return {
    clearanceHeight: top + 10, clearanceHeightMode: 'absolute',
    retractHeight: top + 5, feedHeight: top + 2,
    topHeight: top, topHeightMode: 'absolute',
    bottomHeight: bottom, bottomHeightMode: 'absolute',
  }
}

// The 6-hole STEP plate's operation (WO-3319 section 3a): 2 mm stepdown, 0.7 mm radial step
// carried over from another tool, 0.1 mm wall allowance, one finish pass.
function makePasses(over: Partial<PassParams> = {}): PassParams {
  return {
    stepdown: 2, stepover: 0.7, stockToLeave: 0.1, floorStockToLeave: 0,
    finishPasses: 1, springPasses: 0, overlapMm: 0, ...over,
  }
}

const linking: LinkingParams = {
  entryType: 'ramp_helical', rampAngle: 3, rampLength: 0,
  leadInRadius: 0, leadOutRadius: 0,

}

function circleLoop(id: string, dia: number, cx = 0, cy = 0, n = 96): LoopData {
  const r = dia / 2
  const points = []
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI
    points.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
  }
  return { id, closed: true, type: 'contour', points }
}

function makeParams(over: Partial<BoreParams> = {}): BoreParams {
  return {
    geometryId: 'g1', loopIds: [], direction: 'climb',
    sortStrategy: 'by_x', geometrySource: 'loop',
    heightReference: 'geometry_face', planeOffset: 0, ...over,
  }
}

function boreOf(dia: number, opts: { tool?: number; passes?: Partial<PassParams>; top?: number; bottom?: number } = {}): ToolpathMove[] {
  const payload: BoreWorkerPayload = {
    opId: 'op', setupId: 'su', params: makeParams(),
    heights: makeHeights(opts.top ?? 21, opts.bottom ?? 0), passes: makePasses(opts.passes), linking,
    tool: makeTool(opts.tool ?? 6), loops: [circleLoop('b1', dia)],
    wcsOrigin: { x: 0, y: 0, z: 0 },
  }
  return buildBoreToolpath(payload)
}

const isArc = (m: ToolpathMove) => m.type === 'arc_cw' || m.type === 'arc_ccw'
const radiusOf = (m: ToolpathMove) => Math.hypot(m.x, m.y)

/** Fed Z travel downward (helix + plunge), summed over the whole program. */
function fedDescent(moves: ToolpathMove[]): number {
  let total = 0
  for (let i = 1; i < moves.length; i++) {
    const m = moves[i]
    if (m.type === 'rapid') continue
    total += Math.max(0, moves[i - 1].z - m.z)
  }
  return total
}

/** The distinct orbit radii the program descends on, inner to outer. */
function descentRadii(moves: ToolpathMove[]): number[] {
  const radii: number[] = []
  for (const m of moves) {
    if (m.role !== 'helix' || !isArc(m)) continue
    const r = Math.round(radiusOf(m) * 1e4) / 1e4
    if (!radii.some(x => Math.abs(x - r) < 1e-3)) radii.push(r)
  }
  return radii
}

/** Flat roughing circles, excluding the offset-centre ring transitions. */
function roughRadii(moves: ToolpathMove[]): number[] {
  return [...new Set(moves.filter(m => isArc(m) && m.role === 'cut' && Math.hypot(m.cx!, m.cy!) < 1e-6)
    .map(m => Number(radiusOf(m).toFixed(4))))].sort((a, b) => a - b)
}

describe('WO-3362 Bore geometry with WO-3398 levels and WO-3403 single finish descent', () => {
  // 21 mm plate, 6 mm tool: the descent starts 1 mm above the material top.
  const rise = 21 + ENTRY_CLEARANCE_MM

  // Owner 2026-11-10: one descent includes roughing and finish, with no internal lift.
  it('descends the depth once through the roughing levels straight into finish', () => {
    // 14 mm hole: finished orbit r = 4, rough reach 3.9. Two orbits reach the centre with a 6 mm
    // tool. WO-3398 enters each level helically on the inner orbit.
    const moves = boreOf(14)
    expect(descentRadii(moves)).toEqual([1.3])
    expect(roughRadii(moves)).toEqual([1.3, 3.9])
    expect(fedDescent(moves)).toBeCloseTo(rise, 3)
    // The stale 0.7 mm radial step no longer sets the orbit count (old: 7 orbits, 7 x 22 mm).
    expect(fedDescent(boreOf(14, { passes: { stepover: 2.1 } }))).toBeCloseTo(rise, 3)
  })

  it('a hole at most twice the cutter is one roughing orbit and one finish orbit', () => {
    for (const dia of [7, 10, 12]) {
      const moves = boreOf(dia)
      const finalR = (dia - 6) / 2
      // The first descent ends directly in the bottom step-out/full-flute circle.
      expect(descentRadii(moves), `${dia} mm`).toEqual([Number((finalR - 0.1).toFixed(4))])
      const plunges = moves.filter(m => m.role === 'plunge')
      expect(plunges, `${dia} mm no second finish descent`).toHaveLength(0)
      const finish = moves.filter(m => m.role === 'finish')
      expect(finish.length).toBeGreaterThan(0)
      for (const m of finish) {
        expect(isArc(m)).toBe(true)
        expect(m.z).toBe(0)
        expect(radiusOf(m)).toBeCloseTo(finalR, 6)
      }
      expect(fedDescent(moves), `${dia} mm`).toBeCloseTo(rise, 3)
    }
  })

  it('cuts every needed ring at each roughing level, or only the bottom for a one-ring hole', () => {
    for (const dia of [7, 10, 14, 30]) {
      const moves = boreOf(dia)
      const rings = roughRadii(moves)
      const levels = dia <= 12 ? [0] : [19, 17, 15, 13, 11, 9, 7, 5, 3, 1, 0]
      const flat = moves.filter(m => isArc(m) && m.role === 'cut' && Math.hypot(m.cx!, m.cy!) < 1e-6)
      expect(flat, `${dia} mm two half arcs per ring per level`).toHaveLength(levels.length * rings.length * 2)
      for (const z of levels) {
        const atLevel = flat.filter(m => Math.abs(m.z - z) < 1e-6)
        expect(atLevel).toHaveLength(rings.length * 2)
        expect(roughRadii(atLevel)).toEqual(rings)
      }
      for (const m of moves.filter(m => m.role === 'finish')) expect(m.z).toBeCloseTo(0, 9)
    }
  })

  it('keeps the finished radius and the wall allowance exactly as before', () => {
    for (const dia of [7, 10, 14, 30]) {
      const finalR = (dia - 6) / 2
      const moves = boreOf(dia)
      // WO-3398 puts outer roughing radii in flat circles, not descending helices.
      const radii = roughRadii(moves)
      expect(radii[radii.length - 1], `${dia} mm outer roughing orbit`).toBeCloseTo(finalR - 0.1, 4)
      const plunges = moves.filter(m => m.role === 'plunge')
      expect(plunges).toHaveLength(0)
      const outermost = Math.max(...moves.filter(m => m.type !== 'rapid').map(radiusOf))
      expect(outermost, `${dia} mm`).toBeLessThanOrEqual(finalR + 1e-6)
      const finish = moves.filter(m => m.role === 'finish')
      expect(finish.length).toBeGreaterThan(0)
      for (const m of finish) expect(radiusOf(m)).toBeCloseTo(finalR, 6)
    }
  })

  it('a hole wider than twice the cutter gets just enough orbits to reach the centre, no core left', () => {
    // 30 mm hole, 6 mm tool: rough reach 11.9; each orbit sweeps [r-3, r+3].
    const radii = roughRadii(boreOf(30))
    expect(radii).toHaveLength(Math.ceil(11.9 / 6 + 0.5))
    expect(radii[0]).toBeLessThanOrEqual(3)
    for (let k = 1; k < radii.length; k++) expect(radii[k] - radii[k - 1]).toBeLessThanOrEqual(6 + 1e-6)
    expect(radii[radii.length - 1]).toBeCloseTo(11.9, 4)
  })

  // Owner 2026-11-11 restores helices in place of the level-2+ straight ramps.
  it('helices through ten level transitions and finishes without lifting', () => {
    const moves = boreOf(14)
    let entries = 0
    for (let i = 1; i < moves.length; i++) {
      if (moves[i].role === 'helix' && moves[i - 1].type === 'rapid') entries++
    }
    expect(entries).toBe(1)
    expect(moves.filter(m => m.role === 'ramp')).toHaveLength(0)
    const lastCut = moves.findLastIndex(m => m.type !== 'rapid')
    const rises = moves.slice(1, lastCut).filter((m, i) => m.type === 'rapid' && m.z > moves[i].z + 1e-6)
    expect(rises).toHaveLength(0)
    expect(moves.filter(m => m.role === 'plunge')).toHaveLength(0)
  })
})
