// P7 (the owner 11-25): the Chamfer picks its own tip offset.
//
// The tip of a V-bit turns at almost no surface speed, so a chamfer cut with the tip at the
// edge rubs rather than cuts. Dropping the tip by `t` (and moving the path out by t x tan) keeps
// the chamfer exactly where it was - the cone's contact line on the edge does not move - but the
// band that touches the metal now runs from radius rt + t x tan up to rt + (t + w) x tan.
//
// The automatic value is the smallest drop that puts the bottom of that band at
// TIP_CONTACT_FRACTION of the bit radius, never so deep that the band runs off the cone, and
// never with the tip closer than the Shank clearance to the stock's bottom. Then the real check
// decides: the same reach trim every Chamfer already goes through (P1-126: the cone against walls
// beside the edge, the head against lower floors, the part and workholding). Where the deep value
// would stop the cut somewhere a shallower one would not, the largest value that stops nothing more
// than a tip offset of zero does is taken - so a tip offset never makes the Chamfer skip a spot.
//
// A value the operator types is used as typed (the reach trim still stops the cut short where it
// would hit); when it stops more of the cut than a smaller one would, the field warns and names the
// largest value that would not.
import type { Tool } from '../../types'
import { toolHalfAngleRad } from './geometry'

/** The engaged band starts at this share of the bit radius: about 0.9 mm for a 6 mm 90 deg bit,
 *  1.9 mm for a 12.7 mm one. */
export const TIP_CONTACT_FRACTION = 0.3
/** Values are picked on this grid (the field's own step), rounded down. */
export const TIP_OFFSET_STEP_MM = 0.05
/** Two uncut lengths this close are the same stop: the offset path is a little longer or shorter. */
const SAME_UNCUT_MM = 0.25
/** Bisection rounds when the deep value stops the cut and zero does not (6 halvings of ~2 mm < the step). */
const SEARCH_ROUNDS = 6

const floorToStep = (v: number) => Math.max(0, Math.floor(v / TIP_OFFSET_STEP_MM + 1e-9) * TIP_OFFSET_STEP_MM)
const round = (v: number) => Math.round(v * 1000) / 1000

/** The deepest tip offset the bit's shape allows and the speed target asks for, before any
 *  wall or floor; null when the tool is not a pointed bit. */
export function chamferTipOffsetTarget(tool: Pick<Tool, 'diameter' | 'angleFromAxisDeg' | 'tipDiameter'>, chamferWidthMm: number): number | null {
  const angle = tool.angleFromAxisDeg
  if (!angle || !(angle > 0) || !(tool.diameter > 0)) return null
  const tan = Math.tan(toolHalfAngleRad(angle))
  if (!(tan > 1e-9)) return null
  const radius = tool.diameter / 2
  const tipRadius = Math.max(0, (tool.tipDiameter ?? 0) / 2)
  const speed = Math.max(0, (TIP_CONTACT_FRACTION * radius - tipRadius) / tan)
  // The band's top (t + w above the tip) stays on the cone.
  const cone = Math.max(0, (radius - tipRadius) / tan - Math.max(0, chamferWidthMm))
  return round(floorToStep(Math.min(speed, cone)))
}

/** What one candidate tip offset cut, after the reach trim. */
export interface TipOffsetTrial<R> {
  /** Feed length the trim left uncut (mm). */
  readonly uncutMm: number
  /** What the trim met, when it says: a wall beside the edge, a floor below it, the part, workholding. */
  readonly met: ReadonlySet<TipOffsetBlock>
  readonly result: R
}

export type TipOffsetBlock = 'wall' | 'floor' | 'part' | 'workholding' | 'stock'

/** What the Chamfer did with its tip offset; the card reads it. */
export interface ChamferTipOffsetReport {
  /** The tip offset the toolpath was built with. */
  readonly usedMm: number
  /** true = picked automatically; false = the operator's value. */
  readonly auto: boolean
  /** Auto: the speed target before walls and floors. */
  readonly targetMm?: number
  /** Auto: the value was reduced below the target. Typed: the value stops the cut where a smaller
   *  one would not. What was in the way. */
  readonly limitedBy?: readonly TipOffsetBlock[]
  /** Typed and limited: the largest tip offset that stops nothing more than zero does. */
  readonly clearMm?: number
}

/**
 * Pick the tip offset. `trial(t)` builds and trims the Chamfer at tip offset t. Every call is
 * remembered, so the caller gets back the trial it publishes and nothing is built twice.
 * Auto: one trial when nothing is in the way (the usual case); otherwise a short search.
 */
export async function resolveChamferTipOffset<R>(input: {
  readonly mode: 'auto' | 'typed'
  readonly typedMm: number
  readonly targetMm: number
  /** Deepest the tip may go before any trial (the stock bottom less the clearance), or Infinity. */
  readonly ceilingMm: number
  trial(tipOffsetMm: number): TipOffsetTrial<R> | Promise<TipOffsetTrial<R>>
}): Promise<{ trial: TipOffsetTrial<R>; report: ChamferTipOffsetReport }> {
  const memo = new Map<number, TipOffsetTrial<R>>()
  const run = async (t: number) => {
    const key = round(t)
    let hit = memo.get(key)
    if (!hit) { hit = await input.trial(key); memo.set(key, hit) }
    return hit
  }
  const auto = input.mode === 'auto'
  const ceiling = Math.max(0, Number.isFinite(input.ceilingMm) ? floorToStep(input.ceilingMm) : Number.POSITIVE_INFINITY)
  const wanted = auto ? Math.min(input.targetMm, ceiling) : Math.max(0, input.typedMm)
  const first = await run(wanted)
  const capped = auto && wanted < input.targetMm
  // A typed value deeper than the stock's bottom allows: used as typed, the field says so.
  if (!auto && wanted > ceiling && first.uncutMm <= 0) {
    return { trial: first, report: { usedMm: round(wanted), auto: false, limitedBy: ['floor'], clearMm: round(ceiling) } }
  }
  if (first.uncutMm <= 0 || wanted <= 0) {
    return { trial: first, report: report(auto, wanted, input.targetMm, capped ? ['floor'] : undefined) }
  }
  const base = await run(0)
  const clear = (t: TipOffsetTrial<R>) => t.uncutMm <= base.uncutMm + SAME_UNCUT_MM
  if (clear(first)) return { trial: first, report: report(auto, wanted, input.targetMm, capped ? ['floor'] : undefined) }
  // The deep value stops the cut where zero does not: the largest value on the grid that does not.
  let lo = 0, hi = wanted
  for (let i = 0; i < SEARCH_ROUNDS && hi - lo > TIP_OFFSET_STEP_MM; i++) {
    const mid = floorToStep((lo + hi) / 2)
    if (mid <= lo || mid >= hi) break
    if (clear(await run(mid))) lo = mid; else hi = mid
  }
  const limitedBy = [...new Set([...(capped ? ['floor' as const] : []), ...first.met])]
  if (auto) return { trial: await run(lo), report: report(true, lo, input.targetMm, limitedBy) }
  return { trial: first, report: { usedMm: wanted, auto: false, limitedBy, clearMm: round(lo) } }
}

function report(auto: boolean, used: number, target: number, limitedBy?: readonly TipOffsetBlock[]): ChamferTipOffsetReport {
  return {
    usedMm: round(used), auto,
    ...(auto ? { targetMm: round(target) } : {}),
    ...(limitedBy && limitedBy.length > 0 ? { limitedBy } : {}),
  }
}
