import type { IrMove } from './ir'
import { linkRuntime, type CutterSpec, type LinearSweep, type StockField } from './runtime'

/** D8 / ST3 / E1: a landing covers whole cells, even on a fine field.
 * Grow a ball about its centre, not its tip: radial inflation alone leaves
 * the bottom unpadded. The extra 0.01 mm is clearance, never intrusion tolerance. */
export function landingIntrusion(stock: StockField, move: LinearSweep, cutter: CutterSpec): number {
  const pad = stock.cell + .01
  const envelope: CutterSpec = cutter.kind === 'vbit'
    ? { ...cutter, diameter: cutter.diameter + 2 * pad, tipDiameter: (cutter.tipDiameter ?? 0) + 2 * pad }
    : { ...cutter, diameter: cutter.diameter + 2 * pad }
  return linkRuntime().intrusion(stock, { ...move, z0: move.z0 - pad, z1: move.z1 - pad }, envelope).intrusionMm
}

/** Retain the requested endpoint and cutting entry. The rapid above an unproved tail ends at
 * the full-envelope clearance boundary. Below it, only the depth the bare cutter would cut is an
 * entry into material at the plunge rate (spec H2); the band only the cell uncertainty touches
 * may skim at most one cell, so it feeds at the cutting feed like any cut that may touch (spec
 * FD3, Architect 11-13 ruling 1). Call before pricing so a higher proved hop can still win on
 * actual time. */
export function proveRapidLandings(from: { x: number; y: number; z: number }, moves: readonly IrMove[],
  stock: StockField, cutter: CutterSpec, plungeRate: number, feedRate?: number): IrMove[] {
  const result: IrMove[] = []
  const runtime = linkRuntime()
  let a = from
  for (const b of moves) {
    if (b.t === 'rapid' && b.z < a.z) {
      const segment = { x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z }
      const intrusion = landingIntrusion(stock, segment, cutter)
      if (intrusion > 0) {
        const vertical = a.x === b.x && a.y === b.y
        const z = b.z + intrusion + 1e-6
        if (vertical && z < a.z) result.push({ ...b, z })
        const bare = runtime.intrusion(stock, segment, cutter).intrusionMm
        const entryZ = bare > runtime.intrusionToleranceMm ? b.z + bare + 1e-6 : b.z
        const top = vertical ? Math.min(z, a.z) : a.z
        if (vertical && feedRate !== undefined && feedRate > plungeRate && entryZ < top - 1e-9) {
          result.push({ ...b, z: entryZ, t: 'feed', role: 'plunge', f: feedRate, entersMaterial: true, linkPhase: undefined })
          if (entryZ > b.z + 1e-9) result.push({ ...b, t: 'feed', role: 'plunge', f: plungeRate, entersMaterial: true, linkPhase: undefined })
        } else result.push({ ...b, t: 'feed', role: 'plunge', f: plungeRate, entersMaterial: true, linkPhase: undefined })
        a = b
        continue
      }
    }
    result.push(b)
    a = b
  }
  return result
}
