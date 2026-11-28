// LATER-13 row B: the per-vertex colours of the heightmap stock's top surface while Deviation is
// on, from the part map (src/lib/simulation/livePartMap.ts). Same classes, colours and paling as
// the end check's overlay (deviationOverlay.ts): within tolerance solid, stock left and gouge
// paling toward white as they shrink, at most a third of the way, over the colour scale. Each
// changed cell costs two compares and a table read; no Three.js object is made per cell.
import { Color, SRGBColorSpace } from 'three'
import type { LivePartMap } from '../simulation/livePartMap'
import type { LiveDeviationStyle } from '../simulation/liveDeviation'
import type { StockSimCellBox } from './stockSimMesh'

/** Steps of paling between "at the scale or more" (vivid) and "nothing" (palest). */
export const LIVE_PALE_STEPS = 32

/** Linear RGB triples, ready for a colour attribute. */
export interface LiveColourTable {
  readonly stock: Float32Array
  readonly match: Float32Array
  /** LIVE_PALE_STEPS + 1 triples: index 0 = palest (no amount), the last = vivid (scale or more). */
  readonly gouge: Float32Array
  readonly residual: Float32Array
  readonly scaleMm: number
}

function paled(hex: string, steps: number): Float32Array {
  const out = new Float32Array((steps + 1) * 3), hsl = { h: 0, s: 0, l: 0 }
  for (let s = 0; s <= steps; s++) {
    const color = new Color(hex)
    // deviationOverlay: pale = 0.33 * (1 - min(1, |amount| / scale)) in display lightness.
    const pale = 0.33 * (1 - s / steps)
    color.getHSL(hsl, SRGBColorSpace)
    color.setHSL(hsl.h, hsl.s, hsl.l + (1 - hsl.l) * pale, SRGBColorSpace)
    out.set([color.r, color.g, color.b], s * 3)
  }
  return out
}
export function liveColourTable(style: LiveDeviationStyle, stockColour: number): LiveColourTable {
  const stock = new Color(stockColour), match = new Color(style.colours.match)
  return Object.freeze({
    stock: Float32Array.of(stock.r, stock.g, stock.b),
    match: Float32Array.of(match.r, match.g, match.b),
    gouge: paled(style.colours.gouge, LIVE_PALE_STEPS),
    residual: paled(style.colours.residual, LIVE_PALE_STEPS),
    scaleMm: Math.max(0.001, style.scaleMm),
  })
}

function put4(out: Float32Array, cell: number, src: Float32Array, at: number): void {
  const r = src[at], g = src[at + 1], b = src[at + 2]
  for (let v = cell * 12, end = v + 12; v < end; v += 3) { out[v] = r; out[v + 1] = g; out[v + 2] = b }
}

/**
 * Write the colour of every cell in `box` (4 top corners each, as stockSimMesh lays them out)
 * from its height. `mapIndexOf` maps a cell to its part-map cell when the mesh grid is not the
 * map's (the fine detail window); a negative index draws the stock colour. Returns how many of
 * the written cells are a gouge.
 */
export function writeLiveDeviationColours(
  map: LivePartMap, table: LiveColourTable, heights: ArrayLike<number>, nx: number,
  box: StockSimCellBox, out: Float32Array, mapIndexOf?: (cell: number) => number,
): number {
  const { gougeBelowZ, residualAboveZ, floorZ } = map
  const steps = LIVE_PALE_STEPS, perMm = steps / table.scaleMm
  let gouges = 0
  for (let iy = box.iy0; iy <= box.iy1; iy++) {
    for (let ix = box.ix0, cell = iy * nx + box.ix0; ix <= box.ix1; ix++, cell++) {
      const m = mapIndexOf ? mapIndexOf(cell) : cell
      const z = heights[cell]
      if (m < 0 || !(z === z)) { put4(out, cell, table.stock, 0); continue }
      if (z < gougeBelowZ[m]) {
        gouges++
        put4(out, cell, table.gouge, 3 * Math.min(steps, Math.round((floorZ[m] - z) * perMm)))
      } else if (z > residualAboveZ[m]) {
        put4(out, cell, table.residual, 3 * Math.min(steps, Math.round((z - floorZ[m]) * perMm)))
      } else put4(out, cell, table.match, 0)
    }
  }
  return gouges
}

/** For a mesh on another grid (cell centres x0 + (i + 0.5) cell): each of its cells' part-map
 *  cell, -1 off the map. */
export function liveMapIndexOn(map: LivePartMap, x0: number, y0: number, cellMm: number, nx: number, ny: number): Int32Array {
  const g = map.grid, index = new Int32Array(nx * ny)
  for (let iy = 0; iy < ny; iy++) {
    const j = Math.floor((y0 + (iy + 0.5) * cellMm - g.y0) / g.cellMm)
    for (let ix = 0; ix < nx; ix++) {
      const i = Math.floor((x0 + (ix + 0.5) * cellMm - g.x0) / g.cellMm)
      index[iy * nx + ix] = i >= 0 && i < g.nx && j >= 0 && j < g.ny ? j * g.nx + i : -1
    }
  }
  return index
}
