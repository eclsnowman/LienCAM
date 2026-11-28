// UI M3 lane A2: workholding scope (table gear vs hold-down), table mates and seating the stock
// against the gear. The keep-out itself is in perSetupKeepOut.m3a2.test.ts.
//
// Shapes are plain boxes served through the resolver's reader seam; every expected place is worked
// out by hand in the comment beside it.

import { describe, expect, it } from 'vitest'
import type {
  ImportedGeometry, PhysicalStock, Project, Setup, WorkholdingDefinition, WorkholdingInstance, WorkholdingModel,
} from '../../types'
import { gearInSetup, tableGearForSetup, withGearState } from '../../lib/workholding/scope'
import {
  columnLetters, holeCentre, mateFailure, nearestHole, parseHoleName, poseForTableMate, tableLayoutOf,
} from '../../lib/workholding/tableMates'
import { closeJawsOnStock, gearFaces, seatSetupStock, seatStockBox } from '../../lib/workholding/stockSeat'
import { gearRowMeta, holdDownFacts, mateLabel, tableGearFacts } from '../../lib/workholding/gearFacts'

const ZERO = { x: 0, y: 0, z: 0 }

// Every body is 8 x 40 x 20, display frame X -4..4, Y -20..20, Z 0..20.
function row(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl',
    boundingBox: { min: { x: -4, y: -20, z: 0 }, max: { x: 4, y: 20, z: 20 }, size: { x: 8, y: 40, z: 20 }, center: { x: 0, y: 0, z: 10 } },
    position: { x: 999, y: 0, z: 0 }, rotation: ZERO, loaded: true, workholding: true,
  } as ImportedGeometry
}


// Instance at X -40 (the fixed body), jaw local X 38, slide +X:
// opening 20 -> jaw centre X -40 + 38 + 20 = 18 (X 14..22); opening 50 -> X 48 (X 44..52).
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

function vise(opening: number, extra: Partial<WorkholdingInstance> = {}): WorkholdingInstance {
  return {
    id: 'vise-1', definitionId: 'def-vise', definitionRevision: 1, setupScope: { kind: 'all' },
    worldPose: { position: { x: -40, y: 0, z: 0 }, rotation: ZERO }, jointValuesMm: { moving: opening }, ...extra,
  }
}

const setup = (id: string, extra: Partial<Setup> = {}): Setup =>
  ({ id, name: id, operations: [], notes: '', wcs: { stockId: 'stock-1' }, ...extra } as unknown as Setup)
const model = (instances: WorkholdingInstance[]): WorkholdingModel => ({ definitions: [VISE], instances })
const geometry = [row('vise-fixed'), row('vise-jaw')]

describe('UI M3 A2: table gear vs hold-down (lib/workholding/scope.ts)', () => {
  it('a hold-down ignores gear state and keeps its own setup scope', () => {
    const clamp = vise(20, { role: 'hold-down', setupScope: { kind: 'setups', setupIds: ['A'] } })
    const p = { workholding: model([clamp]), setups: [setup('A', { gear: [{ equipmentId: 'vise-1', off: true }] }), setup('B')] }
    expect(gearInSetup(p, clamp, 'A')).toEqual({ included: true, jointValuesMm: { moving: 20 } })
    expect(gearInSetup(p, clamp, 'B').included).toBe(false)
  })

  it('withGearState drops a state that says nothing; tableGearForSetup lists the bed\'s gear with its state', () => {
    expect(withGearState([{ equipmentId: 'vise-1', off: true }], 'vise-1', { off: false })).toEqual([])
    expect(withGearState(undefined, 'vise-1', { jointValuesMm: { moving: 30 } })).toEqual([{ equipmentId: 'vise-1', jointValuesMm: { moving: 30 } }])
    const p = {
      machine: { travel: { x: 600, y: 400, z: 100 } }, geometry,
      workholding: model([vise(20)]),
      setups: [setup('A', { gear: [{ equipmentId: 'vise-1', off: true }] })],
    } as unknown as Project
    expect(tableGearForSetup(p, 'A').map((g) => [g.instance.id, g.off])).toEqual([['vise-1', true]])
  })
})

describe('UI M3 A2: mate table gear to the table', () => {
  // Travel 600 x 400: holes from 25 mm in at 50 mm pitch -> 12 columns (A..L) x 8 rows; 3 T-slots
  // (400 / 125 = 3.2 -> 3) at Y 100, 200, 300.
  const layout = tableLayoutOf({ travel: { x: 600, y: 400, z: 100 } })

  it('reads the table from the machine travel', () => {
    expect([layout.grid.columns, layout.grid.rows]).toEqual([12, 8])
    expect(layout.slots.map((s) => s.y)).toEqual([100, 200, 300])
    expect(holeCentre(layout, 'C3')).toEqual({ x: 125, y: 125, z: 0 })
    expect(holeCentre(layout, 'M1')).toBeNull()
    expect(nearestHole(layout, { x: 131, y: 170 })).toBe('C4')
    expect([columnLetters(0), columnLetters(25), columnLetters(26)]).toEqual(['A', 'Z', 'AA'])
    expect(parseHoleName('aa12')).toEqual({ column: 26, row: 11 })
  })

  // The vise's footprint at its own opening 20: fixed X -44..-36, jaw X 14..22 -> X -44..22,
  // Y -20..20, Z 0..20; centre (-11, 0). Raised to Z 5 below so the mate's drop to the top shows.
  const p = { geometry, modelItemPlacements: [], workholding: model([]) } as unknown as Project
  const raised = vise(20, { worldPose: { position: { x: -40, y: 0, z: 5 }, rotation: ZERO } })

  it('hole C3 centres the footprint over (125, 125) and sets it on the table top', () => {
    const r = poseForTableMate(p, raised, { kind: 'grid-hole', hole: 'c3' }, layout)
    // dx = 125 - (-11) = 136 -> X 96; dy = 125; dz = 0 - 5 = -5 -> Z 0.
    expect(r?.worldPose.position).toEqual({ x: 96, y: 125, z: 0 })
    expect(r?.message).toBe('Centred over hole C3.')
  })

  it('T-slot 2, 300 mm along, and the X-max/Y-max corner', () => {
    // Slot 2 is index 1 -> Y 200; centre X -> 300: dx = 311 -> X 271.
    expect(poseForTableMate(p, raised, { kind: 't-slot', slot: 1, alongMm: 300 }, layout)?.worldPose.position)
      .toEqual({ x: 271, y: 200, z: 0 })
    // Footprint max (22, 20) -> (600, 400): dx 578 -> X 538, dy 380.
    expect(poseForTableMate(p, raised, { kind: 'table-corner', corner: 'x-max-y-max' }, layout)?.worldPose.position)
      .toEqual({ x: 538, y: 380, z: 0 })
  })

  it('a machine table record wins over the travel: 25 mm grid from (10, 10), two T-slots', () => {
    const own = tableLayoutOf({ travel: { x: 600, y: 400, z: 100 }, table: { size: { x: 300, y: 200 }, topZ: -5, grid: { pitchMm: 25, first: { x: 10, y: 10 } }, slotYs: [150, 50] } })
    // (300 - 10) / 25 = 11.6 -> 12 columns; (200 - 10) / 25 = 7.6 -> 8 rows.
    expect([own.max, own.topZ, own.grid.columns, own.grid.rows]).toEqual([{ x: 300, y: 200 }, -5, 12, 8])
    expect(own.slots).toEqual([{ index: 0, y: 50 }, { index: 1, y: 150 }])
    expect(holeCentre(own, 'B2')).toEqual({ x: 35, y: 35, z: -5 })
  })

  it('a vise on Fixture plate · hole B1: centred over the plate\'s own hole, on the plate top', () => {
    // A plate (one 8 x 40 x 20 body turned 90 about Z) at (200, 100): footprint X 180..220,
    // Y 96..104, top Z 20. Its holes start 25 mm in, capped at half its size: A1 at (184, 100);
    // B1 is 50 mm on, past X 220, so the plate has one column; A1 is the hole.
    const PLATE: WorkholdingDefinition = { id: 'def-plate', revision: 1, name: 'Fixture plate', kind: 'fixture',
      components: [{ id: 'p', name: 'Plate', geometryId: 'vise-fixed', localPose: { position: ZERO, rotation: { x: 0, y: 0, z: 90 } } }] }
    const plate: WorkholdingInstance = { id: 'plate-1', definitionId: 'def-plate', definitionRevision: 1, setupScope: { kind: 'all' },
      worldPose: { position: { x: 200, y: 100, z: 0 }, rotation: ZERO }, jointValuesMm: {} }
    const q = { geometry, modelItemPlacements: [], workholding: { definitions: [VISE, PLATE], instances: [raised, plate] } } as unknown as Project
    const r = poseForTableMate(q, raised, { kind: 'grid-hole', hole: 'A1', onEquipmentId: 'plate-1' }, layout)
    // Vise footprint centre (-11, 0), bottom Z 5 -> over (184, 100), bottom on Z 20: (155, 100, 20).
    expect(r?.worldPose.position).toEqual({ x: 155, y: 100, z: 20 })
    expect(r?.message).toBe('Centred over Fixture plate · hole A1.')
    expect(poseForTableMate(q, raised, { kind: 'grid-hole', hole: 'B1', onEquipmentId: 'plate-1' }, layout)).toBeNull()
    expect(mateLabel({ kind: 'grid-hole', hole: 'a1', onEquipmentId: 'plate-1' }, q)).toBe('Fixture plate · hole A1')
  })

  it('typed keeps the pose; a hole the table does not have moves nothing and says why', () => {
    expect(poseForTableMate(p, raised, { kind: 'typed' }, layout)?.worldPose).toEqual(raised.worldPose)
    expect(poseForTableMate(p, raised, { kind: 'grid-hole', hole: 'Z9' }, layout)).toBeNull()
    expect(mateFailure({ kind: 'grid-hole', hole: 'Z9' }, layout)).toBe('This table has no hole "Z9"; its holes run from A1 to L8.')
  })
})

describe('UI M3 A2: seat the stock against the gear (the stock moves, the vise stays)', () => {
  // Stock 30 x 30 x 10 with its min corner at (100, 100, 0).
  const stock = {
    id: 'stock-1', name: 'Stock', mode: 'explicit', position: { x: 100, y: 100, z: 0 },
    bounds: { size: { x: 30, y: 30, z: 10 } },
  } as unknown as PhysicalStock
  const p = {
    geometry, workholding: model([vise(20)]), stocks: [stock],
    setups: [setup('A'), setup('B', { gear: [{ equipmentId: 'vise-1', jointValuesMm: { moving: 50 } }] })],
  } as unknown as Project

  it('the fixed jaw\'s +X face (X -36) takes the stock\'s X-min side: the stock slides -136 along X only', () => {
    const r = seatSetupStock(p, 'A', p.workholding!.instances[0], { id: 'fixed:px' })
    expect(r).toEqual({
      ok: true, delta: { x: -136, y: 0, z: 0 }, stockFace: 'x-min',
      message: 'The stock\'s -X side now sits on Fixed, facing +X; it moved 136.000 mm along X.',
    })
  })

  it('the moving jaw\'s -X face is where the jaw is in this setup: X 14 in A, X 44 in B', () => {
    const faceX = (setupId: string) => gearFaces(p, p.workholding!.instances[0], setupId).find((f) => f.id === 'moving:nx')!.face.point.x
    expect([faceX('A'), faceX('B')]).toEqual([14, 44])
  })

  it('the stock cannot sit under a face that looks down, nor flat on a tilted one; nothing moves', () => {
    const b = { min: ZERO, max: { x: 1, y: 1, z: 1 } }
    expect(seatStockBox(b, { point: ZERO, normal: { x: 0, y: 0, z: -1 } }).ok).toBe(false)
    expect(seatStockBox(b, { point: ZERO, normal: { x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0 } }).ok).toBe(false)
  })

  it('close jaws on stock: the stock is 30 across the jaw\'s X travel', () => {
    expect(closeJawsOnStock(p, 'A', p.workholding!.instances[0])).toEqual({
      componentId: 'moving', openingMm: 30, widthMm: 30, atTravelEnd: false,
    })
  })
})

describe('UI M3 A2: what the cards and tree rows show (gearFacts.ts)', () => {
  const p = {
    geometry, modelItemPlacements: [], machine: { travel: { x: 600, y: 400, z: 100 } },
    workholding: model([vise(20, { tableMate: { target: { kind: 'grid-hole', hole: 'c3' }, locked: true }, worldPose: { position: ZERO, rotation: { x: 0, y: 0, z: -90 } } })]),
    setups: [setup('A', { name: 'Setup A' } as Partial<Setup>), setup('B', { name: 'Setup B', gear: [{ equipmentId: 'vise-1', jointValuesMm: { moving: 84 } }] } as Partial<Setup>),
      setup('C', { name: 'Setup C', gear: [{ equipmentId: 'vise-1', off: true }] } as Partial<Setup>)],
  } as unknown as Project

  it('the vise card: mounted to hole C3, locked, turned 270, the jaws and use in each setup', () => {
    expect(tableGearFacts(p, 'vise-1')).toEqual({
      role: 'table', name: 'Vise', mountedTo: 'hole C3', locked: true, turnDeg: 270,
      setups: [
        { setupId: 'A', setupName: 'Setup A', used: true, openingMm: 20 },
        { setupId: 'B', setupName: 'Setup B', used: true, openingMm: 84 },
        { setupId: 'C', setupName: 'Setup C', used: false, openingMm: 20 },
      ],
    })
    expect(gearRowMeta(p, 'vise-1')).toBe('hole C3 · locked')
    expect(mateLabel({ kind: 't-slot', slot: 1, alongMm: 0 })).toBe('T-slot 2')
    expect(mateLabel({ kind: 'table-corner', corner: 'x-max-y-max' })).toBe('table corner, back right')
  })

  it('a clamp pinned 25 % along its own edge of the stock outline, reaching 6 mm over', () => {
    const stock = { id: 'stock-1', name: 'Stock', mode: 'explicit', position: ZERO, bounds: { size: { x: 320, y: 220, z: 6 } } } as unknown as PhysicalStock
    const clamp = vise(0, {
      id: 'clamp-1', role: 'hold-down',
      placement: { kind: 'boundary', target: { kind: 'stock', id: 'stock-1', loopId: 'outline' }, fraction: 80 / 1080, normalOffsetMm: 6, yawOffsetDeg: 0, lastResolvedWorldPose: { position: ZERO, rotation: ZERO } },
    })
    const q = { ...p, stocks: [stock], workholding: model([clamp]) } as unknown as Project
    expect(holdDownFacts(q, 'clamp-1')).toEqual({ edgeOf: 'Stock · outline', alongPercent: 25, reachOverMm: 6, turnDeg: 0, edgeLost: false, follows: true, keepOutMm: 0 })
    expect(gearRowMeta(q, 'clamp-1')).toBe('25 %')
  })
})
