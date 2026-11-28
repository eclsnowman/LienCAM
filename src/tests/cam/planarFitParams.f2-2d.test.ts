// F2-2D (Architect 11-19, #1417): the three rules that keep the 2D fit from posting more moves than the post's own fit.
// (1) headingSnap: a fitted stretch may leave or arrive within PLANAR_HEADING_SNAP_RAD of a move the fit does not
//     change (the builders' own joins are not exactly tangent), instead of a biarc or extra pieces to match exactly.
// (2) sharpStraight: where no arc follows the dense path, its straight segments meet at their vertex as drawn, with
//     no fillet arc per vertex.
// (3) drawnArc: in the load-feed pass an arc the strategy drew keeps one feed (its lowest rung), as before F2-2D; only
//     the fit's arcs split where the rung changes. Each move is also read at its end point.
// Each rule is off for Adaptive's fit (fitTangentRuns without the parameter), so that path is unchanged.
import { describe, expect, it } from 'vitest'
import {
  fitPlanarFeedRuns, fitTangentRuns, PLANAR_FIT_DEFAULT_TOLERANCE_MM, PLANAR_FIT_ROLES, PLANAR_FIT_SHARE,
  PLANAR_HEADING_SNAP_RAD, PLANAR_LINE_JOIN_RATIO,
} from '../../cam3d/rough/smoothPath'
import { scaleFeedsToLoad, type LoadProbe } from '../../kernel/estimators/loadFeed'
import type { ToolpathMove } from '../../types'

const isArc = (m: ToolpathMove) => m.type === 'arc_cw' || m.type === 'arc_ccw'
const cuts = (moves: ToolpathMove[]) => moves.filter(m => m.role === 'cut')
/** The planar fit's own parameters with the named rule switched off. */
const planarWithout = (off: 'headingSnap' | 'sharpStraight') => ({
  arcTolerance: PLANAR_FIT_DEFAULT_TOLERANCE_MM * PLANAR_FIT_SHARE, minArcRadius: 0.2, maxArcRadius: 10_000,
  lineJoinRatio: PLANAR_LINE_JOIN_RATIO, wideArcs: true,
  headingSnap: off === 'headingSnap' ? undefined : PLANAR_HEADING_SNAP_RAD,
  sharpStraight: off !== 'sharpStraight',
  fits: (m: ToolpathMove) => PLANAR_FIT_ROLES.has(m.role ?? '') && Object.keys(m).every(k => ['type', 'x', 'y', 'z', 'feed', 'role', 'motionRole'].includes(k)),
})

describe('F2-2D heading snap: a ring piece between two drawn arcs is one arc', () => {
  // An R10 ring sampled every 2 deg from -120 to -60 deg (ccw), entered and left by drawn traverse arcs whose
  // headings are 1 deg off the ring's tangent (as the Pocket builder's ring-to-ring transitions arrive).
  const R = 10, z = -2, off = (1 * Math.PI) / 180
  const at = (deg: number) => ({ x: R * Math.cos((deg * Math.PI) / 180), y: R * Math.sin((deg * Math.PI) / 180) })
  /** A drawn ccw arc of radius 3 ending at p (or starting at p) on heading `dir`. */
  const drawnArc = (p: { x: number; y: number }, dir: number, ending: boolean): { from: { x: number; y: number }; move: ToolpathMove } => {
    const r = 3, cx = p.x - r * Math.sin(dir), cy = p.y + r * Math.cos(dir), a = Math.atan2(p.y - cy, p.x - cx), sweep = 0.4
    const other = { x: cx + r * Math.cos(ending ? a - sweep : a + sweep), y: cy + r * Math.sin(ending ? a - sweep : a + sweep) }
    const end = ending ? p : other
    return { from: ending ? other : p, move: { type: 'arc_ccw', x: end.x, y: end.y, z, cx, cy, feed: 5000, role: 'fast_traverse' } }
  }
  const start = at(-120), finish = at(-60)
  const into = drawnArc(start, (-120 + 90) * Math.PI / 180 + off, true)
  const outOf = drawnArc(finish, (-60 + 90) * Math.PI / 180 - off, false)
  const ring: ToolpathMove[] = []
  for (let d = -118; d <= -60; d += 2) ring.push({ type: 'feed', ...at(d), z, feed: 800, role: 'cut' })
  const moves: ToolpathMove[] = [
    { type: 'rapid', ...into.from, z: 5, role: 'rapid' },
    { type: 'feed', ...into.from, z, feed: 300, role: 'link', preserveLinkGeometry: true },
    into.move, ...ring, outOf.move,
  ]

  it('the planar fit posts the ring piece as one arc on the ring', () => {
    const out = fitPlanarFeedRuns(moves, PLANAR_FIT_DEFAULT_TOLERANCE_MM)
    const fitted = cuts(out)
    expect(fitted.map(m => m.type)).toEqual(['arc_ccw'])
    expect(Math.hypot(fitted[0].cx!, fitted[0].cy!)).toBeLessThan(PLANAR_FIT_DEFAULT_TOLERANCE_MM * PLANAR_FIT_SHARE)
    // The drawn arcs are kept exactly as drawn.
    expect(out).toContainEqual(into.move)
    expect(out).toContainEqual(outOf.move)
  })

  it('matching the drawn headings exactly (Adaptive\'s rule) costs extra pieces', () => {
    expect(cuts(fitTangentRuns(moves, planarWithout('headingSnap'))).length).toBeGreaterThan(1)
  })
})

describe('F2-2D sharp straight joins: a coarse polygon keeps its vertices, no fillet per vertex', () => {
  // Half of a 24-gon of radius 20: 15 deg turns (smooth, under the 30 deg corner), chords 5.2 mm whose sag
  // (0.17 mm) is far over the fit tolerance, so no arc can follow it.
  const z = -3, poly: ToolpathMove[] = []
  for (let k = 0; k <= 12; k++) {
    const t = (k * 15 * Math.PI) / 180
    poly.push({ type: 'feed', x: 20 * Math.cos(t), y: 20 * Math.sin(t), z, feed: 1000, role: 'cut' })
  }
  const moves: ToolpathMove[] = [{ type: 'rapid', x: 20, y: 0, z: 5, role: 'rapid' }, { ...poly[0], role: 'link', feed: 300 }, ...poly.slice(1)]

  it('the planar fit posts the polygon\'s own 12 lines and no arcs', () => {
    const fitted = cuts(fitPlanarFeedRuns(moves, PLANAR_FIT_DEFAULT_TOLERANCE_MM))
    expect(fitted.filter(isArc)).toEqual([])
    expect(fitted.map(m => [m.x, m.y])).toEqual(poly.slice(1).map(m => [m.x, m.y]))
  })

  it('with fillets (Adaptive\'s rule) every inner vertex gets an arc: 11 more moves', () => {
    const filleted = cuts(fitTangentRuns(moves, planarWithout('sharpStraight')))
    expect(filleted.filter(isArc)).toHaveLength(11)
    expect(filleted).toHaveLength(12 + 11)
  })
})

describe('F2-2D load feed: only the fit\'s arcs split at a rung change', () => {
  // A quarter circle R10 at full feed; past x < 5 (the last 5.2 mm) the cut is 2.5 x the normal width.
  const NORMAL = 2, FEED = 1000
  const probe: LoadProbe = { measure: (x) => (x < 5 ? 5 : 1), remove: () => {} }
  const moves: ToolpathMove[] = [
    { type: 'rapid', x: 10, y: 0, z: 0, role: 'rapid' },
    { type: 'arc_ccw', x: 0, y: 10, z: 0, cx: 0, cy: 0, feed: FEED, role: 'cut' },
  ]
  const input = { normalWidthMm: NORMAL, cutFeedMmMin: FEED, toolDiameterMm: 1, sampleMm: 0.25, fitted: true }
  const arcsOf = (out: ToolpathMove[]) => out.filter(isArc)

  it('a fitted arc splits into two arcs on its own centre, full feed then slowed', () => {
    const out = arcsOf(scaleFeedsToLoad(moves, probe, input).moves)
    expect(out).toHaveLength(2)
    expect(out[0].feed).toBe(FEED)
    expect(out[1].feed!).toBeLessThan(FEED)
    for (const a of out) expect([a.cx, a.cy]).toEqual([0, 0])
  })

  it('an arc the strategy drew keeps one feed, the slower one', () => {
    const split = arcsOf(scaleFeedsToLoad(moves, probe, input).moves)
    const out = arcsOf(scaleFeedsToLoad(moves, probe, { ...input, drawnArc: () => true }).moves)
    expect(out).toHaveLength(1)
    expect(out[0].feed).toBe(split[1].feed)
    expect([out[0].x, out[0].y]).toEqual([0, 10])
  })

  it('a move is read at its end as well: a drawn arc ending in a wide cut posts the slower feed', () => {
    // Only the end point (x = 0) is wide: every sample stretch starts short of it (the medallion's ring-to-ring
    // stepover arcs read 0.64 mm and ended in 1.26 mm at full feed).
    // It is read on the heading of the cut that follows (-x here).
    const atEnd: LoadProbe = { measure: (x, _y, _z, dx) => (x < 1e-3 && dx < 0 ? 5 : 1), remove: () => {} }
    const onward: ToolpathMove[] = [...moves, { type: 'feed', x: -20, y: 10, z: 0, feed: FEED, role: 'cut' }]
    const [arc] = arcsOf(scaleFeedsToLoad(onward, atEnd, { ...input, drawnArc: () => true }).moves)
    expect(arc.feed!).toBeLessThan(FEED)
    // Adaptive's pass (not fitted) is unchanged.
    expect(arcsOf(scaleFeedsToLoad(onward, atEnd, { ...input, fitted: false }).moves)[0].feed).toBe(FEED)
  })
})
