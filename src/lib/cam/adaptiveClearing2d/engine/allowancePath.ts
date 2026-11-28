// SPDX-License-Identifier: Apache-2.0
import type { Loops, Pt } from './clipperEngine'
import { offsetClosed } from './clipperEngine'
import { cutterRouteCutsWall } from './cutterRouteCutsWall'
import { boundedCleanPath } from './boundedCleanPath'

/** Reserve round-join sagitta and decimal quantization for complex joins. */
const allowanceInsetMm = (radius: number, arcTol: number): number => radius + arcTol + 0.0002
export function allowanceWallContour(walls: Loops, radius: number, arcTol: number): Loops {
  // Keep straight walls in place (apart from Clipper's decimal rounding
  // reserve). At a round join, intersect its endpoint tangents instead of
  // pushing the entire contour away by the join's sagitta.
  const paths = offsetClosed(walls, -(radius + 0.0002), arcTol)
  const distanceSq = (p: Pt, a: Pt, b: Pt) => {
    const dx = b.x - a.x, dy = b.y - a.y
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2
  }
  const result: Loops = []
  for (const path of paths) {
    const safe: Pt[] = []
    for (let i = 0; i < path.length; i++) {
      const a = path[i], b = path[(i + 1) % path.length]
      safe.push(a)
      if (!cutterRouteCutsWall([a, b], walls, radius)) continue
      let support: Pt | undefined
      for (const wall of walls) for (const c of wall) {
        const ra = Math.hypot(a.x - c.x, a.y - c.y), rb = Math.hypot(b.x - c.x, b.y - c.y)
        if (Math.abs(ra - radius) > .0004 || Math.abs(rb - radius) > .0004 || distanceSq(c, a, b) >= radius ** 2) continue
        const ux = (a.x - c.x) / ra, uy = (a.y - c.y) / ra
        const vx = (b.x - c.x) / rb, vy = (b.y - c.y) / rb, denominator = 1 + ux * vx + uy * vy
        if (denominator <= 0) continue
        const candidate = { x: c.x + (ux + vx) * (radius + .0003) / denominator,
          y: c.y + (uy + vy) * (radius + .0003) / denominator }
        if (!cutterRouteCutsWall([a, candidate, b], walls, radius)) { support = candidate; break }
      }
      // Complex overlapping joins retain the conservative inset, never an
      // unproved shortcut. The common straight and round joins stay local.
      if (!support) return offsetClosed(walls, -allowanceInsetMm(radius, arcTol), arcTol)
      safe.push(support)
    }
    result.push(safe)
  }
  return result
}

/** Cleanup may shorten a path only on the clear side of the requested skin.
 * Reuse bounded cleanup with the exact capsule veto when legacy merging
 * crosses the skin. Cutting transition anchors remain protected. */
export function preserveAllowanceChords(raw: Pt[], cleaned: Pt[], walls: Loops, radius: number,
  tolerance: number, protectedPoints?: ReadonlySet<Pt>): Pt[] {
  if (raw.length < 2 || cleaned.length < 2) return cleaned
  if (!cutterRouteCutsWall(cleaned, walls, radius)) return cleaned
  return boundedCleanPath(raw, tolerance, protectedPoints, (a, b) => !cutterRouteCutsWall([a, b], walls, radius))
}
