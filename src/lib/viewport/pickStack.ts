// WO-3377: what lies under the pointer, in order, and click-cycling through it. The viewport lists
// every item a click at a point could pick (a part, a stock, a loop while a loop pick is armed, a
// face while a face pick is armed), nearest first, with the item a plain click picks today always
// first. "Select other" shows that list; clicking again at the same spot moves to the next item in
// it. An item keeps its exact identity (the part or stock id, the loop id, the solid and face index)
// from the list to whatever receives it.

/** The face or edge of a solid a B-rep pick reports (CNCViewport's brep pick callback shape). */
export interface BrepPickSelection {
  readonly geoId: string
  readonly kind: 'face' | 'edge'
  readonly index: number
  readonly surfaceType?: number
  readonly isModelFace?: boolean
}

export type PickCandidate =
  | { readonly kind: 'part'; readonly id: string }
  | { readonly kind: 'stock'; readonly id: string }
  | { readonly kind: 'loop'; readonly id: string }
  | { readonly kind: 'brep'; readonly sel: BrepPickSelection }

/** One identity string per item: two entries with the same key are the same item. */
export function pickKey(c: PickCandidate): string {
  return c.kind === 'brep' ? `brep:${c.sel.geoId}|${c.sel.kind}|${c.sel.index}` : `${c.kind}:${c.id}`
}

/** The list with repeats removed, first place kept. */
export function uniqueCandidates(list: readonly (PickCandidate | null | undefined)[]): PickCandidate[] {
  const seen = new Set<string>()
  const out: PickCandidate[] = []
  for (const c of list) {
    if (!c) continue
    const key = pickKey(c)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(c)
  }
  return out
}

/** One ray hit in plain selection, as the viewport reads it (CNCViewport's ViewportPickHit). */
export interface StackHit {
  readonly partId: string | null
  readonly stock: { readonly stockId: string; readonly movable: boolean } | null
}

/** Plain selection's list under the pointer: every part the ray meets (nearest first), then every
 *  stock a click there may select. Parts come before stocks because a click prefers geometry
 *  (resolveViewportPick), so the first entry is what a plain click selects today. */
export function selectionStack(hits: readonly StackHit[], allowNonMovableStockTarget: boolean): PickCandidate[] {
  const parts = hits.flatMap(h => (h.partId ? [{ kind: 'part' as const, id: h.partId }] : []))
  const stocks = hits.flatMap(h => (h.stock && (h.stock.movable || allowNonMovableStockTarget) ? [{ kind: 'stock' as const, id: h.stock.stockId }] : []))
  return uniqueCandidates([...parts, ...stocks])
}

/** How far (window pixels) a second click may land from the first and still be "the same spot". */
export const PICK_CYCLE_PX = 4

/** The last click that picked from a list: where it was, the list it saw, which entry it took, and
 *  whether that click turned its entry on (a toggling pick). */
export interface PickCycle {
  readonly x: number
  readonly y: number
  readonly keys: string
  readonly index: number
  readonly turnedOn: boolean
}

/** Which entry a click at (x, y) takes: the next one after the last click's when it lands on the
 *  same spot and sees the same list of two or more; else the first. `cycled` says it moved on. */
export function cycleStep(prev: PickCycle | null, x: number, y: number, stack: readonly PickCandidate[]): { index: number; cycled: boolean; keys: string } {
  const keys = stack.map(pickKey).join('\n')
  const same = prev !== null && stack.length > 1 && prev.keys === keys && Math.hypot(prev.x - x, prev.y - y) <= PICK_CYCLE_PX
  return same ? { index: (prev.index + 1) % stack.length, cycled: true, keys } : { index: 0, cycled: false, keys }
}

/** One face the ray meets, as the floor preference reads it: facing the camera or away, its world
 *  normal's Z, and the world height where the ray meets it. */
export interface RayFaceHit {
  readonly front: boolean
  readonly normalZ: number
  readonly z: number
}

const LEVEL = 0.999
const BELOW = 1e-3

/** Pick on part for a Pocket or Adaptive, which want the floor of a cavity: the view shows the part
 *  through its own stock and top, so a click on the pocket floor often lands, along the ray, on the
 *  top face first (the ray enters the rim, leaves through the pocket wall, then meets the floor).
 *  When the nearest hit is an upward level face and the ray later reaches a lower upward level face
 *  from above (a recessed floor), the floor is the face under the cursor the person meant.
 *  Returns the index in `hits` (nearest first) the click should take; 0 keeps the nearest. */
export function recessedFloorHit(hits: readonly RayFaceHit[]): number {
  const first = hits[0]
  if (!first || !first.front || first.normalZ < LEVEL) return 0
  for (let i = 1; i < hits.length; i++) {
    const h = hits[i]
    if (h.front && h.normalZ >= LEVEL && h.z < first.z - BELOW) return i
  }
  return 0
}
