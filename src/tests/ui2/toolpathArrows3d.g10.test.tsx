// @vitest-environment jsdom
//
// G10 follow-up (in-view editing audit; Architect 11-05: "the in-view arrows go in the next PR"):
// the Toolpath view's arrows for the 3D passes, on G1's host.
// - Adaptive 3D's WCS band: Band bottom is the end arrow and Band top the start arrow. A drag or
//   typed value on an operation not yet on the band picks WCS band first (which starts the band at
//   the planes it cuts to now), then moves the plane: one card edit, one undo step.
// - The finishing passes (Parallel, Waterline, Scallop, Steep and shallow, Pencil): the Finish depth
//   limit as an arrow from the top down. A typed value is the card's Finish depth row, which
//   re-authors the operation's height formula with the new depth as the Properties panel does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as THREE from 'three'
import type { ImportedGeometry, Operation, PhysicalStock, ResolvedHeightSnapshotV1, Setup, Tool, ToolpathMove } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'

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
  } satisfies Storage,
})

const { useCamStore } = await import('../../store')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const card = await import('../../ui2/operation-card')
const { editStoredOperation, reauthorsOnCard } = await import('../../store/slices/toolpaths')
const arrow = await import('../../ui2/toolpath/depthArrowSpec')
const { ToolpathDepthArrow } = await import('../../ui2/toolpath/DepthArrow')
const { applyEdit, readValues } = await import('../../lib/opschema')
const { schemaFor } = await import('../../lib/opschema/schemas')

const SETUP_ID = 'setup-1'
const GEO_ID = 'geo-solid-1'
const TOOL_ID = 'tool-ball-6'

const tool = {
  id: TOOL_ID, name: 'Ball 6mm', type: 'ball_end_mill', diameter: 6, toolNumber: 1,
  fluteLength: 20, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2,
  feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000, stepover: 0.6 } },
} as unknown as Tool

const snapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  machine: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  intent: defaultHeightIntent(),
  dependencyIds: [GEO_ID],
}

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 12 }, size: { x: 20, y: 20, z: 12 }, center: { x: 10, y: 10, z: 6 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock

const solid = {
  id: GEO_ID, name: 'Widget', type: 'mesh', format: 'stl', loaded: true, stockId: stock.id,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } },
} as unknown as ImportedGeometry

function setupOf(operations: Operation[]): Setup {
  return { id: SETUP_ID, name: 'Setup 1', notes: '', operations,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 12 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
}

function seed(operations: Operation[] = []): void {
  act(() => {
    useCamStore.setState((s) => ({
      toolLibrary: [tool],
      computeOperationToolpath: vi.fn(),
      previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, operation: Operation) => smartHeightPlanFixture(operation, snapshot)),
      project: { ...s.project, geometry: [solid], stocks: [stock], setups: [setupOf(operations)], activeSetupId: SETUP_ID },
      viewer: { ...s.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null },
    } as never))
  })
}

const ops = () => useCamStore.getState().project.setups[0].operations
const last = () => ops()[ops().length - 1]
const value = (op: Operation, key: string) => readValues(schemaFor(op.type)!, op as never)[key]
const history = () => useCamStore.getState().projectHistory.length

/** A 3D operation made on the card, on the solid. */
function made(type: string, edits: Readonly<Record<string, string | number>> = {}): Operation {
  act(() => card.requestOperationCreate(type as never))
  let t = card.useOperationCreateTarget.getState()!
  t = card.editDraft(t, 'toolId', TOOL_ID)
  t = card.editDraft(t, 'geometrySelections', GEO_ID as never)
  for (const [k, v] of Object.entries(edits)) t = card.editDraft(t, k, v)
  expect(card.createFromDraft(t), type).toMatchObject({ ok: true })
  card.cancelOperationCreate()
  return last()
}

/** The pass's cut, as the view shows it: one level across the part at WCS -2. */
const CUT: ToolpathMove[] = [
  { type: 'rapid', x: 2, y: 2, z: 5 }, { type: 'feed', x: 2, y: 2, z: -2 },
  { type: 'feed', x: 18, y: 2, z: -2 }, { type: 'feed', x: 18, y: 18, z: -2 }, { type: 'feed', x: 2, y: 18, z: -2 },
] as ToolpathMove[]

/** A stand-in CAM viewport: a plain top-down orthographic camera over a 400 x 300 canvas. */
function fakeViewport(): void {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  const camera = new THREE.OrthographicCamera(-20, 20, 15, -15, 0.1, 1000)
  camera.position.set(10, 10, 200); camera.lookAt(10, 10, 0); camera.updateMatrixWorld(true)
  ;(window as unknown as Record<string, unknown>).__cncViewport = {
    getCamera: () => camera,
    referenceImageHost: () => ({ canvas, runtime: {
      addObject: vi.fn(), removeObject: vi.fn(), requestRender: vi.fn(),
      projectToCanvas: (p: { x: number; y: number; z: number }) => { const v = new THREE.Vector3(p.x, p.y, p.z).project(camera); return { x: (v.x + 1) * 200, y: (1 - v.y) * 150 } },
    } }),
  }
}

/** The operation shown in the Toolpath view with its cut. */
function show(id: string, extra: Partial<Operation> = {}): void {
  act(() => useCamStore.setState(st => ({ project: { ...st.project, activeOperationId: id, setups: st.project.setups.map(su => ({ ...su,
    operations: su.operations.map(o => o.id === id ? ({ ...o, toolpathMoves: CUT, status: 'ready', ...extra }) as Operation : o) })) } })))
  fakeViewport()
}
const typeInto = (field: string, v: string) => {
  const input = screen.getByTestId(`inview-box-${field}`).querySelector('input')!
  fireEvent.focus(input); fireEvent.change(input, { target: { value: v } }); fireEvent.keyDown(input, { key: 'Enter' })
}

const FINISHING = ['parallel_3d', 'waterline_3d', 'scallop_3d', 'steep_shallow_3d', 'pencil_3d'] as const

beforeEach(() => {
  act(() => { useCamStore.getState().newProject() })
  seed()
  card.cancelOperationCreate()
})
afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).__cncViewport })

describe('Adaptive 3D: the WCS band as the end and start arrows', () => {
  it('on Current material, the end arrow is Band bottom, and moving it picks WCS band first', () => {
    const op = made('adaptive_3d')
    expect(value(op, 'heightPlan.mode')).toBe('current_material')
    const plan = arrow.depthPlanOf(op, reauthorsOnCard)!
    expect(plan).toMatchObject({ target: 'heightPlan.bottomWcsMm', mode: 'bounded_band', explicit: false })
    expect(plan.labelKey).toMatch(/bandBottom/)
    expect(arrow.depthEdits(plan, -6)).toEqual([['heightPlan.mode', 'bounded_band'], ['heightPlan.bottomWcsMm', -6]])
    const start = arrow.startPlanOf(op, plan)!
    expect(start).toMatchObject({ key: 'heightPlan.topWcsMm', explicit: false, mode: 'bounded_band' })
    expect(arrow.startEdits(start, -1)).toEqual([['heightPlan.mode', 'bounded_band'], ['heightPlan.topWcsMm', -1]])
  })

  it('on the band, each arrow moves only its own plane, and the start arrow stands at Band top', () => {
    const op = made('adaptive_3d', { 'heightPlan.mode': 'bounded_band', 'heightPlan.topWcsMm': -1.5, 'heightPlan.bottomWcsMm': -7.25 })
    const plan = arrow.depthPlanOf(op, reauthorsOnCard)!
    expect(plan.explicit).toBe(true)
    expect(arrow.currentEnd(op, plan)).toBe(-7.25)
    expect(arrow.depthEdits(plan, -6)).toEqual([['heightPlan.bottomWcsMm', -6]])
    const start = arrow.startPlanOf(op, plan)!
    expect(start).toMatchObject({ explicit: true, value: -1.5 })
    expect(arrow.startEdits(start, -1)).toEqual([['heightPlan.topWcsMm', -1]])
  })

  it('the 2D policies keep their own end: a Drill still sets an explicit end plane', () => {
    const base = { id: 'x', name: 'x', heights: { topHeight: 0, bottomHeight: -3 } }
    const drill = arrow.depthPlanOf({ ...base, type: 'drill', params: {} } as unknown as Operation, reauthorsOnCard)!
    expect(drill).toMatchObject({ target: 'heightPlan.explicitEndWcsMm', mode: 'explicit_depth' })
    expect(arrow.depthEdits(drill, -4)[0]).toEqual(['heightPlan.mode', 'explicit_depth'])
  })

  it('in the view: Band bottom and Band top in kit boxes; typing a bottom on Current material is one edit onto the band', () => {
    const op = made('adaptive_3d')
    show(op.id, { resolvedHeights: { ...snapshot, wcs: { ...snapshot.wcs, top: 0, bottom: -9 } } })
    render(<ToolpathDepthArrow />)
    expect(screen.getByTestId('inview-value-depth').getAttribute('data-kit')).toBe('NumberField')
    expect(screen.getByTestId('inview-box-depth').textContent).toMatch(/Band bottom/i)
    expect(screen.getByTestId('inview-box-start').textContent).toMatch(/Band top/i)
    const before = history()
    typeInto('depth', '-6')
    const after = ops().find(o => o.id === op.id)!
    expect(value(after, 'heightPlan.mode')).toBe('bounded_band')
    expect(value(after, 'heightPlan.bottomWcsMm')).toBe(-6)
    expect(value(after, 'heightPlan.topWcsMm'), 'the band starts where the rough cuts from now').toBe(0)
    expect((after.smartHeight as { intent: { policy: { variant: string } } }).intent.policy.variant).toBe('bounded_band')
    expect(history()).toBe(before + 1)
  })

  it('the Band top box never goes below Band bottom: a lower value is held at the bottom, one edit', () => {
    const op = made('adaptive_3d', { 'heightPlan.mode': 'bounded_band', 'heightPlan.topWcsMm': -1.5, 'heightPlan.bottomWcsMm': -7.25 })
    show(op.id)
    render(<ToolpathDepthArrow />)
    const before = history()
    typeInto('start', '-9')
    const after = ops().find(o => o.id === op.id)!
    expect([value(after, 'heightPlan.topWcsMm'), value(after, 'heightPlan.bottomWcsMm')]).toEqual([-7.25, -7.25])
    expect(history()).toBe(before + 1)
  })
})

describe('3D finishing: the Finish depth limit as an arrow from the top down', () => {
  it('each finishing pass shows its Finish depth row; Adaptive 3D and the 2D passes have none', () => {
    for (const type of FINISHING) {
      const op = made(type, { 'params.finishDepth': 3 })
      expect(arrow.finishPlanOf(op), type).toMatchObject({ key: 'params.finishDepth', value: 3 })
    }
    expect(arrow.finishPlanOf(made('adaptive_3d'))).toBeNull()
    const base = { id: 'x', name: 'x', heights: { topHeight: 0, bottomHeight: -3 }, params: {} }
    expect(arrow.finishPlanOf({ ...base, type: 'contour_2d' } as unknown as Operation)).toBeNull()
  })

  it('a blank Finish depth finishes the whole surface: the arrow reaches the operation bottom, or is not drawn when that is unknown', () => {
    const op = made('parallel_3d')
    expect(value(op, 'params.finishDepth')).toBeNull()
    expect(arrow.finishPlanOf(op)).toBeNull()
    const cut = { ...op, resolvedHeights: { ...snapshot, wcs: { ...snapshot.wcs, top: 0, bottom: -10 } } } as Operation
    expect(arrow.finishPlanOf(cut)).toMatchObject({ key: 'params.finishDepth', value: arrow.currentTop(cut) + 10 })
  })

  it('the arrow runs from the top at its foot straight down, as long as the depth', () => {
    const spec = arrow.finishHandle([2, 2], 0, { key: 'params.finishDepth', labelKey: 'x', min: 0.01, value: 3 }, 'Finish depth limit')
    expect(spec).toMatchObject({ fieldId: 'finish', anchor: [2, 2, 0], dir: [0, 0, -1], scale: 1, value: 3, min: 0.01 })
  })

  it('the card edit of a stored Finish depth re-authors the height formula as the Properties panel does', () => {
    for (const type of FINISHING) {
      seed()
      const op = made(type, { 'params.finishDepth': 3 })
      const setup = useCamStore.getState().project.setups[0]
      const panel = applyEdit(schemaFor(type)!, op as never, 'params.finishDepth', 4.5, { setup } as never)
      expect(panel.smartHeight, `${type}: the panel re-authors`).toBeDefined()
      expect(editStoredOperation(SETUP_ID, op.id, 'params.finishDepth', 4.5)).toBeUndefined()
      const after = ops().find(o => o.id === op.id)!
      expect(after.params, type).toEqual(panel.params)
      expect(after.smartHeight, type).toEqual(panel.smartHeight)
      expect(JSON.stringify(after.smartHeight)).toContain('4.5')
    }
  })

  it('in the view: typing a Finish depth is one card edit and one undo step, with the formula re-authored', () => {
    const op = made('parallel_3d', { 'params.finishDepth': 3 })
    show(op.id)
    render(<ToolpathDepthArrow />)
    expect(screen.getByTestId('inview-value-finish').getAttribute('data-kit')).toBe('NumberField')
    expect(screen.getByTestId('inview-box-finish').textContent).toMatch(/Finish depth/i)
    const before = history()
    typeInto('finish', '4.5')
    const after = ops().find(o => o.id === op.id)!
    expect(value(after, 'params.finishDepth')).toBe(4.5)
    expect(JSON.stringify(after.smartHeight)).toContain('4.5')
    expect(after.status).toBe('pending')
    expect(history()).toBe(before + 1)
  })
})
