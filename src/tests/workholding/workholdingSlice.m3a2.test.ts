import { machineTravel } from '../../types'
// UI M3 lane A2: the workholding actions the new UI's Setup screens run, through the REAL store.
// Each is one undo step; a per-setup opening changes only that setup; seating moves the stock (and
// its parts), never the vise.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry, Setup, WorkholdingDefinition, WorkholdingInstance } from '../../types'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  loadCachedStepDisplay: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

const { useCamStore } = await import('../../store')
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const slice = await import('../../store/slices/workholding')
const { makeStock, makeWcs } = await import('../post/helpers')

const ZERO = { x: 0, y: 0, z: 0 }
const state = () => useCamStore.getState()

// Bodies 8 x 40 x 20 (display X -4..4); fixed at X -40 -> X -44..-36; jaw at local X 38 + opening.
function row(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl',
    boundingBox: { min: { x: -4, y: -20, z: 0 }, max: { x: 4, y: 20, z: 20 }, size: { x: 8, y: 40, z: 20 }, center: { x: 0, y: 0, z: 10 } },
    position: { x: 999, y: 0, z: 0 }, rotation: ZERO, loaded: true, workholding: true,
  } as ImportedGeometry
}
const VISE: WorkholdingDefinition = {
  id: 'def-vise', revision: 1, name: 'Vise', kind: 'vise',
  components: [
    { id: 'fixed', name: 'Fixed', geometryId: 'vise-fixed', localPose: { position: ZERO, rotation: ZERO } },
    {
      id: 'moving', name: 'Jaw', geometryId: 'vise-jaw', localPose: { position: { x: 38, y: 0, z: 0 }, rotation: ZERO },
      joint: { kind: 'linear', axis: { x: 1, y: 0, z: 0 }, minMm: 0, maxMm: 100, closedAtMm: 0 },
    },
  ],
}
const VISE_1: WorkholdingInstance = {
  id: 'vise-1', definitionId: 'def-vise', definitionRevision: 1, setupScope: { kind: 'all' },
  worldPose: { position: { x: -40, y: 0, z: 0 }, rotation: ZERO }, jointValuesMm: { moving: 20 },
}

function seed() {
  state().newProject()
  state().addGeometry(row('vise-fixed'))
  state().addGeometry(row('vise-jaw'))
  state().addFixedStock({ id: 'stock-1', name: 'Block', width: 30, height: 30, depth: 10, position: { x: 100, y: 100, z: 0 } })
  const a = { id: 'A', name: 'A', wcs: makeWcs({ id: 'wcs-a', stockId: 'stock-1' }), stock: makeStock(), notes: '', operations: [] } as Setup
  const b: Setup = { ...a, id: 'B', name: 'B', wcs: makeWcs({ id: 'wcs-b', stockId: 'stock-1' }) }
  useCamStore.setState((s) => ({
    project: { ...s.project, setups: [a, b], workholding: { definitions: [VISE], instances: [VISE_1] } },
    projectHistory: [], projectFuture: [], sketchHistory: [], sketchFuture: [], toolSlicesHistory: [], toolSlicesFuture: [],
  }))
}

const setupNamed = (id: string) => state().project.setups.find((s) => s.id === id)!
const stockPos = () => state().project.sceneStock.fixedStocks.find((f) => f.id === 'stock-1')!.position

beforeEach(() => {
  resetDocumentHolder()
  seed()
})

describe('UI M3 A2: workholding actions (store)', () => {
  it('an opening set in setup B stays in B: A and the vise keep 20; one undo step; undo restores', () => {
    expect(slice.setSetupJawOpening('B', 'vise-1', 'moving', 150)).toBe(100)
    expect(setupNamed('B').gear).toEqual([{ equipmentId: 'vise-1', jointValuesMm: { moving: 100 } }])
    expect(setupNamed('A').gear).toBeUndefined()
    expect(state().project.workholding!.instances[0].jointValuesMm).toEqual({ moving: 20 })
    expect(state().projectHistory.length).toBe(1)
    state().undo()
    expect(setupNamed('B').gear).toBeUndefined()
  })

  it('gear off in A, then on again, leaves no trace', () => {
    slice.setGearOffInSetup('A', 'vise-1', true)
    expect(setupNamed('A').gear).toEqual([{ equipmentId: 'vise-1', off: true }])
    slice.setGearOffInSetup('A', 'vise-1', false)
    expect(setupNamed('A').gear).toBeUndefined()
  })

  it('role and table mate write the instance; a hole the table lacks moves nothing', () => {
    slice.setGearRole('vise-1', 'hold-down')
    expect(state().project.workholding!.instances[0].role).toBe('hold-down')
    const before = state().project.workholding!.instances[0].worldPose
    const travel = machineTravel(state().project.machine)
    const message = slice.mateGearToTable('vise-1', { kind: 'grid-hole', hole: 'ZZ99' }, 'A')
    expect(message).toMatch(/^This table has no hole "ZZ99"/)
    expect(state().project.workholding!.instances[0].worldPose).toEqual(before)
    expect(slice.mateGearToTable('vise-1', { kind: 'table-corner', corner: 'x-min-y-min' }, 'A')).toBe('Set in the table corner.')
    const placed = state().project.workholding!.instances[0]
    // Footprint X -44..22, Y -20..20 -> corner (0, 0): dx 44, dy 20.
    expect(placed.worldPose.position).toEqual({ x: 4, y: 20, z: 0 })
    expect(placed.tableMate).toEqual({ target: { kind: 'table-corner', corner: 'x-min-y-min' }, locked: true })
    expect(travel.x).toBeGreaterThan(0)
    slice.setGearMateLocked('vise-1', false)
    expect(state().project.workholding!.instances[0].tableMate?.locked).toBe(false)
  })

  it('seat the stock on the fixed jaw: the stock moves -136 in X, the vise stays; one undo step', () => {
    const depth = state().projectHistory.length
    const message = slice.seatStockOnGear('A', 'vise-1', { id: 'fixed:px' })
    expect(message).toBe('The stock\'s -X side now sits on Fixed, facing +X; it moved 136.000 mm along X.')
    expect(stockPos()).toEqual({ x: -36, y: 100, z: 0 })
    expect(state().project.workholding!.instances[0].worldPose.position).toEqual({ x: -40, y: 0, z: 0 })
    expect(setupNamed('A').stockMate).toEqual({ equipmentId: 'vise-1', equipmentFace: 'fixed:px', stockFace: 'x-min' })
    expect(state().projectHistory.length).toBe(depth + 1)
    state().undo()
    expect(stockPos()).toEqual({ x: 100, y: 100, z: 0 })
    expect(setupNamed('A').stockMate).toBeUndefined()
  })

  it('close jaws on stock sets this setup\'s opening to the stock width', () => {
    expect(slice.closeSetupJawsOnStock('B', 'vise-1')).toBe(30)
    expect(setupNamed('B').gear).toEqual([{ equipmentId: 'vise-1', jointValuesMm: { moving: 30 } }])
  })
})

describe('UI M3 A2: turn mated gear', () => {
  it('a vise mated to hole C3 turned 90 stays centred over C3', () => {
    slice.mateGearToTable('vise-1', { kind: 'grid-hole', hole: 'C3' }, 'A')
    slice.turnGear('vise-1', 90, 'A')
    const placed = state().project.workholding!.instances[0]
    expect(placed.worldPose.rotation.z).toBe(90)
    // In the vise's own frame the footprint is X -4..62 (fixed -4..4, jaw 38 + 20 -4..+4), Y -20..20.
    // Turned 90 about Z it is X -20..20, Y -4..62: centre (0, 29). Over C3 (125, 125): (125, 96).
    expect(placed.worldPose.position.x).toBeCloseTo(125, 9)
    expect(placed.worldPose.position.y).toBeCloseTo(96, 9)
    expect(placed.worldPose.position.z).toBeCloseTo(0, 9)
  })
})

describe('UI M3 A2: mate on a bed that has no setups yet', () => {
  it('reads that bed\'s machine table, not the project machine\'s', async () => {
    const { addBed } = await import('../../store/slices/setup')
    const machine = { ...state().project.machine, table: { min: { x: 500, y: 200 }, topZ: 12 } }
    const bedId = addBed({ name: 'Bed 2', machine })
    // Footprint X -44..22, Y -20..20 -> corner (500, 200), top 12: dx 544, dy 220.
    expect(slice.mateGearToTable('vise-1', { kind: 'table-corner', corner: 'x-min-y-min' }, null, bedId)).toBe('Set in the table corner.')
    expect(state().project.workholding!.instances[0].worldPose.position).toEqual({ x: 504, y: 220, z: 12 })
    // Without the bed it is the project machine's corner (0, 0).
    slice.mateGearToTable('vise-1', { kind: 'table-corner', corner: 'x-min-y-min' }, null)
    expect(state().project.workholding!.instances[0].worldPose.position).toEqual({ x: 4, y: 20, z: 0 })
  })
})

describe('UI M3 A2: keep-out and Stay', () => {
  it('keep-out 3 is saved and 0 removes it; each one undo step', () => {
    slice.setGearKeepOut('vise-1', 3)
    expect(state().project.workholding!.instances[0].keepOutMm).toBe(3)
    slice.setGearKeepOut('vise-1', 0)
    expect('keepOutMm' in state().project.workholding!.instances[0]).toBe(false)
    expect(state().projectHistory.length).toBe(2)
  })

  it('Stay is saved on an edge-pinned clamp and Follow clears it; a free clamp is left alone', () => {
    const pinned: WorkholdingInstance = { ...VISE_1, id: 'clamp-1', placement: {
      kind: 'boundary', target: { kind: 'stock', id: 'stock-1', loopId: 'outline' }, fraction: 0.25, normalOffsetMm: 0, yawOffsetDeg: 0,
      lastResolvedWorldPose: VISE_1.worldPose } }
    useCamStore.setState((s) => ({ project: { ...s.project, workholding: { definitions: [VISE], instances: [VISE_1, pinned] } } }))
    slice.setClampFollow('clamp-1', false)
    const placement = () => state().project.workholding!.instances[1].placement
    expect(placement()).toMatchObject({ kind: 'boundary', follow: false })
    slice.setClampFollow('clamp-1', true)
    expect(placement() && 'follow' in placement()!).toBe(false)
    slice.setClampFollow('vise-1', false)
    expect(state().project.workholding!.instances[0].placement).toBeUndefined()
  })
})
