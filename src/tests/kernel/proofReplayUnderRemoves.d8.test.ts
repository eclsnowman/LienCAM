// P1 D8 (S1): Full Suite scallop rapid descent 0.066 mm into stock (#901 witness).
// The finish linker's proof replay lowered a 0.1 mm column whose centre the
// cutter reached (r 2.9986 < 3) while stock beyond the cutter in the same cell
// stood at the raw top; the later descent was proved on that column. The proof
// replay must never store a top below the real stock anywhere in a cell.
import { expect, it } from 'vitest'
import '../../lib/cam/operationManifest'
import { underRemovingReplay } from '../../kernel/linking/finishLinker3d'
import { ZDexelField, removeSweep } from '../../cam3d/stock'

it('the proof replay keeps every column at or above the real stock in its cell (witness cut)', () => {
  const top = 9, R = 3, x = -20.148633602542212, y0 = -3.6988787878787903, y1 = -1.2496212121212125, z = 4
  const field = ZDexelField.fromBox({ minX: -35, minY: -35, minZ: 0, maxX: 35, maxY: 35, maxZ: top }, 0.1)
  const { cutter, lift } = underRemovingReplay({ kind: 'ball', diameter: 2 * R }, field.cell)
  removeSweep(field, { x0: x, y0, z0: z + lift, x1: x, y1, z1: z + lift }, cutter as never)
  // Real stock after the witness cut, at any point: the ball's lower surface.
  const real = (px: number, py: number) => {
    const d = Math.hypot(px - x, py < y0 ? y0 - py : py > y1 ? py - y1 : 0)
    return d >= R ? top : Math.min(top, z + R - Math.sqrt(R * R - d * d))
  }
  let checked = 0
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const cx = field.originX + (i + 0.5) * field.cell, cy = field.originY + (j + 0.5) * field.cell
    if (Math.abs(cx - x) > R + 0.2 || cy < y0 - R - 0.2 || cy > y1 + R + 0.2) continue
    let highest = -Infinity
    for (let a = 0; a <= 4; a++) for (let b = 0; b <= 4; b++) highest = Math.max(highest, real(cx + (a / 4 - 0.5) * field.cell, cy + (b / 4 - 0.5) * field.cell))
    expect(field.top[j * field.nx + i], `column ${cx.toFixed(2)},${cy.toFixed(2)}`).toBeGreaterThanOrEqual(highest - 1e-4)
    checked++
  }
  expect(checked).toBeGreaterThan(1000)
  // The witness column itself: the real cutter would have stored 6.909 here.
  const i = Math.floor((-17.125 - field.originX) / field.cell), j = Math.floor((-2.625 - field.originY) / field.cell)
  expect(field.top[j * field.nx + i]).toBe(top)
})
