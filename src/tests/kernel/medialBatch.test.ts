import { describe, expect, it } from 'vitest'
import { createMedialService, packMedialRegions, unpackMedialPaths, type MedialBatchResult, type Region } from '../../kernel/medial'
import { medialAxis as legacyAxis } from '../helpers/medialLegacy'

const service = createMedialService()
const rect = (a: number, b: number, c: number, d: number) => [{ x: a, y: b }, { x: c, y: b }, { x: c, y: d }, { x: a, y: d }]
const circle = Array.from({ length: 240 }, (_, i) => {
  const angle = 2 * Math.PI * i / 240, r = 10 + 0.02 * Math.sin(7 * i) * Math.cos(3 * i)
  return { x: r * Math.cos(angle), y: r * Math.sin(angle) }
})
const regions: Region[] = [
  { outer: [], holes: [] },
  { outer: [{ x: 1, y: 2 }], holes: [] },
  { outer: rect(0, 0, 30, 10), holes: [] },
  { outer: rect(0, 0, 40, 20), holes: [[{ x: 10, y: 9.9 }, { x: 10.5, y: 10.1 }, { x: 30.5, y: 10.1 }, { x: 30, y: 9.9 }]] },
  { outer: circle, holes: [] },
]
const settings = { spacing: 0.1 }

function decodeGraph(result: MedialBatchResult, region: number) {
  const base = result.graphOffsets[region], end = result.graphOffsets[region + 1]
  const nodes = Array.from({ length: end - base }, (_, i) => {
    const id = base + i, p = 7 * id, flags = result.vertexFlags[id]
    return {
      x: result.graphVertices[p], y: result.graphVertices[p + 1], r: result.graphVertices[p + 2],
      circumradius: result.graphVertices[p + 3], sep: result.graphVertices[p + 4],
      corner: flags & 2 ? { x: result.graphVertices[p + 5], y: result.graphVertices[p + 6] } : null,
      alive: (flags & 1) !== 0,
      adj: Array.from(result.adjacency.subarray(result.adjacencyOffsets[id], result.adjacencyOffsets[id + 1]), n => n - base),
    }
  })
  const edges = Array.from({ length: result.regionEdgeOffsets[region + 1] - result.regionEdgeOffsets[region] }, (_, i) => {
    const id = result.regionEdgeOffsets[region] + i
    return { a: result.edges[2 * id] - base, b: result.edges[2 * id + 1] - base, secondary: result.edgeFlags[id] !== 0 }
  })
  return { nodes, edges }
}

describe('medial flat boundary and independent legacy differential', () => {
  it('preserves every ordered path, radius, node field, edge flag and adjacency ID across a mixed batch', () => {
    const entries = regions.map((region, index) => ({ region, settings: index === 3 ? { spacing: 1 } : settings }))
    const input = packMedialRegions(entries)
    const snapshot = structuredClone(input)
    const result = service.batch(input, { includeGraph: true })
    expect(input).toEqual(snapshot)
    for (const [index, region] of regions.entries()) {
      let legacyNodes: unknown[] = []
      const paths = legacyAxis(region, entries[index].settings, nodes => { legacyNodes = nodes })
      expect(unpackMedialPaths(result, index)).toEqual(paths)
      const actual = decodeGraph(result, index), expected = service.graph(region, entries[index].settings)
      expect(actual.nodes).toEqual(expected?.nodes ?? [])
      expect(actual.edges).toEqual(expected?.edges ?? [])
      expect(actual.nodes.map(({ circumradius: _radius, ...node }) => node)).toEqual(legacyNodes)
    }
    const dot = unpackMedialPaths(result, 4)
    expect(dot).toHaveLength(1)
    expect(dot[0].points).toHaveLength(1)
    expect(result.pathFlags[result.regionPathOffsets[4]]).toBe(2)
    expect(result.edgeFlags.some(flag => flag === 1)).toBe(true)
    expect(result.vertexFlags.some(flag => (flag & 2) !== 0)).toBe(true)
  })

  it('preserves explicit spacing, pruning, corner and radius-simplification settings', () => {
    const opts = { spacing: 0.3, pruneLength: 0, simplifyTolerance: 0, cornerAngleDeg: 25 }
    const region = regions[3]
    const result = service.batch(packMedialRegions([{ region, settings: opts }]))
    expect(unpackMedialPaths(result)).toEqual(legacyAxis(region, opts))
    expect(result.graphVertices).toHaveLength(0)
    expect(result.adjacencyOffsets).toEqual(Uint32Array.of(0))
  })

  it('owns published buffers across later larger calls, caller mutation and failures', () => {
    const input = packMedialRegions([{ region: regions[2], settings }])
    const result = service.batch(input, { includeGraph: true }), copy = structuredClone(result)
    input.xy.fill(0)
    service.batch(packMedialRegions(regions.map(region => ({ region, settings }))), { includeGraph: true })
    const invalid = packMedialRegions([{ region: regions[2], settings }])
    invalid.xy[0] = NaN
    expect(() => service.batch(invalid)).toThrow(/finite/)
    expect(result).toEqual(copy)
    result.vertices.fill(100)
    expect(service.axis(regions[2], settings)).toEqual(legacyAxis(regions[2], settings))
  })

  it('publishes nothing on pre-abort and accepts the next independent call', () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled medial request'))
    const input = packMedialRegions([{ region: regions[2], settings }]), copy = structuredClone(input)
    expect(() => service.batch(input, { signal: controller.signal })).toThrow('cancelled medial request')
    expect(input).toEqual(copy)
    expect(unpackMedialPaths(service.batch(input))).toEqual(legacyAxis(regions[2], settings))
  })

  it('validates all CSR boundaries/settings before any geometry is constructed', () => {
    const make = () => packMedialRegions([{ region: regions[2], settings }])
    const broken = [
      { ...make(), xy: Float64Array.of(0) },
      { ...make(), ringOffsets: Uint32Array.of(0, 5) },
      { ...make(), ringOffsets: Uint32Array.of(0, 3, 2, 4), regionOffsets: Uint32Array.of(0, 3) },
      { ...make(), regionOffsets: Uint32Array.of(1, 1) },
      { ...make(), settings: [] },
      { ...make(), settings: [{ spacing: Infinity }] },
    ]
    for (const input of broken) expect(() => service.batch(input)).toThrow(/Medial/)
    const empty = service.batch(packMedialRegions([]))
    expect(empty.regionPathOffsets).toEqual(Uint32Array.of(0))
    expect(empty.pathOffsets).toEqual(Uint32Array.of(0))
    expect(() => unpackMedialPaths(empty)).toThrow(/out of range/)
  })

  it('keeps the old spacing budget/clamps and both parked policy values', () => {
    const region = regions[2]
    const perimeter = 80
    for (const tolerance of [0, 0.01, 1]) {
      expect(service.carveSpacing(region, tolerance)).toBe(Math.max(Math.max(0.05, Math.min(0.5, tolerance * 8)), perimeter / 60_000))
    }
    for (const stepover of [0, 0.5, 4]) {
      expect(service.floorCoreSpacing(region, stepover)).toBe(Math.max(Math.max(0.05, Math.min(stepover / 4, 0.5)), perimeter / 60_000))
    }
    expect(service.policy).toEqual({ vcarve_dot_plunge: 'off', vcarve_flat_clearing: 'built_in' })
  })
})
