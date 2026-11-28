// Shop QA 11-27 (finding 2): a Section at Z is the part's SOLID cross-section at one height. Its
// 'contour' loops are the outline of the material there and its 'hole' loops are the openings in
// it (a pocket, a through hole). Pocket and Adaptive clear INSIDE a boundary and keep its islands,
// so handed the section as it was drawn they cleared the plate's whole outline down to the section
// and kept the pocket: the part was cut away. For a clearing operation the openings are the
// regions to clear, and material inside an opening (a boss standing in the pocket) is an island.
// A material outline that lies in no opening is the part itself and is never a region.

/** The loop fields this reads; the rest ride through unchanged. */
export interface SectionLoop {
  readonly id: string
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>
  readonly closed: boolean
  readonly type: string
}

export interface SectionClearing<T extends SectionLoop> {
  /** Every loop, with the section's loops recast for clearing and the part's outline left out. */
  readonly loops: T[]
  /** Picked section loops (all of them when nothing is picked) that are openings to clear. */
  readonly openings: number
  /** Picked section loops at all: 0 means the operation does not cut a section. */
  readonly picked: number
}

function inside(p: { x: number; y: number }, poly: SectionLoop['points']): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

const area = (pts: SectionLoop['points']) => {
  let a = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length]
    a += p.x * q.y - q.x * p.y
  }
  return Math.abs(a / 2)
}

/** Recast a section's loops for Pocket or Adaptive: each opening ('hole') becomes a region to clear
 *  ('contour'), material inside an opening becomes its island ('hole'), and material inside no
 *  opening (the part's own outline) is dropped, so it can never be cleared. Loops on other layers
 *  pass through untouched. `onSection` says which loops a Section at Z landed; `picked` is the
 *  operation's loop list (empty = all loops). */
export function sectionLoopsForClearing<T extends SectionLoop>(
  loops: readonly T[],
  onSection: (loop: T) => boolean,
  picked: readonly string[],
): SectionClearing<T> {
  const chosen = (l: T) => picked.length === 0 || picked.includes(l.id)
  const section = loops.filter(l => onSection(l) && l.closed && l.points.length >= 3)
  const openings = section.filter(l => l.type === 'hole')
  // Material is kept only inside an opening: an island in a pocket. Its first point decides, as
  // a section's loops never cross (they are one plane through one solid).
  const islandOf = (l: T) => openings.some(o => area(o.points) > area(l.points) && inside(l.points[0], o.points))
  const dropped = new Set(section.filter(l => l.type !== 'hole' && !islandOf(l)).map(l => l.id))
  const recast = new Set(section.map(l => l.id))
  return {
    loops: loops
      .filter(l => !dropped.has(l.id))
      .map(l => (recast.has(l.id) ? { ...l, type: l.type === 'hole' ? 'contour' : 'hole' } : l)),
    openings: openings.filter(chosen).length,
    picked: section.filter(chosen).length,
  }
}
