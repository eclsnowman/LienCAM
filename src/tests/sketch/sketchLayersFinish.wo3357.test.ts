// WO-3357 (Design redo lane A, owner 2026-11-01): Finish bakes once per sketch
// layer. A 3-layer sketch writes three normal 2D layers whose ids ARE the
// sketch layer ids, in ONE undo step; a hidden layer writes none (it stays out
// of Toolpath, owner ruling 2); a locked layer refuses every edit, checked per
// edit rather than only when the sketch opens. Driven through the production
// store actions the toolbar buttons call.

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import type { Sketch, SketchEntity } from '../../lib/sketch/types'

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

beforeAll(async () => {
  ;({ useCamStore } = await import('../../store'))
  L = await import('../../lib/sketch/layers')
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

/** A fresh sketch (its own part) with two more layers added, one rectangle per
 *  layer, each drawn through addEntity on the current layer. */
async function threeLayerSketch(): Promise<{ ids: string[]; ownerId: string }> {
  st().startNewSketch()
  await tick()
  const first = st().activeSketch!.currentLayerId
  let sk: Sketch = st().activeSketch!
  for (const [id, name] of [['wo3357-b', 'Pocket'], ['wo3357-c', 'Holes']] as const) {
    const r = L.addSketchLayer(sk, L.makeSketchLayer(id, name))
    if (!r.ok) throw new Error(r.message)
    sk = r.sketch
  }
  useCamStore.setState({ activeSketch: sk })
  const ids = [first, 'wo3357-b', 'wo3357-c']
  for (const [i, layerId] of ids.entries()) {
    useCamStore.setState({ activeSketch: { ...st().activeSketch!, currentLayerId: layerId } })
    for (const e of rect(`r${i}`, i * 30, 10)) st().addEntity(e)
  }
  return { ids, ownerId: st().activeSketch!.ownerGeometryId! }
}

const part = (id: string) => st().project.geometry.find((g) => g.id === id)!
const loopsOn = (geoId: string, layerId: string) => (part(geoId).loops ?? []).filter((lp) => lp.layerId === layerId)

describe('WO-3357 Finish bakes once per sketch layer', () => {
  it('writes 3 2D layers with the sketch layer ids, in one undo step', async () => {
    const { ids, ownerId } = await threeLayerSketch()
    // Every entity landed on the layer that was current when it was drawn.
    for (const [i, layerId] of ids.entries()) {
      expect(st().activeSketch!.entities.filter((e) => e.id.startsWith(`r${i}-`)).every((e) => e.layerId === layerId)).toBe(true)
    }
    const historyBefore = st().projectHistory.length
    st().finishSketch()
    await tick()
    expect(st().projectHistory.length).toBe(historyBefore + 1)
    const owner = part(ownerId)
    expect(owner.layers2d!.map((l) => l.id)).toEqual(ids)
    expect(owner.layers2d!.map((l) => l.name).slice(1)).toEqual(['Pocket', 'Holes'])
    for (const layerId of ids) expect(loopsOn(ownerId, layerId)).toHaveLength(1)
    expect(owner.sketches).toHaveLength(1)
    expect(owner.sketches![0].layers.map((l) => l.id)).toEqual(ids)

    // One Undo rewinds all three layers together (back into the open sketch).
    st().undo()
    await tick()
    const rewound = st().project.geometry.find((g) => g.id === ownerId)
    for (const layerId of ids) {
      expect((rewound?.loops ?? []).filter((lp) => lp.layerId === layerId)).toHaveLength(0)
    }
  })

  it('a hidden layer writes no 2D layer and no loops', async () => {
    const { ids, ownerId } = await threeLayerSketch()
    const hidden = L.setSketchLayerProps(st().activeSketch!, ids[2], { visible: false })
    if (!hidden.ok) throw new Error(hidden.message)
    useCamStore.setState({ activeSketch: hidden.sketch })
    st().finishSketch()
    await tick()
    const owner = part(ownerId)
    expect(owner.layers2d!.map((l) => l.id)).toEqual(ids.slice(0, 2))
    expect(loopsOn(ownerId, ids[2])).toHaveLength(0)
    // The document keeps the hidden layer and its drawing.
    expect(owner.sketches![0].layers.map((l) => l.id)).toEqual(ids)
    expect(owner.sketches![0].entities.filter((e) => e.layerId === ids[2])).toHaveLength(4)
  })

  it('a locked layer refuses each edit; other layers still edit', async () => {
    const { ids } = await threeLayerSketch()
    const locked = L.setSketchLayerProps(st().activeSketch!, ids[1], { locked: true })
    if (!locked.ok) throw new Error(locked.message)
    useCamStore.setState({ activeSketch: locked.sketch })
    const count = () => st().activeSketch!.entities.length
    const before = count()

    // Draw onto the locked layer (explicit, and as the current layer).
    st().addEntity(line('onto-locked', 0, 50, 5, 50, ids[1]))
    expect(count()).toBe(before)
    expect(st().sketchNotice ?? '').toMatch(/Layer "Pocket" is locked/)
    useCamStore.setState({ activeSketch: { ...st().activeSketch!, currentLayerId: ids[1] } })
    st().addEntity(line('current-locked', 0, 60, 5, 60))
    expect(count()).toBe(before)

    // Change and delete an entity on the locked layer.
    st().updateEntity('r1-b', { start: { x: 31, y: 1 } } as Partial<SketchEntity>)
    expect(st().activeSketch!.entities.find((e) => e.id === 'r1-b')).toMatchObject({ start: { x: 30, y: 0 } })
    st().deleteEntity('r1-b')
    expect(st().activeSketch!.entities.some((e) => e.id === 'r1-b')).toBe(true)

    // An unlocked layer still takes edits.
    st().addEntity(line('free', 0, 70, 5, 70, ids[0]))
    expect(count()).toBe(before + 1)
  })
})

describe('WO-3357 old project files (ADR-0040: no migration)', () => {
  it('a file with an old one-layer sketch is refused with a plain reason; others open', async () => {
    const { migrateProjectData, OldSketchShapeError, CURRENT_PROJECT_SCHEMA_VERSION } =
      await import('../../store/migrations/projectMigrations')
    const base = JSON.parse(JSON.stringify({ ...st().project, schemaVersion: 19 }))
    const oldSketch = { id: 's1', layerId: 'L1', entities: [], constraints: [], dimensions: [], solveStatus: null }
    const withOld = { ...base, geometry: [{ id: 'g1', name: 'Bracket', sketches: [oldSketch] }] }
    expect(() => migrateProjectData(withOld)).toThrow(OldSketchShapeError)
    expect(() => migrateProjectData(withOld)).toThrow(/saved before sketches held layers.*Bracket/)
    expect(migrateProjectData(base).schemaVersion).toBe(CURRENT_PROJECT_SCHEMA_VERSION)
    expect(CURRENT_PROJECT_SCHEMA_VERSION).toBe(20)
  })
})
