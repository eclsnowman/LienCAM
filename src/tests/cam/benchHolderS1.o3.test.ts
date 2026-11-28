import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { checkAssemblyEnvelopeSweep, type SolidColumns } from '../../lib/cam/holderClearance'
import type { Tool, ToolHolder } from '../../types'

// TOOLPATH-SPEC O3 / S1 (Architect 11-18): reference parts carry a real holder. The quality
// bench and the spec table score every tool that has none of its own in the bench ER20 (nut
// 35 x 19 mm, then the 80 mm spindle body). Without it every move read 'holder-missing'.

const BENCH_ER20: ToolHolder = { id: 'bench-er20', name: 'Bench ER20 nut on 80 mm spindle',
  segments: [{ height: 19, lowerDiameter: 35, upperDiameter: 35 }, { height: 200, lowerDiameter: 80, upperDiameter: 80 }] }

const tool = (lengthBelowHolder?: number): Tool => ({
  id: 't', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, shankDiameter: 6, fluteLength: 20, overallLength: 60,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '', feedsAndSpeeds: {},
  ...(lengthBelowHolder ? { holderId: BENCH_ER20.id, lengthBelowHolder } : {}),
})

// A 9 mm plate, 80 x 80 mm, as column spans.
const cell = 0.5, half = 40, n = Math.round(2 * half / cell)
const spanStart = new Uint32Array(n * n + 1), z: number[] = []
for (let k = 0; k < n * n; k++) { spanStart[k] = z.length; z.push(0, 9) }
spanStart[n * n] = z.length
const plate: SolidColumns = { originX: -half, originY: -half, cell, nx: n, ny: n, spanStart, spanZ: Float64Array.from(z) }
// No protected part in the slot: only stock is in play.
const noPart: SolidColumns = { ...plate, spanStart: new Uint32Array(n * n + 1), spanZ: new Float64Array(0) }

const sweep = (t: Tool, holder: ToolHolder | undefined, tipZ: number) => checkAssemblyEnvelopeSweep({
  from: { x: -10, y: 0, z: tipZ }, to: { x: 10, y: 0, z: tipZ }, tool: t, holder, stock: plate, part: noPart,
  workholding: [], cutsStock: true, allowanceMm: 0, partAllowanceMm: 0,
})

describe('bench ER20 holder (O3)', () => {
  it('turns holder-missing into a checked answer', () => {
    expect(sweep(tool(), undefined, 5).status).toBe('unresolved')
    expect(sweep(tool(40), BENCH_ER20, 5).status).not.toBe('unresolved')
  })

  it('sees the nut: 12 mm stickout cutting 5 mm deep puts the nut into a 9 mm plate', () => {
    // Tip at 4 (5 mm into the plate): nut bottom at 16, clear. Tip at -4: nut bottom at 8, inside the plate.
    expect(sweep(tool(12), BENCH_ER20, 4).collisions.filter(c => c.component === 'holder')).toEqual([])
    expect(sweep(tool(12), BENCH_ER20, -4).collisions.some(c => c.component === 'holder')).toBe(true)
  })

  it('is the holder both bench scripts score with', () => {
    for (const file of ['tools/bench/toolpath-timing.mjs', 'tools/bench/toolpath-spec-table.mjs']) {
      const src = readFileSync(file, 'utf8')
      expect(src, file).toContain("segments:[{height:19,lowerDiameter:35,upperDiameter:35},{height:200,lowerDiameter:80,upperDiameter:80}]")
      expect(src, file).toContain('Math.max(')
    }
  })
})
