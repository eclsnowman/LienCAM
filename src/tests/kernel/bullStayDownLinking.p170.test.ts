import '../../lib/cam/operationManifest'
import { it, expect } from 'vitest'
import { linkFinishProgram } from '../../kernel/linking/linkProgram'
import { remainingAfterProgram } from '../../lib/cam/operationManifest'
import type { IrMove } from '../../cam3d/ir/types'

// P1-70: the stock sweep has carried the bull-nose profile since #1531, but the finish linker
// kept a bull on the untouched stock envelope: it never replayed the bull's own cuts, so every
// link between rows was proved against uncut stock and lifted to the top (Full Suite dome,
// Parallel, 6 mm r1: 47 lifts). A bull now replays its cuts like a flat or ball cutter.
const context = { stockBounds: { minX: -5, minY: -5, minZ: 0, maxX: 15, maxY: 5, maxZ: 5 },
  motion: { rapidRate: 6000, feedRate: 800, plungeRate: 200, floorHopMm: 0.3 } }
const program: IrMove[] = [{ x: 0, y: 0, z: 15, t: 'rapid', role: 'rapid' },
  { x: 0, y: 0, z: 10, t: 'rapid', role: 'rapid' }, { x: 0, y: 0, z: 2, t: 'feed', role: 'plunge' },
  { x: 5, y: 0, z: 2, t: 'feed', role: 'cut' }, { x: 5.5, y: 0, z: 2, t: 'feed', role: 'stepover' },
  { x: 10, y: 0, z: 2, t: 'feed', role: 'cut' }, { x: 10, y: 0, z: 15, t: 'rapid', role: 'rapid' }]

it('a bull-nose finish replays its own cuts into the stock the next link is proved on', () => {
  const cutter = { kind: 'bull' as const, diameter: 4, cornerRadius: 1 }
  const result = linkFinishProgram(program, { clearanceZ: 15, retractZ: 10, feedZ: 10, materialTopZ: 5 }, cutter, context)
  expect(result.some(m => m.role === 'stepover')).toBe(false)
  expect(result.filter(m => m.role === 'cut')).toHaveLength(2)
  const after = remainingAfterProgram(context, result, cutter)
  expect(after).not.toBe(context)
  // The flat core cut the row floor at the tip; nothing below it.
  const tops = after!.remaining!.topZ
  expect(Math.min(...tops)).toBeCloseTo(2, 5)
  // Under the tool axis the flat core (radius 1) cuts to the tip; past it the corner rises along the
  // torus: the column centre 1.45 mm off the axis sits 1 - sqrt(1 - 0.45^2) = 0.107 mm above the tip.
  const { bounds, nx, resolutionMm } = after!.remaining!
  const at = (x: number, y: number) => tops[Math.floor((y - bounds.minY) / resolutionMm) * nx + Math.floor((x - bounds.minX) / resolutionMm)]
  expect(at(2.5, 0)).toBeCloseTo(2, 5)
  expect(at(2.5, 0.9)).toBeCloseTo(2, 5)
  expect(at(2.5, 1.4)).toBeCloseTo(2 + 1 - Math.sqrt(1 - 0.45 ** 2), 3)
  // Outside the 2 mm radius the stock stands at its top.
  expect(at(2.5, 3)).toBeCloseTo(5, 5)
})
