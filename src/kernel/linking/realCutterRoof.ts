// The roof the REAL cutter meets along a join's own line (#1407, Architect 11-19): how far the cutter, swept at height
// z from `from` to `to`, would sink into stock, added to z. It is the cutter's own shape at the join's own footprint,
// not a flat cylinder that also sees a wall top beside the step. The one implementation: the finish microhop
// (finishHop, its `ground`) and the 3D Adaptive fed low join (adaptiveLinker) both call it.
import { linkRuntime, type CutterSpec, type StockField } from './runtime'

export function realCutterRoofZ(
  stock: StockField,
  from: { x: number; y: number },
  to: { x: number; y: number },
  z: number,
  cutter: CutterSpec,
): number {
  const sink = linkRuntime().intrusion(stock, { x0: from.x, y0: from.y, z0: z, x1: to.x, y1: to.y, z1: z }, cutter).intrusionMm
  return z + Math.max(0, sink)
}
