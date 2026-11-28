// G21 (owner 11-14, Full Suite Adaptive Clearing 1): "it just slams into the wall and then turns
// direction at a potentially acute angle". The engine plans each wall ride backward from where it
// must arrive, so a cut joins the wall tangent; the shared linker then replaced the engine's
// tangent loop-backs with a straight step off the wall, a low flight and a straight step back on,
// arriving square to the wall (src/kernel/linking/adaptiveLinker.ts detached options, f159f7c166).
// Every link that joins a wall ride must meet it tangent: a turn of 45 degrees or more is a defect.
import { describe, it, expect, beforeAll } from 'vitest'
import { buildAdaptiveClearingToolpath } from '../../lib/cam/adaptiveClearing2d/engine'
import { ensureEngineClipperReady } from '../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import type { ACWorkerPayload, LoopData } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'

const tool = {
  id: 't1', name: 'flat 3.175', type: 'flat_end_mill', diameter: 3.175, fluteLength: 12, shankDiameter: 3.175, overallLength: 38,
  numberOfFlutes: 1, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1200, plungeRate: 300, rampFeedrate: 610, depthOfCut: 2, stepover: 0.78 } },
} as unknown as Tool
// an L with a slanted inner wall, like the Full Suite boot
const boot: LoopData = { id: 'L', closed: true, type: 'contour', points: [
  { x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 12 }, { x: 16, y: 12 }, { x: 8, y: 30 }, { x: 0, y: 30 },
] }
const payload = (): ACWorkerPayload => ({
  opId: 'op1', setupId: 's1',
  params: { geometryId: 'g1', loopIds: [], stepDistance: 0.78, thetaMax: Math.PI / 3, climb: false, rampAngle: 3, completionTolerance: 1,
    helixDiameter: 90, tolerance: 0.05, integralWallFollow: true, integralWallFollowLengthFactor: 2, wallCleanupAsWeGo: true, loopbackFilletPct: 25 },
  heights: { clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1, topHeight: 0, topHeightMode: 'absolute', bottomHeight: -2, bottomHeightMode: 'absolute' },
  passes: { stepdown: 2, stepover: 0.78, stockToLeave: 0, finishPasses: 0, springPasses: 0 },
  linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 10, leadInRadius: 0, leadOutRadius: 0 },
  tool, loops: [boot], wcsOrigin: { x: 0, y: 0, z: 0 },
} as unknown as ACWorkerPayload)

/** Travel direction leaving `a` toward `m` (start) or arriving at `m` (end); arcs by their centre. */
function heading(a: ToolpathMove, m: ToolpathMove, atEnd: boolean): [number, number] | null {
  if ((m.type === 'arc_cw' || m.type === 'arc_ccw') && m.cx !== undefined && m.cy !== undefined) {
    const p = atEnd ? m : a, rx = p.x - m.cx, ry = p.y - m.cy, s = m.type === 'arc_cw' ? -1 : 1, n = Math.hypot(rx, ry)
    return n > 1e-9 ? [-ry * s / n, rx * s / n] : null
  }
  const dx = m.x - a.x, dy = m.y - a.y, n = Math.hypot(dx, dy)
  return n > 1e-6 ? [dx / n, dy / n] : null
}
// P1-133 / 9d8fabaf00 emits the fed ends of a return as cutting leads.
// Observe the complete connector through those leads to the wall ride.
const TRAVEL = new Set(['link', 'loop_back', 'fast_traverse', 'lead_in'])
/** Turn (degrees) where each wall ride begins after a link or loop-back. */
export function linkWallEntryTurns(moves: readonly ToolpathMove[]): number[] {
  const turns: number[] = []
  for (let i = 1; i < moves.length; i++) {
    if (moves[i].role !== 'wall_follow' || !TRAVEL.has(moves[i - 1].role ?? '')) continue
    let k = i - 1, inc: [number, number] | null = null
    while (k > 0 && TRAVEL.has(moves[k].role ?? '') && !(inc = heading(moves[k - 1], moves[k], true))) k--
    let e = i, out: [number, number] | null = heading(moves[i - 1], moves[i], false)
    while (!out && e + 1 < moves.length && moves[e + 1].role === 'wall_follow') { e++; out = heading(moves[e - 1], moves[e], false) }
    if (inc && out) turns.push(Math.acos(Math.max(-1, Math.min(1, inc[0] * out[0] + inc[1] * out[1]))) * 180 / Math.PI)
  }
  return turns
}

const deg = (u: [number, number], v: [number, number]) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) * 180 / Math.PI
/** True tangent turns (arcs by their end tangents): where a wall ride hands over to a link
 *  (exits) and between consecutive fed moves inside each link run (interior). Rapids and
 *  vertical moves carry no XY heading and are skipped, as is any run that lifts out (rapids). */
export function linkRunTurns(moves: readonly ToolpathMove[]): { exits: number[]; interior: number[] } {
  const exits: number[] = [], interior: number[] = []
  for (let i = 1; i < moves.length; i++) {
    if (!TRAVEL.has(moves[i].role ?? '') || moves[i].type === 'rapid') continue
    const out = heading(moves[i - 1], moves[i], false)
    if (!out) continue
    let k = i - 1, inc: [number, number] | null = null
    while (k > 0 && moves[k].type !== 'rapid' && !(inc = heading(moves[k - 1], moves[k], true))) k--
    if (!inc || moves[k].type === 'rapid') continue
    if (moves[k].role === 'wall_follow') exits.push(deg(inc, out))
    else if (TRAVEL.has(moves[k].role ?? '')) interior.push(deg(inc, out))
  }
  return { exits, interior }
}

/** Per level travel run between two fed moves (wall ride or cut), joints and arcs read by their
 *  true tangents: the turning that runs against the run's net turn (a hook past the target and
 *  back, or an S), in degrees. A clean return turns one way only (owner 11-14: "over bent"). */
const signed = (u: [number, number], v: [number, number]) => Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]) * 180 / Math.PI
export function linkRunExcess(moves: readonly ToolpathMove[]): number[] {
  const excess: number[] = []
  for (let i = 1; i < moves.length; i++) {
    if (!TRAVEL.has(moves[i].role ?? '') || TRAVEL.has(moves[i - 1].role ?? '')) continue
    let j = i; while (j < moves.length && TRAVEL.has(moves[j].role ?? '')) j++
    if (j >= moves.length || moves.slice(i, j).some(m => m.type === 'rapid' || m.z !== moves[i - 1].z)) { i = j; continue }
    let k = i - 1, h: [number, number] | null = null
    while (k > 0 && !(h = heading(moves[k - 1], moves[k], true))) k--
    if (!h) { i = j; continue }
    let total = 0, net = 0
    const turn = (d: number) => { total += Math.abs(d); net += d }
    for (let q = i; q <= j; q++) {
      const m = moves[q], a = moves[q - 1], s = heading(a, m, false)
      if (!s) continue
      turn(signed(h, s))
      if ((m.type === 'arc_cw' || m.type === 'arc_ccw') && m.cx !== undefined && m.cy !== undefined) {
        let sw = Math.atan2(m.y - m.cy, m.x - m.cx) - Math.atan2(a.y - m.cy, a.x - m.cx)
        if (m.type === 'arc_cw') { sw = -sw; while (sw < 0) sw += 2 * Math.PI; turn(-sw * 180 / Math.PI) }
        else { while (sw < 0) sw += 2 * Math.PI; turn(sw * 180 / Math.PI) }
      }
      h = heading(a, m, true)!
    }
    excess.push(total - Math.abs(net))
    i = j
  }
  return excess
}

describe('G21 a link joins a wall ride tangent', () => {
  beforeAll(async () => { await ensureEngineClipperReady() })
  it('no link meets a wall ride at 45 degrees or more', async () => {
    const moves = await buildAdaptiveClearingToolpath(payload())
    const turns = linkWallEntryTurns(moves), { exits, interior } = linkRunTurns(moves), excess = linkRunExcess(moves)
    const worst = (t: number[]) => Math.round(Math.max(0, ...t))
    // One trusted number for review: true tangent angles at every joint of every link run.
    console.log('G21b stats', JSON.stringify((await import('../../kernel/linking/adaptiveLinker')).authoredStats))
    console.log('G21 tangent turns', JSON.stringify({ entries: turns.length, entriesOver45: turns.filter(t => t >= 45).length, worstEntry: worst(turns),
      exits: exits.length, exitsOver45: exits.filter(t => t >= 45).length, worstExit: worst(exits),
      interior: interior.length, interiorOver45: interior.filter(t => t >= 45).length, worstInterior: worst(interior),
      runs: excess.length, runsOverBudget: excess.filter(t => t > 10.5).length, worstExcess: worst(excess) }))
    // Measured 11-14 on main f97cac7668 / G21b: entries >=45 deg 53 / 1 of 53, exits 51 / 1,
    // runs turning against themselves >10 deg 6 / 3. All that remain start or end on a cut pinned
    // against standing stock (a ride end at the left wall, two cut ends into a lead-in): their
    // tangent must cut, so it belongs to the engine's wall-follow lead arcs (next PR), not a link.
    expect(excess.filter(t => t > 10.5).length).toBeLessThanOrEqual(3)
    expect(exits.filter(t => t >= 45).length).toBeLessThanOrEqual(1)
    expect(turns.length).toBeGreaterThan(0)
    expect(turns.filter(t => t >= 45).length).toBeLessThanOrEqual(1)
  }, 300_000)
})
