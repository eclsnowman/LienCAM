// @vitest-environment node
//
// P1-65 (tray Waterline stay-down tries): on the stock's own lattice the local copy's probe is half a
// cell wide, and readTops reads the one column under it directly. It must still answer exactly what
// roofTopZ answers per column centre: on the lattice, a hair off it, with a wider probe a third of a
// cell off it (the scan it falls back to), and off the stock's edges.
import { describe, expect, it } from 'vitest'
import { linkRuntime } from '../../lib/cam/operationManifest'
import { createStockState } from '../../lib/cam/stockState'

const BOX = { minX: 0, minY: 0, minZ: 0, maxX: 30, maxY: 30, maxZ: 10 }
const BALL = { kind: 'ball' as const, diameter: 6 }

function field() {
  const remaining = createStockState(BOX, 0.1)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++)
    remaining.topZ[j * remaining.nx + i] = 5 + Math.sin(i * 0.07) * Math.cos(j * 0.05)
  const runtime = linkRuntime(), stock = runtime.stock({ remaining }, BALL)!
  // Cuts left pending in the deferred replay: the window read must see them.
  runtime.remove(stock, { x0: 4, y0: 10, z0: 4.2, x1: 24, y1: 12, z1: 4.6 }, BALL)
  runtime.remove(stock, { x0: 12, y0: 3, z0: 3.9, x1: 13, y1: 25, z1: 4.1 }, BALL)
  return stock
}

describe('LinkRuntime.readTops with the half-cell lattice probe equals roofTopZ per column', () => {
  for (const [name, window, diameter] of [
    ['on the lattice', { minX: 2.0, minY: 6.0, nx: 120, ny: 90, cell: 0.1 }, 0.05],
    ['a hair off the lattice', { minX: 2.0 + 1e-12, minY: 6.0 - 1e-12, nx: 120, ny: 90, cell: 0.1 }, 0.05],
    ['a wider probe a third of a cell off the lattice (the scan)', { minX: 2.033, minY: 5.967, nx: 120, ny: 90, cell: 0.1 }, 0.15],
    ['on the lattice, off the stock edges', { minX: -1.5, minY: 24.0, nx: 330, ny: 80, cell: 0.1 }, 0.05],
  ] as const) it(name, () => {
    const runtime = linkRuntime(), stock = field()
    expect(runtime.readTops).toBeDefined()
    const mask = new Uint8Array(window.nx * window.ny).map((_, k) => (k % 7 === 3 ? 0 : 1))
    const bulk = runtime.readTops!(stock, window, diameter, mask)
    const reference = field()
    let standing = 0
    for (let j = 0; j < window.ny; j++) for (let i = 0; i < window.nx; i++) {
      const k = j * window.nx + i
      if (!mask[k]) { expect(bulk[k]).toBeNaN(); continue }
      const x = window.minX + (i + 0.5) * window.cell, y = window.minY + (j + 0.5) * window.cell
      const one = runtime.roofTopZ!(reference, { x0: x, y0: y, z0: 0, x1: x, y1: y, z1: 0 }, diameter)
      if (Number.isNaN(one)) expect(bulk[k]).toBeNaN()
      else { standing++; expect(bulk[k]).toBe(Math.fround(one)) }
    }
    expect(standing).toBeGreaterThan(3000)
  })
})
