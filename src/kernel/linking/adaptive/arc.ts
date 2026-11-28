// SPDX-License-Identifier: LGPL-2.1-or-later
// Derived from FreeCAD's Adaptive2d, Copyright (c) 2018 Kresimir Tusek.
// Tangent landing construction moved from the adaptive engine; see /NOTICE.
import type { Pt } from './types'

/** Sample a circular arc as chord points (the start point included, the end point not), the
 *  chord sagitta held under `chordTolerance`. The same sampling the loop-back fillets were
 *  approved with (lib/cam/geometry sampleArc); the kernel keeps its own copy because it may
 *  not import the engine's geometry module. */
export function sampleArc(
  center: Pt,
  radius: number,
  startAngle: number,
  endAngle: number,
  direction: 'CCW' | 'CW',
  chordTolerance: number
): Pt[] {
  const cosVal = Math.max(-1, Math.min(1, 1 - chordTolerance / radius))
  const maxStep = 2 * Math.acos(cosVal)
  let span = direction === 'CCW' ? endAngle - startAngle : startAngle - endAngle
  if (span <= 0) span += 2 * Math.PI
  const n = Math.max(1, Math.ceil(span / maxStep))
  const step = (span / n) * (direction === 'CCW' ? 1 : -1)
  const pts: Pt[] = []
  for (let i = 0; i < n; i++) {
    const a = startAngle + i * step
    pts.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) })
  }
  return pts
}

export function buildTangentLandingLead(
  start: Pt,
  end: Pt,
  next: Pt,
  maxChord: number,
  chordFloorMm: number,
  maxArcSegments: number,
  forwardOnly = false,
): Pt[] | null {
  const dx = start.x - end.x
  const dy = start.y - end.y
  const distance = Math.hypot(dx, dy)
  if (distance <= 1e-9) return [start, end]

  const tx0 = next.x - end.x
  const ty0 = next.y - end.y
  const tangentLength = Math.hypot(tx0, ty0)
  if (tangentLength <= 1e-9) return null
  const tx = tx0 / tangentLength
  const ty = ty0 / tangentLength
  const nx = -ty
  const ny = tx
  const normalProjection = dx * nx + dy * ny

  // A collinear approach is already tangent and needs no curvature.
  if (Math.abs(normalProjection) <= 1e-9) {
    const approachDot = ((end.x - start.x) * tx + (end.y - start.y) * ty) / distance
    return approachDot >= 0.999 ? [start, end] : null
  }

  const signedRadius = (distance * distance) / (2 * normalProjection)
  const radius = Math.abs(signedRadius)
  if (!Number.isFinite(radius) || radius <= 1e-6) return null
  const center = {
    x: end.x + signedRadius * nx,
    y: end.y + signedRadius * ny,
  }
  const startAngle = Math.atan2(start.y - center.y, start.x - center.x)
  let endAngle = Math.atan2(end.y - center.y, end.x - center.x)
  if (signedRadius > 0) {
    while (endAngle <= startAngle) endAngle += 2 * Math.PI
  } else {
    while (endAngle >= startAngle) endAngle -= 2 * Math.PI
  }
  const sweep = endAngle - startAngle
  if (Math.abs(sweep) > Math.PI + 1e-6) return null
  const segments = Math.max(Math.ceil((radius * Math.abs(sweep)) / Math.max(maxChord, chordFloorMm)),Math.ceil(Math.abs(sweep)/(Math.PI/18)))
  if (segments < 1 || segments > maxArcSegments) return null

  const points: Pt[] = [start]
  for (let index = 1; index < segments; index++) {
    const angle = startAngle + sweep * index / segments
    points.push({
      x: center.x + radius * Math.cos(angle),
      y: center.y + radius * Math.sin(angle),
    })
  }
  points.push(end)
  // A circle can arrive tangent while starting backwards. Refuse that circle;
  // the caller tries another clear shaft with the same region and load proofs.
  if (forwardOnly && (points[1].x - start.x) * tx + (points[1].y - start.y) * ty < 0) return null
  return points
}
