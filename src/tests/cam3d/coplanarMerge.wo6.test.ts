// P1-WO6 route B: the waterline slicer gets the same surface with fewer
// facets. A midpoint-subdivided closed box must come back to 12 facets, stay
// closed (every directed edge has its opposite), keep every face's area and
// orientation, and use only input vertices; a bent face is never merged.
import { describe, expect, it } from 'vitest';
import { mergeCoplanarFacets, PLANE_TOL_MM, type MergeStats } from '../../cam3d/kernel/coplanarMerge';

type T = number[][];
const box = (): T[] => {
  const v = (x: number, y: number, z: number) => [x * 20, y * 20, z * 10];
  const quads = [[[0,0,0],[0,1,0],[1,1,0],[1,0,0]], [[0,0,1],[1,0,1],[1,1,1],[0,1,1]],
    [[0,0,0],[1,0,0],[1,0,1],[0,0,1]], [[1,0,0],[1,1,0],[1,1,1],[1,0,1]],
    [[1,1,0],[0,1,0],[0,1,1],[1,1,1]], [[0,1,0],[0,0,0],[0,0,1],[0,1,1]]];
  return quads.flatMap(q => { const p = q.map(c => v(c[0], c[1], c[2])); return [[p[0], p[1], p[2]], [p[0], p[2], p[3]]]; });
};
const subdivide = (tris: T[]): T[] => tris.flatMap(([a, b, c]) => {
  const m = (u: number[], w: number[]) => u.map((x, i) => Math.fround((x + w[i]) / 2));
  const ab = m(a, b), bc = m(b, c), ca = m(c, a);
  return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
});
const normalArea = ([a, b, c]: T) => {
  const u = b.map((x, i) => x - a[i]), w = c.map((x, i) => x - a[i]);
  return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]].map(x => x / 2);
};
const sumNormals = (tris: T[]) => tris.reduce((s, t) => normalArea(t).map((x, i) => s[i] + Math.abs(x)), [0, 0, 0]);

describe('P1-WO6 coplanar facet merge', () => {
  it('returns a subdivided box to its faces, closed, with the same area and vertices', () => {
    const input = subdivide(subdivide(box()));
    const stats = {} as MergeStats;
    const out = mergeCoplanarFacets(input, stats);
    expect(input).toHaveLength(192);
    expect(out).toHaveLength(12);
    expect(stats.maxDeviationMm).toBeLessThanOrEqual(PLANE_TOL_MM);
    const key = (p: number[]) => p.join(',');
    const inputVertices = new Set(input.flat().map(key));
    expect(out.flat().every(p => inputVertices.has(key(p)))).toBe(true);
    const edges = new Set<string>();
    for (const t of out) for (let k = 0; k < 3; k++) edges.add(`${key(t[k])}>${key(t[(k + 1) % 3])}`);
    for (const t of out) for (let k = 0; k < 3; k++) expect(edges.has(`${key(t[(k + 1) % 3])}>${key(t[k])}`)).toBe(true);
    const before = sumNormals(input), after = sumNormals(out);
    after.forEach((x, i) => expect(x).toBeCloseTo(before[i], 6));
    // Orientation: every merged facet still faces outward (box centre inside).
    for (const t of out) {
      const n = normalArea(t), c = t[0].map((_, i) => (t[0][i] + t[1][i] + t[2][i]) / 3);
      expect(n[0] * (c[0] - 10) + n[1] * (c[1] - 10) + n[2] * (c[2] - 5)).toBeGreaterThan(0);
    }
  });

  it('never merges across a fold, however shallow', () => {
    const input = subdivide(box());
    const bent = input.map(t => t.map(p => (p[2] === 10 && p[0] === 10 ? [p[0], p[1], 10.001] : p)));
    const out = mergeCoplanarFacets(bent);
    expect(out.some(t => t.some(p => p[2] === 10.001))).toBe(true);
    expect(sumNormals(out)[2]).toBeCloseTo(sumNormals(bent)[2], 6);
  });
});
