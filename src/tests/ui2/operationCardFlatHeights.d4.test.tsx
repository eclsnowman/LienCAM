// @vitest-environment jsdom
//
// Design parts D4 (new UI): an operation on a 2D part asks for its heights. A 2D part (flat curves,
// or a Design part with no body) has no height of its own, so an outline, pocket or 2D adaptive on
// one starts at the stock top and cuts 0.5 mm through the stock bottom, and the card's Heights
// section offers Stock top / Height / Stock bottom for each edge. The picks are the Smart Height
// Top/Bottom Height rows (plane overrides), so the plan the card shows is the plan the cut uses.
// An operation on a solid gets no picks and no overrides. The 3D types' tooltips say they need a
// 3D part.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Loop2D, Operation, PhysicalStock, Setup, Tool } from '../../types'
import type { OperationHeightIntentV2 } from '../../lib/cam/smartHeights/types'
import { shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = { ...(await import('../../ui2/operation-card')), ...(await import('../../ui2/operation-card/createTarget')) }
const slice = await import('../../store/slices/toolpaths')
// a build without the D4 module still loads this file, so every case stops at the D4_API assertion
const D4_MODULE = '../../lib/project/flatPartHeights'
const defaults = await import(/* @vite-ignore */ D4_MODULE)
  .catch(() => ({})) as typeof import('../../lib/project/flatPartHeights')
const { registration: toolpathRegistration } = await import('../../ui2/toolpath/registration')

// stock 20 mm thick, work zero on its top: stock top = WCS 0, stock bottom = WCS -20
const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const plate = { id: 'plate', name: 'Plate', filename: 'Plate.dxf', loaded: true, type: 'curves_2d', format: 'dxf', stockId: stock.id,
  boundingBox: { min: { x: 10, y: 10, z: 0 }, max: { x: 70, y: 50, z: 0 }, size: { x: 60, y: 40, z: 0 }, center: { x: 40, y: 30, z: 0 } },
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [{ id: 'plate:outline', closed: true, type: 'contour', area: 2400, points: [{ x: 10, y: 10 }, { x: 70, y: 10 }, { x: 70, y: 50 }, { x: 10, y: 50 }] },
    { id: 'plate:hole', closed: true, type: 'contour', area: 100, points: square(30, 25, 10) }] as Loop2D[],
} as unknown as ImportedGeometry
const tray = { id: 'tray', name: 'Tray', filename: 'Tray.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [{ id: 'tray:top', closed: true, type: 'contour', area: 900, points: square(5, 5, 30) }] as Loop2D[] } as unknown as ImportedGeometry

function seed(geometry: ImportedGeometry[]) {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry } })
}

const target = () => card.useOperationCreateTarget.getState()
const intentOf = (op: { smartHeight?: unknown }) => (op.smartHeight as { intent: OperationHeightIntentV2 }).intent
const planOf = (op: Operation) => useCamStore.getState().previewOperationSmartHeightPlan('setup-1', op)

/** The D4 pieces this file drives. On a build without them every case stops here, at an assertion. */
const D4_API: Record<string, unknown> = {
  isFlatPartGeometry: defaults.isFlatPartGeometry, flatPartHeightDefaults: defaults.flatPartHeightDefaults,
  flatPartPlaneOverrides: defaults.flatPartPlaneOverrides, flatPartHeightsFromOverrides: defaults.flatPartHeightsFromOverrides,
  flatPickValue: defaults.flatPickValue, draftFlatHeights: slice.draftFlatHeights, storedFlatHeights: slice.storedFlatHeights,
  editStoredFlatHeights: slice.editStoredFlatHeights, editLiveFlatPicks: (card as Record<string, unknown>).editLiveFlatPicks,
}

beforeEach(() => {
  for (const [name, fn] of Object.entries(D4_API)) expect(typeof fn, `${name} exists`).toBe('function')
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
})
afterEach(() => cleanup())

describe('D4 the 2D-part height picks (pure)', () => {
  it('knows a 2D part: flat curves, or a Design part with no body', () => {
    expect(defaults.isFlatPartGeometry({ type: 'curves_2d' })).toBe(true)
    expect(defaults.isFlatPartGeometry({ type: 'model' })).toBe(true)
    expect(defaults.isFlatPartGeometry({ type: 'model', modelBody: {} })).toBe(false)
    expect(defaults.isFlatPartGeometry({ type: 'brep' })).toBe(false)
    expect(defaults.isFlatPartGeometry({ type: 'mesh' })).toBe(false)
    expect(defaults.isFlatPartGeometry(undefined)).toBe(false)
  })

  it('starts at the stock top and goes 0.5 mm through the stock bottom, as policy-owned rows', () => {
    const start = defaults.flatPartHeightDefaults()
    expect(start).toEqual({ top: { at: 'stock_top', valueMm: 0 }, bottom: { at: 'stock_bottom', valueMm: -0.5 }, byUser: false })
    expect(defaults.flatPartPlaneOverrides(start)).toEqual({
      top: { reference: 'stock_top', offsetMm: 0, owner: { kind: 'operation_policy' } },
      bottom: { reference: 'stock_bottom', offsetMm: -0.5, owner: { kind: 'operation_policy' } },
    })
  })

  it('a height is a WCS plane; the person\'s picks are theirs and read back the same', () => {
    const picks = { top: { at: 'height' as const, valueMm: -3 }, bottom: { at: 'stock_bottom' as const, valueMm: -1 }, byUser: true }
    const rows = defaults.flatPartPlaneOverrides(picks)
    expect(rows.top).toEqual({ reference: 'wcs_plane', offsetMm: -3, owner: { kind: 'user_override' } })
    expect(defaults.flatPartHeightsFromOverrides(rows)).toEqual(picks)
    expect(defaults.flatPartHeightsFromOverrides({ top: rows.top }), 'one edge is not a pair of picks').toBeUndefined()
    expect(defaults.flatPartHeightsFromOverrides({ ...rows, bottom: { reference: 'model_bottom', offsetMm: 0, owner: { kind: 'user_override' } } }))
      .toBeUndefined()
  })

  it('a changed pick starts on its face, or where the edge is now for a height', () => {
    expect(defaults.flatPickValue('top', 'stock_top', -4)).toBe(0)
    expect(defaults.flatPickValue('bottom', 'stock_bottom', -4)).toBe(-0.5)
    expect(defaults.flatPickValue('top', 'stock_bottom', -4)).toBe(0)
    expect(defaults.flatPickValue('bottom', 'height', -12.5)).toBe(-12.5)
    expect(defaults.flatPickValue('bottom', 'height', undefined)).toBe(0)
  })
})

describe('D4 an operation on a 2D part', () => {
  it.each(['contour_2d', 'pocket_2d', 'adaptive_clearing_2d'])('%s on a 2D part cuts from the stock top through the stock bottom', async opType => {
    seed([plate])
    act(() => card.requestOperationCreate(opType))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    expect(slice.draftFlatHeights(target()!.draft)).toEqual(defaults.flatPartHeightDefaults())
    const op = slice.previewOperation('setup-1', target()!.draft)
    expect(intentOf(op).planeOverrides).toEqual(defaults.flatPartPlaneOverrides(defaults.flatPartHeightDefaults()))
    const plan = await planOf(op)
    expect(plan.machining.materialStart.wcsMm).toBeCloseTo(0, 6)
    expect(plan.machining.physicalTarget?.wcsMm).toBeCloseTo(-20.5, 6)
    expect((op as unknown as Record<string, unknown>).flatHeights, 'the picks ride on the draft only').toBeUndefined()
  })

  it('an operation on a solid gets no picks and no rows', () => {
    seed([plate, tray])
    act(() => card.requestOperationCreate('pocket_2d'))
    act(() => card.editLiveDraft('params.geometryId', 'tray'))
    expect(slice.draftFlatHeights(target()!.draft)).toBeUndefined()
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    expect(slice.draftFlatHeights(target()!.draft)).toBeDefined()
    act(() => card.editLiveDraft('params.geometryId', 'tray'))
    expect(slice.draftFlatHeights(target()!.draft), 'moving to a solid drops them').toBeUndefined()
  })

  it('the card shows Top and Bottom picks; a height pick moves the cut and is the person\'s', async () => {
    seed([plate])
    act(() => card.requestOperationCreate('contour_2d'))
    act(() => card.editLiveDraft('toolId', 'flat'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    render(<card.OperationCreateCard />)
    const rows = shown('operation-card-flat-heights')
    const bottomAt = within(rows).getByTestId('operation-card-flat-bottom-at').querySelector('select')!
    expect(bottomAt.value).toBe('stock_bottom')
    expect([...bottomAt.options].map(o => o.textContent)).toEqual(['Stock top', 'Height', 'Stock bottom'])
    act(() => { fireEvent.change(bottomAt, { target: { value: 'height' } }) })
    act(() => card.editLiveFlatPicks({ top: { at: 'stock_top', valueMm: 0 }, bottom: { at: 'height', valueMm: -12 } }))
    const picks = slice.draftFlatHeights(target()!.draft)!
    expect(picks.byUser).toBe(true)
    expect(picks.bottom).toEqual({ at: 'height', valueMm: -12 })
    const op = slice.previewOperation('setup-1', target()!.draft)
    expect(intentOf(op).planeOverrides?.bottom).toEqual({ reference: 'wcs_plane', offsetMm: -12, owner: { kind: 'user_override' } })
    const plan = await planOf(op)
    expect(plan.machining.physicalTarget?.wcsMm).toBeCloseTo(-12, 6)
    // the person's picks stay when the same 2D part is picked again
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    expect(slice.draftFlatHeights(target()!.draft)?.bottom).toEqual({ at: 'height', valueMm: -12 })
  })

  it('a stored operation on a 2D part shows its picks, and an edit rewrites its rows in one undo step', async () => {
    seed([plate])
    act(() => card.requestOperationCreate('contour_2d'))
    act(() => card.editLiveDraft('toolId', 'flat'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    let created: ReturnType<typeof card.createFromDraft> | undefined
    act(() => { created = card.createFromDraft(target()!) })
    expect(created?.ok).toBe(true)
    const id = (created as { id: string }).id
    const stored = () => useCamStore.getState().project.setups[0].operations.find(o => o.id === id)!
    expect(slice.storedFlatHeights(stored() as never)).toEqual(defaults.flatPartHeightDefaults())
    const realPush = useCamStore.getState().pushHistory
    const pushHistory = vi.fn(realPush)
    useCamStore.setState({ pushHistory })
    act(() => slice.editStoredFlatHeights('setup-1', id, { top: { at: 'stock_top', valueMm: -1 }, bottom: { at: 'stock_bottom', valueMm: -0.5 } }))
    expect(slice.storedFlatHeights(stored() as never)).toEqual({ top: { at: 'stock_top', valueMm: -1 }, bottom: { at: 'stock_bottom', valueMm: -0.5 }, byUser: true })
    expect(pushHistory, 'one undo step').toHaveBeenCalledTimes(1)
    expect(stored().status, 'the edit marks it outdated').not.toBe('completed')
    const plan = await planOf(stored())
    expect(plan.machining.materialStart.wcsMm).toBeCloseTo(-1, 6)
    expect(plan.machining.physicalTarget?.wcsMm).toBeCloseTo(-20.5, 6)
  })
})

// P11-11 (the owner's card): the hover tip of every type is its two-sentence tip; a 3D type's "needs a
// 3D part" moved to its reason, shown while the setup has no 3D body (flatSetup3dOps.c11.test.ts)
describe('D4 the 3D types say they need a 3D part', () => {
  it('every type in the Toolpath ribbon has its two-sentence tip as the tooltip', () => {
    const actions = (toolpathRegistration.ribbonGroups ?? []).flatMap(g => g.actions)
    const types = actions.filter(a => a.id.startsWith('new-') && a.id !== 'new-slot')
    expect(types.filter(a => /_3d$/.test(a.id)).length).toBe(6)
    for (const a of types) {
      expect(a.hint, `${a.id} has a tooltip`).toBeTypeOf('function')
      expect(a.hint!()).toBe(`op-tips.p11-11:${a.id.replace(/^new-/, '')}`)
    }
  })
})

// Owner 2026-11-08, usage sweep B1: an explicit end replaces the flat-part bottom,
// including a previous manual pick. Top and safety retain their own authority.
describe('B1 end-condition authority on flat parts', () => {
  it.each(['contour_2d', 'pocket_2d', 'adaptive_clearing_2d'])('%s uses the chosen WCS end on Create and keeps the top', async opType => {
    seed([plate])
    act(() => card.requestOperationCreate(opType))
    act(() => card.editLiveDraft('toolId', 'flat'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    const inherited = await planOf(slice.previewOperation('setup-1', target()!.draft))
    expect(inherited.machining.cutterCenterEnd?.wcsMm ?? inherited.machining.physicalTarget?.wcsMm).toBeCloseTo(-20.5, 6)
    act(() => card.editLiveFlatPicks({ top: { at: 'stock_top', valueMm: -1 }, bottom: { at: 'stock_bottom', valueMm: -0.5 } }))
    act(() => card.editLiveDraft('heightPlan.mode', 'explicit_depth'))
    act(() => card.editLiveDraft('heightPlan.explicitTargetWcsMm', -2))
    const preview = await planOf(slice.previewOperation('setup-1', target()!.draft))
    expect(preview.machining.cutterCenterEnd?.wcsMm ?? preview.machining.physicalTarget?.wcsMm).toBeCloseTo(-2, 6)
    expect(preview.machining.materialStart.wcsMm).toBeCloseTo(-1, 6)
    act(() => { expect(card.createFromDraft(target()!).ok).toBe(true) })
    const stored = useCamStore.getState().project.setups[0].operations.at(-1)!
    const plan = await planOf(stored)
    expect(plan.machining.cutterCenterEnd?.wcsMm ?? plan.machining.physicalTarget?.wcsMm).toBeCloseTo(-2, 6)
  })

  it('the card reconciles WCS Z and Bottom in both directions, before and after Create', async () => {
    seed([plate])
    act(() => card.requestOperationCreate('pocket_2d'))
    act(() => card.editLiveDraft('toolId', 'flat'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    render(<card.OperationCreateCard />)
    const select = (id: string, value: string) => fireEvent.change(screen.getByTestId(id).querySelector('select')!, { target: { value } })
    const type = (id: string, value: string) => {
      const input = screen.getByTestId(id).querySelector('input')!
      fireEvent.change(input, { target: { value } })
      fireEvent.blur(input)
    }
    select('opschema-heightPlan.mode', 'explicit_depth')
    type('opschema-heightPlan.explicitTargetWcsMm', '-2')
    expect(screen.getByTestId('operation-card-flat-bottom-at').querySelector('select')!.value).toBe('height')
    expect(Number(screen.getByTestId('operation-card-flat-bottom-value').querySelector('input')!.value)).toBe(-2)
    select('operation-card-flat-bottom-at', 'stock_bottom')
    const reversed = await planOf(slice.previewOperation('setup-1', target()!.draft))
    expect(reversed.machining.physicalTarget?.wcsMm).toBeCloseTo(-20.5, 6)
    select('opschema-heightPlan.mode', 'explicit_depth')
    type('opschema-heightPlan.explicitTargetWcsMm', '-2')
    act(() => { expect(card.createFromDraft(target()!).ok).toBe(true) })
    cleanup()
    const op = () => useCamStore.getState().project.setups[0].operations.at(-1)!
    act(() => useCamStore.getState().setActiveOperation(op().id))
    render(<card.OperationPropertiesCard />)
    expect(screen.getByTestId('operation-card-flat-bottom-at').querySelector('select')!.value).toBe('height')
    // A Top edit must not restore the discarded Bottom override.
    type('operation-card-flat-top-value', '-0.5')
    expect((await planOf(op())).machining.physicalTarget?.wcsMm).toBeCloseTo(-2, 6)
    select('operation-card-flat-bottom-at', 'stock_bottom')
    expect((await planOf(op())).machining.physicalTarget?.wcsMm).toBeCloseTo(-20.5, 6)
    expect(screen.queryByTestId('opschema-heightPlan.explicitTargetWcsMm')).toBeNull()
    select('opschema-heightPlan.mode', 'through_stock')
    type('opschema-heightPlan.throughAllowanceMm', '0.8')
    const through = await planOf(op())
    expect(through.machining.cutterCenterEnd?.wcsMm ?? through.machining.physicalTarget?.wcsMm).toBeCloseTo(-20.8, 6)
  })

  it.each(['drill', 'engrave'])('%s does not inherit a profile-family bottom', async opType => {
    const points = Array.from({ length: 32 }, (_, i) => ({ x: 40 + 3 * Math.cos(i * Math.PI / 16), y: 30 + 3 * Math.sin(i * Math.PI / 16) }))
    const round = { ...plate, loops: [{ id: 'round', type: 'contour', closed: true, layerId: 'round-layer', points, area: Math.PI * 9 }] } as ImportedGeometry
    seed([round])
    act(() => card.requestOperationCreate('contour_2d'))
    act(() => card.editLiveDraft('toolId', 'flat'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    act(() => card.editLiveDraft('heightPlan.mode', 'through_stock'))
    act(() => { expect(card.createFromDraft(target()!).ok).toBe(true) })
    act(() => card.requestOperationCreate(opType))
    act(() => card.editLiveDraft('toolId', 'flat'))
    act(() => card.editLiveDraft('params.geometryId', 'plate'))
    expect(slice.draftFlatHeights(target()!.draft)).toBeUndefined()
    if (opType === 'drill') {
      act(() => card.editLiveDraft('heightPlan.mode', 'explicit_depth'))
      act(() => card.editLiveDraft('heightPlan.explicitEndWcsMm', -2))
    } else {
      act(() => card.editLiveDraft('params.heightReference', 'wcs_plane'))
      act(() => card.editLiveDraft('params.planeOffset', 0))
      act(() => card.editLiveDraft('draft.engraveDepth', 2))
    }
    const op = slice.previewOperation('setup-1', target()!.draft)
    expect(intentOf(op).planeOverrides?.bottom).toBeUndefined()
    const plan = await planOf(op)
    expect(plan.machining.cutterCenterEnd?.wcsMm ?? plan.machining.physicalTarget?.wcsMm).toBeCloseTo(-2, 6)
  })
})
