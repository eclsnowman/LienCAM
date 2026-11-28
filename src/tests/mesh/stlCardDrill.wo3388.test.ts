// @vitest-environment jsdom
//
// WO-3388 follow-up slice 1, on a real STL: a Drill made on the Operation card from an STL with a
// blind hole detects the hole (the store's loadMeshFeatureTargets, as the New Operation window runs
// it on choosing the STL, WO-2859) and drills it to its own measured floor, as the window saves it:
// the per-hole depth on, and the Smart Height plan on the detected feature. The plate is WO-1846's
// blind-hole fixture, copied from stlFeatureTargets.wo1851 as that order copied it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry, Operation, PhysicalStock, Project, Setup, Tool } from '../../types'
import type { MeshBuffers, Vec3 } from '../../mesh/types'

const stlBytesById = new Map<string, ArrayBuffer>()
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async (id: string, buffer: ArrayBuffer) => { stlBytesById.set(id, buffer) }),
  loadCachedSTL: vi.fn(async (id: string) => stlBytesById.get(id) ?? null),
  removeCachedSTL: vi.fn(async (id: string) => { stlBytesById.delete(id) }),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

// jsdom's localStorage is unusable under vitest's launch flags and the store
// persists on every set(). Same in-memory shim the other store tests install,
// and it has to exist before the store module is imported.
const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } as Storage,
})

const { useCamStore } = await import('../../store')
const { exportBinaryStl, importStl } = await import('../../mesh/stl')
const card = await import('../../ui2/operation-card')
const { loadSourceChains } = await import('../../store/slices/toolpaths')

/** A triangle soup being built up, in the unwelded form an STL writer wants. */
class Soup {
  private readonly coords: number[] = []

  tri(a: Vec3, b: Vec3, c: Vec3): void {
    this.coords.push(...a, ...b, ...c)
  }

  mesh(): MeshBuffers {
    const positions = Float32Array.from(this.coords)
    const indices = new Uint32Array(positions.length / 3)
    for (let i = 0; i < indices.length; i++) indices[i] = i
    return { positions, indices }
  }

  bytes(): ArrayBuffer {
    return exportBinaryStl(this.mesh()).bytes
  }
}

/** `n` points evenly round a circle, counter-clockwise seen from +Z. */
function ring(cx: number, cy: number, r: number, z: number, n: number): Vec3[] {
  return Array.from({ length: n }, (_, k) => {
    const t = (2 * Math.PI * k) / n
    return [cx + r * Math.cos(t), cy + r * Math.sin(t), z] as Vec3
  })
}

/** `n` points round the square of half-size `s`, at exactly representable
 *  offsets (neighbouring cells share these vertices and a weld is by exact
 *  coordinate). */
function squareRing(cx: number, cy: number, s: number, z: number, n: number): Vec3[] {
  const per = n / 8
  return Array.from({ length: n }, (_, k) => {
    const segment = Math.floor(k / per)
    const f = (k % per) / per
    const xy: Array<[number, number]> = [
      [s, s * f], [s * (1 - f), s], [-s * f, s], [-s, s * (1 - f)],
      [-s, -s * f], [-s * (1 - f), -s], [s * f, -s], [s, -s * (1 - f)],
    ]
    return [cx + xy[segment][0], cy + xy[segment][1], z] as Vec3
  })
}

function annulus(soup: Soup, inner: Vec3[], outer: Vec3[], up: boolean): void {
  const n = inner.length
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n
    if (up) {
      soup.tri(inner[k], outer[k], outer[j])
      soup.tri(inner[k], outer[j], inner[j])
    } else {
      soup.tri(inner[k], outer[j], outer[k])
      soup.tri(inner[k], inner[j], outer[j])
    }
  }
}

function wall(soup: Soup, lower: Vec3[], upper: Vec3[], outward: boolean): void {
  const n = lower.length
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n
    if (outward) {
      soup.tri(lower[k], lower[j], upper[j])
      soup.tri(lower[k], upper[j], upper[k])
    } else {
      soup.tri(lower[k], upper[k], upper[j])
      soup.tri(lower[k], upper[j], lower[j])
    }
  }
}

function disk(soup: Soup, loop: Vec3[], centre: Vec3, up: boolean): void {
  const n = loop.length
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n
    if (up) soup.tri(centre, loop[k], loop[j])
    else soup.tri(centre, loop[j], loop[k])
  }
}
const N = 64
const HALF = 20
const THICK = 12

/** WO-1846's blind-hole plate: one hole 8 mm across, 6 mm deep, flat bottom. */
function blindHolePlate(): ArrayBuffer {
  const soup = new Soup()
  const outerTop = squareRing(0, 0, HALF, THICK, N)
  const outerBottom = squareRing(0, 0, HALF, 0, N)
  annulus(soup, ring(0, 0, 4, THICK, N), outerTop, true)
  disk(soup, outerBottom, [0, 0, 0], false)
  wall(soup, ring(0, 0, 4, 6, N), ring(0, 0, 4, THICK, N), false)
  disk(soup, ring(0, 0, 4, 6, N), [0, 0, 6], true)
  wall(soup, outerBottom, outerTop, true)
  return soup.bytes()
}

/** The same part, written where CAD left it. Re-exports a fixture's own bytes
 *  translated by `by`, so the recentring the viewport applies on import is a
 *  real, non-zero shift instead of a no-op. */
function offsetStl(bytes: ArrayBuffer, by: Vec3): ArrayBuffer {
  const mesh = importStl(bytes).mesh
  const positions = Float32Array.from(mesh.positions)
  for (let offset = 0; offset + 2 < positions.length; offset += 3) {
    positions[offset] += by[0]
    positions[offset + 1] += by[1]
    positions[offset + 2] += by[2]
  }
  return exportBinaryStl({ positions, indices: mesh.indices }).bytes
}

/** Where CAD left this part. Nothing about it is special except that no
 *  component is zero and none is a round multiple of the other numbers here. */
const FILE_ORIGIN: Vec3 = [137.5, -62.25, 9.75]

const SETUP_ID = 'setup-1851'
const TOOL_ID = 'tool-1851-drill'
const BLIND_ID = 'geo-1851-blind'

const drillTool: Tool = {
  id: TOOL_ID, name: '5 mm drill', type: 'drill',
  diameter: 5, fluteLength: 40, shankDiameter: 5, overallLength: 80,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 6000, feedRate: 400, plungeRate: 120, depthOfCut: 5, stepover: 2 } },
} as unknown as Tool

const STOCK_ID = 'stock-1851'

/** One explicit stock both plates sit in. A cut cannot be resolved without a
 *  stock coordinate frame (ADR-0003), so the fixture gives it one. */
const stock = {
  id: STOCK_ID, name: 'Stock 1', mode: 'explicit',
  bounds: {
    min: { x: -45, y: -45, z: 0 }, max: { x: 45, y: 45, z: 20 },
    size: { x: 90, y: 90, z: 20 }, center: { x: 0, y: 0, z: 10 },
  },
  position: { x: 0, y: 0, z: 0 },
} as unknown as PhysicalStock

function stlRow(id: string, name: string, size: Vec3): ImportedGeometry {
  return {
    id, name, filename: `${name}.stl`, type: 'mesh', format: 'stl', loaded: true,
    stockId: STOCK_ID, assignedStockId: STOCK_ID,
    boundingBox: {
      min: { x: -size[0] / 2, y: -size[1] / 2, z: 0 },
      max: { x: size[0] / 2, y: size[1] / 2, z: size[2] },
      size: { x: size[0], y: size[1], z: size[2] },
      center: { x: 0, y: 0, z: size[2] / 2 },
    },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  } as unknown as ImportedGeometry
}

function project(geometry: ImportedGeometry[], operations: Operation[]): Project {
  return {
    id: 'p-1851', name: 'STL feature targets', version: '1.0.0',
    createdAt: '2026-09-22T00:00:00.000Z', updatedAt: '2026-09-22T00:00:00.000Z',
    machine: {
      id: 'm-1', name: 'Router', type: 'gantry_router', controller: 'grbl',
      travel: { x: 800, y: 600, z: 200 },
      rapidRate: 5000, maxSpindleRpm: 24000, minSpindleRpm: 8000,
      spindleDirection: 'cw', toolChanger: 'manual', coolant: false, notes: '',
    },
    toolLibrary: [drillTool], geometry, stocks: [stock],
    setups: [{
      id: SETUP_ID, name: 'Setup 1', operations, stock: null, notes: '',
      wcs: {
        id: 'wcs-1', label: 'G54', fixtureOffset: 54,
        origin: { x: 0, y: 0, z: 0 },
        xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      },
    } as unknown as Setup],
    activeSetupId: SETUP_ID, activeOperationId: null,
    sceneStock: {
      mode: 'auto', autoOffsetXY: 2, autoOffsetZTop: 0,
      fixedWidth: 200, fixedHeight: 200, fixedDepth: 20, fixedStocks: [],
    },
    notes: '',
  } as unknown as Project
}

beforeEach(() => {
  stlBytesById.clear()
  stlBytesById.set(BLIND_ID, offsetStl(blindHolePlate(), FILE_ORIGIN))
  useCamStore.setState({ toolLibrary: [drillTool], project: project([stlRow(BLIND_ID, 'Blind', [40, 40, 12])], []) })
  card.cancelOperationCreate()
})

describe('WO-3388 slice 1: a card Drill on a real STL', () => {
  it('detects the blind hole on choosing the STL and drills it to its measured floor', async () => {
    card.requestOperationCreate('drill')
    let t = card.editDraft(card.useOperationCreateTarget.getState()!, 'toolId', TOOL_ID)
    t = card.editDraft(t, 'params.geometryId', BLIND_ID)
    expect(await loadSourceChains(BLIND_ID, 'drill')).toBe(true)
    // the card chooses the source again once the holes land
    t = card.editDraft(t, 'params.geometryId', BLIND_ID)
    const made = card.createFromDraft(t)
    expect(made).toMatchObject({ ok: true })
    const op = useCamStore.getState().project.setups[0].operations[0]
    const intent = (op.smartHeight as unknown as { intent: { policy: { variant: string } } }).intent
    expect(op.geometrySelections).toHaveLength(1)
    expect(op.geometrySelections[0]).toMatch(/^mfh:/)
    expect(op.params).toMatchObject({ perHoleDepth: true })
    expect(intent.policy.variant).toBe('detected_features')
  })
})
