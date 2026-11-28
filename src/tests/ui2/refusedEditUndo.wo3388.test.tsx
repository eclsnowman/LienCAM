// @vitest-environment jsdom
// WO-3388, the Architect's conditions on the store OK for re-authoring a stored operation on the
// card:
// - an edit the operation cannot be built with leaves the store exactly as it was (no change, no
//   undo step), and the card says why instead of storing it without its height formula;
// - one undo after a card edit restores the operation as it was before that edit.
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


beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  seed()
  card.cancelOperationCreate()
})
afterEach(cleanup)


const { editStoredOperation, editStoredLoops } = await import('../../store/slices/toolpaths')

/** A stored Contour on the square, made through the card. */
function storedContour(): string {
  act(() => card.requestOperationCreate('contour_2d'))
  let t = card.useOperationCreateTarget.getState()!
  t = card.editDraft(t, 'toolId', 'flat')
  t = card.editDraft(t, 'params.geometryId', 'part-1')
  t = card.selectDraftLoops(t, ['sq'])
  const made = card.createFromDraft(t)
  expect(made).toMatchObject({ ok: true })
  card.cancelOperationCreate()
  return ops()[0].id
}
const snapshot = () => JSON.stringify({ project: useCamStore.getState().project, canUndo: useCamStore.getState().canUndo })

describe('WO-3388: a refused card edit changes nothing', () => {
  it('clearing the source of a stored Contour is refused with its reason, and the store is unchanged', () => {
    const id = storedContour()
    const before = snapshot()
    const history = useCamStore.getState().projectHistory.length
    let refused: string | undefined
    act(() => { refused = editStoredOperation('setup-1', id, 'params.geometryId', '') })
    expect(refused, 'the edit says why it was not made').toMatch(/\S/)
    expect(snapshot(), 'nothing in the project moved').toBe(before)
    expect(useCamStore.getState().projectHistory.length, 'no undo step').toBe(history)
  })

  it('the card shows the refusal under its header', () => {
    storedContour()
    act(() => useCamStore.getState().setActiveOperation(ops()[0].id))
    render(<card.OperationPropertiesCard />)
    const select = shown('operation-card-geometry-select').querySelector('select') ?? shown('operation-card-geometry-select')
    const before = snapshot()
    fireEvent.change(select, { target: { value: '' } })
    expect(screen.queryByTestId('operation-card-edit-refused')?.textContent ?? '').toMatch(/\S/)
    expect(snapshot()).toBe(before)
  })
})

describe('WO-3388: a card edit keeps the stored safety planes (Architect, store OK on 3da430271b)', () => {
  it('a source edit keeps a non-default clearance', () => {
    const id = storedContour()
    // a second drawing to move the Contour onto, and a clearance the setup's default does not give
    const other = { ...part, id: 'part-2', name: 'Other.svg', filename: 'Other.svg' } as ImportedGeometry
    useCamStore.setState(st => ({ project: { ...st.project, geometry: [...st.project.geometry, other],
      setups: st.project.setups.map(su => ({ ...su, operations: su.operations.map(o => {
        const sh = o.smartHeight as { kind: string; intent: { safety: { clearance: { offsetMm: number } } } }
        return { ...o, smartHeight: { ...sh, intent: { ...sh.intent, safety: { ...sh.intent.safety, clearance: { ...sh.intent.safety.clearance, offsetMm: 17 } } } } } as typeof o
      }) })) } }))
    const safety = () => JSON.stringify((ops()[0].smartHeight as { intent: { safety: unknown } }).intent.safety)
    const before = safety()
    expect(before).toContain('"offsetMm":17')
    let refused: string | undefined
    act(() => { refused = editStoredOperation('setup-1', id, 'params.geometryId', 'part-2') })
    expect(refused).toBeUndefined()
    expect((ops()[0].params as { geometryId?: string }).geometryId, 'the source moved').toBe('part-2')
    expect(safety(), 'the clearance, retract and feed planes stay as stored').toBe(before)
  })
})

describe('WO-3388: undo after a card edit', () => {
  it('one undo restores the stored operation from before a height-plan edit', () => {
    const id = storedContour()
    const before = JSON.stringify(ops()[0])
    act(() => { editStoredOperation('setup-1', id, 'heightPlan.mode', 'explicit_depth') })
    expect(JSON.stringify(ops()[0]), 'the edit re-authored the formula').not.toBe(before)
    act(() => useCamStore.getState().undo())
    expect(JSON.stringify(ops()[0])).toBe(before)
  })

  it('one undo restores the stored operation from before a loop edit', () => {
    const id = storedContour()
    const before = JSON.stringify(ops()[0])
    act(() => { editStoredLoops('setup-1', id, ['sq', 'hole']) })
    expect(JSON.stringify(ops()[0])).not.toBe(before)
    act(() => useCamStore.getState().undo())
    expect(JSON.stringify(ops()[0])).toBe(before)
  })
})
