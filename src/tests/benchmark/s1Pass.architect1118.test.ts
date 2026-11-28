import { expect, it } from 'vitest'
import { ZDexelField } from '../../cam3d/stock'
import { scoreToolpath, type QualityInput } from '../../lib/analysis/toolpathQuality'
import type { Tool, ToolpathMove } from '../../types'

// S1 PASS rule (Architect 11-18): PASS when nothing touches, every move is decided (a holder and
// stickout supplied), and every move stays clear with each clearance widened by one grid cell
// plus the arc chord sag. Rows with no fixture list say "no workholding stated" next to the PASS.

const feed = (x: number, y: number, z: number): ToolpathMove => ({ type: 'feed', role: 'cut', x, y, z, feed: 600 })
const HOLDER = { id: 'bench-er20', name: 'Bench ER20 nut on 80 mm spindle',
  segments: [{ height: 19, lowerDiameter: 35, upperDiameter: 35 }, { height: 200, lowerDiameter: 80, upperDiameter: 80 }] }

/** A 2 mm cutter slotting along y = 5 at z = 0, a 1 mm flute, then a shank, beside a wall up to z = 4
 *  that starts at y = wallY. 0.1 mm grid, so the margin is 0.1011 mm. */
function scene(shankDiameter: number, wallY: number, held = true): QualityInput {
  const stock = ZDexelField.fromBox({ minX: 0, minY: 0, minZ: -2, maxX: 20, maxY: 10, maxZ: 2 }, .1)
  const model = ZDexelField.fromColumnTops(stock, new Float32Array(stock.top.length).fill(-2), -2)
  stock.top.fill(-1)
  for (let j = 0; j < stock.ny; j++) for (let i = 0; i < stock.nx; i++) if (stock.centerY(j) > wallY) stock.top[j * stock.nx + i] = 4
  const tool = { type: 'flat_end_mill', diameter: 2, fluteLength: 1, shankDiameter, overallLength: 60,
    ...(held ? { holderId: HOLDER.id, lengthBelowHolder: 30 } : {}) } as Tool
  return { moves: [feed(2, 5, 0), feed(18, 5, 0)], stock, model, tool, ...(held ? { holder: HOLDER } : {}),
    radialLimitMm: .8, requestedStepoverMm: .8, requestedScallopMm: null, radialLeaveMm: 0, axialLeaveMm: 0,
    motion: { axisAccelerations: { x: 100, y: 100, z: 100 } }, rapidRate: 3000, fastTraverseRate: 1800, finishRate: 600,
    context: { fixture: 's1', op: 'slot' }, retainPerMove: true }
}
const s1 = (input: QualityInput) => { const score = scoreToolpath(input); return { m: score.metrics, rule: score.rules.find(r => r.id === 'S1')! } }

it('PASS: clear by more than the margin, holder supplied; no fixture list is said next to the PASS', () => {
  const { m, rule } = s1(scene(3, 7.2))
  expect([m.assemblyCollisionMoves, m.assemblyUnresolvedMoves, m.assemblyMarginMoves]).toEqual([0, 0, 0])
  expect(rule.status).toBe('PASS')
  expect(rule.reason).toContain('Bench ER20 nut on 80 mm spindle')
  expect(rule.reason).toContain('no workholding stated')
  expect(rule.numbers.assemblyMarginMm).toBeCloseTo(.1011, 4)
  // A stated (empty) fixture list drops the note.
  expect(s1({ ...scene(3, 7.2), workholding: [] }).rule.reason).not.toContain('no workholding stated')
})

it('FAIL: the shank runs into the wall', () => {
  const { m, rule } = s1(scene(5, 6.5))
  expect(m.assemblyCollisionMoves).toBe(1)
  expect(rule.status).toBe('FAIL')
})

it('UNVERIFIED: no holder supplied, the move cannot be decided', () => {
  const { m, rule } = s1(scene(3, 7.2, false))
  expect(m.assemblyUnresolvedMoves).toBe(1)
  expect(rule.status).toBe('UNVERIFIED')
  expect(rule.reason).toContain('could not decide')
})

it('UNVERIFIED: clear at the grid but inside one grid cell plus chord sag', () => {
  const { m, rule } = s1(scene(2.9, 6.52))
  expect([m.assemblyCollisionMoves, m.assemblyUnresolvedMoves, m.assemblyMarginMoves]).toEqual([0, 0, 1])
  expect(rule.status).toBe('UNVERIFIED')
  expect(rule.reason).toContain('within one grid cell')
})
