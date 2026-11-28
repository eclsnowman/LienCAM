// OCL pushes the whole cutter, including the shaft above its tip. The active
// Z interval is therefore [tipZ, +Infinity), not a mesh/plane intersection.
// Preserve original triangle order and XY extrema: AdaptiveWaterline derives
// its fibre grid from the surface bounds, including non-contacting triangles.
export type WaterlineTriangles = number[][][];

export class TriangleZIndex {
  private readonly byTop: number[];
  private readonly tops: Float64Array;
  private readonly anchors: number[];
  private readonly partitions: Partition[];
  private lastSelection?: { first: number; triangles: WaterlineTriangles };

  private readonly triangles: WaterlineTriangles;

  constructor(triangles: WaterlineTriangles) {
    this.triangles = triangles;
    this.tops = Float64Array.from(triangles, t => Math.max(t[0][2], t[1][2], t[2][2]));
    this.byTop = Array.from(triangles, (_, i) => i).sort((a, b) => this.tops[a] - this.tops[b] || a - b);
    const extrema = [Infinity, Infinity, -Infinity, -Infinity];
    const anchors = [0, 0, 0, 0];
    triangles.forEach((triangle, i) => {
      for (const p of triangle) {
        for (let axis = 0; axis < 2; axis++) {
          if (p[axis] < extrema[axis] || (p[axis] === extrema[axis] && this.tops[i] > this.tops[anchors[axis]])) {
            extrema[axis] = p[axis];
            anchors[axis] = i;
          }
          if (p[axis] > extrema[axis + 2] || (p[axis] === extrema[axis + 2] && this.tops[i] > this.tops[anchors[axis + 2]])) {
            extrema[axis + 2] = p[axis];
            anchors[axis + 2] = i;
          }
        }
      }
    });
    this.anchors = triangles.length ? [...new Set(anchors)] : [];
    const boxes = triangles.map(t => [
      Math.min(...t.map(p => p[0])), Math.max(...t.map(p => p[0])),
      Math.min(...t.map(p => p[1])), Math.max(...t.map(p => p[1])),
      Math.min(...t.map(p => p[2])), Math.max(...t.map(p => p[2])),
    ]);
    const ids = Array.from(triangles, (_, i) => i);
    this.partitions = triangles.length ? [
      partition(ids, boxes, [2, 3, 4, 5]), partition(ids, boxes, [0, 1, 4, 5]),
    ] : [];
  }

  at(z: number): WaterlineTriangles {
    // Keep the boundary inclusive, with a roundoff guard at native contacts.
    const floor = z - 1e-7;
    let lo = 0, hi = this.byTop.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.tops[this.byTop[mid]] < floor) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0) return this.triangles;
    if (this.lastSelection?.first === lo) return this.lastSelection.triangles;
    const keep = new Set(this.byTop.slice(lo));
    for (const anchor of this.anchors) keep.add(anchor);
    // Retain extrema along every active path in both native KD trees. This
    // preserves their split dimension/value and thus contact iteration order;
    // changing that order can change adaptive sampling even with identical XY
    // bounds. Entire subtrees below the cutter are still skipped by the index.
    const visit = (node: Partition) => {
      if (node.top < floor) return;
      for (const anchor of node.anchors) keep.add(anchor);
      for (const child of node.children) visit(child);
    };
    for (const root of this.partitions) visit(root);
    const selected = [...keep];
    selected.sort((a, b) => a - b);
    const triangles = selected.map(i => this.triangles[i]);
    this.lastSelection = { first: lo, triangles };
    return triangles;
  }
}

interface Partition {
  top: number;
  anchors: number[];
  children: Partition[];
}

// Match OCL's four-coordinate spread split (first dimension wins ties).
// Only bounding coordinates/triangle IDs are indexed, never contact results.
function partition(ids: number[], boxes: number[][], dimensions: number[]): Partition {
  const low = dimensions.map(() => Infinity), high = dimensions.map(() => -Infinity);
  const lowIds = dimensions.map(() => ids[0]), highIds = [...lowIds];
  let top = -Infinity;
  for (const id of ids) {
    top = Math.max(top, boxes[id][5]);
    dimensions.forEach((dim, i) => {
      const value = boxes[id][dim];
      if (value < low[i]) { low[i] = value; lowIds[i] = id; }
      if (value > high[i]) { high[i] = value; highIds[i] = id; }
    });
  }
  let axis = 0;
  for (let i = 1; i < dimensions.length; i++) if (high[i] - low[i] > high[axis] - low[axis]) axis = i;
  const span = high[axis] - low[axis];
  const node: Partition = { top, anchors: [...new Set([...lowIds, ...highIds])], children: [] };
  if (ids.length <= 1 || span < 1e-7) return node;
  const cut = low[axis] + span / 2, dim = dimensions[axis];
  const lo: number[] = [], hi: number[] = [];
  for (const id of ids) (boxes[id][dim] > cut ? hi : lo).push(id);
  if (hi.length) node.children.push(partition(hi, boxes, dimensions));
  if (lo.length) node.children.push(partition(lo, boxes, dimensions));
  return node;
}
