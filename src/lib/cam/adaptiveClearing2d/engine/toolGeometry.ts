// SPDX-License-Identifier: LGPL-2.1-or-later
// Ported from FreeCAD's Adaptive2d (src/Mod/CAM/libarea/Adaptive.cpp and Path Adaptive Python), Copyright (c) 2018 Kresimir Tusek.
// This file remains under LGPL-2.1-or-later; the rest of LienCAM is Apache-2.0 (see /NOTICE).
// Tool geometry and the optimal-load model for the adaptive-clearing engine.
//
// This is the heart of "constant cutting load": the tool is a disk POLYGON, and the
// engagement at any step is the AREA of new material the tool sweeps, per unit of
// travel. The target the steering holds is `optimalCutAreaPerDist`. FreeCAD source:
// ProcessFeature.py (referenceCutArea / fullSlotAreaPerDist / optimalCutAreaPerDist,
// genToolGeometry, getToolCuttingShape, calcCutingArea).
//
// Divergence: works in mm directly (no SCALE_FACTOR) on the double-precision clipper
// API; the FreeCAD +-1 scaled fudge factors (to avoid coincident-edge artifacts) are
// dropped -- in mm they are sub-resolution and clipper2's precision handles them.

// WO-3018: every sampling, steering, sharpening and cap number comes from the policy record.
import { ADAPTIVE_POLICY as AP } from '../../../../kernel/ops/adaptive/policy'
import {
  type Pt, type Loops, type HeldLoops,
  diskPath, capsulePath, difference, totalArea,
  intersectionHeld, emptyHeld, differenceHeld, differenceTranslatedHeld, intersectionWithHeld,
} from './clipperEngine'
import { uncutBounds } from '../../geometry/clipper/clearedIndex'

/** WO-1226. The cutting-SIDE split of one step's cut: how much of the material this step
 *  removes lies to the LEFT of the direction of travel, and how much to the RIGHT.
 *
 *  Why this exists. `cutArea` reports HOW MUCH stock the swept tool removes; it never said
 *  WHERE ON THE TOOL that removal happens. The steering search picks a heading by probing
 *  candidate angles and comparing `areaPerDist` against a target band, so two candidates
 *  that remove the SAME area -- one engaging the left of the cutter, one the right -- were
 *  indistinguishable to it. Four attempts to break that tie with a rule sitting on top of
 *  the blind measurement (WO-1198 smoothing, WO-1214 turn hold, WO-1221 hold-yield, and a
 *  bracket-only search) each traded one defect for another. This is the missing quantity.
 *
 *  The split. `from -> to` defines the travel direction u; the LEFT normal is n = perp(u)
 *  = (-u.y, u.x). Every point of the cut region is classified by the sign of (p - from).n:
 *  positive is left of travel, negative is right. The cut polygon is cut by that axis line
 *  and each half measured with the SAME convention `area` uses (absolute shoelace sum, per
 *  loop -- a cut bite, not a region), so `leftArea + rightArea` equals `area` to floating
 *  point. Both are in mm^2, like `area`; divide by the step length for a per-distance load.
 *
 *  Reading it. A full slot is symmetric about the travel axis: left == right, balance 0.
 *  A cut riding a wall on its left engages only the left of the cutter: balance +1. The
 *  mirror image is -1. Nothing here decides anything -- it is the measurement a steering
 *  rule may consult (WO-1226 ships the measurement only; no steering rule reads it yet). */
export interface CutSideSplit {
  /** Cut area lying LEFT of the travel direction (mm^2). */
  readonly leftArea: number
  /** Cut area lying RIGHT of the travel direction (mm^2). */
  readonly rightArea: number
  /** (leftArea - rightArea) / (leftArea + rightArea), in [-1, +1]; 0 when nothing is cut.
   *  +1 = the cut is entirely on the left of the tool, -1 = entirely on the right,
   *  0 = balanced about the travel axis (a full-width slot). */
  readonly sideBalance: number
}

/** What `cutArea` reports for one step. `area` / `areaPerDist` are the original contract and
 *  are unchanged by WO-1226; the `CutSideSplit` fields are that order's pure addition. */
export interface CutAreaResult extends CutSideSplit {
  /** Area of material actually removed by this step (mm^2). */
  readonly area: number
  /** That area per unit of travel -- the load the steering holds against its target. */
  readonly areaPerDist: number
}

export interface ToolGeometry {
  readonly radius: number
  /** Cut area for a full-width (100% stepover) cut, per unit distance. */
  readonly fullSlotAreaPerDist: number
  /** Target load: cut-area-per-distance the steering holds (stepOver x fullSlot). */
  readonly optimalCutAreaPerDist: number
  /** The disk polygon at a given centre. */
  disk(c: Pt): Loops
  /** Newly-swept crescent moving from -> to (cached by displacement), translated to `from`. */
  cutShape(from: Pt, to: Pt): Loops
  /** Area (and area-per-distance) of material actually cut moving from -> to given `cleared`,
   *  plus WO-1226's left/right-of-travel split of that same area (see CutSideSplit). */
  cutArea(from: Pt, to: Pt, cleared: Loops): CutAreaResult
  /** Area of the tool disk at `c` that still bites uncut material (disk minus cleared).
   *  Box-clips `cleared` via the same `clearedNear` cache cutArea uses: disk reach (r) is
   *  smaller than the crescent reach the box was sized for, so far geometry cannot bite the
   *  disk -> the SET result is identical to clipping against the whole monolith, only faster. */
  diskBite(c: Pt, cleared: Loops): number
  /** WO-439 fix 2. The same bite, but counted ONLY inside `region` -- the tool-CENTRE
   *  reachable region (processFeature's cutRegion). `diskBite` counts the whole disk, so a
   *  disk parked on the region wall counts the finishing rim beyond it: material no spiral
   *  pass can ever start on (it belongs to the finishing contour). That rim held the engage
   *  walk hostage -- it always read as an in-band bite, so the walk never honestly
   *  exhausted (step-1 census: moveForwardToCutThreshold returned false ZERO times on three
   *  fixtures). Clipping to `region` asks the honest question instead: is there uncut
   *  material HERE that a pass could actually work on? Separate entry point on purpose --
   *  `diskBite` and `cutArea` keep their exact behaviour for every other caller. */
  diskBiteIn(c: Pt, cleared: Loops, region: Loops): number
  /** WO-3339: `diskBiteIn` as an interval [lo, hi] that holds its value, from the cleared-area
   *  index; `exact()` is diskBiteIn's own number (measured on first ask, against the box the
   *  call would have clipped). Compare with biteAbove / biteBelow / biteRising, which ask for
   *  the exact number only when the threshold falls inside the interval. */
  diskBiteInProbe(c: Pt, cleared: Loops, region: Loops): BiteProbe
  cacheStats(): { hits: number; misses: number; boundClips: number }
  /** Free the wasm-held clip sets now. Safe at any time: a later query clips afresh. */
  release(): void
}

/** WO-3339: a disk bite known to lie in [lo, hi]; `exact()` is the number itself. */
export interface BiteProbe {
  readonly lo: number
  readonly hi: number
  exact(): number
}
/** A bite whose exact value is already known. */
export const exactBite = (v: number): BiteProbe => ({ lo: v, hi: v, exact: () => v })

/** `probe.exact() > t`, asking for the exact number only if `t` is inside [lo, hi]. */
export function biteAbove(p: BiteProbe, t: number): boolean {
  if (p.lo > t) return true
  if (p.hi <= t) return false
  return p.exact() > t
}
/** `probe.exact() < t`, likewise. */
export function biteBelow(p: BiteProbe, t: number): boolean {
  if (p.hi < t) return true
  if (p.lo >= t) return false
  return p.exact() < t
}
/** `bite.exact() >= prev.exact() - slack`, likewise. */
export function biteRising(bite: BiteProbe, prev: BiteProbe, slack: number): boolean {
  if (bite.lo >= prev.hi - slack) return true
  if (bite.hi < prev.lo - slack) return false
  return bite.exact() >= prev.exact() - slack
}

const dist2 = (a: Pt, b: Pt) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2

/** A step that removed nothing: zero area, and therefore no side to report. */
const NO_CUT = (): CutAreaResult => ({ area: 0, areaPerDist: 0, leftArea: 0, rightArea: 0, sideBalance: 0 })

/** WO-1226. |shoelace area| of `loop` clipped to the half-plane { p : (p - o) . n >= 0 }.
 *
 *  Sutherland-Hodgman against a single half-plane, with the shoelace accumulated as the
 *  clipped ring is emitted rather than materialised -- one pass, and no allocation at all
 *  (the emit step is written out three times instead of being a closure precisely because
 *  this runs on every steering probe). A concave loop can leave the half-plane and re-enter
 *  it; SH then joins those pieces with a zero-width bridge running along the clip line, and
 *  a zero-width bridge contributes exactly zero shoelace area, so the sum is right for any
 *  simple loop, convex or not.
 *
 *  The absolute value per loop is deliberate: it mirrors `totalArea`, the FreeCAD
 *  calcCutingArea convention this file measures cuts with (sum of |Area(poly)|, a bite and
 *  not a signed region). Because both sides use it, leftArea + rightArea == area. */
function halfPlaneAbsArea(loop: readonly Pt[], ox: number, oy: number, nx: number, ny: number): number {
  const n = loop.length
  if (n < 3) return 0
  let acc = 0
  let firstX = 0, firstY = 0, prevX = 0, prevY = 0, started = false
  let px = loop[n - 1].x, py = loop[n - 1].y
  let ps = (px - ox) * nx + (py - oy) * ny
  for (let i = 0; i < n; i++) {
    const p = loop[i]
    const cx = p.x, cy = p.y
    const cs = (cx - ox) * nx + (cy - oy) * ny
    if (cs >= 0) {
      if (ps < 0) { // entering: the crossing point joins the ring first
        const t = ps / (ps - cs), ex = px + (cx - px) * t, ey = py + (cy - py) * t
        if (started) acc += prevX * ey - ex * prevY; else { firstX = ex; firstY = ey; started = true }
        prevX = ex; prevY = ey
      }
      if (started) acc += prevX * cy - cx * prevY; else { firstX = cx; firstY = cy; started = true }
      prevX = cx; prevY = cy
    } else if (ps >= 0) { // leaving: the crossing point ends this piece, the vertex is dropped
      const t = ps / (ps - cs), ex = px + (cx - px) * t, ey = py + (cy - py) * t
      if (started) acc += prevX * ey - ex * prevY; else { firstX = ex; firstY = ey; started = true }
      prevX = ex; prevY = ey
    }
    px = cx; py = cy; ps = cs
  }
  if (!started) return 0
  acc += prevX * firstY - firstX * prevY // close the ring
  return Math.abs(acc) / 2
}

/** WO-2930: the wasm-held sets of one ToolGeometry. Every set is freed the moment it is
 *  replaced; the last ones by `release()` (processFeature, when the feature is done).
 *  Emscripten memory never shrinks, so nothing may leak.
 *  D21: freeing a set also forgets it, so a query after a free clips afresh (the same set)
 *  instead of reading a freed one. The collection backstop below, for a geometry nobody
 *  released, frees the same way: when it runs can never change a result. */
interface HeldSets { bound: HeldLoops | null; region: HeldLoops | null; empty: HeldLoops | null }
function freeHeldSets(sets: HeldSets): void {
  sets.bound?.dispose(); sets.region?.dispose(); sets.empty?.dispose()
  sets.bound = null; sets.region = null; sets.empty = null
}
const freeHeldWithGeometry = new FinalizationRegistry<HeldSets>(freeHeldSets)

/**
 * Build a ToolGeometry for a given tool radius and step-over fraction (0..1).
 * `arcTol` controls disk faceting (mm); finer = more accurate area, denser polygons.
 *
 * The displacement cache mirrors FreeCAD's getToolCuttingShape cache: the swept
 * crescent depends only on the displacement vector (to - from), which repeats
 * constantly along a pass, so we compute it once at the origin and translate.
 */
/** Pack v4 M4: when given, step load is counted on the bitmap twin of `cleared` instead of clipped. */
export interface BitmapLoad { of(cleared: Loops): { cutArea(from: Pt, to: Pt, r: number): CutAreaResult }; stats: { probes: number } }

export function createToolGeometry(radius: number, stepOver: number, arcTol = 0.02, bitmapLoad?: BitmapLoad): ToolGeometry {
  const origin: Pt = { x: 0, y: 0 }

  // referenceCutArea: disk minus disk shifted by radius/2 = crescent swept over r/2 at
  // full width. fullSlotAreaPerDist = that area / (r/2).  (ProcessFeature.py:311-322)
  const halfR = radius / 2
  const diskAtOrigin = diskPath(origin, radius, arcTol)
  const diskShifted = diskPath({ x: 0, y: halfR }, radius, arcTol)
  // Absolute sum is fine: the crescent is a single hole-free loop (FreeCAD takes
  // Area(crossing[0]) directly, ProcessFeature.py:317).
  const referenceCutArea = totalArea(difference(diskAtOrigin, diskShifted))
  const fullSlotAreaPerDist = referenceCutArea / halfR
  const optimalCutAreaPerDist = stepOver * fullSlotAreaPerDist

  // Cache the origin-anchored swept crescent, keyed by quantised displacement.
  const shapeCache = new Map<string, Loops>()
  let hits = 0, misses = 0
  const QUANT = AP.sampling.cutAreaCacheQuantMm // mm grid for the cache key

  function cutShapeAtOrigin(dx: number, dy: number): Loops {
    const key = `${Math.round(dx / QUANT)}|${Math.round(dy / QUANT)}`
    const cached = shapeCache.get(key)
    if (cached) { hits++; return cached }
    misses++
    // capsule(origin -> displacement) minus the disk at origin = the NEW crescent.
    const capsule = capsulePath(origin, { x: dx, y: dy }, radius, arcTol)
    const crescent = difference(capsule, diskAtOrigin)
    shapeCache.set(key, crescent)
    return crescent
  }

  function cutShape(from: Pt, to: Pt): Loops {
    const dx = to.x - from.x, dy = to.y - from.y
    if (dx * dx + dy * dy < QUANT * QUANT) return []
    const atOrigin = cutShapeAtOrigin(dx, dy)
    return atOrigin.map(loop => loop.map(p => ({ x: p.x + from.x, y: p.y + from.y })))
  }

  // cleared-bounded cache (FreeCAD's cleared_bounded). The engagement test below clips a
  // small swept crescent against `cleared`, but `cleared` accumulates the WHOLE machined
  // region (thousands of edges), so each clip cost grows with the job while the crescent
  // can only touch material within ~1.75 x radius of the tool. We clip `cleared` once to a
  // box around the tool and reuse that small local polygon for every query inside the box
  // -- the angle search (~12 calls per step at a fixed `from`) and the next several steps.
  // Far geometry cannot intersect the crescent, so the result is identical; only faster.
  // WO-2930: the local polygon stays in wasm memory (HeldLoops) between queries, so a
  // probe copies in only its own crescent or disk. Re-made on re-clip, freed when replaced;
  // the last ones are freed when this geometry is garbage-collected (see `held` below).
  const BOUND_HALF = radius * AP.sampling.cutAreaBoundHalfRadii   // box half-extent: larger => fewer (O(cleared)) re-clips
  const BOUND_MARGIN = radius * AP.sampling.cutAreaBoundMarginRadii // > max crescent reach from `from` (|step| + radius); keeps every reused crescent fully inside the box
  let boundRef: Loops | null = null
  let boundCx = 0, boundCy = 0
  let boundClips = 0
  // WO-3339: the box is chosen exactly as before (same reuse window, same centres), but
  // clipped only when a Clipper query needs it. A walker probe answered by the cleared-area
  // index moves the box without clipping; the next cutArea clips once at the box the old code
  // would have held, so it measures against the identical set. `heldRef/heldCx/heldCy` name
  // the box held.bound actually holds.
  let boundChosen = false
  let heldRef: Loops | null = null
  let heldCx = 0, heldCy = 0
  // The wasm-held sets: the cleared box, the region box, and the empty set a query against
  // an empty `cleared` / `region` clips with (as `difference(x, [])` did before).
  const held: HeldSets = { bound: null, region: null, empty: null }
  const emptySet = (): HeldLoops => (held.empty ??= emptyHeld())

  function boxAround(c: Pt): Loops {
    const h = BOUND_HALF
    return [[
      { x: c.x - h, y: c.y - h }, { x: c.x + h, y: c.y - h },
      { x: c.x + h, y: c.y + h }, { x: c.x - h, y: c.y + h },
    ]]
  }

  /** Choose the box a query at `c` uses (the old cache's rule, unchanged); clip nothing. */
  function chooseBox(cleared: Loops, c: Pt): void {
    if (boundRef === cleared && boundChosen &&
        Math.abs(c.x - boundCx) <= BOUND_HALF - BOUND_MARGIN &&
        Math.abs(c.y - boundCy) <= BOUND_HALF - BOUND_MARGIN) {
      return
    }
    boundChosen = true
    boundRef = cleared; boundCx = c.x; boundCy = c.y; boundClips++
  }

  /** The held clip of `cleared` to the box centred (cx, cy): the held one when it is that
   *  box, else clipped now - kept when it is the chosen box, freed after `fn` otherwise. */
  function withBox<T>(cleared: Loops, cx: number, cy: number, fn: (h: HeldLoops) => T): T {
    if (held.bound && heldRef === cleared && heldCx === cx && heldCy === cy) return fn(held.bound)
    const next = intersectionHeld(cleared, boxAround({ x: cx, y: cy }))
    if (boundRef === cleared && boundCx === cx && boundCy === cy) {
      held.bound?.dispose()
      held.bound = next
      heldRef = cleared; heldCx = cx; heldCy = cy
      return fn(next)
    }
    try { return fn(next) } finally { next.dispose() }
  }

  function clearedNear(cleared: Loops, c: Pt): HeldLoops {
    if (cleared.length === 0) return emptySet()
    chooseBox(cleared, c)
    return withBox(cleared, boundCx, boundCy, h => h)
  }

  // WO-439 fix 2: the SAME box-clip cache, for the cut region diskBiteIn clips against.
  // The region is a per-feature constant with thousands of edges; clipping the whole
  // monolith on every walker probe would cost O(region) per step. Its own cache, because
  // `cleared` grows while the region never changes -- sharing one slot would thrash.
  let regionRef: Loops | null = null
  let regionCx = 0, regionCy = 0

  function regionNear(region: Loops, c: Pt): HeldLoops {
    if (region.length === 0) return emptySet()
    if (regionRef === region && held.region &&
        Math.abs(c.x - regionCx) <= BOUND_HALF - BOUND_MARGIN &&
        Math.abs(c.y - regionCy) <= BOUND_HALF - BOUND_MARGIN) {
      return held.region
    }
    const next = intersectionHeld(region, boxAround(c))
    held.region?.dispose()
    held.region = next
    regionRef = region; regionCx = c.x; regionCy = c.y; boundClips++
    return next
  }

  function cutArea(from: Pt, to: Pt, cleared: Loops): CutAreaResult {
    const d = Math.sqrt(dist2(from, to))
    if (d === 0) return NO_CUT()
    const dx = to.x - from.x, dy = to.y - from.y
    if (dx * dx + dy * dy < QUANT * QUANT) return NO_CUT() // cutShape's empty crescent
    if (bitmapLoad) { bitmapLoad.stats.probes++; return bitmapLoad.of(cleared).cutArea(from, to, radius) }
    const shape = cutShapeAtOrigin(dx, dy)
    if (shape.length === 0) return NO_CUT()
    // Clip against only the cleared material near the tool (identical result, see above).
    // The origin crescent goes in translated to `from` (cutShape's arithmetic), unbuilt in JS.
    const cut = differenceTranslatedHeld(shape, from.x, from.y, clearedNear(cleared, from))
    // totalArea (absolute sum) is the faithful port of FreeCAD calcCutingArea
    // (ProcessFeature.py:141 sums math.fabs(Area(poly))): a cut bite, not a region.
    const area = totalArea(cut)
    // WO-1226: split that SAME `cut` by the travel axis. Pure JS over loops clipper has
    // already handed back, so there is no second traversal of `cleared` and no extra wasm
    // call: `area` and `areaPerDist` above are computed exactly as before, and the added
    // cost is one O(vertices of `cut`) pass -- well under the marshalling `difference`
    // already paid to produce those same vertices. (Planning cost measured on the WO-1221
    // corpus census, reported in the order.)
    let leftArea = 0, rightArea = 0
    if (area > 0) {
      const nx = -(to.y - from.y) / d, ny = (to.x - from.x) / d // LEFT normal of travel
      for (const loop of cut) {
        leftArea += halfPlaneAbsArea(loop, from.x, from.y, nx, ny)
        rightArea += halfPlaneAbsArea(loop, from.x, from.y, -nx, -ny)
      }
    }
    const sum = leftArea + rightArea
    return {
      area, areaPerDist: area / d,
      leftArea, rightArea,
      sideBalance: sum > 0 ? (leftArea - rightArea) / sum : 0,
    }
  }

  function diskBite(c: Pt, cleared: Loops): number {
    // disk(c) minus cleared, but cleared box-clipped to the local rect (identical result,
    // see clearedNear). Same box cache cutArea uses; disk reach r < crescent reach.
    const bite = differenceHeld(diskPath(c, radius, arcTol), clearedNear(cleared, c))
    return totalArea(bite)
  }

  function diskBiteIn(c: Pt, cleared: Loops, region: Loops): number {
    return diskBiteInProbe(c, cleared, region).exact()
  }

  function diskBiteInProbe(c: Pt, cleared: Loops, region: Loops): BiteProbe {
    // disk ∩ region first (cheap: both small once the region is box-clipped), then minus
    // the locally clipped cleared -- same set as clipping against the monoliths, faster.
    const reach = intersectionWithHeld(diskPath(c, radius, arcTol), regionNear(region, c))
    if (reach.length === 0) return exactBite(0)
    if (cleared.length === 0) return exactBite(totalArea(differenceHeld(reach, emptySet())))
    // WO-3339: the box this query measures against, chosen as before; the cleared-area index
    // bounds the bite without clipping it, and the exact number (if a caller's threshold
    // falls inside the bound) is measured against that same box.
    chooseBox(cleared, c)
    const cx = boundCx, cy = boundCy
    const measure = (): number => withBox(cleared, cx, cy, h => totalArea(differenceHeld(reach, h)))
    const b = uncutBounds(reach, cleared, radius / 2, [cx - BOUND_HALF, cy - BOUND_HALF, cx + BOUND_HALF, cy + BOUND_HALF])
    if (!b) return exactBite(measure())
    if (b.exactZero) return exactBite(0)
    let exact: number | null = null
    return { lo: b.lo, hi: b.hi, exact: () => (exact ??= measure()) }
  }

  const geometry: ToolGeometry = {
    radius,
    fullSlotAreaPerDist,
    optimalCutAreaPerDist,
    disk: (c: Pt) => diskPath(c, radius, arcTol),
    cutShape,
    cutArea,
    diskBite,
    diskBiteIn,
    diskBiteInProbe,
    cacheStats: () => ({ hits, misses, boundClips }),
    release: () => { freeHeldSets(held); heldRef = null; regionRef = null },
  }
  freeHeldWithGeometry.register(geometry, held)
  return geometry
}
