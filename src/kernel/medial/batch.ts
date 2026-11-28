import type { AxisPath, MedialAxisOptions, MedialGraph, Region } from './contracts'

/** Offsets count vertices, rings, then regions, respectively. Inputs are borrowed
 * synchronously; the service neither retains nor mutates them. */
export interface MedialBatchInput {
  xy: Float64Array
  ringOffsets: Uint32Array
  regionOffsets: Uint32Array
  settings: readonly MedialAxisOptions[]
}

/** Every buffer is owned by this result, with no scratch views or live handles.
 * Later calls, failures and cancellation cannot invalidate an earlier result.
 * Path vertices are XY-radius triples; graph vertices are
 * [x,y,r,circumradius,separation,cornerX,cornerY], absent corners use NaN.
 * Graph IDs and adjacency are global to the batch, in original insertion order.
 * Edge ID = its pair index; flag bit 0 means secondary. Graph vertex flag bits
 * 0/1 mean alive/corner; path flag bits 0/1 mean closed/point site. */
export interface MedialBatchResult {
  vertices: Float64Array
  pathOffsets: Uint32Array
  regionPathOffsets: Uint32Array
  pathFlags: Uint8Array
  graphVertices: Float64Array
  graphOffsets: Uint32Array
  vertexFlags: Uint8Array
  adjacency: Uint32Array
  adjacencyOffsets: Uint32Array
  edges: Uint32Array
  edgeFlags: Uint8Array
  regionEdgeOffsets: Uint32Array
}

export interface MedialBatchOptions {
  /** Graph witnesses are opt-in; motion consumers only need paths. */
  includeGraph?: boolean
  /** Checked before work and between regions. Each region remains synchronous,
   * matching the existing worker's cancellation granularity. */
  signal?: AbortSignal
}

type Solve = (region: Region, settings: MedialAxisOptions) => { paths: AxisPath[]; graph: MedialGraph | null }

function checkOffsets(offsets: Uint32Array, end: number, label: string): void {
  if (!offsets.length || offsets[0] !== 0 || offsets[offsets.length - 1] !== end) throw new Error(`Medial ${label} offsets do not cover their input`)
  for (let i = 1; i < offsets.length; i++) if (offsets[i] < offsets[i - 1]) throw new Error(`Medial ${label} offsets are unordered`)
}

/** One synchronous batch, no initialization, cache, global state or disposal.
 * Validate the complete boundary before constructing the first region. */
export function evaluateMedialBatch(input: MedialBatchInput, solve: Solve, options: MedialBatchOptions = {}): MedialBatchResult {
  options.signal?.throwIfAborted()
  if (input.xy.length % 2) throw new Error('Medial XY coordinates must be pairs')
  checkOffsets(input.ringOffsets, input.xy.length / 2, 'ring')
  checkOffsets(input.regionOffsets, input.ringOffsets.length - 1, 'region')
  if (input.settings.length !== input.regionOffsets.length - 1) throw new Error('Medial settings must name every region')
  for (const value of input.xy) if (!Number.isFinite(value)) throw new Error('Medial coordinates must be finite')
  for (const settings of input.settings) {
    if (!Number.isFinite(settings.spacing) || [settings.pruneLength, settings.simplifyTolerance, settings.cornerAngleDeg].some(v => v !== undefined && !Number.isFinite(v))) {
      throw new Error('Medial settings must be finite')
    }
  }
  const vertices: number[] = [], pathOffsets = [0], regionPathOffsets = [0], pathFlags: number[] = []
  const graphVertices: number[] = [], graphOffsets = [0], vertexFlags: number[] = []
  const adjacency: number[] = [], adjacencyOffsets = [0], edges: number[] = [], edgeFlags: number[] = [], regionEdgeOffsets = [0]
  for (let r = 0; r < input.settings.length; r++) {
    options.signal?.throwIfAborted()
    const rings: Region['outer'][] = []
    for (let k = input.regionOffsets[r]; k < input.regionOffsets[r + 1]; k++) {
      const ring: Region['outer'] = []
      for (let p = input.ringOffsets[k]; p < input.ringOffsets[k + 1]; p++) ring.push({ x: input.xy[2 * p], y: input.xy[2 * p + 1] })
      rings.push(ring)
    }
    const { paths, graph } = solve({ outer: rings[0] ?? [], holes: rings.slice(1) }, input.settings[r])
    for (const path of paths) {
      for (const p of path.points) vertices.push(p.x, p.y, p.r)
      pathOffsets.push(vertices.length / 3)
      pathFlags.push(Number(path.closed) | (path.points.length === 1 ? 2 : 0))
    }
    regionPathOffsets.push(pathFlags.length)
    if (options.includeGraph && graph) {
      const base = vertexFlags.length
      for (const n of graph.nodes) {
        graphVertices.push(n.x, n.y, n.r, n.circumradius, n.sep, n.corner?.x ?? NaN, n.corner?.y ?? NaN)
        vertexFlags.push(Number(n.alive) | (n.corner ? 2 : 0))
        for (const id of n.adj) adjacency.push(base + id)
        adjacencyOffsets.push(adjacency.length)
      }
      for (const e of graph.edges) { edges.push(base + e.a, base + e.b); edgeFlags.push(Number(e.secondary)) }
    }
    graphOffsets.push(vertexFlags.length)
    regionEdgeOffsets.push(edgeFlags.length)
  }
  options.signal?.throwIfAborted()
  return {
    vertices: Float64Array.from(vertices), pathOffsets: Uint32Array.from(pathOffsets), regionPathOffsets: Uint32Array.from(regionPathOffsets), pathFlags: Uint8Array.from(pathFlags),
    graphVertices: Float64Array.from(graphVertices), graphOffsets: Uint32Array.from(graphOffsets), vertexFlags: Uint8Array.from(vertexFlags),
    adjacency: Uint32Array.from(adjacency), adjacencyOffsets: Uint32Array.from(adjacencyOffsets), edges: Uint32Array.from(edges), edgeFlags: Uint8Array.from(edgeFlags), regionEdgeOffsets: Uint32Array.from(regionEdgeOffsets),
  }
}

/** Object-policy adapter; packing preserves every coordinate and ring order. */
export function packMedialRegions(regions: readonly { region: Region; settings: MedialAxisOptions }[]): MedialBatchInput {
  const xy: number[] = [], ringOffsets = [0], regionOffsets = [0]
  for (const { region } of regions) {
    for (const ring of [region.outer, ...region.holes]) {
      for (const p of ring) xy.push(p.x, p.y)
      ringOffsets.push(xy.length / 2)
    }
    regionOffsets.push(ringOffsets.length - 1)
  }
  return { xy: Float64Array.from(xy), ringOffsets: Uint32Array.from(ringOffsets), regionOffsets: Uint32Array.from(regionOffsets), settings: regions.map(r => ({ ...r.settings })) }
}

/** Decode one region's ordered paths for existing motion-policy consumers. */
export function unpackMedialPaths(result: MedialBatchResult, region = 0): AxisPath[] {
  if (!Number.isInteger(region) || region < 0 || region + 1 >= result.regionPathOffsets.length) throw new Error('Medial result region is out of range')
  const paths: AxisPath[] = []
  for (let k = result.regionPathOffsets[region]; k < result.regionPathOffsets[region + 1]; k++) {
    const points: AxisPath['points'] = []
    for (let p = result.pathOffsets[k]; p < result.pathOffsets[k + 1]; p++) points.push({ x: result.vertices[3 * p], y: result.vertices[3 * p + 1], r: result.vertices[3 * p + 2] })
    paths.push({ points, closed: (result.pathFlags[k] & 1) !== 0 })
  }
  return paths
}
