// P5-2: the variable-radius fields a saved Fillet feature carries, and the part
// of a FilletRequest they become. A constant fillet carries none of them, so
// its saved payload and its request stay exactly what they were.
//
// The law is linear along each picked edge: `radius` at the edge's Start end,
// `radiusEnd` at its End end. Which end is Start is decided the same way by
// every route (Model preview, saved replay, headless CAM): see
// `filletStartEnd` below, used for solid edges (worker/variableFillet.ts) and STL
// edges (stlFilletShape) alike. `flip` swaps Start and End on every edge.

export interface FilletShapeFields {
  /** absent = constant radius; present = the radius at each edge's End, mm */
  radiusEnd?: number
  /** swap which end of each edge takes `radius` */
  flip?: boolean
}

/** True when a payload or request asks for a variable radius. */
export function isVariableFillet(p: FilletShapeFields): p is FilletShapeFields & { radiusEnd: number } {
  return typeof p.radiusEnd === 'number'
}

/** Just the variable fields of a payload (none for a constant fillet). */
export function filletShapeOf(p: FilletShapeFields): FilletShapeFields {
  if (!isVariableFillet(p)) return {}
  return { radiusEnd: p.radiusEnd, ...(p.flip === true ? { flip: true } : {}) }
}

type V3 = { x: number; y: number; z: number }

const END_TOL = 1e-6

/**
 * Which of an edge's two ends is its Start: the lower one (smaller Z, then Y,
 * then X), so a standing edge starts at its foot; `flip` swaps them. Pure, and
 * independent of the kernel's edge orientation and enumeration order.
 */
export function filletStartEnd(a: V3, b: V3, flip: boolean): { start: V3; end: V3 } {
  const lowerA = Math.abs(a.z - b.z) > END_TOL ? a.z < b.z
    : Math.abs(a.y - b.y) > END_TOL ? a.y < b.y
      : a.x <= b.x
  const [start, end] = lowerA ? [a, b] : [b, a]
  return flip ? { start: end, end: start } : { start, end }
}

