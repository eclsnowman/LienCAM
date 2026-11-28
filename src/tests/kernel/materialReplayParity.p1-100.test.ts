import { expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { ZDexelField } from '../../cam3d/stock'
import { createMaterialLifecycle, type MaterialOperation } from '../../kernel/material'
import { carveCoverage } from '../benchmark/metrics'
import { makeTool } from '../post/helpers'

it('coverage carries the same arc-cut columns as the material replay contract', () => {
  // P1-100: quarter-cell chords can erase whole columns beside an arc even
  // though aggregate material metrics agree. Compare the carried f32 views.
  const box = { minX: 0, minY: 0, minZ: -5, maxX: 20, maxY: 20, maxZ: 5 }
  const field = ZDexelField.fromBox(box, 0.5)
  const moves: ToolpathMove[] = [
    { type: 'rapid', x: 15, y: 10, z: 0, role: 'rapid' },
    { type: 'arc_ccw', x: 10, y: 15, z: 0, cx: 10, cy: 10, role: 'cut' },
  ]
  const op: MaterialOperation = { id: 'rough', type: 'adaptive_3d', enabled: true, status: 'ready',
    tool: makeTool({ type: 'flat_end_mill', diameter: 6 }), moves }
  carveCoverage({ field, moves, surfaceZ: new Float64Array(field.top.length), cutter: { kind: 'flat', diameter: 6 } })
  const snapshot = createMaterialLifecycle({ stock: box, grid: { cellMm: field.cell, budget: field.top.length } }).snapshotAfter([op], 0)
  const expected = snapshot.field
  expect([field.nx, field.ny, field.originX, field.originY, field.cell]).toEqual(
    [expected.nx, expected.ny, expected.originX, expected.originY, expected.cell])
  const differingCells = Array.from(field.top.keys()).filter(i => field.top[i] !== expected.top[i])
  expect(differingCells, 'coverage must preserve the columns left by the replayed arc').toEqual([])
  const bytes = (a: Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
  expect(bytes(field.top).equals(bytes(expected.top))).toBe(true)
})
