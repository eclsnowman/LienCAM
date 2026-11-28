// BETA-PLAN S8: Pencil's band thinning re-checks only the cells next to the
// last removals. It must give exactly what re-checking every live cell gave.
import { describe, expect, it } from 'vitest'
import { thinBandForTopology } from '../../cam3d/strategies/pencil'

// The thinning as it was before S8 (main dd4d933a43): every phase re-checks every live cell.
function fullRescanThin(source: Uint8Array, nx: number, ny: number): Uint8Array {
  const out = source.slice();
  // WO-6: only band cells can ever be removed, so each phase walks the live
  // cell list (ascending index) instead of the whole grid. A phase decides
  // every removal from the state at its start, so the result is the same.
  let live: number[] = [];
  for (let i = 0; i < out.length; i++) if (out[i]) live.push(i);
  const remove: number[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (let phase = 0; phase < 2; phase++) {
      remove.length = 0;
      for (const i of live) {
        const x = i % nx, y = (i - x) / nx;
        if (x < 1 || y < 1 || x >= nx - 1 || y >= ny - 1) continue;
        const q0 = out[i - nx], q1 = out[i - nx + 1], q2 = out[i + 1], q3 = out[i + nx + 1];
        const q4 = out[i + nx], q5 = out[i + nx - 1], q6 = out[i - 1], q7 = out[i - nx - 1];
        const count = q0 + q1 + q2 + q3 + q4 + q5 + q6 + q7;
        if (count < 2 || count > 6) continue;
        const transitions = (!q0 && q1 ? 1 : 0) + (!q1 && q2 ? 1 : 0) + (!q2 && q3 ? 1 : 0) + (!q3 && q4 ? 1 : 0)
          + (!q4 && q5 ? 1 : 0) + (!q5 && q6 ? 1 : 0) + (!q6 && q7 ? 1 : 0) + (!q7 && q0 ? 1 : 0);
        if (transitions !== 1) continue;
        const a = phase === 0 ? q0 * q2 * q4 : q0 * q2 * q6;
        const b = phase === 0 ? q2 * q4 * q6 : q0 * q4 * q6;
        if (a === 0 && b === 0) remove.push(i);
      }
      if (remove.length > 0) {
        changed = true;
        for (const i of remove) out[i] = 0;
        live = live.filter(i => out[i] !== 0);
      }
    }
  }
  return out;
}

describe('S8 Pencil thinning', () => {
  it('equals the full rescan on 400 random bands', () => {
    let seed = 7
    const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32
    for (let t = 0; t < 400; t++) {
      const nx = 5 + Math.floor(rnd() * 80), ny = 5 + Math.floor(rnd() * 80), band = new Uint8Array(nx * ny)
      const blobs = 1 + Math.floor(rnd() * 8)
      for (let b = 0; b < blobs; b++) {
        const cx = rnd() * nx, cy = rnd() * ny, r = 1 + rnd() * 12, w = 0.3 + rnd() * 3
        for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
          const d = Math.hypot(x - cx, y - cy)
          if (rnd() < 0.5 ? d < r : Math.abs(d - r) < w) band[y * nx + x] = 1
        }
      }
      for (let i = 0; i < band.length; i++) if (rnd() < 0.03) band[i] ^= 1
      expect(Array.from(thinBandForTopology(band, nx, ny))).toEqual(Array.from(fullRescanThin(band, nx, ny)))
    }
  })
})
