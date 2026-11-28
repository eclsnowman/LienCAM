import { SurfaceContours } from '../../../lib/native/surfaceContours';

/** Bucket crossing cells in the shared native contour module. */
export async function indexContourCells(
  nx: number, ny: number, inside: Uint8Array, field: Float64Array,
  stepover: number, levelCount: number,
  budget: { expired(): boolean; yield(): Promise<void> },
): Promise<{ starts: Uint32Array; cells: Uint32Array } | null> {
  const owner = await SurfaceContours.create(nx, ny);
  try {
    owner.field(inside, field);
    return await owner.index(stepover, levelCount, budget) ? owner.indexBuffers() : null;
  } finally { owner.dispose(); }
}
