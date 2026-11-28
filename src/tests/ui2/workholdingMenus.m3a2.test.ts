// @vitest-environment jsdom
//
// M3 (A2): the right-click menus on table gear and hold-downs (plan-bed.png, plan-clamps.png) offer
// Mate to table, Turn 90°, Lock / Unlock, Turn off in this setup, Slide along
// edge, Turn 90°, Move to another edge and Pattern around stock, only where they fit the
// object, and each entry does what it says to the project in one undo step.
//
// SCENE (worked out by hand): a fixed stock 100 x 60 x 20 at the origin; its edge runs
// (0,0) -> (100,0) -> (100,60) -> (0,60), 320 mm long. A clamp body 30 x 10 x 8. A vise whose
// fixed jaw (8 x 40 x 20) sits at X -40 and whose moving jaw starts 38 further on, opening 20.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { useCamStore } = await import('../../store')
const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { createDefaultRegistry } = await import('../../ui2/registry/default')
const { textFor } = await import('../../i18n')
const { makeStock, makeWcs } = await import('../post/helpers')

import type { ImportedGeometry, Setup, Vec3, WorkholdingDefinition, WorkholdingInstance, WorkholdingPose } from '../../types'
import type { MenuTarget, ObjectCommandSpec } from '../../ui2/registry/types'

const AREA = 'ui2-workholding.m3a2'
const state = () => useCamStore.getState()
const registry = createDefaultRegistry()
const words = textFor(AREA)
const ZERO = { x: 0, y: 0, z: 0 }
const r3 = (n: number) => Math.round(n * 1000) / 1000
const pose = (p: WorkholdingPose) => [r3(p.position.x), r3(p.position.y), r3(p.position.z), r3(p.rotation.z)]

function block(id: string, size: Vec3, workholding: boolean, min?: Vec3): ImportedGeometry {
  const lo = min ?? { x: -size.x / 2, y: -size.y / 2, z: 0 }
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl',
    boundingBox: {
      min: lo, max: { x: lo.x + size.x, y: lo.y + size.y, z: lo.z + size.z }, size: { ...size },
      center: { x: lo.x + size.x / 2, y: lo.y + size.y / 2, z: lo.z + size.z / 2 },
    },
    position: { x: 999, y: 0, z: 0 }, rotation: ZERO, loaded: true, ...(workholding ? { workholding: true } : {}),
  } as ImportedGeometry
}

const VISE: WorkholdingDefinition = {
  id: 'def-vise', revision: 1, name: 'Vise', kind: 'vise',
  components: [
    { id: 'fixed', name: 'Fixed', geometryId: 'vise-fixed', localPose: { position: ZERO, rotation: ZERO } },
    {
      id: 'moving', name: 'Jaw', geometryId: 'vise-jaw', localPose: { position: { x: 38, y: 0, z: 0 }, rotation: ZERO },
      joint: { kind: 'linear', axis: { x: 1, y: 0, z: 0 }, minMm: 0, maxMm: 150, closedAtMm: 0 },
    },
  ],
}
const VISE_1: WorkholdingInstance = {
  id: 'vise-1', definitionId: 'def-vise', definitionRevision: 1, setupScope: { kind: 'all' },
  worldPose: { position: { x: -40, y: 0, z: 0 }, rotation: ZERO }, jointValuesMm: { moving: 20 },
}
const STOCK = { kind: 'stock' as const, id: 'stock-a', loopId: 'outline' }
let clampDef = ''

/** The entries a menu on `target` offers, as the menu host shows them (present ones only). */
const offered = (target: MenuTarget): ObjectCommandSpec[] =>
  registry.objectMenu(target, 'setup').filter(c => c.present?.({ workspace: 'setup', target }) ?? true)
/** This lane's entries in that menu. */
const ids = (target: MenuTarget) => offered(target).filter(c => c.labelKey.startsWith(`${AREA}:`)).map(c => c.id)
const run = (target: MenuTarget, id: string) => {
  const c = offered(target).find(x => x.id === id)
  expect(c, id).toBeDefined()
  return c!.run({ workspace: 'setup', target })
}
const instances = () => state().project.workholding?.instances ?? []
const instance = (id: string) => instances().find(i => i.id === id)!
const history = () => state().projectHistory.length

beforeEach(() => {
  mem.clear()
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  vi.stubGlobal('alert', vi.fn())
  state().newProject()
  state().addFixedStock({ id: 'stock-a', name: 'Plate', width: 100, height: 60, depth: 20, position: { ...ZERO } })
  state().addGeometry(block('vise-fixed', { x: 8, y: 40, z: 20 }, true))
  state().addGeometry(block('vise-jaw', { x: 8, y: 40, z: 20 }, true))
  state().addGeometry(block('clamp-body', { x: 30, y: 10, z: 8 }, true))
  const a = { id: 'A', name: 'A', wcs: makeWcs({ id: 'wcs-a', stockId: 'stock-a' }), stock: makeStock(), notes: '', operations: [] } as Setup
  useCamStore.setState(s => ({
    project: {
      ...s.project, setups: [a], activeSetupId: 'A',
      workholding: { definitions: [...(s.project.workholding?.definitions ?? []), VISE], instances: [VISE_1] },
    },
  }))
  clampDef = state().makeClamp('clamp-body', 'Strap clamp')!
  useCamStore.setState({ projectHistory: [], projectFuture: [] })
})

afterEach(() => {
  resetDocumentHolder()
  vi.unstubAllGlobals()
})

describe('right-click entries for table gear and hold-downs (M3 A2)', () => {
  it('every entry has words in the catalog', () => {
    const mine = (['table-item', 'hold-down'] as const).flatMap(kind =>
      registry.objectMenu({ kind } as MenuTarget, 'setup')).filter(c => c.labelKey.startsWith(`${AREA}:`))
    expect(new Set(mine.map(c => c.id)).size).toBe(10)
    for (const c of mine) expect(words(c.labelKey.split(':')[1] as never)).not.toBe(c.labelKey.split(':')[1])
  })

  it('table gear: Mate to table puts it on the nearest hole, locked; Turn keeps it there; Unlock / Lock', () => {
    const vise = { kind: 'table-item', bedId: 'bed-1', instanceId: 'vise-1' } as const
    expect(ids(vise)).toEqual(['tableGear.mateToTable', 'tableGear.turn90'])
    run(vise, 'tableGear.mateToTable')
    // Footprint X -44..22, Y -20..20: centre (-11, 0). Nearest hole A1 (25, 25): moved +36, +25.
    expect(instance('vise-1').tableMate).toEqual({ target: { kind: 'grid-hole', hole: 'A1' }, locked: true })
    expect(pose(instance('vise-1').worldPose)).toEqual([-4, 25, 0, 0])
    expect(history()).toBe(1)
    expect(ids(vise)).toEqual(['tableGear.mateToTable', 'tableGear.turn90', 'tableGear.unlock'])
    run(vise, 'tableGear.turn90')
    // Turned 90 the footprint (own frame X -4..62, Y -20..20) is X -20..20, Y -4..62: centre (0, 29).
    expect(pose(instance('vise-1').worldPose)).toEqual([25, -4, 0, 90])
    run(vise, 'tableGear.unlock')
    expect(instance('vise-1').tableMate?.locked).toBe(false)
    expect(ids(vise)).toContain('tableGear.lock')
    run(vise, 'tableGear.lock')
    expect(instance('vise-1').tableMate?.locked).toBe(true)
    expect(history()).toBe(4)
    state().undo()
    expect(instance('vise-1').tableMate?.locked).toBe(false)
  })

  it('table gear under a setup row: Turn off / Use in this setup', () => {
    const row = { kind: 'table-item', bedId: 'bed-1', instanceId: 'vise-1', setupId: 'A' } as const
    expect(ids(row)).toEqual(['tableGear.mateToTable', 'tableGear.turn90', 'tableGear.offInSetup'])
    run(row, 'tableGear.offInSetup')
    expect(state().project.setups[0].gear?.[0].off).toBe(true)
    expect(ids(row)).toContain('tableGear.onInSetup')
    run(row, 'tableGear.onInSetup')
    expect(state().project.setups[0].gear?.[0].off).toBeUndefined()
  })

  it('a clamp on a stock edge: slide one step, turn 90°, move to the next side', () => {
    const id = state().placeClamp({ definitionId: clampDef, target: STOCK, fraction: 0.125 })!
    useCamStore.setState({ projectHistory: [] })
    const clamp = { kind: 'hold-down', setupId: 'A', instanceId: id } as const
    // the plan-clamps.png menu: Slide along edge, Turn, Move to another edge | Place another, Pattern around stock
    expect(ids(clamp)).toEqual(['holdDown.slideAlongEdge', 'holdDown.turn90', 'holdDown.moveToAnotherEdge', 'holdDown.patternAroundStock'])
    expect(pose(instance(id).worldPose)).toEqual([40, 0, 20, 0])
    // One step = its 30 mm length + 10: from 40 to 80 along the front.
    run(clamp, 'holdDown.slideAlongEdge')
    expect(pose(instance(id).worldPose)).toEqual([80, 0, 20, 0])
    // Turned 90 about its own Z where it stands.
    run(clamp, 'holdDown.turn90')
    expect(pose(instance(id).worldPose)).toEqual([80, 0, 20, 90])
    // 80 of the 100 mm front side = 0.8 of it; 0.8 up the 60 mm right side is (100, 48): the side
    // runs at 90 and the clamp keeps its own 90 turn on top: 180.
    run(clamp, 'holdDown.moveToAnotherEdge')
    expect(pose(instance(id).worldPose)).toEqual([100, 48, 20, 180])
    expect(history()).toBe(3)
  })

  it('Pattern around stock: one copy at the same place on every other side, in one undo step', () => {
    const id = state().placeClamp({ definitionId: clampDef, target: STOCK, fraction: 0.125 })!
    useCamStore.setState({ projectHistory: [] })
    run({ kind: 'hold-down', setupId: 'A', instanceId: id }, 'holdDown.patternAroundStock')
    // 40 of 100 along the front = 0.4: right (100, 24); back runs -X from (100, 60): (60, 60);
    // left runs -Y from (0, 60): (0, 36).
    expect(instances().filter(i => i.definitionId === clampDef).map(i => pose(i.worldPose))).toEqual([
      [40, 0, 20, 0], [100, 24, 20, 90], [60, 60, 20, 180], [0, 36, 20, -90],
    ])
    expect(history()).toBe(1)
    state().undo()
    expect(instances().filter(i => i.definitionId === clampDef).map(i => i.id)).toEqual([id])
  })

  it('a clamp not on an edge offers none of the edge entries', () => {
    const free: WorkholdingInstance = { ...VISE_1, id: 'clamp-free', definitionId: clampDef }
    useCamStore.setState(s => ({ project: { ...s.project, workholding: { ...s.project.workholding!, instances: [...instances(), free] } } }))
    expect(ids({ kind: 'hold-down', setupId: 'A', instanceId: 'clamp-free' })).toEqual([])
  })
})
