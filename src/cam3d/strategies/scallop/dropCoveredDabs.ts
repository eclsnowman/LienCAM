/**
 * P1 D11: a scallop contour that shrinks to a dab (smaller than one stepover
 * across) is its own plunge and lift. Drop it when the other passes already
 * cut everything it would: every point of the dab has a point of another pass
 * within `tolerance` in XY that stands no higher than the dab point plus
 * `tolerance`. A cutter there removes all the dab's cutter removes, to within
 * the operation tolerance. A dab that reaches lower than its neighbours (the
 * only pass into a pit or onto a peak) stays.
 */
export function dropCoveredDabs(passes: readonly Float64Array[], tolerance: number, maxExtentMm: number): Float64Array[] {
  const extent = (p: Float64Array): number => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]);
      minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
    }
    return Math.max(maxX - minX, maxY - minY);
  };
  const dabs = passes.map((p, i) => (extent(p) < maxExtentMm ? i : -1)).filter(i => i >= 0);
  if (dabs.length === 0 || !(tolerance > 0)) return [...passes];

  // Grid of every pass segment by XY cell, so a dab only looks near itself.
  const cell = Math.max(tolerance, 0.5);
  const grid = new Map<string, Array<[number, number]>>();
  const key = (ix: number, iy: number) => `${ix},${iy}`;
  passes.forEach((p, pi) => {
    for (let i = 3; i < p.length; i += 3) {
      const x0 = Math.floor((Math.min(p[i - 3], p[i]) - tolerance) / cell), x1 = Math.floor((Math.max(p[i - 3], p[i]) + tolerance) / cell);
      const y0 = Math.floor((Math.min(p[i - 2], p[i + 1]) - tolerance) / cell), y1 = Math.floor((Math.max(p[i - 2], p[i + 1]) + tolerance) / cell);
      for (let ix = x0; ix <= x1; ix++) for (let iy = y0; iy <= y1; iy++) {
        const list = grid.get(key(ix, iy));
        if (list) list.push([pi, i]); else grid.set(key(ix, iy), [[pi, i]]);
      }
    }
  });

  const dropped = new Set<number>();
  const covered = (x: number, y: number, z: number, self: number): boolean => {
    for (const [pi, i] of grid.get(key(Math.floor(x / cell), Math.floor(y / cell))) ?? []) {
      if (pi === self || dropped.has(pi)) continue;
      const p = passes[pi];
      const ax = p[i - 3], ay = p[i - 2], az = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay, dz = p[i + 2] - az;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= tolerance && az + t * dz <= z + tolerance) return true;
    }
    return false;
  };
  for (const d of dabs) {
    const p = passes[d];
    let all = true;
    for (let i = 0; i < p.length && all; i += 3) all = covered(p[i], p[i + 1], p[i + 2], d);
    if (all) dropped.add(d);
  }
  return passes.filter((_, i) => !dropped.has(i));
}
