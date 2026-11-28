import type { IrMove } from '../../ir/types';
import { thinIrFeedRuns } from '../simplifyFinishPass';

/** Thin after linking, then reject shortcuts that enter the drop surface.
 * Keep original field heights (including side-wall support); a failed chord
 * restores original vertices instead of lifting the path away from the part.
 * The query spacing limits sampling work, never emitted segment length.
 */
export async function thinSupportedMoves(
  moves: readonly IrMove[], epsilon: number,
  sample: (xy: Float64Array) => Promise<Float64Array>, querySpacingMm: number, belowMm: number,
): Promise<IrMove[]> {
  const thinned = thinIrFeedRuns(moves, epsilon);
  const indices = new Map(moves.map((move, i) => [move, i]));
  type Span = { first: number; last: number };
  let pending: Span[] = [];
  const keep = new Uint8Array(moves.length);
  const add = (candidates: readonly IrMove[], spans: Span[]) => {
    for (let i = 0; i < candidates.length; i++) {
      const last = indices.get(candidates[i])!;
      keep[last] = 1;
      if (i) {
        const first = indices.get(candidates[i - 1])!;
        if (last - first > 1) spans.push({ first, last });
      }
    }
  };
  add(thinned, pending);
  while (pending.length) {
    const counts = pending.map(({ first, last }) => Math.max(4,
      4 * Math.ceil(Math.hypot(moves[last].x - moves[first].x, moves[last].y - moves[first].y) / querySpacingMm)));
    const xy = new Float64Array(counts.reduce((n, count) => n + count - 1, 0) * 2);
    let at = 0;
    pending.forEach(({ first, last }, i) => {
      const a = moves[first], b = moves[last];
      for (let j = 1; j < counts[i]; j++) {
        xy[at++] = a.x + (b.x - a.x) * j / counts[i];
        xy[at++] = a.y + (b.y - a.y) * j / counts[i];
      }
    });
    const z = await sample(xy);
    const next: Span[] = [];
    at = 0;
    pending.forEach(({ first, last }, i) => {
      const a = moves[first], b = moves[last];
      let bad = false;
      for (let j = 1; j < counts[i]; j++) {
        const height = z[at++];
        if (!Number.isFinite(height) || height > a.z + (b.z - a.z) * j / counts[i] + belowMm) bad = true;
      }
      if (!bad) return;
      const middle = (first + last) >> 1;
      // Splitting at an original point changes both candidate chords. Run
      // the 3D bound again on each half, not just the contact check, so the
      // restored support cannot make a new chord exceed epsilon elsewhere.
      add(thinIrFeedRuns(moves.slice(first, middle + 1), epsilon), next);
      add(thinIrFeedRuns(moves.slice(middle, last + 1), epsilon), next);
    });
    pending = next;
  }
  return moves.filter((_, i) => keep[i]);
}
