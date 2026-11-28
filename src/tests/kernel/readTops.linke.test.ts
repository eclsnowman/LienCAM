// @vitest-environment node
//
// Architect 11-18 (YES for the LinkRuntime bulk read): readTops answers, for every column of a
// window, exactly what roofTopZ answers for the point sweep at that column's centre, with cuts
// still pending in the deferred replay, so the cutting bridge's local stock copy reads the same.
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

describe('LinkRuntime.readTops equals roofTopZ per column', () => {
  for (const [name, window, diameter] of [
    ['aligned', { minX: 2.0, minY: 6.0, nx: 120, ny: 90, cell: 0.1 }, 0.1 * Math.SQRT2 * 1.001],
    ['offset, wider probe, off the stock edge', { minX: -1.23, minY: 17.77, nx: 80, ny: 160, cell: 0.1 }, 0.35],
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
    expect(standing).toBeGreaterThan(5000)
  })
})
