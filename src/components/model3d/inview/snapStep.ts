// In-view handles (B1): how far one drag step moves a value. The step follows the zoom: about one
// step per few screen pixels along the handle, rounded to a tidy number, so a close-up drag moves
// in fine steps and a zoomed-out drag in coarse ones. Alt (or Ctrl) drags freely. Pure.

/** Tidy step sizes (stored units), finest first. */
export const STEP_LADDER: readonly number[] = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]

/** Screen pixels one step should take at least. */
export const PX_PER_STEP = 6

/** The tidy step for a handle whose value moves `pxPerUnit` screen pixels per stored unit. */
export function snapStep(pxPerUnit: number): number {
  if (!Number.isFinite(pxPerUnit) || pxPerUnit <= 0) return 1
  for (const step of STEP_LADDER) if (step * pxPerUnit >= PX_PER_STEP) return step
  return STEP_LADDER[STEP_LADDER.length - 1]
}

/** A dragged value: rounded to the step unless free, and never below `min`. Free drags keep three
 *  decimals so the card and the box show what the preview builds. */
export function snapValue(raw: number, step: number, min: number, free: boolean): number {
  const v = free ? Math.round(raw * 1000) / 1000 : Math.round(raw / step) * step
  // floating steps (0.1 * 3) are rounded to the step's own decimals
  const decimals = free ? 3 : Math.max(0, -Math.floor(Math.log10(step)) + 1)
  const scale = 10 ** decimals
  const tidy = Math.round(v * scale) / scale
  return Math.max(min, tidy)
}
