// WO-3357 (Design redo lane A, owner 2026-11-01): one sketch holds many layers.
// A 3-layer DXF opens as ONE sketch with 3 layers (never 3 sketches); the pure
// layer/group helpers behave and refuse with a reason; a block instance's
// members take the instance's layer (owner ruling 1); loop ids stay stable
// across Finish -> reopen -> Finish. Driven through importDXF and the store
// actions the Edit-sketch and Finish buttons call.

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import type { Sketch, SketchEntity } from '../../lib/sketch/types'
import type { ImportedGeometry } from '../../types'
import { importDXF } from '../../lib/import/dxfImporter'
import { assignStableLoopIds } from '../../lib/geometry/loopId'

class StubWorker {
  onmessage: ((e: unknown) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(): void {}
  terminate(): void {}
}
vi.stubGlobal('Worker', StubWorker)
vi.stubGlobal('localStorage', {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
})

let useCamStore: typeof import('../../store').useCamStore
let L: typeof import('../../lib/sketch/layers')
let groupIntoBlock: typeof import('../../lib/sketch/blocks').groupIntoBlock

beforeAll(async () => {
  ;({ useCamStore } = await import('../../store'))
  L = await import('../../lib/sketch/layers')
  ;({ groupIntoBlock } = await import('../../lib/sketch/blocks'))
})

beforeEach(() => {
  useCamStore.setState((s) => ({
    activeSketch: null,
    sketchSolveStatus: null,
    sketchSelectedIds: [],
    sketchNotice: null,
    sketchEntrySnapshot: null,
    lastNonSketchMode: 'setup' as const,
    viewer: { ...s.viewer, mode: 'setup' as const },
    project: { ...s.project, geometry: [], setups: [] },
    projectHistory: [],
    sketchHistory: [],
    projectFuture: [],
    sketchFuture: [],
    toolSlicesHistory: [],
    toolSlicesFuture: [],
  }))
})

const st = () => useCamStore.getState()
const tick = () => new Promise((r) => setTimeout(r, 0))

/** A DXF of three closed squares, one per layer. */
function threeLayerDxf(): string {
  const out: string[] = ['0', 'SECTION', '2', 'ENTITIES']
  const square = (layer: string, x: number, size: number) => {
    const p = [[x, 0], [x + size, 0], [x + size, size], [x, size]]
    for (let i = 0; i < 4; i++) {
      const [a, b] = [p[i], p[(i + 1) % 4]]
      out.push('0', 'LINE', '8', layer, '10', String(a[0]), '20', String(a[1]), '11', String(b[0]), '21', String(b[1]))
    }
  }
  square('Outline', 0, 40)
  square('Pocket', 60, 20)
  square('Holes', 100, 10)
  out.push('0', 'ENDSEC', '0', 'EOF')
  return out.join('\n')
}

function addDxfPart(id: string): ImportedGeometry {
  let n = 0
  const result = importDXF(threeLayerDxf(), { newLayerId: () => `${id}-layer-${n++}` })
  const geo: ImportedGeometry = {
    id,
    name: 'three-layers.dxf',
    filename: 'three-layers.dxf',
    type: 'curves_2d',
    format: 'dxf',
    boundingBox: result.boundingBox,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    loaded: true,
    loops: assignStableLoopIds(result.loops, id),
    layers2d: result.layers,
  }
  st().addGeometry(geo)
  return st().project.geometry.find((g) => g.id === id)!
}

function line(id: string, x0: number, y0: number, x1: number, y1: number, layerId?: string): SketchEntity {
  return { id, kind: 'line', construction: false, start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, ...(layerId ? { layerId } : {}) }
}

function rect(prefix: string, x: number, size: number, layerId?: string): SketchEntity[] {
  return [
    line(`${prefix}-b`, x, 0, x + size, 0, layerId),
    line(`${prefix}-r`, x + size, 0, x + size, size, layerId),
    line(`${prefix}-t`, x + size, size, x, size, layerId),
    line(`${prefix}-l`, x, size, x, 0, layerId),
  ]
}

function twoLayerSketch(): Sketch {
  return {
    id: 'sk',
    layers: [L.makeSketchLayer('A', 'Alpha'), L.makeSketchLayer('B', 'Beta')],
    currentLayerId: 'A',
    entities: [...rect('a', 0, 10, 'A'), ...rect('b', 20, 10, 'B')],
    constraints: [],
    dimensions: [],
    solveStatus: null,
  }
}

describe('WO-3357 DXF import: one sketch, many layers', () => {
  it('mints layer ids once (never the DXF name) and keeps the name', () => {
    let n = 0
    const result = importDXF(threeLayerDxf(), { newLayerId: () => `minted-${n++}` })
    expect(result.layers.map((l) => l.name).sort()).toEqual(['Holes', 'Outline', 'Pocket'])
    expect(result.layers.every((l) => l.id.startsWith('minted-'))).toBe(true)
    const ids = new Set(result.layers.map((l) => l.id))
    expect(result.loops).toHaveLength(3)
    expect(result.loops.every((lp) => ids.has(lp.layerId))).toBe(true)
    // Default mint: two imports of the same file never share layer ids.
    const a = importDXF(threeLayerDxf()).layers.map((l) => l.id)
    const b = importDXF(threeLayerDxf()).layers.map((l) => l.id)
    expect(a.some((id) => b.includes(id))).toBe(false)
  })

  it('a 3-layer DXF opens and finishes as ONE sketch with 3 layers', async () => {
    const geo = addDxfPart('dxf1')
    const [first, second] = geo.layers2d!
    expect(geo.layers2d).toHaveLength(3)
    expect(st().openSketchForLayer(second.id, geo.id)).toBe(true)
    await tick()
    const sk = st().activeSketch!
    expect(sk.layers.map((l) => l.id)).toEqual(geo.layers2d!.map((l) => l.id))
    expect(sk.layers.map((l) => l.name)).toEqual(geo.layers2d!.map((l) => l.name))
    expect(sk.currentLayerId).toBe(second.id)
    // Each layer arrives as one block on its own layer.
    const blocks = sk.entities.filter((e) => e.kind === 'block')
    expect(blocks.map((b) => b.layerId)).toEqual(geo.layers2d!.map((l) => l.id))

    // Clicking another layer of the SAME open sketch switches the current
    // layer; it never opens a second document.
    expect(st().openSketchForLayer(first.id, geo.id)).toBe(true)
    expect(st().activeSketch!.id).toBe(sk.id)
    expect(st().activeSketch!.currentLayerId).toBe(first.id)

    st().finishSketch()
    await tick()
    const after = st().project.geometry.find((g) => g.id === geo.id)!
    expect(after.sketches).toHaveLength(1)
    expect(after.sketches![0].layers).toHaveLength(3)
    expect(after.layers2d!.map((l) => l.id).sort()).toEqual(geo.layers2d!.map((l) => l.id).sort())
    for (const l of geo.layers2d!) {
      expect((after.loops ?? []).filter((lp) => lp.layerId === l.id)).toHaveLength(1)
    }
  })

  it('loop ids stay stable across Finish -> reopen -> Finish', async () => {
    const geo = addDxfPart('dxf2')
    const layerId = geo.layers2d![0].id
    st().openSketchForLayer(layerId, geo.id)
    await tick()
    st().finishSketch()
    await tick()
    const ids1 = (st().project.geometry.find((g) => g.id === geo.id)!.loops ?? []).map((lp) => lp.id).sort()
    expect(ids1).toHaveLength(3)

    st().openSketchForLayer(geo.layers2d![2].id, geo.id)
    await tick()
    expect(st().project.geometry.find((g) => g.id === geo.id)!.sketches).toHaveLength(1)
    st().finishSketch()
    await tick()
    const after = st().project.geometry.find((g) => g.id === geo.id)!
    expect((after.loops ?? []).map((lp) => lp.id).sort()).toEqual(ids1)
    expect(after.sketches).toHaveLength(1)
  })
})

describe('WO-3357 layer helpers', () => {
  it('add / rename / set current / move entities / delete', () => {
    let sk = twoLayerSketch()
    const add = L.addSketchLayer(sk, L.makeSketchLayer('C', 'Gamma'), { makeCurrent: true })
    expect(add.ok).toBe(true)
    if (!add.ok) return
    sk = add.sketch
    expect(sk.currentLayerId).toBe('C')
    expect(L.addSketchLayer(sk, L.makeSketchLayer('C', 'Dup')).ok).toBe(false)

    const ren = L.renameSketchLayer(sk, 'C', ' Holes ')
    expect(ren.ok && ren.sketch.layers.find((l) => l.id === 'C')!.name).toBe('Holes')
    expect(L.renameSketchLayer(sk, 'C', '   ').ok).toBe(false)

    expect(L.setCurrentSketchLayer(sk, 'B').ok).toBe(true)
    expect(L.setCurrentSketchLayer(sk, 'nope').ok).toBe(false)

    const moved = L.moveEntitiesToLayer(sk, ['a-b', 'a-r'], 'C')
    expect(moved.ok).toBe(true)
    if (!moved.ok) return
    expect(L.entitiesOnLayer(moved.sketch, 'C').map((e) => e.id)).toEqual(['a-b', 'a-r'])

    // A layer that still holds items is not deleted out from under them.
    const refused = L.deleteSketchLayer(moved.sketch, 'C')
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.message).toMatch(/still holds 2 items/)
    const del = L.deleteSketchLayer(moved.sketch, 'C', { moveTo: 'A' })
    expect(del.ok).toBe(true)
    if (!del.ok) return
    expect(del.sketch.layers.map((l) => l.id)).toEqual(['A', 'B'])
    expect(L.entitiesOnLayer(del.sketch, 'A')).toHaveLength(4)
    expect(del.sketch.currentLayerId).toBe('A')

    // The last layer is never deleted.
    const one: Sketch = { ...twoLayerSketch(), layers: [L.makeSketchLayer('A', 'Alpha')], entities: [] }
    expect(L.deleteSketchLayer(one, 'A').ok).toBe(false)
  })

  it('a move off or onto a locked layer is refused', () => {
    const sk = twoLayerSketch()
    const locked = L.setSketchLayerProps(sk, 'B', { locked: true })
    expect(locked.ok).toBe(true)
    if (!locked.ok) return
    const onto = L.moveEntitiesToLayer(locked.sketch, ['a-b'], 'B')
    expect(onto.ok).toBe(false)
    const off = L.moveEntitiesToLayer(locked.sketch, ['b-b'], 'A')
    expect(off.ok).toBe(false)
    if (!off.ok) expect(off.message).toBe('Layer "Beta" is locked.')
  })

  it('groups may span layers; create and delete', () => {
    const sk = twoLayerSketch()
    const made = L.createSketchGroup(sk, { id: 'g1', name: 'Mixed', memberIds: ['a-b', 'b-b'] })
    expect(made.ok).toBe(true)
    if (!made.ok) return
    expect(made.sketch.groups).toEqual([{ id: 'g1', name: 'Mixed', memberIds: ['a-b', 'b-b'] }])
    expect(L.createSketchGroup(made.sketch, { id: 'g1', name: 'Again', memberIds: ['a-b'] }).ok).toBe(false)
    expect(L.createSketchGroup(sk, { id: 'g2', name: 'Ghost', memberIds: ['zzz'] }).ok).toBe(false)
    const gone = L.deleteSketchGroup(made.sketch, 'g1')
    expect(gone.ok && gone.sketch.groups).toEqual([])
    expect(L.deleteSketchGroup(sk, 'g1').ok).toBe(false)
  })

  it("a block instance's members take the instance's layer (owner ruling 1)", () => {
    // The members were drawn on B, then grouped into a block that sits on A.
    const base: Sketch = { ...twoLayerSketch(), entities: rect('m', 0, 10, 'B') }
    const grouped = groupIntoBlock(base, base.entities.map((e) => e.id), (() => { let n = 0; return () => `blk-${n++}` })())
    expect(grouped.ok).toBe(true)
    if (!grouped.ok) return
    const sk: Sketch = {
      ...grouped.sketch,
      entities: grouped.sketch.entities.map((e) => (e.kind === 'block' ? { ...e, layerId: 'A' } : e)),
    }
    const bakes = L.bakeSketchLayers(sk)
    const byLayer = Object.fromEntries(bakes.map((b) => [b.layer.id, b.result.loops]))
    expect(byLayer.A).toHaveLength(1)
    expect(byLayer.A[0].layerId).toBe('A')
    expect(byLayer.B).toHaveLength(0)
  })

  it('a hidden layer bakes nothing (owner ruling 2)', () => {
    const hidden = L.setSketchLayerProps(twoLayerSketch(), 'B', { visible: false })
    expect(hidden.ok).toBe(true)
    if (!hidden.ok) return
    const bakes = L.bakeSketchLayers(hidden.sketch)
    expect(bakes.map((b) => b.layer.id)).toEqual(['A'])
    expect(bakes[0].result.loops.every((lp) => lp.layerId === 'A')).toBe(true)
  })

  it('stamps the current layer on entities added without one', () => {
    const sk: Sketch = { ...twoLayerSketch(), currentLayerId: 'B', entities: [line('x', 0, 0, 1, 1)] }
    const stamped = L.stampEntityLayers(sk)
    expect(stamped.entities[0].layerId).toBe('B')
    expect(L.stampEntityLayers(stamped)).toBe(stamped)
  })

  it('a solver write-back without layer ids keeps every entity on its own layer', async () => {
    const store = await import('../../store')
    const live = twoLayerSketch()
    useCamStore.setState({ activeSketch: live })
    // A solve result carries the entities as they were posted: no layerId.
    const solved = live.entities.map(({ layerId: _l, ...e }) => { void _l; return { ...e } as SketchEntity })
    const fresh = line('new', 50, 0, 60, 0)
    const ok = store.commitSketchGeometry(store.currentSketchGeometryEpoch(), 'sketchWorker.onmessage.solveComplete',
      (sk) => ({ activeSketch: { ...sk, entities: [...solved, fresh] } }))
    expect(ok).toBe(true)
    const after = useCamStore.getState().activeSketch!
    for (const e of live.entities) {
      expect(after.entities.find((x) => x.id === e.id)!.layerId).toBe(e.layerId)
    }
    expect(after.entities.find((x) => x.id === 'new')!.layerId).toBe('A')
  })

  it('the lock check passes an old-shape sketch (no layers) instead of throwing', () => {
    const old = { ...twoLayerSketch(), layers: undefined } as unknown as Sketch
    expect(L.lockedLayerTouched(old, { ...old, entities: [] })).toBeNull()
  })
})

describe('WO-3357 model-linked layer ids carry the sketch layer', () => {
  it('sketch-input:<item>:<node>:<layer> round-trips, colons included', async () => {
    const { sketchInputLayerId, parseSketchInputLayerId } = await import('../../lib/cam/sketchInput')
    const id = sketchInputLayerId('item:1', 'node:2', 'layer:3')
    expect(id.startsWith('sketch-input:')).toBe(true)
    expect(parseSketchInputLayerId(id)).toEqual({ modelItemId: 'item:1', nodeId: 'node:2', sketchLayerId: 'layer:3' })
    expect(parseSketchInputLayerId(sketchInputLayerId('m', 'n', 'l'))).toEqual({ modelItemId: 'm', nodeId: 'n', sketchLayerId: 'l' })
    // The old two-part id is not a link (ADR-0040: no legacy).
    expect(parseSketchInputLayerId('sketch-input:m:n')).toBeNull()
    expect(parseSketchInputLayerId('dxf-layer-1')).toBeNull()
  })
})

// Audit (attempt 2): a sketch that loses a layer must not keep a constraint or
// dimension naming an entity that left with it. The solver mapping fails loud
// on an unknown id, so ONE dangling reference makes the whole document
// unsolvable (invalid_sketch). The references are read through refIds.ts, the
// repo's one authority on which keys name an entity (line, a/b, object, axis,
// origin.entityId ... not only entityId).
describe('WO-3357 a removed layer takes every reference to its entities with it', () => {
  // Layer A: two lines with bare-string references (horizontal.line, equal.a/b)
  // and a dimension; layer B: one line, grounded, plus a coincident across A-B.
  function referencedSketch(): Sketch {
    return {
      id: 'sk',
      layers: [L.makeSketchLayer('A', 'Alpha'), L.makeSketchLayer('B', 'Beta'), L.makeSketchLayer('C', 'Gamma')],
      currentLayerId: 'A',
      entities: [line('l1', 0, 0, 10, 0, 'A'), line('l2', 0, 5, 10, 5, 'A'), line('m1', 20, 0, 30, 0, 'B'), line('n1', 40, 0, 50, 0, 'C')],
      constraints: [
        { id: 'h1', kind: 'horizontal', line: 'l1' },
        { id: 'eq1', kind: 'equal', a: 'l1', b: 'l2' },
        { id: 'x1', kind: 'coincident', a: { entityId: 'l1', site: 'end' }, b: { entityId: 'm1', site: 'start' } },
        { id: 'fixB', kind: 'fix', entityId: 'm1' },
        { id: 'fixC', kind: 'fix', entityId: 'n1' },
      ],
      dimensions: [
        { id: 'd1', kind: 'distance', a: { entityId: 'l1', site: 'start' }, b: { entityId: 'l2', site: 'start' }, value: 5 },
      ],
      solveStatus: null,
    } as Sketch
  }

  function danglingRefs(sk: Sketch, refIds: typeof import('../../lib/sketch/refIds')): string[] {
    const live = new Set(sk.entities.map((e) => e.id))
    return [
      ...sk.constraints.flatMap((c) => refIds.constraintRefIds(c).filter((id) => !live.has(id)).map((id) => `${c.id}->${id}`)),
      ...sk.dimensions.flatMap((d) => refIds.dimensionRefIds(d).filter((id) => !live.has(id)).map((id) => `${d.id}->${id}`)),
    ]
  }

  async function solves(sk: Sketch): Promise<{ ok: boolean; reason?: string }> {
    const { createGcsWrapper } = await import('../../lib/planegcs/planegcsLoader')
    const { solveSketchOnWrapper } = await import('../../lib/sketch/solver/gcsMapping')
    const out = solveSketchOnWrapper(await createGcsWrapper(), sk) as { ok: boolean; reason?: string }
    return { ok: out.ok, reason: out.reason }
  }

  it('control: the intact three-layer document solves', async () => {
    expect((await solves(referencedSketch())).ok).toBe(true)
  })

  it('delete-layer route: the surviving document names no removed entity and solves', async () => {
    const refIds = await import('../../lib/sketch/refIds')
    const out = L.removeLayerFromSketch(referencedSketch(), 'A')!
    expect(out.entities.map((e) => e.id)).toEqual(['m1', 'n1'])
    expect(danglingRefs(out, refIds)).toEqual([])
    // Only the references to the removed layer go; the others stay.
    expect(out.constraints.map((c) => c.id)).toEqual(['fixB', 'fixC'])
    expect(out.dimensions).toEqual([])
    expect(await solves(out)).toEqual({ ok: true, reason: undefined })
  })

  it('promote route: the one-layer document names no other layer entity and solves', async () => {
    const refIds = await import('../../lib/sketch/refIds')
    const out = L.removeOtherSketchLayers(referencedSketch(), 'A')!
    expect(out.layers.map((l) => l.id)).toEqual(['A'])
    expect(out.entities.map((e) => e.id)).toEqual(['l1', 'l2'])
    expect(danglingRefs(out, refIds)).toEqual([])
    // A's own references stay with it; the coincident across A-B goes.
    expect(out.constraints.map((c) => c.id)).toEqual(['h1', 'eq1'])
    expect(out.dimensions.map((d) => d.id)).toEqual(['d1'])
    expect((await solves(out)).ok).toBe(true)

    // Promoting B: A's references sit on bare-string keys (line, a/b), which a
    // walk over entityId-style keys alone would miss and keep.
    const b = L.removeOtherSketchLayers(referencedSketch(), 'B')!
    expect(b.entities.map((e) => e.id)).toEqual(['m1'])
    expect(danglingRefs(b, refIds)).toEqual([])
    expect(b.constraints.map((c) => c.id)).toEqual(['fixB'])
    expect(b.dimensions).toEqual([])
    expect((await solves(b)).ok).toBe(true)
  })

  it('store deleteGeometryLayer on a finished 3-layer DXF sketch: the stored sketch solves after', async () => {
    const refIds = await import('../../lib/sketch/refIds')
    const geo = addDxfPart('dxf-del')
    const [gone, kept] = geo.layers2d!
    st().openSketchForLayer(kept.id, geo.id)
    await tick()
    st().finishSketch()
    await tick()
    const before = st().project.geometry.find((g) => g.id === geo.id)!.sketches![0]
    // Each lifted layer arrives as a grounded block: a fix names its block.
    const goneIds = new Set(before.entities.filter((e) => e.layerId === gone.id).map((e) => e.id))
    expect(before.constraints.some((c) => refIds.constraintRefIds(c).some((id) => goneIds.has(id)))).toBe(true)

    st().deleteGeometryLayer(geo.id, gone.id)
    const after = st().project.geometry.find((g) => g.id === geo.id)!.sketches![0]
    expect(after.layers.map((l) => l.id)).not.toContain(gone.id)
    expect(after.entities.length).toBeGreaterThan(0)
    expect(danglingRefs(after, refIds)).toEqual([])
    expect((await solves(after)).ok).toBe(true)
  })
})
