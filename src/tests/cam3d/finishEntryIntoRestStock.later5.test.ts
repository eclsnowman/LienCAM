// @vitest-environment node
//
// LATER-5 (spec E1, E2, E-NOTICE, rule 11): Medallion Waterline after the rough was refused with "the
// retract entry crosses remaining stock". Its kept link: lift to Z 9.001, over, G0 down to Z 8.21, then a
// fed LINK down to the pass start at Z 7.307, where a stock column the rough left stands at Z 8 under the
// rim of the 3 mm flat (0.69 mm). That descent is the pass's cutting entry, never travel. Owner 11-13: no
// automatic plunge into stock. A straight descent at the plunge feed stays only for a rim sliver (at most
// 5 % of the face, none under the centre) or an operator-chosen Plunge; otherwise the shared ladder
// (ramp along the pass, then side entry). Each replacement is said. Deeper than the radius still refuses.
import { describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { linkFaceMoves, linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'

const BOUNDS = { minX: 0, minY: -20, minZ: 0, maxX: 40, maxY: 20, maxZ: 10 }
const CELL = 0.2, FLOOR = 5, X = 33.4, START_Z = 7.307, PLUNGE = 150

function roughed(wallX: number, wallTop: number) {
  const remaining = createStockState(BOUNDS, CELL)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++)
    remaining.topZ[j * remaining.nx + i] = BOUNDS.minX + i * CELL >= wallX ? wallTop : FLOOR
  return remaining
}
const r = (x: number, y: number, z: number): ToolpathMove => ({ type: 'rapid', role: 'rapid', x, y, z })
const cut = (x: number, y: number, z: number): ToolpathMove => ({ type: 'feed', role: 'cut', x, y, z, feed: 450 })

const run = (wallX: number, wallTop: number, entry?: 'plunge') => {
  const cutter = { kind: 'flat' as const, diameter: 3 }
  const context = { remaining: roughed(wallX, wallTop), stockBounds: BOUNDS, motion: { rapidRate: 8000, feedRate: 450, plungeRate: PLUNGE } }
  const moves: ToolpathMove[] = [r(24.5, 0, 12), r(24.5, 0, 7.4), { type: 'feed', role: 'plunge', x: 24.5, y: 0, z: 7.1, feed: PLUNGE }, cut(24.5, 4, 7.1),
    // The kept link: hop, over, G0 down, and a fed link into the pass start.
    r(24.5, 4, 9.001), r(X, 0, 9.001), r(X, 0, 8.210001), { type: 'feed', role: 'link', x: X, y: 0, z: START_Z, feed: 450 },
    cut(X, -8, START_Z), r(X, -8, 12)]
  const stock = linkRuntime().stock(context as never, cutter)!
  const buried = linkRuntime().intrusion(stock, { x0: X, y0: 0, z0: START_Z, x1: X, y1: 0, z1: START_Z }, cutter).materialTopZ - START_Z
  const notices: string[] = []
  const linked = () => linkFaceMoves(moves, { context, cutter, removalCutter: cutter, materialTopZ: 10, clearanceZ: 12, retractZ: 10, preserveTravel: true,
    onEntryNotice: (m: string) => notices.push(m), entry: { type: entry ?? 'ramp_linear', rampAngleDeg: 3 },
    samples: (i: number) => [moves[i - 1], moves[i]], isCut: (m: ToolpathMove) => m.role === 'cut' || m.role === 'plunge' || m.role === 'ramp' || m.role === 'lead_in' } as never)
  return { buried, linked, notices }
}
const plungeAtStart = (out: ToolpathMove[]) => out.find(m => m.type === 'feed' && m.role === 'plunge' && m.x === X && m.y === 0 && m.z === START_Z)

describe('a finish pass start inside shallow rest stock (E1, E2, E-NOTICE)', () => {
  it('a rim sliver is entered by a slow straight descent from a gap above the stock, and said once', () => {
    const { buried, linked, notices } = run(34.5, 8)
    expect(buried, 'fixture: real stock above the start, deeper than the finished-surface band').toBeGreaterThan(0.127)
    const out = linked(), at = out.findIndex(m => m === plungeAtStart(out))
    expect(out[at]).toMatchObject({ type: 'feed', role: 'plunge', feed: PLUNGE })
    expect(out[at - 1].type).toBe('rapid')
    expect(out[at - 1].z, 'no rapid ends in the stock (E1)').toBeGreaterThanOrEqual(8 + 1 - 1e-9)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatch(/^Entry switched: Straight descent chosen; used a slow straight descent at the plunge feed at X33\.4 Y0\.0/)
  })

  for (const top of [8, 8.707]) it(`stock under the centre (${(top - START_Z).toFixed(2)} mm) is not plunged: a ramp along the pass, said once`, () => {
    const { buried, linked, notices } = run(30, top)
    expect(buried).toBeCloseTo(top - START_Z, 6)
    const out = linked()
    expect(plungeAtStart(out), 'no straight plunge into stock nobody chose').toBeUndefined()
    const ramps = out.filter(m => m.role === 'ramp')
    expect(ramps.length).toBeGreaterThan(1)
    expect(ramps.every(m => m.x === X && m.z >= START_Z - 1e-9 && m.z <= top + 1 + 1e-9)).toBe(true)
    expect(ramps.at(-1)).toMatchObject({ x: X, y: 0, z: START_Z })
    expect(out.some(m => m.role === 'cut' && m.x === X && m.y === -8)).toBe(true)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatch(/^Entry switched: Straight descent chosen; used Ramp at X33\.4 Y0\.0/)
  })

  it('an operator-chosen Plunge keeps the straight descent, with no notice', () => {
    const { linked, notices } = run(30, 8, 'plunge')
    expect(plungeAtStart(linked())).toMatchObject({ feed: PLUNGE })
    expect(notices).toEqual([])
  })

  it('still refuses a pass start buried deeper than the cutter radius', () => {
    const { buried, linked } = run(30, 9.5)
    expect(buried).toBeGreaterThan(1.5)
    expect(linked).toThrow(/crosses remaining stock|setup heights/)
  })
})
