// P4-143 (the owner 11-27: smart side defaults from geometry, the person can always override).
// A Contour's Side is Outside, Inside, or Auto. Auto cuts each loop on its own material side, read
// from the part's geometry: the outline Outside, a hole or pocket wall Inside, an island inside a
// pocket Outside again, and a pocket's wall and islands stop at its floor. So a Contour on a whole
// part never rings outside a hole or a pocket wall into the part, nor cuts through a pocket floor.
// A drawing can keep its holes on their own layer, so the reading is the loops' nesting over the
// part, not each loop's own type.

/** A closed Contour's Side as saved. */
export type ContourSide = 'outer' | 'inner' | 'auto'

interface SideLoop { readonly id: string; readonly closed?: boolean; readonly type?: string; readonly layerId?: string; readonly points: readonly { x: number; y: number }[] }
interface SideLayer {
  readonly id: string
  readonly name?: string
  readonly projectionPlane?: { readonly origin: { readonly z: number } }
  readonly holes?: readonly { readonly loopId?: string; readonly through?: boolean; readonly bottomZ?: number }[]
  readonly cylinders?: readonly unknown[]
  readonly sectionSource?: unknown
}
/** The part as the reading needs it. */
export interface SidePart {
  readonly type?: string
  readonly loops?: readonly SideLoop[]
  readonly layers2d?: readonly SideLayer[]
  readonly boundingBox?: { readonly min: { x: number; y: number; z: number }; readonly max: { x: number; y: number; z: number } }
}

/** One loop's place in the part: the side Auto cuts it on; the part-local height Auto stops its cut
 *  at, when the part shows a floor there (a pocket floor, a blind hole's bottom); and `unsure` when
 *  Auto cuts it Inside down to the end of cut with no floor the part shows (the person is told). */
export interface LoopReading { readonly side: 'outer' | 'inner'; readonly floorZ?: number; readonly unsure?: true }

function area(pts: readonly { x: number; y: number }[]): number {
  let a = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x - pts[i].x) * (pts[j].y + pts[i].y)
  return Math.abs(a / 2)
}

function inside(p: { x: number; y: number }, ring: readonly { x: number; y: number }[]): boolean {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

/** How many distinct rings hold this loop: a ring clearly larger than it that holds all its points.
 *  Two rings of nearly the same size are one edge seen twice (a section and a found hole). */
function nestingDepth(loop: SideLoop, among: readonly SideLoop[], areas: ReadonlyMap<string, number>): number {
  const a = areas.get(loop.id)!
  const holders = among.filter(o => o !== loop && areas.get(o.id)! > a * 1.02 && loop.points.every(p => inside(p, o.points)))
  const distinct: number[] = []
  for (const h of holders) {
    const ha = areas.get(h.id)!
    if (!distinct.some(d => Math.abs(d - ha) <= 0.02 * Math.max(d, ha))) distinct.push(ha)
  }
  return distinct.length
}

/** The loops of one part, each with the side Auto cuts it on (and where it stops, when the part says).
 *  - A face picked on a solid below its top and inside its outline (a pocket or step floor): the
 *    face's outline is a pocket wall's foot, cut Inside; its holes are islands' feet, cut Outside;
 *    both stop at the face, so nothing goes below the floor.
 *  - A circle a hole scan proved: Inside, to the hole's bottom when it is blind.
 *  - Any other loop (a drawing, a section, the top face): its nesting over those loops, odd Inside.
 *    On a solid, a loop cut Inside here has no floor the loops show: it is cut to the end of cut and
 *    marked unsure, so the person is told to check it is a through hole. */
export function readPartLoops(part: SidePart): Map<string, LoopReading> {
  const layers = new Map((part.layers2d ?? []).map(l => [l.id, l]))
  const closed = (part.loops ?? []).filter(l => l.closed !== false && l.points.length >= 3)
  const areas = new Map(closed.map(l => [l.id, area(l.points)]))
  const solid = part.type === 'brep'
  const box = part.boundingBox
  const out = new Map<string, LoopReading>()
  const scanned = new Map<string, { through?: boolean; bottomZ?: number }>()
  for (const layer of part.layers2d ?? []) for (const hole of layer.holes ?? []) if (hole.loopId) scanned.set(hole.loopId, hole)
  // a face layer of a solid that lies below its top and inside its outline
  const innerFloor = (layer: SideLayer | undefined): number | undefined => {
    if (!solid || !box || !layer?.projectionPlane || layer.holes || layer.cylinders || layer.sectionSource || /^Section\b/.test(layer.name ?? '')) return undefined
    const z = layer.projectionPlane.origin.z
    if (z >= box.max.z - 1e-3) return undefined
    const outline = closed.filter(l => l.layerId === layer.id && l.type !== 'hole').flatMap(l => l.points)
    if (outline.length === 0) return undefined
    const M = 0.5
    const within = outline.every(p => p.x > box.min.x + M && p.x < box.max.x - M && p.y > box.min.y + M && p.y < box.max.y - M)
    return within ? z : undefined
  }
  const rest: SideLoop[] = []
  for (const loop of closed) {
    const hole = scanned.get(loop.id)
    if (hole) { out.set(loop.id, hole.through === false && Number.isFinite(hole.bottomZ) ? { side: 'inner', floorZ: hole.bottomZ } : { side: 'inner' }); continue }
    const floorZ = innerFloor(layers.get(loop.layerId ?? ''))
    if (floorZ !== undefined) { out.set(loop.id, { side: loop.type === 'hole' ? 'outer' : 'inner', floorZ }); continue }
    rest.push(loop)
  }
  // the floors the picked faces show: a pocket opening cut Inside stops at the highest one inside it
  const floors = closed.filter(l => out.get(l.id)?.floorZ !== undefined && out.get(l.id)?.side === 'inner' && !scanned.has(l.id))
  const centre = (pts: readonly { x: number; y: number }[]) => ({ x: pts.reduce((t, p) => t + p.x, 0) / pts.length, y: pts.reduce((t, p) => t + p.y, 0) / pts.length })
  for (const loop of rest) {
    if (nestingDepth(loop, rest, areas) % 2 === 0) { out.set(loop.id, { side: 'outer' }); continue }
    if (!solid) { out.set(loop.id, { side: 'inner' }); continue }
    const under = floors.filter(f => inside(centre(f.points), loop.points)).map(f => out.get(f.id)!.floorZ!)
    out.set(loop.id, under.length > 0 ? { side: 'inner', floorZ: Math.max(...under) } : { side: 'inner', unsure: true })
  }
  return out
}

/** The side one loop is cut on. Outside and Inside are the person's own and hold for every loop;
 *  Auto follows the part's reading (a loop it has no reading for: its type, 'hole' Inside). */
export function contourLoopSide(
  side: ContourSide | undefined,
  loop: { readonly id: string; readonly type?: string },
  reading?: ReadonlyMap<string, { readonly side: 'outer' | 'inner' }> | Readonly<Record<string, { readonly side: 'outer' | 'inner' }>>,
): 'outer' | 'inner' {
  if (side === 'inner') return 'inner'
  if (side !== 'auto') return 'outer'
  const read = reading instanceof Map ? reading.get(loop.id)?.side : (reading as Record<string, { side: 'outer' | 'inner' }> | undefined)?.[loop.id]?.side
  return read ?? (loop.type === 'hole' ? 'inner' : 'outer')
}
