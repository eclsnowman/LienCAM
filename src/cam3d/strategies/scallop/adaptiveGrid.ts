// WO-1 step 3: sample the scallop field grid densely only where the surface
// needs it. A coarse grid (every `k`-th fine node) is dropped first. A coarse
// cell whose corners all hit and whose height has small second differences is
// filled by bilinear interpolation; any cell with a miss/hit change, or more
// curvature than `curvatureMm`, is dropped at every fine node. All-miss cells
// stay misses. The field grid only places contours in XY: every output point
// is re-dropped exactly (protectFinishPasses), so an interpolated field height
// never reaches the toolpath.
import type { CutterHandle, GeometryKernel, MeshHandle } from '../../kernel/types';

export interface FieldGrid { x0: number; y0: number; nx: number; ny: number; dx: number; dy: number; zSeed: number }

export async function adaptiveDropGrid(
  kernel: GeometryKernel, mesh: MeshHandle, cutter: CutterHandle, g: FieldGrid, k: number, curvatureMm: number,
  opts?: { signal?: AbortSignal; onProgress?: (fraction: number) => void },
): Promise<{ probed: Float64Array; droppedFine: number }> {
  if (k < 2) {
    const probed = await kernel.dropGrid(mesh, cutter, g, opts);
    return { probed, droppedFine: probed.length };
  }
  const ncx = Math.ceil((g.nx - 1) / k) + 1, ncy = Math.ceil((g.ny - 1) / k) + 1;
  const coarse = await kernel.dropGrid(mesh, cutter, { x0: g.x0, y0: g.y0, nx: ncx, ny: ncy, dx: g.dx * k, dy: g.dy * k, zSeed: g.zSeed },
    { signal: opts?.signal, onProgress: f => opts?.onProgress?.(f * .5) });
  const miss = (v: number) => !(v > g.zSeed);
  const at = (cx: number, cy: number) => coarse[cy * ncx + cx];
  // Largest second difference at a coarse node (x and y), over hit neighbours.
  const bend = new Float64Array(ncx * ncy);
  for (let cy = 0; cy < ncy; cy++) for (let cx = 0; cx < ncx; cx++) {
    const z = at(cx, cy)
    if (miss(z)) continue
    let b = 0
    if (cx > 0 && cx < ncx - 1 && !miss(at(cx - 1, cy)) && !miss(at(cx + 1, cy))) b = Math.abs(at(cx - 1, cy) - 2 * z + at(cx + 1, cy))
    if (cy > 0 && cy < ncy - 1 && !miss(at(cx, cy - 1)) && !miss(at(cx, cy + 1))) b = Math.max(b, Math.abs(at(cx, cy - 1) - 2 * z + at(cx, cy + 1)))
    bend[cy * ncx + cx] = b
  }
  // 0 = interpolate, 1 = drop every fine node, 2 = all miss.
  const mode = new Uint8Array((ncx - 1) * (ncy - 1));
  for (let cy = 0; cy < ncy - 1; cy++) for (let cx = 0; cx < ncx - 1; cx++) {
    const c = [at(cx, cy), at(cx + 1, cy), at(cx, cy + 1), at(cx + 1, cy + 1)]
    const misses = c.filter(miss).length
    const b = Math.max(bend[cy * ncx + cx], bend[cy * ncx + cx + 1], bend[(cy + 1) * ncx + cx], bend[(cy + 1) * ncx + cx + 1])
    mode[cy * (ncx - 1) + cx] = misses === 4 ? 2 : misses > 0 || b > curvatureMm ? 1 : 0
  }
  const probed = new Float64Array(g.nx * g.ny);
  const refine: number[] = [];
  for (let iy = 0; iy < g.ny; iy++) for (let ix = 0; ix < g.nx; ix++) {
    const idx = iy * g.nx + ix;
    if (ix % k === 0 && iy % k === 0) { probed[idx] = at(ix / k, iy / k); continue }
    const cx = Math.min(ncx - 2, Math.floor(ix / k)), cy = Math.min(ncy - 2, Math.floor(iy / k));
    const m = mode[cy * (ncx - 1) + cx];
    if (m === 1) { refine.push(idx); continue }
    if (m === 2) { probed[idx] = at(cx, cy); continue }
    const u = ix / k - cx, v = iy / k - cy;
    probed[idx] = (1 - u) * (1 - v) * at(cx, cy) + u * (1 - v) * at(cx + 1, cy) + (1 - u) * v * at(cx, cy + 1) + u * v * at(cx + 1, cy + 1);
  }
  if (refine.length) {
    const xy = new Float64Array(refine.length * 2);
    refine.forEach((idx, i) => { xy[2 * i] = g.x0 + (idx % g.nx) * g.dx; xy[2 * i + 1] = g.y0 + Math.floor(idx / g.nx) * g.dy });
    const z = await kernel.dropPoints(mesh, cutter, xy, g.zSeed, { signal: opts?.signal });
    refine.forEach((idx, i) => { probed[idx] = z[i] });
  }
  opts?.onProgress?.(1);
  return { probed, droppedFine: ncx * ncy + refine.length };
}
