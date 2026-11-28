// Spec S1 / I4 (PR #1271, tray steep-and-shallow, 20 mm flute): two G0 moves went 1.62 mm
// through stock. The reach trim proves every kept travel against the stock its kept
// cutting moves remove, entry ramps included. The empty-visit drop (WO-3048) then removed
// visits that only ramped, after that proof: the stock a dropped ramp had removed stands
// again, and a later low travel proved through it was left in the program.
//
// FIXTURE. A 6 mm ball on a 60 x 40 block (top Z5), a clamp across the middle that stops one
// row (so the trim has something to trim). Visit 1 only ramps a trench down to Z3 along
// Y-12. Visit 2 comes down in that trench, travels along it at G0 and then cuts onward.

import { describe, expect, it } from 'vitest'

import type { Tool, ToolpathMove } from '../../types'
import { createStockState } from '../../lib/cam/stockState'
import { trimToolpathToToolReach } from '../../lib/cam/holderClearanceGate'
import type { ClearanceMesh } from '../../lib/cam/holderClearance'
import { ZDexelField } from '../../cam3d/stock'
import { isReplayTravel, replayBallContactDepth, replayRemove } from '../../lib/analysis/toolpathReplay'

type Box = readonly [number, number, number, number, number, number]
const CLAMP: Box = [28, 3, 0, 32, 13, 15]
const TOP = 5, SAFE = 20, BOUNDS = { minX: 0, minY: -20, minZ: 0, maxX: 60, maxY: 20, maxZ: TOP }

function meshOf([x0, y0, z0, x1, y1, z1]: Box): ClearanceMesh {
  const positions: number[] = []
  for (const z of [z0, z1]) for (const y of [y0, y1]) for (const x of [x0, x1]) positions.push(x, y, z)
  const indices: number[] = []
  for (const [a, b, c, d] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]])
    indices.push(a, b, c, a, c, d)
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }
}

const tool = {
  id: 't', name: '6 mm ball', type: 'ball_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 60,
  lengthBelowHolder: 40, numberOfFlutes: 2, material: 'carbide', coating: 'none', holderId: '', notes: '',
  feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 2 } },
} as unknown as Tool

const r = (x: number, y: number, z: number): ToolpathMove => ({ type: 'rapid', role: 'rapid', x, y, z })
const feed = (x: number, y: number, z: number, role: 'cut' | 'ramp'): ToolpathMove => ({ type: 'feed', role, x, y, z, feed: 1000 })

function program(): ToolpathMove[] {
  return [
    // A row the clamp stops.
    r(-4, 8, SAFE), r(-4, 8, 4), feed(64, 8, 4, 'cut'), r(64, 8, SAFE),
    // Visit 1: an entry ramp and nothing after it.
    r(10, -12, SAFE), r(10, -12, 6), feed(30, -12, 4.5, 'ramp'), feed(10, -12, 3, 'ramp'), feed(30, -12, 3, 'ramp'), r(30, -12, SAFE),
    // Visit 2: down into the trench visit 1 made, along it at G0, then the cut.
    r(10, -12, SAFE), r(10, -12, 3), r(30, -12, 3), feed(50, -12, 3, 'cut'), r(50, -12, SAFE),
  ]
}

function travelContacts(moves: readonly ToolpathMove[]): { i: number; depth: number }[] {
  const field = ZDexelField.fromBox(BOUNDS, 0.25)
  const contacts: { i: number; depth: number }[] = []
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    const sweep = { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }
    if (isReplayTravel(b)) { const depth = replayBallContactDepth(field, sweep, 3); if (depth > 0.05) contacts.push({ i, depth }) }
    else replayRemove(field, sweep, { kind: 'ball', diameter: 6 })
  }
  return contacts
}

describe('reach trim: a dropped empty visit takes its stock removal with it (S1, I4)', () => {
  const run = (dropEmptyVisits: boolean) => trimToolpathToToolReach({ operation: 'Steep and shallow', moves: program(), tool,
    holder: { id: 'h', name: 'ER20', segments: [{ height: 40, lowerDiameter: 20, upperDiameter: 20 }] },
    remainingStock: createStockState(BOUNDS, 0.25), noEarlierOperations: true, clearanceAllowanceMm: 0.25,
    workholding: [meshOf(CLAMP)], dropEmptyVisits } as never)

  it('the fixture: the trim stops the clamped row, and without the drop every travel is clear', () => {
    const kept = run(false)
    expect(kept.stops.length).toBeGreaterThan(0)
    expect(travelContacts(kept.moves)).toEqual([])
    expect(kept.moves.some(m => m.type === 'rapid' && m.z === 3 && m.x === 30 && m.y === -12), 'the low travel along the trench is kept').toBe(true)
  })

  it('with the drop, no kept travel runs through the stock the dropped ramp had removed', () => {
    const dropped = run(true)
    expect(dropped.moves.filter(m => m.role === 'ramp' && m.z === 4.5).length, 'the ramp-only visit is dropped').toBe(0)
    const contacts = travelContacts(dropped.moves)
    expect(contacts, JSON.stringify(contacts.map(c => ({ ...c, from: dropped.moves[c.i - 1], to: dropped.moves[c.i] })))).toEqual([])
    expect(dropped.moves.some(m => m.role === 'cut' && m.x === 50 && m.y === -12 && m.z === 3), 'the cut after the trench is still made').toBe(true)
  })
})
