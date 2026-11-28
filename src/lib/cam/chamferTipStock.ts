// P1-129 (owner 11-25 21:35Z): "a V-bit chamfer cutting full depth into material no earlier op removed
// (e.g. holes not pocketed/bored first) must be FLAGGED to the user: V tip has ~zero surface speed. OK for
// light engraving/soft stock, a problem in aluminum."
//
// A reading only: the moves are never changed. It walks the Chamfer's cutting moves and asks, at each
// point of the tip's path, whether material is still standing above the tip there - in what the earlier
// operations of the setup left (the replayed remaining stock), or, when nothing precedes the Chamfer, in
// the stock as loaded. Each such stretch is laid on the nearest selected loop, so the card can name the
// holes (or outlines) whose edge the tip is pushed into solid stock.
import { toolpathMovesToLinearSweeps } from '../../cam3d/rough/replayStock'
import type { StockState } from './stockState'
import type { LoopData, ToolpathMove } from './types'

/** What the reading found: the loops whose tip cut runs into uncut material, and how far in total. */
export interface ChamferTipIntoStock {
  /** Loop ids, in the order the payload lists them. */
  readonly loopIds: readonly string[]
  /** Total tip path in uncut material, mm. */
  readonly uncutMm: number
}

export interface ChamferTipStockInput {
  readonly moves: readonly ToolpathMove[]
  /** The loops the Chamfer cuts (closed, selected). */
  readonly loops: readonly LoopData[]
  /** What the earlier operations left (WO-1582); preferred when present. */
  readonly remainingStock?: StockState
  /** The stock as loaded; read only when nothing precedes this operation. */
  readonly stockBlock?: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }
  readonly noEarlierOperations?: boolean
}

/** A loop is named only when at least this much of its tip path runs in material (entry crumbs are not). */
export const TIP_UNCUT_MIN_MM = 1
/** The tip counts as in material when stock stands at least this far above it. */
const TIP_COVER_MM = 0.01
/** Tip path sample spacing, mm. */
const SAMPLE_MM = 0.25

function usable(stock: StockState | undefined): stock is StockState {
  return !!stock && stock.resolutionMm > 0 && stock.nx > 0 && stock.ny > 0 && stock.topZ?.length === stock.nx * stock.ny &&
    [stock.bounds.minX, stock.bounds.minY, stock.bounds.maxX, stock.bounds.maxY, stock.bottomZ].every(Number.isFinite)
}

/**
 * The lowest material top around (x, y): the cell under the point and its eight neighbours. A tip on
 * the edge of a bored hole has air on the hole's side and is not in material; a tip in an uncut hole
 * has material all round. Outside the stock is air.
 */
function materialTopFrom(input: ChamferTipStockInput): ((x: number, y: number) => number) | undefined {
  const stock = input.remainingStock
  if (usable(stock)) {
    const cell = stock.resolutionMm
    return (x, y) => {
      const ci = Math.floor((x - stock.bounds.minX) / cell)
      const cj = Math.floor((y - stock.bounds.minY) / cell)
      let low = Number.POSITIVE_INFINITY
      for (let j = cj - 1; j <= cj + 1; j++) {
        for (let i = ci - 1; i <= ci + 1; i++) {
          if (i < 0 || j < 0 || i >= stock.nx || j >= stock.ny) return Number.NEGATIVE_INFINITY
          const top = stock.topZ[j * stock.nx + i]
          low = Math.min(low, top > stock.bottomZ ? top : Number.NEGATIVE_INFINITY)
        }
      }
      return low
    }
  }
  // Earlier operations exist but none could be replayed: what they removed is unknown, so say nothing.
  const block = input.stockBlock
  if (!input.noEarlierOperations || !block) return undefined
  if (![block.min.x, block.min.y, block.max.x, block.max.y, block.max.z].every(Number.isFinite)) return undefined
  return (x, y) => (x > block.min.x && x < block.max.x && y > block.min.y && y < block.max.y ? block.max.z : Number.NEGATIVE_INFINITY)
}

function distanceToLoop(x: number, y: number, loop: LoopData): number {
  const pts = loop.points
  let best = Number.POSITIVE_INFINITY
  const n = pts.length
  const segments = loop.closed ? n : n - 1
  for (let k = 0; k < segments; k++) {
    const a = pts[k]
    const b = pts[(k + 1) % n]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0
    const ex = a.x + t * dx - x
    const ey = a.y + t * dy - y
    best = Math.min(best, ex * ex + ey * ey)
  }
  return Math.sqrt(best)
}

/**
 * The loops whose Chamfer tip runs through material no earlier operation removed, or undefined when
 * none does (or the stock is not known well enough to say).
 */
export function chamferTipIntoStock(input: ChamferTipStockInput): ChamferTipIntoStock | undefined {
  const topAt = materialTopFrom(input)
  if (!topAt || input.loops.length === 0) return undefined
  const sweeps = toolpathMovesToLinearSweeps(input.moves, 0.01)
  const boxes = input.loops.map(loop => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const p of loop.points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y) }
    return { minX, minY, maxX, maxY }
  })
  const nearestLoop = (x: number, y: number): number => {
    // the box test only orders the work; the nearest loop by distance decides
    let best = -1
    let bestD = Number.POSITIVE_INFINITY
    for (let k = 0; k < input.loops.length; k++) {
      const b = boxes[k]
      const boxD = Math.max(b.minX - x, 0, x - b.maxX) + Math.max(b.minY - y, 0, y - b.maxY)
      if (boxD / Math.SQRT2 >= bestD) continue
      const d = distanceToLoop(x, y, input.loops[k])
      if (d < bestD) { bestD = d; best = k }
    }
    return best
  }
  const uncut = new Float64Array(input.loops.length)
  let total = 0
  for (const s of sweeps) {
    const len = Math.hypot(s.x1 - s.x0, s.y1 - s.y0, s.z1 - s.z0)
    if (!(len > 0)) continue
    const steps = Math.max(1, Math.ceil(len / SAMPLE_MM))
    const piece = len / steps
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps
      const x = s.x0 + (s.x1 - s.x0) * t
      const y = s.y0 + (s.y1 - s.y0) * t
      const z = s.z0 + (s.z1 - s.z0) * t
      if (!(topAt(x, y) >= z + TIP_COVER_MM)) continue
      const loop = nearestLoop(x, y)
      if (loop < 0) continue
      uncut[loop] += piece
      total += piece
    }
  }
  const loopIds = input.loops.filter((_, k) => uncut[k] >= TIP_UNCUT_MIN_MM).map(loop => loop.id)
  if (loopIds.length === 0) return undefined
  return { loopIds, uncutMm: Math.round(total * 10) / 10 }
}

/** The console line (one per generation). Named loops by name; the rest counted. */
export function chamferTipConsoleLine(found: ChamferTipIntoStock, loops: readonly LoopData[]): string {
  const named = found.loopIds.map(id => loops.find(loop => loop.id === id)?.name?.trim()).filter((name): name is string => !!name)
  const where = named.length === found.loopIds.length
    ? named.map(name => `"${name}"`).join(', ')
    : `${found.loopIds.length} ${found.loopIds.length === 1 ? 'edge' : 'edges'}`
  return `Chamfer: the tip cuts full depth into uncut material at ${where} (${found.uncutMm} mm). ` +
    'A V tip barely cuts there: pocket, bore or drill it first, or keep to light cuts in soft material.'
}
