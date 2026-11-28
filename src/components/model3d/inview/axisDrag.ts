// In-view handles (B1): pointer-to-axis math shared by every linear handle (moved here from
// PushPullGizmo, which now imports it). Pure: plain numbers in, plain numbers out.

export interface Vec3Like { readonly x: number; readonly y: number; readonly z: number }

/** Closest point (as a signed distance along `axisDir` from `axisOrigin`) of a ray to an infinite
 *  3D line -- the standard line-line closest-point formula. `rayDir` and `axisDir` must be unit
 *  vectors. Returns null when the ray is nearly parallel to the axis (degenerate: an infinite
 *  family of equally-close points) rather than dividing by a near-zero denominator into a
 *  huge/NaN jump. */
export function closestAxisParam(rayOrigin: Vec3Like, rayDir: Vec3Like, axisOrigin: Vec3Like, axisDir: Vec3Like): number | null {
  const b = rayDir.x * axisDir.x + rayDir.y * axisDir.y + rayDir.z * axisDir.z
  const denom = 1 - b * b
  if (Math.abs(denom) < 1e-9) return null
  const w0x = rayOrigin.x - axisOrigin.x
  const w0y = rayOrigin.y - axisOrigin.y
  const w0z = rayOrigin.z - axisOrigin.z
  const d = rayDir.x * w0x + rayDir.y * w0y + rayDir.z * w0z
  const e = axisDir.x * w0x + axisDir.y * w0y + axisDir.z * w0z
  return (e - b * d) / denom
}
