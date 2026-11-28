import '../../lib/cam/operationManifest'
import { it, expect } from 'vitest'
import { planNonCuttingLink } from '../../kernel/linking/nonCuttingLink'
import { linkRuntime, type CutterSpec } from '../../kernel/linking/runtime'
import type { IrMove } from '../../kernel/linking/ir'

// Full Suite dome, Parallel Finish with a 6 mm r1 bull-nose: the final travel proof kept a
// low return (down to Z 9.77 over stock left at Z 10) and refused it, "no stock proof for the
// retract travel". The proof swept a flat cylinder of the bull's diameter. Its square corner
// reached a column 3.1 mm from the tool axis, 0.23 mm above the tip; the real bull's corner
// is 0.72 mm up there. A bull is proved with its own profile; material it does reach still refuses.
const cell = .2, bounds = { minX: -6, minY: -10, minZ: 0, maxX: 26, maxY: 4, maxZ: 12 }
const nx = Math.round((bounds.maxX - bounds.minX) / cell), ny = Math.round((bounds.maxY - bounds.minY) / cell)
const rapid = (p: { x: number; y: number; z: number }): IrMove => ({ ...p, t: 'rapid', role: 'rapid' })
const machine = { rapidRate: 8000, feedRate: 1000, plungeRate: 300, floorHopMm: .3 }
// One row of columns at Z 10 whose centres lie `offset` mm beside the travel line y = -3.
function plan(cutter: CutterSpec, offset: number) {
  const topZ = new Float32Array(nx * ny).fill(5)
  for (let j = 0; j < ny; j++) if (Math.abs(bounds.minY + (j + .5) * cell - (-3 + offset)) < cell / 2) for (let i = 0; i < nx; i++) topZ[j * nx + i] = 10
  const stock = linkRuntime().stock({ remaining: { bounds, nx, ny, resolutionMm: cell, topZ, bottomZ: bounds.minZ }, stockBounds: bounds })!
  const from = { x: 0, y: -3, z: 44 }, to = { x: 20, y: -3, z: 9.8 }
  const retract = [rapid({ x: 0, y: -3, z: 10.5 }), rapid(to)]
  return planNonCuttingLink({ from, to, cutter, stock, machine, clearanceZ: 44, retractZ: 34, materialTopZ: 12, retract,
    retractTravelCount: retract.length, preserveRetract: true, preserveRetractStops: false })
}
const bull: CutterSpec = { kind: 'bull', diameter: 6, cornerRadius: 1 }

it('a bull-nose return is proved with its rounded corner, not a flat cylinder', () => {
  const route = plan(bull, 3.1)
  expect(route.kind).toBe('retract')
  // The lateral leg rises link_hop over the strip (the roof rule); the descent to Z 9.8
  // passes 3.1 mm beside stock at Z 10, which the flat-cylinder proof refused.
  expect(route.moves.at(-1)).toMatchObject({ x: 20, y: -3, z: 9.8 })
})

// P1-70: a bull now takes the stock-aware planner (as flat and ball do), whose entry proof
// names the same fault: the arrival descends into stock the bull reaches.
it('stock the bull itself reaches still refuses the return', () => {
  expect(() => plan(bull, 2.4)).toThrow('link contract: the retract entry crosses remaining stock')
  expect(() => plan(bull, 1)).toThrow('link contract: the retract entry crosses remaining stock')
})
