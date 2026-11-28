import type { GridSpec } from './types';

/** Preserve the single-worker arithmetic: never rebase y0 for a partition. */
export function rowCoordinates(grid: GridSpec, start: number, end: number): Float64Array {
  const xy = new Float64Array((end - start) * grid.nx * 2);
  for (let row = start; row < end; row++) {
    for (let x = 0; x < grid.nx; x++) {
      const j = ((row - start) * grid.nx + x) * 2;
      xy[j] = grid.x0 + x * grid.dx;
      xy[j + 1] = grid.y0 + row * grid.dy;
    }
  }
  return xy;
}
