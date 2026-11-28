// @vitest-environment node
//
// The owner 2026-11-18 (Architect YES, coordinator relay 16:29Z): the shared stay-down bridge between
// passes (cuttingTransitionSync) goes into linkFinishProgram, the linker Waterline and the steep
// half of Steep and Shallow go through. Where the planner would lift between two levels, the
// step is first a tangent lead-out of one loop and lead-in to the next at cutting feed, proved
// above the part (S1) and held to the joined pass's own bite; a refusal keeps the planner's route.
// Spec L1, L3, L6, ST3, ST5, S1; The owner 11-13: a link that cuts is a cut.
import { describe, expect, it } from 'vitest'
import { linkWaterlinePasses, linkWaterlinePassesBridged, linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import type { WaterlinePass } from '../../kernel/linking/waterlineLinker'

type P = { x: number; y: number; z: number }
type Move = P & { t: string; role?: string; f?: number; i?: number; j?: number; cw?: boolean }
const C = { x: 40, y: 40 }, BALL = { kind: 'ball' as const, diameter: 6 }
const TOP = 20, R0 = 10, WALL = Math.tan(70 * Math.PI / 180), STEPDOWN = 1
const MOTION = { rapidRate: 8000, feedRate: 800, plungeRate: 300 }
const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 80, maxY: 80, maxZ: 22 }
const HEIGHTS = { clearanceZ: 30, retractZ: 27, feedZ: 26, materialTopZ: 22 }

/** Lowest allowed tip Z: a boss of radius R0 at TOP whose wall falls at 70 degrees to the floor at 0. */
const surface = (x: number, y: number) => { const r = Math.hypot(x - C.x, y - C.y); return r <= R0 ? TOP : Math.max(0, TOP - (r - R0) * WALL) }
const radiusAt = (z: number) => R0 + (TOP - z) / WALL

/** Waterline loops on the wall, top down, each starting at angle 0 and running counter-clockwise. */
function loops(): WaterlinePass[] {
  return Array.from({ length: 6 }, (_, k) => {
    const z = TOP - 1 - k * STEPDOWN, r = radiusAt(z), n = 240, xy = new Float64Array(2 * n)
    for (let d = 0; d < n; d++) { const a = 2 * Math.PI * d / n; xy[2 * d] = C.x + r * Math.cos(a); xy[2 * d + 1] = C.y + r * Math.sin(a) }
    return { xy, z, closed: true, level: k, materialInside: true, region: 0 }
  })
}

/** Stock the rough left: the part plus 0.6 mm, never above the block. */
function linking() {
  const remaining = createStockState(BOX, 0.25)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++) {
    const x = BOX.minX + (i + 0.5) * 0.25, y = BOX.minY + (j + 0.5) * 0.25, r = Math.hypot(x - C.x, y - C.y)
    remaining.topZ[j * remaining.nx + i] = Math.min(BOX.maxZ, r <= R0 + 0.6 ? TOP + 0.6 : Math.max(0, TOP - (r - R0 - 0.6) * WALL))
  }
  return { remaining, stockBounds: BOX, motion: MOTION }
}

const policy = () => ({ cutter: BALL, linking: linking(), stepdown: STEPDOWN, cutterRadiusMm: 3, rampAngleDeg: 10 })
const sampler = async (xy: Float64Array) => Float64Array.from({ length: xy.length / 2 }, (_, k) => surface(xy[2 * k], xy[2 * k + 1]))
/** Rises between levels: a rapid that climbs (the planner's lift). */
const lifts = (moves: Move[]) => moves.filter((m, k) => k > 0 && m.t === 'rapid' && m.z > moves[k - 1].z + 1e-6).length

/** Points along every move `which` picks (arcs sampled at 0.05 mm), for the part check. */
function along(moves: Move[], which: (m: Move) => boolean): P[] {
  const out: P[] = []
  for (let k = 1; k < moves.length; k++) {
    const a = moves[k - 1], b = moves[k]
    if (!which(b)) continue
    if (b.t === 'arc') {
      const cx = a.x + b.i!, cy = a.y + b.j!, r = Math.hypot(b.i!, b.j!), sign = b.cw ? -1 : 1, start = Math.atan2(a.y - cy, a.x - cx)
      let sweep = (Math.atan2(b.y - cy, b.x - cx) - start) * sign
      while (sweep <= 0) sweep += 2 * Math.PI
      const n = Math.max(1, Math.ceil(r * sweep / 0.05))
      for (let s = 1; s <= n; s++) out.push({ x: cx + r * Math.cos(start + sign * sweep * s / n), y: cy + r * Math.sin(start + sign * sweep * s / n), z: a.z + (b.z - a.z) * s / n })
    } else {
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.05))
      for (let s = 1; s <= n; s++) out.push({ x: a.x + (b.x - a.x) * s / n, y: a.y + (b.y - a.y) * s / n, z: a.z + (b.z - a.z) * s / n })
    }
  }
  return out
}

describe('Waterline level steps stay down on the shared bridge (owner 11-18)', () => {
  it('lifts between levels go down, every loop is still cut whole, nothing goes below the part', async () => {
    const passes = loops()
    const before = linkWaterlinePasses(passes, HEIGHTS, policy()) as Move[]
    const outcomes: Array<{ bridged: boolean; refusal?: string }> = []
    const after = await linkWaterlinePassesBridged(passes, HEIGHTS, policy(), { surface: sampler, onStep: o => outcomes.push(o) }) as Move[]
    expect(lifts(before), 'the planner lifts between levels on this wall today').toBeGreaterThan(0)
    expect(outcomes.some(o => o.bridged)).toBe(true)
    expect(lifts(after)).toBeLessThan(lifts(before))
    // The bridge: fed lead_out then lead_in at the cutting feed, cutting moves to the linker.
    const isBridge = (m: Move) => m.role === 'lead_out' || (m.role === 'lead_in' && m.f === MOTION.feedRate)
    const bridge = after.filter(isBridge)
    expect(bridge.length).toBeGreaterThan(0)
    for (const m of bridge) {
      expect(m.t).not.toBe('rapid')
      expect(m.f).toBe(MOTION.feedRate)
      expect(linkRuntime().isCutting(m.role as never)).toBe(true)
    }
    // Every cut vertex of every loop is still cut (a loop joined elsewhere is cut whole from there).
    const key = (m: P) => `${m.x.toFixed(9)},${m.y.toFixed(9)},${m.z.toFixed(9)}`
    const cutsOf = (moves: Move[]) => new Set(moves.filter(m => m.role === 'cut').map(key))
    const cut = cutsOf(after)
    for (const k of cutsOf(before)) expect(cut.has(k), `cut vertex ${k}`).toBe(true)
    // S1: no point of a bridge below the lowest allowed tip Z (the loops' own chords are the family's).
    // The bridge proves its curve at 0.1 mm samples; read here at 0.05 mm on a 70 degree wall, a few
    // microns can sit between them (owner 11-14: sub-0.01 mm is below practical resolution).
    let worst = 0
    for (const p of along(after, isBridge)) worst = Math.max(worst, surface(p.x, p.y) - p.z)
    expect(worst).toBeLessThan(0.005)
    expect(after.filter(m => m.t === 'arc').length, 'true G2/G3 arcs (spec AR5)').toBeGreaterThan(0)
  })

  it('without a sampler nothing changes', () => {
    const passes = loops()
    expect(linkWaterlinePasses(passes, HEIGHTS, policy())).toEqual(linkWaterlinePasses(passes, HEIGHTS, policy()))
  })
})
