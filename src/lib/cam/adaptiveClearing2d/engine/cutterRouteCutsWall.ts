// SPDX-License-Identifier: Apache-2.0
import type { Loops, Pt } from './clipperEngine'

/** Analytic capsule vs original wall segments, independent of offset faceting and
 * wall-nearness tolerances. Test candidate routes before selecting/crediting them. */
export function cutterRouteCutsWall(route: Pt[], walls: Loops, radius: number): boolean {
  const distanceSq = (p: Pt, a: Pt, b: Pt): number => {
    const dx = b.x - a.x, dy = b.y - a.y
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
    return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2
  }
  const cross = (a: Pt, b: Pt, p: Pt): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
  const limit = Math.max(0, radius - 1e-7) ** 2
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i]
    for (const loop of walls) for (let j = 0; j < loop.length; j++) {
      const c = loop[j], d = loop[(j + 1) % loop.length]
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true
      if (Math.min(distanceSq(a, c, d), distanceSq(b, c, d), distanceSq(c, a, b), distanceSq(d, a, b)) < limit) return true
    }
  }
  return false
}
