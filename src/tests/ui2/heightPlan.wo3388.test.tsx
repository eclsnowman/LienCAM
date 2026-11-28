// @vitest-environment jsdom
// WO-3388 step 2: the card has the New Operation window's height choices (its Heights tab):
// Contour's Target End, Drill and Bore's depth policy, Face's finished face, Pocket and 2D Adaptive's
// End condition. A new operation is built to the chosen plan with the window's own builders; on a
// stored one the plan, the source and the loops edit in the card and the store re-authors the
// formula, so none of those fields opens the full editor.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, PhysicalStock, Setup, Tool } from '../../types'
import { shown } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')
const sh = await import('../../lib/cam/smartHeights')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const shank = { fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2 }
const tools = {
  flat: { ...shank, id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6,
    feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, spindleSpeed: 12000 } } },
  drill: { ...shank, id: 'drill', name: '5 mm drill', type: 'drill', diameter: 5, angleFromAxisDeg: 59 },
  vbit: { ...shank, id: 'vbit', name: 'V-bit 60', type: 'v_bit', diameter: 6, angleFromAxisDeg: 30, tipDiameter: 0 },
} as unknown as Record<string, Tool>
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const circle = (cx: number, cy: number, r: number) => Array.from({ length: 48 }, (_, i) => ({ x: cx + r * Math.cos(i * Math.PI / 24), y: cy + r * Math.sin(i * Math.PI / 24) }))
const part = { id: 'part-1', name: 'Part.svg', filename: 'Part.svg', loaded: true, type: 'curves_2d', format: 'svg', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [
    { id: 'sq', closed: true, type: 'contour', area: 400, points: square(10, 10, 20) },
    { id: 'hole', closed: true, type: 'circle', area: Math.PI * 16, points: circle(60, 40, 4), circle: { cx: 60, cy: 40, r: 4 } },
  ] } as unknown as ImportedGeometry

function seed() {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: Object.values(tools), computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })
}
const ops = () => useCamStore.getState().project.setups[0].operations
/** Opens every folded section (Linking and Feeds start folded, as in M1). */
function openSections() {
  for (let i = 0; i < 8; i++) {
    const folded = document.querySelectorAll<HTMLButtonElement>('.kit-section-header[aria-expanded="false"]')
    if (folded.length === 0) return
    act(() => folded[0].click())
  }
}


beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  seed()
  card.cancelOperationCreate()
})
afterEach(cleanup)

type Intent = Parameters<typeof sh.contourSmartHeightDraftFromIntent>[0]
const intentOf = (i: number) => (ops()[i].smartHeight as { kind: string; intent: Intent }).intent
/** A new operation made through the card's draft, with these edits in order. */
function create(type: string, toolId: string, edits: readonly (readonly [string, unknown])[], loops?: readonly string[]) {
  act(() => card.requestOperationCreate(type))
  let t = card.useOperationCreateTarget.getState()!
  t = card.editDraft(t, 'toolId', toolId)
  t = card.editDraft(t, 'params.geometryId', 'part-1')
  if (loops) t = card.selectDraftLoops(t, loops)
  for (const [k, v] of edits) t = card.editDraft(t, k, v as never)
  const made = card.createFromDraft(t)
  expect(made, type).toMatchObject({ ok: true })
  card.cancelOperationCreate()
}
function openStored(i = 0) {
  act(() => useCamStore.getState().setActiveOperation(ops()[i].id))
  render(<card.OperationPropertiesCard />)
  openSections()
}
function typeNumber(testId: string, value: string) {
  const input = screen.getByTestId(testId).querySelector('input')!
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

describe('WO-3388 height choices on a new operation', () => {
  it('a Contour is cut to the Target End chosen: through the stock, or to one WCS Z', () => {
    create('contour_2d', 'flat', [['heightPlan.mode', 'through_stock'], ['heightPlan.throughAllowanceMm', 0.8]], ['sq'])
    expect(sh.contourSmartHeightDraftFromIntent(intentOf(0))).toEqual({ mode: 'through_stock', explicitTargetWcsMm: 0, throughAllowanceMm: 0.8 })
    create('contour_2d', 'flat', [['heightPlan.mode', 'explicit_depth'], ['heightPlan.explicitTargetWcsMm', -3]], ['sq'])
    expect(sh.contourSmartHeightDraftFromIntent(intentOf(1))).toEqual({ mode: 'explicit_depth', explicitTargetWcsMm: -3, throughAllowanceMm: 0 })
    expect(ops()[1]).not.toHaveProperty('heightPlan')
  })

  it('a Drill takes every hole between one Material Start and Target End when asked', () => {
    create('drill', 'drill', [['heightPlan.mode', 'explicit_depth'], ['heightPlan.explicitStartWcsMm', 0], ['heightPlan.explicitEndWcsMm', -4]])
    expect(sh.drillBoreSmartHeightDraftFromIntent(intentOf(0), 'drill')).toEqual({ mode: 'explicit_depth', explicitStartWcsMm: 0, explicitEndWcsMm: -4 })
    expect(ops()[0].params).toMatchObject({ perHoleDepth: false })
  })

  it('a Pocket in a boundary is cleared through the stock when asked, and a Face finishes at a WCS Z', () => {
    create('pocket_2d', 'flat', [['heightPlan.mode', 'through_stock']], ['sq'])
    expect(intentOf(0).policy.variant).toBe('through_stock')
    expect(intentOf(0).machining.end.value).toMatchObject({ kind: 'through_stock', allowanceMm: 0.5 })
    create('face', 'flat', [['heightPlan.mode', 'explicit_depth'], ['heightPlan.explicitTargetWcsMm', -0.7]])
    expect(sh.faceSmartHeightDraftFromIntent(intentOf(1))).toEqual({ mode: 'explicit_depth', explicitTargetWcsMm: -0.7 })
  })

  it('the card shows the choice in Heights, and Automatic is the window\'s own starting pick', () => {
    act(() => card.requestOperationCreate('contour_2d'))
    render(<card.OperationCreateCard />)
    openSections()
    const end = shown('opschema-heightPlan.mode')
    expect(end.closest('[data-kit="Section"]')?.querySelector('.kit-section-caption')?.textContent).toBe('Heights')
    expect(end.querySelector('select')!.value).toBe('auto')
    expect(screen.queryByTestId('opschema-heightPlan.explicitTargetWcsMm')).toBeNull()
    fireEvent.change(end.querySelector('select')!, { target: { value: 'explicit_depth' } })
    expect(screen.getByTestId('opschema-heightPlan.explicitTargetWcsMm')).toBeTruthy()
  })
})

describe('WO-3388 a stored operation re-authors its plan in the card', () => {
  it('a stored Contour reads its Target End back and changes it, with no Edit button', () => {
    create('contour_2d', 'flat', [['heightPlan.mode', 'through_stock']], ['sq'])
    openStored()
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(shown('opschema-heightPlan.mode').querySelector('select')!.value).toBe('through_stock')
    fireEvent.change(shown('opschema-heightPlan.mode').querySelector('select')!, { target: { value: 'explicit_depth' } })
    expect(intentOf(0).policy.variant).toBe('explicit_depth')
    typeNumber('opschema-heightPlan.explicitTargetWcsMm', '-6')
    expect(sh.contourSmartHeightDraftFromIntent(intentOf(0))).toMatchObject({ mode: 'explicit_depth', explicitTargetWcsMm: -6 })
    expect(ops()[0]).not.toHaveProperty('heightPlan')
    expect(ops()[0].status).toBe('pending')
  })

  it('a stored Drill\'s source and loops are picked in the card, and its depth plan stays', () => {
    create('drill', 'drill', [['heightPlan.mode', 'explicit_depth'], ['heightPlan.explicitEndWcsMm', -4]])
    expect(ops()[0].geometrySelections).toEqual(['hole'])
    openStored()
    expect(screen.queryByTestId('operation-card-authoring-params.geometryId')).toBeNull()
    fireEvent.change(shown('operation-card-geometry-select').querySelector('select')!, { target: { value: '' } })
    fireEvent.change(shown('operation-card-geometry-select').querySelector('select')!, { target: { value: 'part-1' } })
    expect(ops()[0].params).toMatchObject({ geometryId: 'part-1' })
    expect(sh.drillBoreSmartHeightDraftFromIntent(intentOf(0), 'drill')).toMatchObject({ mode: 'explicit_depth', explicitEndWcsMm: -4 })
  })

  it('picking a stored Contour\'s loops re-authors its plan over them', async () => {
    const { editStoredLoops } = await import('../../store/slices/toolpaths')
    create('contour_2d', 'flat', [['heightPlan.mode', 'explicit_depth'], ['heightPlan.explicitTargetWcsMm', -2]], ['sq'])
    act(() => editStoredLoops('setup-1', ops()[0].id, ['hole']))
    expect(ops()[0].geometrySelections).toEqual(['hole'])
    expect(sh.contourSmartHeightDraftFromIntent(intentOf(0))).toMatchObject({ mode: 'explicit_depth', explicitTargetWcsMm: -2 })
  })

  // Repinned by WO-3388 slice 5 (rule 7): a stored Thread Mill used to keep its geometry with the
  // Full editor, because a card rebuild lost its window-only height choices. A re-author now opens it
  // as the window's edit does and keeps them (cardReauthorWindowDraft, cardReauthorPosts: byte-equal
  // G-code through every post), so its source is picked on the card like the other re-authored types.
  it('a type whose plan held a window-only choice picks its source on the card (thread mill, slice 5)', () => {
    create('thread_mill', 'flat', [])
    openStored()
    expect(screen.queryByTestId('operation-card-authoring-params.geometryId'), 'no longer handed to the Full editor').toBeNull()
    expect(shown('operation-card-geometry-select')).toBeTruthy()
  })
})
