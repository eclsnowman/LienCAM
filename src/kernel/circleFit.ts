import type { Vec2 } from '../types'

function centroid(pts: Vec2[]): Vec2 {
  let sx = 0, sy = 0
  for (const p of pts) { sx += p.x; sy += p.y }
  return { x: sx / pts.length, y: sy / pts.length }
}

export interface CircleFit {
  center: Vec2
  radius: number
  /** Max absolute deviation of any sample from the fitted circle (input units). */
  residual: number
}

/**
 * Algebraic (Kasa) least-squares circle fit: minimizes sum((x-cx)^2+(y-cy)^2-r^2)^2,
 * a closed-form proxy for the true geometric fit. Unlike centroid(), the result
 * is independent of how densely each part of the loop was sampled - use this
 * (not centroid()) whenever "the center of this circular loop" is wanted.
 * Degenerate input (fewer than 3 points, collinear points, or a non-positive
 * fitted radius) returns residual: Infinity so callers can refuse on that.
 */
export function fitCircle(pts: Vec2[]): CircleFit {
  const n = pts.length
  if (n < 3) {
    return { center: n > 0 ? centroid(pts) : { x: NaN, y: NaN }, radius: NaN, residual: Infinity }
  }

  // Fit in centroid-relative coordinates: the normal equations below square
  // the coordinates, so fitting at an absolute WCS offset far from the origin
  // would badly condition the linear solve. Centering keeps accuracy uniform
  // regardless of where the loop sits in the machine coordinate system.
  const mean = centroid(pts)
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0
  for (const p of pts) {
    const x = p.x - mean.x, y = p.y - mean.y, z = x * x + y * y
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y
    sxz += x * z; syz += y * z; sz += z
  }

  const det3 = (
    a11: number, a12: number, a13: number,
    a21: number, a22: number, a23: number,
    a31: number, a32: number, a33: number,
  ): number =>
    a11 * (a22 * a33 - a23 * a32) -
    a12 * (a21 * a33 - a23 * a31) +
    a13 * (a21 * a32 - a22 * a31)

  // Solve x^2+y^2+Dx+Ey+F=0's normal equations for [D,E,F] via Cramer's rule:
  //   [sxx sxy sx] [D]   [-sxz]
  //   [sxy syy sy] [E] = [-syz]
  //   [sx  sy  n ] [F]   [-sz ]
  const det = det3(sxx, sxy, sx, sxy, syy, sy, sx, sy, n)
  if (!(Math.abs(det) > 1e-9)) {
    return { center: mean, radius: NaN, residual: Infinity }
  }

  const D = det3(-sxz, sxy, sx, -syz, syy, sy, -sz, sy, n) / det
  const E = det3(sxx, -sxz, sx, sxy, -syz, sy, sx, -sz, n) / det
  const F = det3(sxx, sxy, -sxz, sxy, syy, -syz, sx, sy, -sz) / det

  const cxRel = -D / 2, cyRel = -E / 2
  const radiusSq = cxRel * cxRel + cyRel * cyRel - F
  const center = { x: mean.x + cxRel, y: mean.y + cyRel }
  if (!(radiusSq > 0)) {
    return { center, radius: NaN, residual: Infinity }
  }
  const radius = Math.sqrt(radiusSq)

  let residual = 0
  for (const p of pts) {
    const d = Math.hypot(p.x - center.x, p.y - center.y)
    residual = Math.max(residual, Math.abs(d - radius))
  }

  return { center, radius, residual }
}

