import { linkRuntime, type CutterSpec, type StockField } from './runtime'
import { standoffMm } from './standoffs'

type Point = { x: number; y: number; z: number }

/** H1/E1: shorten only an axial air approach, using preceding stock removal.
 * The caller retains the original cutting entry below the returned point. */
export function clearedAirDescent(from: Point, to: Point, stock: StockField | undefined,
  cutter: CutterSpec, options: { minimumZ?: number; proofMarginMm?: number; clearedArrival?: Point } = {}): Point | undefined {
  if (!stock || from.x !== to.x || from.y !== to.y || to.z >= from.z) return
  const runtime = linkRuntime()
  const margin = options.proofMarginMm ?? (stock.cell > .05 ? stock.cell * Math.SQRT1_2 : 0)
  // A flat envelope reads the highest material under the complete footprint,
  // including coarse-column uncertainty, for every supported cutter profile.
  const envelope = { kind: 'flat' as const, diameter: cutter.diameter + 2 * margin }
  const sweep = (z: number) => ({ x0: from.x, y0: from.y, z0: from.z,
    x1: to.x, y1: to.y, z1: z })
  const prior = options.clearedArrival
  const certified = prior && prior.x === to.x && prior.y === to.y ? prior.z : Infinity
  // An exact preceding full-cutter pose also bounds the material surface.
  // It must not be inflated back into the rim left by chord under-removal.
  const queried = runtime.intrusion(stock, sweep(to.z), envelope).materialTopZ
  const material = Math.min(Number.isFinite(queried) ? queried : Infinity, certified)
  if (!Number.isFinite(material)) return
  const z = Math.max(to.z, material + standoffMm('material_top'), options.minimumZ ?? -Infinity)
  if (z >= from.z || (z < certified && runtime.intrusion(stock, sweep(z), envelope).intrusionMm > 0)) return
  return { x: to.x, y: to.y, z }
}
