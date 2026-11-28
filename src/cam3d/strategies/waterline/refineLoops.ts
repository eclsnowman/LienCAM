// cam3d L4: refine the slicer's SMALL loops against the true contour.
//
// The adaptive slicer starts from fibers `sampling` apart and only subdivides
// where neighbouring fibers disagree. A loop narrower than about two coarse
// fibers is crossed by one or two of them, so most of its outline is never
// sampled: the loop comes back as a few points with long chords. The feature
// block's through bore is the case that showed it: a 6 mm ball in the 6 mm
// bore mouth at z 18 makes a contour 0.33 mm across; on one side of the mirror
// test it came back with a chord 0.1 mm off the contour (the 0.080 mm row of
// the C3 mirror test), on the other with points 0.02 mm apart.
//
// The contour at level z is where the dropped cutter lands exactly at z
// (drop > z: the cutter would sit in the part; drop < z: it is clear). So each
// chord of a small loop is checked at its midpoint, across the chord: the
// nearest crossing of drop = z is found by bisection, and when it lies more
// than the floor sampling off the chord (the later thinning step's own
// allowance) it is inserted and both halves are checked again. Loops at least two coarse fibers across are returned as they
// are (the slicer resolves those), so every other loop is byte-for-byte the
// slicer's own.

import type { CutterHandle, GeometryKernel, MeshHandle } from '../../kernel/types';
import type { Ring } from '../../geom2d';
import type { WaterlineSampling } from '../../kernel/oclWaterline';

/** Samples across a chord before the bisection (finds the crossing nearest the chord). */
const ACROSS_SAMPLES = 32;
/** Bisection steps once a crossing is bracketed. */
const BISECT_STEPS = 24;
/** Rounds of subdivision (each round halves every chord still off the contour). */
const MAX_ROUNDS = 10;

/** A loop narrower than this in both X and Y is refined (two coarse fibers). */
export function smallLoopSpan(sampling: WaterlineSampling): number {
  return 2 * sampling.sampling;
}

function isSmall(ring: Ring, span: number): boolean {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    const x = ring[i], y = ring[i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return maxX - minX < span && maxY - minY < span;
}

/** One point of a loop being refined; `next` is the following point (the loop closes). */
type Node = { x: number; y: number; next: Node | null };

/**
 * Refine every small loop of one level. Returns a new list (the input rings are not changed);
 * a loop that is not small, or needs nothing, is the same Ring object.
 */
export async function refineSmallLoops(input: {
  kernel: GeometryKernel;
  mesh: MeshHandle;
  cutter: CutterHandle;
  loops: readonly Ring[];
  z: number;
  zSeed: number;
  sampling: WaterlineSampling;
  signal?: AbortSignal;
}): Promise<Ring[]> {
  const { kernel, mesh, cutter, z, zSeed, sampling, signal } = input;
  const span = smallLoopSpan(sampling);
  const minChord = sampling.minSampling;
  const offTol = sampling.minSampling;
  const small = input.loops.map(ring => isSmall(ring, span));
  if (!small.some(Boolean)) return input.loops.slice();
  const drop = (xy: Float64Array): Promise<Float64Array> =>
    xy.length === 0 ? Promise.resolve(new Float64Array(0)) : kernel.dropPoints(mesh, cutter, xy, zSeed, { signal });

  const out: Ring[] = [];
  for (let li = 0; li < input.loops.length; li++) {
    const ring = input.loops[li];
    if (!small[li]) { out.push(ring); continue; }
    const n = ring.length / 2;
    // How far across a chord the contour can be: the loop is no bigger than its box.
    let reach = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      reach = Math.max(reach, Math.hypot(ring[2 * i] - ring[2 * j], ring[2 * i + 1] - ring[2 * j + 1]));
    }
    // The loop as a linked ring, so a found point goes between the two it splits.
    const nodes: Node[] = [];
    for (let i = 0; i < n; i++) nodes.push({ x: ring[2 * i], y: ring[2 * i + 1], next: null });
    for (let i = 0; i < n; i++) nodes[i].next = nodes[(i + 1) % n];
    type Piece = { a: Node; b: Node; ax: number; ay: number; bx: number; by: number };
    const piece = (a: Node, b: Node): Piece => ({ a, b, ax: a.x, ay: a.y, bx: b.x, by: b.y });
    let pending: Piece[] = nodes.map(a => piece(a, a.next!));
    let inserted = 0;
    for (let round = 0; round < MAX_ROUNDS && pending.length > 0; round++) {
      pending = pending.filter(p => Math.hypot(p.bx - p.ax, p.by - p.ay) > minChord);
      if (pending.length === 0) break;
      // 1. Sample across each piece at its midpoint.
      const across = new Float64Array(pending.length * ACROSS_SAMPLES * 2);
      const geom = pending.map((p, k) => {
        const len = Math.hypot(p.bx - p.ax, p.by - p.ay);
        const mx = (p.ax + p.bx) / 2, my = (p.ay + p.by) / 2;
        const nx = -(p.by - p.ay) / len, ny = (p.bx - p.ax) / len;
        for (let s = 0; s < ACROSS_SAMPLES; s++) {
          const t = -reach + (2 * reach * s) / (ACROSS_SAMPLES - 1);
          across[2 * (k * ACROSS_SAMPLES + s)] = mx + t * nx;
          across[2 * (k * ACROSS_SAMPLES + s) + 1] = my + t * ny;
        }
        return { mx, my, nx, ny };
      });
      const zs = await drop(across);
      // 2. Bracket the crossing nearest the chord.
      const lo = new Float64Array(pending.length), hi = new Float64Array(pending.length);
      /** 1 when the cutter is in the part at `lo`. */
      const loSign = new Uint8Array(pending.length);
      const live: number[] = [];
      for (let k = 0; k < pending.length; k++) {
        let best = Infinity;
        for (let s = 0; s + 1 < ACROSS_SAMPLES; s++) {
          const f0 = zs[k * ACROSS_SAMPLES + s] - z, f1 = zs[k * ACROSS_SAMPLES + s + 1] - z;
          if ((f0 > 0) === (f1 > 0)) continue;
          const t0 = -reach + (2 * reach * s) / (ACROSS_SAMPLES - 1);
          const t1 = -reach + (2 * reach * (s + 1)) / (ACROSS_SAMPLES - 1);
          const d = Math.min(Math.abs(t0), Math.abs(t1), t0 < 0 && t1 > 0 ? 0 : Infinity);
          if (d < best) { best = d; lo[k] = t0; hi[k] = t1; loSign[k] = f0 > 0 ? 1 : 0; }
        }
        if (best < Infinity) live.push(k);
      }
      // 3. Bisect all bracketed crossings together.
      for (let step = 0; step < BISECT_STEPS && live.length > 0; step++) {
        const xy = new Float64Array(live.length * 2);
        live.forEach((k, q) => {
          const t = (lo[k] + hi[k]) / 2;
          xy[2 * q] = geom[k].mx + t * geom[k].nx;
          xy[2 * q + 1] = geom[k].my + t * geom[k].ny;
        });
        const zm = await drop(xy);
        live.forEach((k, q) => {
          const t = (lo[k] + hi[k]) / 2;
          if ((zm[q] - z > 0 ? 1 : 0) === loSign[k]) lo[k] = t; else hi[k] = t;
        });
      }
      // 4. Insert the crossings that sit off the chord; check both halves next round.
      const next: Piece[] = [];
      for (const k of live) {
        const t = (lo[k] + hi[k]) / 2;
        if (!(Math.abs(t) > offTol)) continue;
        const p = pending[k];
        const node: Node = { x: geom[k].mx + t * geom[k].nx, y: geom[k].my + t * geom[k].ny, next: p.b };
        p.a.next = node;
        inserted++;
        next.push(piece(p.a, node), piece(node, p.b));
      }
      pending = next;
    }
    if (inserted === 0) { out.push(ring); continue; }
    const xy = new Float64Array(2 * (n + inserted));
    let q = 0;
    let node: Node = nodes[0];
    do { xy[q++] = node.x; xy[q++] = node.y; node = node.next!; } while (node !== nodes[0]);
    out.push(xy);
  }
  return out;
}
