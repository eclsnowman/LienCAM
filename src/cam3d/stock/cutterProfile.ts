// cam3d stock: cutter radial height profile for sweep subtraction.
//
// height(r) = vertical offset of the cutter's lowest surface above the TIP at
// horizontal distance r from the tool axis. This is the one function the
// z-dexel sweep needs: with the tip at z, the tool occupies every column
// within radius R down to z + height(r) (and upward through the shank --
// which is exactly why one interval per column is exact for these cutters,
// D-016).
//
//   flat: height(r) = 0                      for r <= R (horizontal disc)
//   ball: height(r) = R - sqrt(R^2 - r^2)    for r <= R (sphere bottom)
//
//   bull: flat core r <= R-c, then c - sqrt(c^2 - (r-(R-c))^2).
// V-bit sweeps remain unsupported. Contact and stock use the same physical
// cutter dimensions; this module supplies the underside for stock columns.

import type { CutterSpec } from '../kernel/types';

/** Cutter kinds the shared stock sweep supports. */
export type SweepCutterKind = 'flat' | 'ball' | 'bull';

export interface SweepProfile {
  kind: SweepCutterKind;
  /** Cutter radius, mm. */
  radius: number;
  /** Bull-nose corner radius, mm; absent for flat and ball. */
  cornerRadius?: number;
}

/**
 * Validate a CutterSpec for sweeping and extract kind + radius. Throws for
 * unsupported kinds, invalid bull corner radii, and non-positive or
 * non-finite diameters.
 */
export function sweepProfile(cutter: CutterSpec): SweepProfile {
  if (cutter.kind !== 'flat' && cutter.kind !== 'ball' && cutter.kind !== 'bull') {
    throw new Error(
      `stock sweep: cutter kind '${cutter.kind}' is not supported yet ` +
        `(sweeps flat, ball and bull-nose; other kinds need a ` +
        `kernel cutter profile).`,
    );
  }
  const d = cutter.diameter;
  if (!Number.isFinite(d) || d <= 0) {
    throw new Error(`stock sweep: cutter diameter must be positive and finite, got ${d}.`);
  }
  if (cutter.kind === 'bull') {
    const c = cutter.cornerRadius;
    if (!Number.isFinite(c) || c <= 0 || c > d / 2) {
      throw new Error(`stock sweep: bull corner radius must be positive, finite and <= cutter radius, got ${c}.`);
    }
    return { kind: cutter.kind, radius: d / 2, cornerRadius: c };
  }
  return { kind: cutter.kind, radius: d / 2 };
}

/**
 * Radial height profile, mm. Returns +Infinity for r > radius (the cutter
 * does not reach that column at all -- min() against +Infinity is a no-op,
 * which composes cleanly with the sweep's per-column min).
 */
export function profileHeight(kind: SweepCutterKind, radius: number, r: number, cornerRadius?: number): number {
  if (r > radius) return Number.POSITIVE_INFINITY;
  if (kind === 'flat') return 0;
  if (kind === 'bull') {
    if (cornerRadius === undefined || !Number.isFinite(cornerRadius) || cornerRadius <= 0 || cornerRadius > radius) {
      throw new Error('stock sweep: bull profile requires a valid corner radius.');
    }
    const e = Math.max(0, r - (radius - cornerRadius));
    return cornerRadius - Math.sqrt(Math.max(0, cornerRadius * cornerRadius - e * e));
  }
  // ball: sphere of radius R centered R above the tip.
  const s = radius * radius - r * r;
  // r <= radius guarantees s >= 0 up to rounding; clamp the rounding case.
  return radius - Math.sqrt(s > 0 ? s : 0);
}
