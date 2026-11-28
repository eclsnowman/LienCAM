import { describe, it, expect } from 'vitest'
import { assemblyEnvelopeUpperFloorOffsetMm, checkAssemblyEnvelopeSweep, type SolidColumns } from '../../lib/cam/holderClearance'
import type { Tool, ToolHolder } from '../../types'

// P0-104: the quality scorer skips the whole-assembly check on a move only when every solid top
// stays below tipZ + assemblyEnvelopeUpperFloorOffsetMm. The offset must be exactly where the
// check itself starts to see a neck, shank or holder contact, or the skip would hide one.

const BENCH_ER20: ToolHolder = { id: 'bench-er20', name: 'Bench ER20 nut on 80 mm spindle',
  segments: [{ height: 19, lowerDiameter: 35, upperDiameter: 35 }, { height: 200, lowerDiameter: 80, upperDiameter: 80 }] }
const tool = (lengthBelowHolder?: number, fluteLength = 20, shankDiameter = 6): Tool => ({
  id: 't', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, shankDiameter, fluteLength, overallLength: 60,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', feedsAndSpeeds: {},
  ...(lengthBelowHolder ? { holderId: BENCH_ER20.id, lengthBelowHolder } : {}),
})
const cell = 0.5, half = 40, n = Math.round(2 * half / cell), TOP = 9
const spanStart = new Uint32Array(n * n + 1), z: number[] = []
for (let k = 0; k < n * n; k++) { spanStart[k] = z.length; z.push(0, TOP) }
spanStart[n * n] = z.length
const plate: SolidColumns = { originX: -half, originY: -half, cell, nx: n, ny: n, spanStart, spanZ: Float64Array.from(z) }
const noPart: SolidColumns = { ...plate, spanStart: new Uint32Array(n * n + 1), spanZ: new Float64Array(0) }
const upperHits = (t: Tool, tipZ: number, allowanceMm: number) => checkAssemblyEnvelopeSweep({
  from: { x: -10, y: 0, z: tipZ }, to: { x: 10, y: 0, z: tipZ }, tool: t, holder: BENCH_ER20, stock: plate, part: noPart,
  workholding: [], cutsStock: true, allowanceMm, partAllowanceMm: 0,
}).collisions.filter(c => c.component !== 'cutter')

describe('assembly upper floor offset (P0-104 scorer fast path)', () => {
  it('is undefined whenever the check would answer unresolved', () => {
    expect(assemblyEnvelopeUpperFloorOffsetMm(tool(), undefined)).toBeUndefined()
    expect(assemblyEnvelopeUpperFloorOffsetMm(tool(40), BENCH_ER20)).toBeDefined()
  })

  for (const [label, t] of [['nut below the flutes', tool(12)], ['shank above 20 mm flutes', tool(40)],
    ['thicker shank', tool(40, 20, 8)]] as const) {
    it(`sits exactly where the check first sees a non-cutter contact: ${label}`, () => {
      const offset = assemblyEnvelopeUpperFloorOffsetMm(t, BENCH_ER20)!
      expect(offset).toBeGreaterThan(0)
      for (const allowance of [0, 0.25 + 0.01]) {
        // Tops just under the bound: the skip is allowed and the check agrees nothing touches.
        expect(upperHits(t, TOP - offset + allowance + 2e-3, allowance)).toEqual([])
        // Tops just over it: the check sees a contact, and the scorer would not skip.
        expect(upperHits(t, TOP - offset + allowance - 2e-3, allowance).length).toBeGreaterThan(0)
      }
    })
  }
})
