import { expect, it } from 'vitest'
import type { Tool, ToolpathMove } from '../../types'
import { buildClearSpaceSolidColumns, createClearSpaceStockEnvelope } from '../../lib/cam/holderClearance'
import { finalProfileDeparture } from '../../lib/cam/profileEntry'

it('reuses executed arcs at a fractional floor and refines an independent bore wall', () => {
  const tool = { id: 'fractional-floor', name: '3 mm flat', type: 'flat_end_mill', diameter: 3,
    shankDiameter: 3, fluteLength: 20, overallLength: 50, numberOfFlutes: 2 } as Tool
  const z = 1.7999999999999998, angle = -.486
  const pose = (radius: number) => ({ x: radius * Math.cos(angle), y: radius * Math.sin(angle), z })
  const from = pose(9.7)
  const moves: ToolpathMove[] = [
    { type: 'rapid', ...from },
    { type: 'arc_ccw', ...from, cx: 0, cy: 0, role: 'cut', feed: 300 },
    { type: 'rapid', ...from, z: 9 },
    { type: 'rapid', ...from, z: 19 },
  ]
  // Retained inner laps actually clear the interior; a terminal circle alone
  // would leave solid stock where this inward departure needs to go.
  for (let radius = .2; radius < 9.7; radius += 1) {
    const point = pose(radius)
    moves.unshift({ type: 'rapid', ...point },
      { type: 'arc_ccw', ...point, cx: 0, cy: 0, role: 'cut', feed: 300 })
  }
  const positions: number[] = [], indices: number[] = []
  for (let layer = 0; layer < 2; layer++) {
    for (const radius of [11.2, 15]) {
      for (let i = 0; i < 128; i++) {
        const theta = i * 2 * Math.PI / 128
        positions.push(radius * Math.cos(theta), radius * Math.sin(theta), layer * 4)
      }
    }
  }
  const face = (a: number, b: number, c: number, d: number) => indices.push(a, b, c, a, c, d)
  for (let i = 0; i < 128; i++) {
    const next = (i + 1) % 128
    face(i, next, 128 + next, 128 + i)
    face(256 + i, 384 + i, 384 + next, 256 + next)
    face(i, 256 + i, 256 + next, next)
    face(128 + i, 128 + next, 384 + next, 384 + i)
  }
  const part = buildClearSpaceSolidColumns({ positions, indices })
  expect(part).not.toBeNull()
  const stock = createClearSpaceStockEnvelope({ minX: -16, minY: -16, minZ: 0,
    maxX: 16, maxY: 16, maxZ: 4 }, .1, 200_000,
  [{ tool, cutter: { kind: 'flat', diameter: 3 }, liftMm: 0, moves }], true)
  const result = finalProfileDeparture(moves, { tool, stock, part: part!,
    evidence: { stock: 'retained-envelope', frame: 'world', workholding: 'complete' } }, 300, true)
  expect(result.slice(0, -3)).toEqual(moves.slice(0, -2))
  expect(result.at(-3)?.type).toBe('arc_ccw')
  expect(result.at(-3)?.z).toBe(z)
  expect(result.slice(-2).map(move => move.z)).toEqual([9, 19])
})
