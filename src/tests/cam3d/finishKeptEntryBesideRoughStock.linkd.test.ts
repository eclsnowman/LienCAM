// @vitest-environment node
//
// Spec S4 / E1 / FD3 (PR #1271): tray Waterline and Steep-and-shallow after a rough, 30 mm
// flute, refused with "link contract: the retract entry crosses remaining stock". The refused
// link (waterline, from x 112.93 y 6.24 Z 0.2): lift 2.1 mm, over, G0 down to Z 0.156, then
// its own fed descent of 0.255 mm onto the pass start. The bare cutter is clear all the way
// (by 0.04 mm); only the rough's 0.23 mm stock cell, as a margin, touches the wall the pass
// is about to finish. No raised form proved either (in this fixture the assembly check, which
// reads a candidate as travel, turns each one down), and the operation was refused.
// A finish pass starts beside the stock it finishes: that last fed descent is its entry.
import { describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { linkFaceMoves, linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'

const BOUNDS = { minX: 0, minY: -20, minZ: -5, maxX: 30, maxY: 20, maxZ: 7 }
const FLOOR = 0, WALL_X = 12.5, WALL_TOP = 1.5, X = 9.985, START_Z = 0.02

function roughed() {
  const remaining = createStockState(BOUNDS, 0.25)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++)
    remaining.topZ[j * remaining.nx + i] = BOUNDS.minX + i * 0.25 >= WALL_X ? WALL_TOP : FLOOR
  return remaining
}
const r = (x: number, y: number, z: number): ToolpathMove => ({ type: 'rapid', role: 'rapid', x, y, z })
const cut = (x: number, y: number): ToolpathMove => ({ type: 'feed', role: 'cut', x, y, z: START_Z, feed: 800 })

describe('a kept finish link whose own fed descent lands beside rough stock (S4, E1)', () => {
  const run = (rapidTo: number) => {
    const remaining = roughed()
    const cutter = { kind: 'ball' as const, diameter: 6 }
    const moves: ToolpathMove[] = [r(2, 0, 12), r(2, 0, START_Z + 0.3), { type: 'feed', role: 'plunge', x: 2, y: 0, z: START_Z, feed: 200 }, cut(4, 0),
      // The link: the operation's own short hop, and its fed descent onto the next pass start.
      r(4, 0, 2.1), r(X, 0, 2.1), r(X, 0, rapidTo), { type: "feed", role: "link", x: X, y: 0, z: START_Z, feed: 800 },
      // The next pass runs along the wall the rough left (a low step 2.64 mm from the cutter axis).
      cut(X, -8), r(X, -8, 12)]
    const context = { remaining, stockBounds: BOUNDS, motion: { rapidRate: 8000, feedRate: 800, plungeRate: 200 } }
    const stock = linkRuntime().stock(context as never, cutter)!
    const pose = { x0: X, y0: 0, z0: START_Z, x1: X, y1: 0, z1: START_Z }
    expect(linkRuntime().intrusion(stock, pose, cutter).intrusionMm, 'fixture: the bare cutter is clear at the pass start').toBeLessThanOrEqual(0)
    expect(linkRuntime().clear(stock, pose, { ...cutter, diameter: 6 + 2 * 0.25 * Math.SQRT1_2 }), 'fixture: the cell margin reaches the wall').toBe(false)
    const out = linkFaceMoves(moves, { context, cutter, removalCutter: cutter, materialTopZ: 7, clearanceZ: 12, retractZ: 10, preserveTravel: true,
      samples: (i: number) => [moves[i - 1], moves[i]], isCut: (m: ToolpathMove) => m.role === 'cut' || m.role === 'plunge',
      // The app's assembly check reads every candidate as travel: a route that ends on the pass
      // start, beside the stock, is turned down whatever plane it crosses at.
      acceptsCandidate: (_from: unknown, route: { x: number; y: number; z: number }[]) => !route.some(p => p.x === X && p.z === START_Z) } as never)
    return out
  }
  const arrivalOf = (out: ToolpathMove[]) => out.findIndex(m => m.x === X && m.y === 0 && m.z === START_Z)

  it('is kept, its last descent as the fed entry, and nothing is refused', () => {
    const out = run(0.3), arrival = arrivalOf(out)
    expect(arrival, 'the pass start is reached').toBeGreaterThan(0)
    expect(out[arrival]).toMatchObject({ type: 'feed', role: 'plunge', feed: 800 })
    expect(out[arrival - 1]).toMatchObject({ type: 'rapid', x: X, y: 0 })
    expect(out[arrival - 1].z, 'no rapid ends at the cut').toBeGreaterThanOrEqual(0.3)
    expect(Math.max(...out.slice(4, arrival).map(m => m.z)), 'the hop is not raised').toBeLessThanOrEqual(2.1 + 1e-9)
    expect(out.some(m => m.role === 'cut' && m.x === X && m.y === -8)).toBe(true)
  })
})
