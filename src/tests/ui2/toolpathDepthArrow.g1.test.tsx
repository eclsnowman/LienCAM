// @vitest-environment jsdom
// G1 (in-view editing audit, 11-04): the Toolpath view's depth arrow. The shown operation's Target
// end, as an arrow on the part with a typed box, on the Model view's handle (LinearHandle) over the
// CAM viewport. A typed value or a drag is ONE card edit (End row to an explicit plane, then the
// Target end row) and ONE undo step; Esc drops what was typed; operations without a card-authored
// end (Chamfer, a Pocket clearing the whole stock) draw no arrow. Store shape unchanged.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { ImportedGeometry, Operation, PhysicalStock, Setup, Tool, ToolpathMove } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
const card = await import('../../ui2/operation-card')
const { editStoredHeightPlan, editStoredOperation, reauthorsOnCard } = await import('../../store/slices/toolpaths')
const arrow = await import('../../ui2/toolpath/depthArrowSpec')
const { ToolpathDepthArrow } = await import('../../ui2/toolpath/DepthArrow')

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



/** A stored Contour on the square, made through the card (its end: auto). */
function storedContour(): string {
  act(() => card.requestOperationCreate('contour_2d'))
  let t = card.useOperationCreateTarget.getState()!
  t = card.editDraft(t, 'toolId', 'flat')
  t = card.editDraft(t, 'params.geometryId', 'part-1')
  t = card.selectDraftLoops(t, ['sq'])
  expect(card.createFromDraft(t)).toMatchObject({ ok: true })
  card.cancelOperationCreate()
  return ops()[0].id
}
const end = (op: Operation) => {
  const sh = op.smartHeight as { intent?: { policy: { variant: string }; machining: { end: { value: { plane?: { offsetMm: number } } } } } }
  return { mode: sh.intent?.policy.variant, z: sh.intent?.machining.end.value.plane?.offsetMm }
}
const MOVES: ToolpathMove[] = [
  { type: 'rapid', x: 0, y: 0, z: 5 }, { type: 'feed', x: 10, y: 10, z: -1 }, { type: 'feed', x: 30, y: 10, z: -4 },
  { type: 'rapid', x: 99, y: 99, z: -9 }, { type: 'feed', x: 30, y: 30, z: -4 },
] as ToolpathMove[]

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  seed()
  card.cancelOperationCreate()
})
afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).__cncViewport })

describe('G1: which operations get the arrow, and what it edits', () => {
  it('a Contour ends at one plane: its Target end row, through the End row', () => {
    storedContour()
    const plan = arrow.depthPlanOf(ops()[0], reauthorsOnCard)
    // G10 follow-up: the plan also names its row's label and the policy that sets one plane
    expect(plan).toEqual({ target: 'heightPlan.explicitTargetWcsMm', labelKey: expect.stringMatching(/targetEnd|explicitTarget/i), mode: 'explicit_depth', explicit: false })
    expect(arrow.depthEdits(plan!, -7)).toEqual([['heightPlan.mode', 'explicit_depth'], ['heightPlan.explicitTargetWcsMm', -7]])
    expect(arrow.depthEdits({ ...plan!, explicit: true }, -7)).toEqual([['heightPlan.explicitTargetWcsMm', -7]])
  })

  it('Drill and Bore end every hole at one plane; Chamfer and a stock-clearing Pocket have no end to drag', () => {
    const base = { id: 'x', name: 'x', heights: { topHeight: 0, bottomHeight: -3 } }
    expect(arrow.depthPlanOf({ ...base, type: 'drill', params: {} } as unknown as Operation, reauthorsOnCard)?.target).toBe('heightPlan.explicitEndWcsMm')
    expect(arrow.depthPlanOf({ ...base, type: 'chamfer', params: {} } as unknown as Operation, reauthorsOnCard)).toBeNull()
    expect(arrow.depthPlanOf({ ...base, type: 'engrave', params: {} } as unknown as Operation, reauthorsOnCard)).toBeNull()
    expect(arrow.depthPlanOf({ ...base, type: 'pocket_2d', params: { boundarySource: 'stock' } } as unknown as Operation, reauthorsOnCard)).toBeNull()
    expect(arrow.depthPlanOf({ ...base, type: 'pocket_2d', params: { boundarySource: 'geometry' } } as unknown as Operation, reauthorsOnCard)?.target).toBe('heightPlan.explicitTargetWcsMm')
  })

  it('the arrow stands at the deepest cutting move, from work zero straight down to the end', () => {
    expect(arrow.arrowFoot(MOVES)).toEqual([30, 10])
    expect(arrow.arrowFoot([{ type: 'rapid', x: 1, y: 1, z: -5 }] as ToolpathMove[])).toBeNull()
    const spec = arrow.depthHandle([30, 10], -4, 0, 'Target end')
    expect(spec).toMatchObject({ anchor: [30, 10, 0], dir: [0, 0, 1], scale: 1, value: -4, max: 0, quantity: 'length' })
  })
})

describe('G1: one edit, one undo step', () => {
  it('a new end makes the End row explicit and moves the Target end, as one undo step', () => {
    const id = storedContour()
    const before = JSON.stringify(ops()[0])
    const history = useCamStore.getState().projectHistory.length
    expect(end(ops()[0]).mode).not.toBe('explicit_depth')
    const plan = arrow.depthPlanOf(ops()[0], reauthorsOnCard)!
    let refused: string | undefined = 'not run'
    act(() => { refused = editStoredHeightPlan('setup-1', id, arrow.depthEdits(plan, -7)) })
    expect(refused).toBeUndefined()
    expect(end(ops()[0])).toEqual({ mode: 'explicit_depth', z: -7 })
    expect(useCamStore.getState().projectHistory.length, 'one undo step').toBe(history + 1)
    expect(ops()[0].status, 'the operation is outdated, like any card edit').toBe('pending')
    act(() => useCamStore.getState().undo())
    expect(JSON.stringify(ops()[0]), 'one Ctrl+Z restores it').toBe(before)
  })

  it('outdates the edited operation, never one before it in the setup (review of #497)', () => {
    // the store's freshness rule (reconcileProjectGenerationFreshness) also outdates the operations
    // AFTER an edited one, since they cut what it leaves; that is the card's own behaviour too
    storedContour()
    storedContour()
    const [earlier, later] = ops().map(o => o.id)
    useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(su => ({ ...su,
      operations: su.operations.map(o => ({ ...o, toolpathMoves: MOVES, status: 'ready' }) as Operation) })) } }))
    const plan = arrow.depthPlanOf(ops()[1], reauthorsOnCard)!
    act(() => { editStoredHeightPlan('setup-1', later, arrow.depthEdits(plan, -7)) })
    expect(earlier).not.toBe(later)
    expect(ops()[1].status).toBe('pending')
    expect(ops()[0].status, 'the earlier operation is still generated').toBe('ready')
    expect(ops()[0].toolpathMoves).toEqual(MOVES)
  })

  it('the same edit through the card rows takes two undo steps (why the arrow makes it one)', () => {
    const id = storedContour()
    const history = useCamStore.getState().projectHistory.length
    act(() => { editStoredOperation('setup-1', id, 'heightPlan.mode', 'explicit_depth') })
    act(() => { editStoredOperation('setup-1', id, 'heightPlan.explicitTargetWcsMm', -7) })
    expect(end(ops()[0])).toEqual({ mode: 'explicit_depth', z: -7 })
    expect(useCamStore.getState().projectHistory.length).toBe(history + 2)
  })

  it('refuses edits that are not the height plan, and an operation the card does not author', () => {
    const id = storedContour()
    const history = useCamStore.getState().projectHistory.length
    expect(editStoredHeightPlan('setup-1', id, [['params.side', 'outer']])).toBeUndefined()
    expect(editStoredHeightPlan('setup-1', id, [])).toBeUndefined()
    expect(useCamStore.getState().projectHistory.length).toBe(history)
  })
})

/** A stand-in CAM viewport: a plain top-down orthographic camera over a 400 x 300 canvas. */
function fakeViewport(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  const camera = new THREE.OrthographicCamera(-100, 100, 75, -75, 0.1, 1000)
  camera.position.set(50, 40, 200); camera.lookAt(50, 40, 0); camera.updateMatrixWorld(true)
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    getCamera: () => camera,
    referenceImageHost: () => ({ canvas, runtime: {
      addObject: vi.fn(), removeObject: vi.fn(), requestRender: vi.fn(),
      projectToCanvas: (p: { x: number; y: number; z: number }) => { const v = new THREE.Vector3(p.x, p.y, p.z).project(camera); return { x: (v.x + 1) * 200, y: (1 - v.y) * 150 } },
    } }),
  }
  return canvas
}

describe('G1: the arrow in the Toolpath view', () => {
  function showContour(): string {
    const id = storedContour()
    useCamStore.setState(st => ({ project: { ...st.project, activeOperationId: id, setups: st.project.setups.map(su => ({ ...su,
      operations: su.operations.map(o => ({ ...o, toolpathMoves: MOVES, status: 'ready' }) as Operation) })) } }))
    fakeViewport()
    return id
  }

  it('removes every handle when Edit in view is off', () => {
    showContour()
    useUiPrefs.getState().setEditInView(false)
    render(<ToolpathDepthArrow />)
    expect(screen.queryByTestId('toolpath-depth-arrow')).toBeNull()
    act(() => useUiPrefs.getState().setEditInView(true))
    expect(screen.getByTestId('toolpath-depth-arrow')).toBeTruthy()
  })

  it('shows the Target end in a kit box beside a kit tab grip, and Enter sets it as one edit', () => {
    const id = showContour()
    render(<ToolpathDepthArrow />)
    const layer = screen.getByTestId('toolpath-depth-arrow')
    expect(layer.getAttribute('data-op')).toBe(id)
    expect(layer.querySelector('.inview-grip')).not.toBeNull()
    const box = screen.getByTestId('inview-box-depth')
    expect(box.textContent).toContain('Target end')
    expect(screen.getByTestId('inview-value-depth').getAttribute('data-kit')).toBe('NumberField')
    const input = box.querySelector('input')!
    const history = useCamStore.getState().projectHistory.length
    // Esc drops what was typed: nothing changes
    fireEvent.focus(input); fireEvent.change(input, { target: { value: '-9' } }); fireEvent.keyDown(input, { key: 'Escape' })
    expect(useCamStore.getState().projectHistory.length).toBe(history)
    expect(end(ops()[0]).mode).not.toBe('explicit_depth')
    // type over the value, Enter: one card edit
    fireEvent.change(input, { target: { value: '-7' } }); fireEvent.keyDown(input, { key: 'Enter' })
    expect(end(ops()[0])).toEqual({ mode: 'explicit_depth', z: -7 })
    expect(useCamStore.getState().projectHistory.length).toBe(history + 1)
  })

  it('the arrow stays on the part after the edit clears the old toolpath', () => {
    showContour()
    render(<ToolpathDepthArrow />)
    const input = screen.getByTestId('inview-box-depth').querySelector('input')!
    fireEvent.change(input, { target: { value: '-6' } }); fireEvent.keyDown(input, { key: 'Enter' })
    expect(ops()[0].toolpathMoves).toBeUndefined()
    expect(screen.getByTestId('inview-box-depth').querySelector('input')!.value).toMatch(/^-6/)
  })

  it('draws nothing for an operation without an end to drag, or while a new operation is made', () => {
    showContour()
    useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(su => ({ ...su,
      operations: su.operations.map(o => ({ ...o, type: 'chamfer' }) as Operation) })) } }))
    render(<ToolpathDepthArrow />)
    expect(screen.queryByTestId('toolpath-depth-arrow')).toBeNull()
  })
})
