import { fitCircle } from './circleFit'
import type { LoopData } from '../lib/cam/types'

/** Setup admission uses the Bore engine's sampled-circle tolerances. No path is generated here. */
export function isCircularBoreLoop(loop: Pick<LoopData, 'closed' | 'points'>): boolean {
  if (!loop.closed) return false
  let points = loop.points
  if (points.length > 1 && Math.hypot(points[0].x - points.at(-1)!.x, points[0].y - points.at(-1)!.y) < 1e-7) points = points.slice(0, -1)
  if (points.length < 8) return false
  const fit = fitCircle(points)
  return fit.radius > 1e-6 && fit.residual <= Math.max(0.05, fit.radius * 2 * 0.025)
}

export function boreLoopSelection<T extends LoopData>(loops: readonly T[], ids: readonly string[]) {
  const selected = loops.filter(loop => ids.length > 0 ? ids.includes(loop.id) : loop.closed)
  return { circles: selected.filter(isCircularBoreLoop), omitted: selected.filter(loop => !isCircularBoreLoop(loop)) }
}

