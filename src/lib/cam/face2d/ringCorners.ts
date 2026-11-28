// P1-60: Face Offset ring corners that have shrunk to nothing, as the corner they are.
//
// An inward offset of a rounded corner whose radius is smaller than the offset distance is a
// sharp corner. The round-join offset leaves it as a cluster of tiny chords instead, and its
// sagitta decimation (clipperOffset.ts) then keeps one or three of them, a few thousandths off the
// true corner. Run on the offset's raw output, before decimating, where the straight edges are exact.
// The fit then posts those chords as a 0.08 mm line beside a sliver of arc, and every ring offset
// from that one inherits corners a few thousandths of a degree off square (which corner reads
// sharp then depends only on where the ring starts). Snapping the cluster to where its two long
// edges meet restores the ideal offset; inner rings offset from it come out square.

type Pt = { x: number; y: number }

/** Chords shorter than this, between two longer edges, are a shrunk corner, mm. */
const SHORT_EDGE_MM = 0.25
/** The snapped corner stays within the shared offset fidelity budget (CORNER_FIDELITY_MM) of the
 *  chords it replaces: a real round (a 3 mm corner sits 1.24 mm from its edges' meeting point) never snaps. */
const SNAP_MM = 0.005
/** A cluster turning less than this is a stretch of a real curve, not a corner, degrees. */
const MIN_CORNER_TURN_DEG = 20

const len = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y)
function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}
/** Where line a0->a1 meets line b0->b1, or undefined when they are (near) parallel. */
function meet(a0: Pt, a1: Pt, b0: Pt, b1: Pt): Pt | undefined {
  const ux = a1.x - a0.x, uy = a1.y - a0.y, vx = b1.x - b0.x, vy = b1.y - b0.y
  const cross = ux * vy - uy * vx
  if (Math.abs(cross) <= 1e-9 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) return undefined
  const t = ((b0.x - a0.x) * vy - (b0.y - a0.y) * vx) / cross
  return { x: a0.x + t * ux, y: a0.y + t * uy }
}

/** A closed ring (no repeated end point) with every shrunk-corner cluster replaced by one vertex
 *  where its two long edges meet. Anything else is returned unchanged, in the same order. */
export function squareShrunkCorners(ring: readonly Pt[]): Pt[] {
  const n = ring.length
  if (n < 4) return [...ring]
  const edge = (k: number) => len(ring[k % n], ring[(k + 1) % n])  // edge k: vertex k -> k+1
  const longEdges: number[] = []
  for (let k = 0; k < n; k++) if (edge(k) >= SHORT_EDGE_MM) longEdges.push(k)
  if (longEdges.length < 2) return [...ring]
  // Vertex replacements: the vertices strictly between long edge i's end and long edge j's start.
  const replace = new Map<number, Pt | null>()
  const cluster = new Map<number, number>()
  const clusterOf = (k: number) => cluster.get(k)
  for (let q = 0; q < longEdges.length; q++) {
    const i = longEdges[q], j = longEdges[(q + 1) % longEdges.length]
    const first = (i + 1) % n, gap = (j - first + n) % n  // vertices first .. j, gap + 1 of them
    if (gap < 1) continue                                   // two long edges share one vertex: already a corner
    const corner = meet(ring[i % n], ring[first], ring[j], ring[(j + 1) % n])
    if (!corner) continue
    // The cluster: first -> ... -> j. The snapped corner must lie on it within SNAP_MM.
    let near = Infinity
    for (let k = 0; k < gap; k++) near = Math.min(near, segDist(corner, ring[(first + k) % n], ring[(first + k + 1) % n]))
    if (!(near <= SNAP_MM)) continue
    const u = { x: ring[first].x - ring[i % n].x, y: ring[first].y - ring[i % n].y }, v = { x: ring[(j + 1) % n].x - ring[j].x, y: ring[(j + 1) % n].y - ring[j].y }
    const turn = Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y))))) * 180 / Math.PI
    if (turn < MIN_CORNER_TURN_DEG) continue
    // And it must lie past both long edges' inner ends, not back along either.
    const along = (a: Pt, b: Pt, p: Pt) => ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / Math.max(1e-18, len(a, b) ** 2)
    if (along(ring[i % n], ring[first], corner) <= 0 || along(ring[(j + 1) % n], ring[j], corner) <= 0) continue
    // And every chord vertex it drops must sit within SNAP_MM of the two edges it now meets at: the
    // path moves no more than the offset's own fidelity, both ways.
    let moved = 0
    for (let k = 0; k <= gap; k++) { const p = ring[(first + k) % n]; moved = Math.max(moved, Math.min(segDist(p, ring[i % n], corner), segDist(p, corner, ring[(j + 1) % n]))) }
    if (moved > SNAP_MM) continue
    for (let k = 0; k <= gap; k++) { replace.set((first + k) % n, k === 0 ? corner : null); cluster.set((first + k) % n, q) }
  }
  if (replace.size === 0) return [...ring]
  const out: Pt[] = []
  for (let k = 0; k < n; k++) {
    if (!replace.has(k)) { out.push(ring[k]); continue }
    const p = replace.get(k)
    if (p) out.push(p)
  }
  if (out.length < 3) return [...ring]
  // Keep the start: when vertex 0 sat in a cluster that wraps past the end, its corner leads.
  if (replace.has(0) && replace.get(0) === null) {
    const c = [...replace.entries()].find(([k, p]) => p && clusterOf(k) === clusterOf(0))
    const at = c ? out.indexOf(c[1] as Pt) : -1
    if (at > 0) return [...out.slice(at), ...out.slice(0, at)]
  }
  return out
}
