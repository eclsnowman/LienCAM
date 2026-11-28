// Final Part Deviation carves V-bits, chamfer mills, countersinks and tapered
// end mills as their cone. Before, these tools had no removal shape in the
// check: their cuts were left out, so a V-carve or chamfer showed as uncut
// stock (or was skipped with a warning). A machinist reading the colours would
// see excess where the part is in fact cut, or miss a cone that cut too deep.
import { describe, expect, it } from 'vitest'
import { compareDeviation } from '../../lib/simulation/deviationComparison'
import { sampleFinalStock } from '../../lib/simulation/finalStockSampler'
import { deviationCutterOf } from '../../lib/simulation/finalStockPlan'
import { frameRef } from '../../lib/geometry/coordinateFrames'
import type { Tool, ToolpathMove } from '../../types'

const world = frameRef({ kind: 'world', projectEpoch: 'cone', entityId: 'project-world', revision: 'scene-mm-v1' })
const block = { minX: 0, minY: 0, minZ: 0, maxX: 20, maxY: 20, maxZ: 10 }
const feed = (x: number, y: number, z: number): ToolpathMove => ({ type: 'feed', x, y, z, role: 'cut' })
const rapid = (x: number, y: number, z: number): ToolpathMove => ({ type: 'rapid', x, y, z })
const tool = (over: Partial<Tool>): Tool => ({ id: 't', name: 'T', type: 'v_bit', diameter: 6, fluteLength: 10, shankDiameter: 6,
  overallLength: 50, numberOfFlutes: 2, material: 'carbide', coating: 'none', ...over } as Tool)

describe('deviation check: cone cutters', () => {
  it('V-bit, chamfer mill, countersink and tapered end mill get a cone; tools with no shape still get none', () => {
    const vbit = deviationCutterOf(tool({ type: 'v_bit', angleFromAxisDeg: 45 }))!
    expect(vbit.cutter).toMatchObject({ kind: 'cone', tipDiameter: 0 })
    expect(vbit.cutter.diameter).toBeCloseTo(6)
    if (vbit.cutter.kind === 'cone') expect(vbit.cutter.coneHeight).toBeCloseTo(3)
    const chamfer = deviationCutterOf(tool({ type: 'chamfer_mill', angleFromAxisDeg: 45, tipDiameter: 1 }))!
    if (chamfer.cutter.kind !== 'cone') throw new Error('chamfer mill is not a cone')
    expect(chamfer.cutter.tipDiameter).toBeCloseTo(1)
    expect(chamfer.cutter.coneHeight).toBeCloseTo(2.5)
    expect(deviationCutterOf(tool({ type: 'countersink', angleFromAxisDeg: 45 }))?.cutter.kind).toBe('cone')
    // Tapered: 6 mm major diameter, 2 degrees per side over 10 mm of flute.
    const taper = deviationCutterOf(tool({ type: 'tapered_endmill', angleFromAxisDeg: 2 }))!
    if (taper.cutter.kind !== 'cone') throw new Error('tapered end mill is not a cone')
    expect(taper.cutter.diameter).toBeCloseTo(6)
    expect(taper.cutter.tipDiameter).toBeCloseTo(6 - 2 * 10 * Math.tan(2 * Math.PI / 180))
    expect(taper.cutter.coneHeight).toBeCloseTo(10)
    // Flat/ball/drill keep the stock replay's own cutter.
    expect(deviationCutterOf(tool({ type: 'flat_end_mill' }))?.cutter).toEqual({ kind: 'flat', diameter: 6 })
    expect(deviationCutterOf(tool({ type: 'dovetail_mill', angleFromAxisDeg: 60 }))).toBeUndefined()
    expect(deviationCutterOf(tool({ type: 'v_bit', angleFromAxisDeg: 90 }))).toBeUndefined()
  })

  it('a 90 degree V-groove is carved to its exact V and compares within tolerance against that V', async () => {
    const vbit = deviationCutterOf(tool({ type: 'v_bit', angleFromAxisDeg: 45 }))!
    // Groove along Y at x = 10, tip 2 mm into the 10 mm top: 4 mm wide at the top.
    const moves = [rapid(10, -5, 20), feed(10, -5, 8), feed(10, 25, 8), rapid(10, 25, 20)]
    const surface = await sampleFinalStock([{ moves, ...vbit }], { frame: world, bounds: block, cellMm: 0.25 })
    const groove = (x: number) => Math.min(10, 8 + Math.abs(x - 10))
    for (let i = 0; i < surface.nx; i++) {
      const x = block.minX + (i + 0.5) * surface.cellMm
      expect(surface.topZ[10 * surface.nx + i]).toBeCloseTo(groove(x), 6)
    }
    const result = await compareDeviation(surface, { frame: world, topAt: (x: number) => groove(x) }, { toleranceMm: 0.02, maxCellMm: surface.cellMm })
    expect(result.counts.gouge).toBe(0)
    expect(result.counts.residual).toBe(0)
    expect(result.counts.match).toBeGreaterThan(0)
    // Before, with the V-bit skipped, the whole groove read as excess stock.
    const uncut = await sampleFinalStock([], { frame: world, bounds: block, cellMm: 0.25 })
    const before = await compareDeviation(uncut, { frame: world, topAt: (x: number) => groove(x) }, { toleranceMm: 0.02, maxCellMm: uncut.cellMm })
    expect(before.volumes.residual).toBeGreaterThan(70) // 4 mm x 2 mm / 2 x 20 mm = 80 mm^3
  })

  it('a chamfer cone plunged too deep shows as a gouge, ramps and plunges carve the cone pit', async () => {
    const chamfer = deviationCutterOf(tool({ type: 'chamfer_mill', angleFromAxisDeg: 45, tipDiameter: 1 }))!
    // Plunge to 7 at (10, 10): a pit with a 1 mm flat at 7 and 45 degree sides.
    const surface = await sampleFinalStock([{ moves: [rapid(10, 10, 20), feed(10, 10, 7), rapid(10, 10, 20)], ...chamfer }],
      { frame: world, bounds: block, cellMm: 0.25 })
    const at = (x: number, y: number) => surface.topZ[Math.floor(y / surface.cellMm) * surface.nx + Math.floor(x / surface.cellMm)]
    expect(at(10.1, 10.1)).toBeCloseTo(7, 6)
    const d = Math.hypot(11.625 - 10, 10.125 - 10)
    expect(at(11.7, 10.1)).toBeCloseTo(7 + (d - 0.5), 6)
    expect(at(14.1, 10.1)).toBe(10)
    // The part's top is 8 mm here: the pit is a gouge, and only within 1.5 mm of it.
    const result = await compareDeviation(surface, { frame: world, topAt: () => 8 }, { toleranceMm: 0.05, maxCellMm: surface.cellMm })
    expect(result.counts.gouge).toBeGreaterThan(0)
    for (const cell of result.cells.filter(c => c.kind === 'gouge')) {
      expect(Math.hypot(cell.x + cell.width / 2 - 10, cell.y + cell.height / 2 - 10)).toBeLessThan(1.5 + 0.2)
    }
    // A ramp from (4, 4, 10) down to (16, 16, 7) never cuts deeper than its tip line.
    const ramp = await sampleFinalStock([{ moves: [rapid(4, 4, 12), feed(4, 4, 10), feed(16, 16, 7)], ...chamfer }],
      { frame: world, bounds: block, cellMm: 0.5 })
    expect(Math.min(...ramp.topZ)).toBeGreaterThanOrEqual(7 - 1e-9)
    expect(Math.min(...ramp.topZ)).toBeLessThan(7.3)
  })
})
