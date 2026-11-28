// Frozen pre-port arithmetic oracle; test-only, never imported by product code.
import type { Ring } from '../../cam3d/geom2d';
import type { SurfaceWorkBudget } from '../../lib/native/surfaceContours';
type Point3 = { x: number; y: number; z: number; key: string };
type Segment = { a: Point3; b: Point3; used: boolean };

const EPS = 1e-9;

export function pointInRegion(x: number, y: number, rings: readonly Ring[]): boolean {
  let winding = 0;
  for (const ring of rings) {
    const count = ring.length / 2;
    for (let i = 0, j = count - 1; i < count; j = i++) {
      const ax = ring[2 * j];
      const ay = ring[2 * j + 1];
      const bx = ring[2 * i];
      const by = ring[2 * i + 1];
      const cross = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
      if (Math.abs(cross) <= EPS && x >= Math.min(ax, bx) - EPS && x <= Math.max(ax, bx) + EPS &&
          y >= Math.min(ay, by) - EPS && y <= Math.max(ay, by) + EPS) return true;
      if (ay <= y) {
        if (by > y && cross > 0) winding++;
      } else if (by <= y && cross < 0) {
        winding--;
      }
    }
  }
  return winding !== 0;
}

class MinHeap {
  private indices = new Uint32Array(1024);
  private distances = new Float64Array(1024);
  private length = 0;
  poppedDistance = 0;

  push(index: number, distance: number): void {
    let at = this.length++;
    if (at === this.indices.length) {
      const indices = new Uint32Array(at * 2);
      const distances = new Float64Array(at * 2);
      indices.set(this.indices);
      distances.set(this.distances);
      this.indices = indices;
      this.distances = distances;
    }
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (this.distances[parent] <= distance) break;
      this.indices[at] = this.indices[parent];
      this.distances[at] = this.distances[parent];
      at = parent;
    }
    this.indices[at] = index;
    this.distances[at] = distance;
  }

  // Keep the old heap's strict comparisons and left-child tie preference.
  // Returning the index and retaining the distance avoids a pop allocation.
  pop(): number | undefined {
    if (this.length === 0) return undefined;
    const root = this.indices[0];
    this.poppedDistance = this.distances[0];
    const tailIndex = this.indices[--this.length];
    const tailDistance = this.distances[this.length];
    if (this.length === 0) return root;
    let at = 0;
    while (true) {
      const left = at * 2 + 1;
      if (left >= this.length) break;
      const right = left + 1;
      const child = right < this.length && this.distances[right] < this.distances[left]
        ? right : left;
      if (this.distances[child] >= tailDistance) break;
      this.indices[at] = this.indices[child];
      this.distances[at] = this.distances[child];
      at = child;
    }
    this.indices[at] = tailIndex;
    this.distances[at] = tailDistance;
    return root;
  }
}

export async function buildDistanceField(
  nx: number,
  ny: number,
  inside: Uint8Array,
  xs: Float64Array,
  ys: Float64Array,
  zs: Float64Array,
  budget: SurfaceWorkBudget,
): Promise<Float64Array> {
  const distance = new Float64Array(nx * ny);
  distance.fill(Infinity);
  const heap = new MinHeap();
  const neighbors = [-1, -1, 0, -1, 1, -1, -1, 0, 1, 0, -1, 1, 0, 1, 1, 1] as const;

  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const index = iy * nx + ix;
      if ((index & 2047) === 0 && budget.expired()) await budget.yield();
      if (!inside[index]) continue;
      let boundary = ix === 0 || iy === 0 || ix === nx - 1 || iy === ny - 1;
      for (let n = 0; n < neighbors.length && !boundary; n += 2) {
        const jx = ix + neighbors[n];
        const jy = iy + neighbors[n + 1];
        if (!inside[jy * nx + jx]) boundary = true;
      }
      if (boundary) {
        distance[index] = 0;
        heap.push(index, 0);
      }
    }
  }

  let visited = 0;
  for (let item = heap.pop(); item !== undefined; item = heap.pop()) {
    const itemDistance = heap.poppedDistance;
    if ((visited++ & 2047) === 0 && budget.expired()) await budget.yield();
    if (itemDistance !== distance[item]) continue;
    const ix = item % nx;
    const iy = Math.floor(item / nx);
    for (let n = 0; n < neighbors.length; n += 2) {
      const jx = ix + neighbors[n];
      const jy = iy + neighbors[n + 1];
      if (jx < 0 || jy < 0 || jx >= nx || jy >= ny) continue;
      const next = jy * nx + jx;
      if (!inside[next]) continue;
      const weight = Math.hypot(xs[next] - xs[item], ys[next] - ys[item], zs[next] - zs[item]);
      const candidate = itemDistance + weight;
      if (candidate + EPS < distance[next]) {
        distance[next] = candidate;
        heap.push(next, candidate);
      }
    }
  }
  return distance;
}

function edgePoint(
  a: number,
  b: number,
  key: string,
  level: number,
  field: Float64Array,
  xs: Float64Array,
  ys: Float64Array,
  zs: Float64Array,
): Point3 {
  const denominator = field[b] - field[a];
  const t = Math.abs(denominator) <= EPS ? 0.5 : Math.max(0, Math.min(1, (level - field[a]) / denominator));
  return {
    x: xs[a] + (xs[b] - xs[a]) * t,
    y: ys[a] + (ys[b] - ys[a]) * t,
    z: zs[a] + (zs[b] - zs[a]) * t,
    key,
  };
}

export async function segmentsAtLevel(
  nx: number,
  ny: number,
  inside: Uint8Array,
  cells: Uint32Array | undefined,
  field: Float64Array,
  xs: Float64Array,
  ys: Float64Array,
  zs: Float64Array,
  level: number,
  budget: SurfaceWorkBudget,
): Promise<Segment[]> {
  const segments: Segment[] = [];
  for (let cellIndex = 0; cellIndex < (cells?.length ?? nx * (ny - 1)); cellIndex++) {
    if ((cellIndex & 2047) === 0 && budget.expired()) await budget.yield();
    const bl = cells ? cells[cellIndex] : cellIndex;
    const ix = bl % nx;
    const iy = Math.floor(bl / nx);
    const br = bl + 1;
    const tl = bl + nx;
    const tr = tl + 1;
    if (!cells && (ix === nx - 1 || !inside[bl] || !inside[br] || !inside[tr] || !inside[tl])) continue;
    // Retain the original >= classification, interpolation and edge order.
    const highBL = field[bl] >= level;
    const highBR = field[br] >= level;
    const highTR = field[tr] >= level;
    const highTL = field[tl] >= level;
    if (highBL === highBR && highBL === highTR && highBL === highTL) continue;
    const corners = [bl, br, tr, tl] as const;
    const edgeDefs = [
      [bl, br, `h:${iy}:${ix}`],
      [br, tr, `v:${iy}:${ix + 1}`],
      [tl, tr, `h:${iy + 1}:${ix}`],
      [bl, tl, `v:${iy}:${ix}`],
    ] as const;
    const crossings: Point3[] = [];
    for (const [a, b, key] of edgeDefs) {
      const highA = field[a] >= level;
      const highB = field[b] >= level;
      if (highA !== highB) crossings.push(edgePoint(a, b, key, level, field, xs, ys, zs));
    }
    if (crossings.length === 2) {
      segments.push({ a: crossings[0], b: crossings[1], used: false });
    } else if (crossings.length === 4) {
      const centerHigh = corners.reduce((sum, index) => sum + field[index], 0) / 4 >= level;
      const pairs = centerHigh ? [[0, 1], [2, 3]] : [[0, 3], [1, 2]];
      for (const [a, b] of pairs) segments.push({ a: crossings[a], b: crossings[b], used: false });
    }
  }
  return segments;
}

export function stitchSegments(segments: Segment[]): Float64Array[] {
  const byKey = new Map<string, number[]>();
  const add = (key: string, index: number): void => {
    const entries = byKey.get(key);
    if (entries) entries.push(index);
    else byKey.set(key, [index]);
  };
  segments.forEach((segment, index) => {
    add(segment.a.key, index);
    add(segment.b.key, index);
  });

  const paths: Float64Array[] = [];
  const starts = segments.map((_, index) => index).sort((a, b) => {
    const aOpen = (byKey.get(segments[a].a.key)?.length === 1 || byKey.get(segments[a].b.key)?.length === 1) ? 0 : 1;
    const bOpen = (byKey.get(segments[b].a.key)?.length === 1 || byKey.get(segments[b].b.key)?.length === 1) ? 0 : 1;
    return aOpen - bOpen || a - b;
  });
  for (const startIndex of starts) {
    if (segments[startIndex].used) continue;
    const start = segments[startIndex];
    const startAtA = byKey.get(start.a.key)?.length === 1 || byKey.get(start.b.key)?.length !== 1;
    let point = startAtA ? start.a : start.b;
    const points: number[] = [point.x, point.y, point.z];
    let segmentIndex = startIndex;
    while (true) {
      const segment = segments[segmentIndex];
      segment.used = true;
      point = segment.a.key === point.key ? segment.b : segment.a;
      points.push(point.x, point.y, point.z);
      const next = (byKey.get(point.key) ?? []).find(index => !segments[index].used);
      if (next === undefined) break;
      segmentIndex = next;
    }
    if (points.length >= 6) paths.push(new Float64Array(points));
  }
  return paths;
}
