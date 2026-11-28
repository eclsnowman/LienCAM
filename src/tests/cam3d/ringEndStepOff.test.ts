// Ring-end exit (P1-A3D, X part lifts 4 -> 10). A wall ring ends with the cutter standing against the retained part,
// so the part's wall columns sit inside its footprint. The shared linker's step-off away from the wall used to be
// refused at its first point (the wall's height read as intrusion there) and the link lifted to clearance. A step
// that leaves the wall is proved from one part cell along it; a link into the part is still refused.
import { describe, expect, it } from 'vitest'
import { ZDexelField, maxTraverseIntrusion } from '../../cam3d/stock'
import { enforceTraverseSafety } from '../../cam3d/rough/traverseSafety'
import type { IrMove } from '../../cam3d/ir/types'

const motion = { rapidRate: 8000, feedRate: 1000, plungeRate: 300, floorHopMm: .3 }
const cutter = { kind: 'flat' as const, diameter: 6 }
const cell = .05
// A 10 mm block standing in a pocket cleared to its floor at z = 0; the stock beyond the pocket is not reached.
const part = () => ZDexelField.fromBox({ minX: 0, minY: 0, minZ: 0, maxX: 10, maxY: 10, maxZ: 10 }, cell)
function stock(): ZDexelField {
  const field = ZDexelField.fromBox({ minX: -20, minY: -20, minZ: -1, maxX: 40, maxY: 30, maxZ: 10 }, cell)
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const x = field.originX + (i + .5) * cell, y = field.originY + (j + .5) * cell
    if (!(x > 0 && x < 10 && y > 0 && y < 10)) field.top[j * field.nx + i] = 0
  }
  return field
}

describe('ring-end exit steps off the wall and stays down', () => {
  it('links low from a pose against the part wall to a cut across the cleared floor', () => {
    // The ring's last pose: the cutter's side on the x = 10 face (its footprint takes in the face cells), 2 mm above the floor.
    const from = { x: 12.96, y: 5, z: 2 }
    expect(maxTraverseIntrusion(part(), { x0: from.x, y0: from.y, z0: from.z, x1: from.x, y1: from.y, z1: from.z }, cutter).intrusionMm).toBeGreaterThan(1)
    // The ring runs up the face to that pose, then the planner's own travel: up the low headroom, across, down.
    const program: IrMove[] = [{ t: 'feed', role: 'finish', f: 1000, ...from },
      { t: 'rapid', role: 'rapid', x: from.x, y: from.y, z: 2.3 }, { t: 'rapid', role: 'rapid', x: 30, y: 5, z: 2.3 },
      { t: 'rapid', role: 'rapid', x: 30, y: 5, z: 2 }, { t: 'feed', role: 'cut', f: 1000, x: 30, y: 15, z: 2 }]
    const result = enforceTraverseSafety(program, { stock: stock(), cutter, clearanceZ: 20, materialTopZ: 10, stockProven: true,
      initialTip: { ...from, y: 0 }, sharedLinking: { adaptive3d: true, motion, retainedPart: part() } })
    expect(Math.max(...result.moves.map(m => m.z))).toBeLessThan(from.z + 1)
  })

  it('still refuses a link that runs into the part', () => {
    const from = { x: 12.96, y: 5, z: 2 }
    const program: IrMove[] = [{ t: 'feed', role: 'link', f: 8000, x: -13, y: 5, z: 2 }]
    const result = enforceTraverseSafety(program, { stock: stock(), cutter, clearanceZ: 20, materialTopZ: 10, stockProven: true,
      initialTip: from, sharedLinking: { adaptive3d: true, motion, retainedPart: part() } })
    let a = from
    const block = part()
    for (const b of result.moves) {
      const leaves = Math.hypot(b.x - a.x, b.y - a.y) > 0
      if (leaves && a !== from) expect(maxTraverseIntrusion(block, { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }, cutter).intrusionMm).toBeLessThanOrEqual(.001)
      a = b
    }
  })
})
