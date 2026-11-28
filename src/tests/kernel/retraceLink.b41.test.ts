// @vitest-environment node
//
// Board #41 (TOOLPATH-REVIEW-2026-11-19, retrace candidate; Seam 3): where the next start lies on the
// pass just cut, the link rides back along that pass, fed, raised by the finished_surface standoff,
// instead of lifting. Knob Scallop + Waterline (#1410): a level's loop ends at its own start and the
// next level's ramp starts on that loop 15.7 mm away; the planner lifted 5.76 mm to cross.
import { describe, expect, it } from 'vitest'
import { linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'
import { retraceLink, retraceRoute } from '../../kernel/linking/retrace'
import { standoffMm } from '../../kernel/linking/standoffs'
import type { IrMove } from '../../kernel/linking/ir'

const BALL = { kind: 'ball' as const, diameter: 2 }
const MOTION = { rapidRate: 8000, feedRate: 800, plungeRate: 300 }
const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 40, maxY: 40, maxZ: 10 }
const FLOOR = { positions: Float32Array.of(-100, -100, 0, 100, -100, 0, 0, 100, 0), indices: Uint32Array.of(0, 1, 2) }
const C = { x: 20, y: 20 }, R = 8, Z = 2

/** A closed loop of cuts round C at Z (k vertices), entered at angle 0, after a lead-in. */
function loop(k = 36): IrMove[] {
  const out: IrMove[] = [{ x: C.x + R, y: C.y, z: Z, t: 'feed', role: 'lead_in' }]
  for (let j = 1; j <= k; j++) {
    const a = 2 * Math.PI * j / k
    out.push({ x: C.x + R * Math.cos(a), y: C.y + R * Math.sin(a), z: Z, t: 'feed', role: 'cut' })
  }
  return out
}
const at = (deg: number, z = Z) => ({ x: C.x + R * Math.cos(deg * Math.PI / 180), y: C.y + R * Math.sin(deg * Math.PI / 180), z })

/** Stock cleared to Z (the loop's own level) everywhere, optionally with a post `tall` high at a point. */
function stock(post?: { x: number; y: number; tall: number }) {
  const s = createStockState(BOX, 0.1)
  for (let j = 0; j < s.ny; j++) for (let i = 0; i < s.nx; i++) {
    const x = (i + 0.5) * 0.1, y = (j + 0.5) * 0.1
    s.topZ[j * s.nx + i] = post && Math.hypot(x - post.x, y - post.y) < 0.3 ? post.tall : 0
  }
  return linkRuntime().stock({ remaining: s, stockBounds: BOX }, BALL)!
}

describe('board #41: retrace the pass just cut instead of lifting', () => {
  it('routes the short way round a closed pass, and refuses a start off the pass', () => {
    const out = loop()
    // 30 deg before the end (the loop ends at 0 = 360): backwards is the short way.
    const back = retraceRoute(out, at(330))!
    expect(back[0]).toMatchObject({ x: out.at(-1)!.x, y: out.at(-1)!.y })
    expect(back.at(-1)).toMatchObject(at(330))
    expect(back.length).toBe(4) // 360 -> 350, 340, 330 (a vertex: the zero-length leg onto it is dropped)
    // 40 deg after the start: forwards round the closed loop is the short way.
    const fwd = retraceRoute(out, at(45))!
    expect(Math.hypot(fwd[1].x - at(10).x, fwd[1].y - at(10).y)).toBeLessThan(1e-9)
    expect(fwd.length).toBeLessThan(8)
    // Off the pass (1 mm inside it) or at another height: no route.
    expect(retraceRoute(out, { x: C.x + R - 1, y: C.y + 0.5, z: Z })).toBeUndefined()
    expect(retraceRoute(out, at(330, Z - 0.5))).toBeUndefined()
  })

  it('rides back raised by finished_surface, fed, with cutting roles; down onto the start', () => {
    const r = retraceLink({ output: loop(), to: at(300), cutter: BALL, stock: stock(), part: FLOOR, motion: MOTION })!
    const h = standoffMm('finished_surface')
    expect(r.moves.every(m => m.t === 'feed' && m.f === MOTION.feedRate)).toBe(true)
    expect(r.moves.slice(0, -1).every(m => m.role === 'lead_out' && Math.abs(m.z - (Z + h)) < 1e-9)).toBe(true)
    expect(r.moves.at(-1)).toMatchObject({ ...at(300), role: 'lead_in' })
    expect(r.lengthMm).toBeCloseTo(2 * Math.PI * R * 60 / 360, 0)
  })

  it('gives no candidate where standing stock blocks the ride, or without the part', () => {
    expect(retraceLink({ output: loop(), to: at(300), cutter: BALL, stock: stock({ ...at(330), tall: Z + 1 }), part: FLOOR, motion: MOTION })).toBeUndefined()
    expect(retraceLink({ output: loop(), to: at(300), cutter: BALL, stock: stock(), part: undefined, motion: MOTION })).toBeUndefined()
  })
})
