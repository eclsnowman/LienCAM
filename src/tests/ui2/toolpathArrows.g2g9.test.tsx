// @vitest-environment jsdom
// G2 and G9 (in-view editing audit, 11-04): the Toolpath view's other arrows, on G1's host. The
// Stepdown (from the top, down one pass), Drill and Bore's Material start (from work zero, up) and
// the Stock to leave on a wall (from the wall toward the cutter) each show their card row's value
// in a kit box beside a grip; a typed value or a drag is ONE card edit and ONE undo step, through
// the card's own row. Operations whose card has no such row draw no such arrow. Store shape unchanged.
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
const card = await import('../../ui2/operation-card')
const { editStoredHeightPlan, reauthorsOnCard } = await import('../../store/slices/toolpaths')
const arrow = await import('../../ui2/toolpath/depthArrowSpec')
const { ToolpathDepthArrow } = await import('../../ui2/toolpath/DepthArrow')
const { readValues } = await import('../../lib/opschema')
const { schemaFor } = await import('../../lib/opschema/schemas')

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



/** A stored operation made through the card on the given loops. */
function stored(type: string, tool: string, loops: string[], edits: Readonly<Record<string, string | number>> = {}): string {
  act(() => card.requestOperationCreate(type as never))
  let t = card.useOperationCreateTarget.getState()!
  t = card.editDraft(t, 'toolId', tool)
  for (const [k, v] of Object.entries(edits)) t = card.editDraft(t, k, v)
  t = card.editDraft(t, 'params.geometryId', 'part-1')
  t = card.selectDraftLoops(t, loops)
  const made = card.createFromDraft(t)
  expect(made).toMatchObject({ ok: true })
  card.cancelOperationCreate()
  return ops()[ops().length - 1].id
}
const value = (op: Operation, key: string) => readValues(schemaFor(op.type)!, op as never)[key]
/** The outside Contour around the 10..30 square with a 6 mm cutter and 0.5 stock: its last level
 *  runs 3.5 off each side, with arcs round the corners. */
const RING: ToolpathMove[] = [
  { type: 'rapid', x: 6.5, y: 10, z: 5 }, { type: 'feed', x: 6.5, y: 10, z: -4 },
  { type: 'feed', x: 6.5, y: 30, z: -4 }, { type: 'arc_cw', x: 10, y: 33.5, z: -4, cx: 10, cy: 30 },
  { type: 'feed', x: 30, y: 33.5, z: -4 }, { type: 'arc_cw', x: 33.5, y: 30, z: -4, cx: 30, cy: 30 },
  { type: 'feed', x: 33.5, y: 10, z: -4 }, { type: 'arc_cw', x: 30, y: 6.5, z: -4, cx: 30, cy: 10 },
  { type: 'feed', x: 10, y: 6.5, z: -4 }, { type: 'arc_cw', x: 6.5, y: 10, z: -4, cx: 10, cy: 10 },
] as ToolpathMove[]
/** A Contour that roughs and finishes: its card shows Stock to leave (cut at geometry hides it). */
const ROUGH = { 'contour.strategy': 'rough_finish_final' }
const close = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 6))

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  seed()
  card.cancelOperationCreate()
})
afterEach(() => { cleanup(); delete (window as unknown as Record<string, unknown>).__cncViewport })

describe('G2: Stepdown and Material start', () => {
  it('a Contour shows its Stepdown row as an arrow from the top down one pass', () => {
    stored('contour_2d', 'flat', ['sq'])
    const row = arrow.stepdownPlanOf(ops()[0], reauthorsOnCard)!
    expect(row).toMatchObject({ key: 'passes.stepdown', min: 0.01, value: value(ops()[0], 'passes.stepdown') })
    const spec = arrow.stepdownHandle([30, 10], 0, row, 'Stepdown')
    expect(spec).toMatchObject({ fieldId: 'stepdown', anchor: [30, 10, 0], dir: [0, 0, -1], scale: 1, value: row.value, min: 0.01 })
  })

  it('the Stepdown arrow stands on the cutting move farthest from the Target end arrow, never on its grip', () => {
    expect(arrow.stepFoot(RING, [6.5, 10])).toEqual([33.5, 30])
    expect(arrow.stepFoot([{ type: 'rapid', x: 1, y: 1, z: -5 }] as ToolpathMove[], [0, 0])).toBeNull()
  })

  it('no Stepdown arrow on an operation whose card has no Stepdown row, or none it authors', () => {
    const base = { id: 'x', name: 'x', heights: { topHeight: 0, bottomHeight: -3 } }
    expect(arrow.stepdownPlanOf({ ...base, type: 'drill', params: {} } as unknown as Operation, reauthorsOnCard)).toBeNull()
    expect(arrow.stepdownPlanOf({ ...base, type: 'parallel_3d', params: {} } as unknown as Operation, reauthorsOnCard)).toBeNull()
  })

  it('Drill and Bore show the Material start; a new start keeps the policy explicit and the end, one undo step', () => {
    const id = stored('drill', 'drill', ['hole'])
    const depth = arrow.depthPlanOf(ops()[0], reauthorsOnCard)
    const start = arrow.startPlanOf(ops()[0], depth)!
    // a Drill made on the card ends its holes at one explicit plane already (WO-3388)
    expect(start).toMatchObject({ key: 'heightPlan.explicitStartWcsMm', explicit: depth!.explicit, value: value(ops()[0], 'heightPlan.explicitStartWcsMm') })
    expect(arrow.startEdits({ explicit: false }, 1)).toEqual([['heightPlan.mode', 'explicit_depth'], ['heightPlan.explicitStartWcsMm', 1]])
    expect(arrow.startEdits({ explicit: true }, 1)).toEqual([['heightPlan.explicitStartWcsMm', 1]])
    const history = useCamStore.getState().projectHistory.length
    let refused: string | undefined = 'not run'
    act(() => { refused = editStoredHeightPlan('setup-1', id, arrow.startEdits(start, 1)) })
    expect(refused).toBeUndefined()
    expect(value(ops()[0], 'heightPlan.mode')).toBe('explicit_depth')
    expect(value(ops()[0], 'heightPlan.explicitStartWcsMm')).toBe(1)
    expect(typeof value(ops()[0], 'heightPlan.explicitEndWcsMm'), 'the end is seeded from the plan in effect').toBe('number')
    expect(useCamStore.getState().projectHistory.length).toBe(history + 1)
    const spec = arrow.startHandle([60, 40], { ...start, value: 1 }, -5, 'Material start')
    expect(spec).toMatchObject({ fieldId: 'start', anchor: [60, 40, 0], dir: [0, 0, 1], value: 1, min: -5 })
  })

  it('a Drill not yet on an explicit plane: the arrow starts at its top, and its edit makes the policy explicit first', () => {
    const op = { id: 'x', name: 'x', type: 'drill', params: {}, heights: { topHeight: 2, bottomHeight: -3 } } as unknown as Operation
    const depth = arrow.depthPlanOf(op, reauthorsOnCard)
    expect(depth?.explicit).toBe(false)
    const start = arrow.startPlanOf(op, depth)!
    expect(start).toMatchObject({ key: 'heightPlan.explicitStartWcsMm', explicit: false, value: 2 })
    expect(arrow.startEdits(start, 1)).toEqual([['heightPlan.mode', 'explicit_depth'], ['heightPlan.explicitStartWcsMm', 1]])
  })

  it('a Contour has no Material start row', () => {
    stored('contour_2d', 'flat', ['sq'])
    expect(arrow.startPlanOf(ops()[0], arrow.depthPlanOf(ops()[0], reauthorsOnCard))).toBeNull()
  })
})

describe('G9: Stock to leave on a wall', () => {
  it('an outside Contour leaves stock on the wall inside its path; a Pocket and Adaptive on the wall outside', () => {
    stored('contour_2d', 'flat', ['sq'])
    expect(arrow.stockPlanOf(ops()[0], reauthorsOnCard), 'cut at geometry: the card shows no Stock to leave').toBeNull()
    stored('contour_2d', 'flat', ['sq'], ROUGH)
    expect(arrow.stockPlanOf(ops()[1], reauthorsOnCard)).toMatchObject({ key: 'passes.stockToLeave', min: 0, wall: 'inward' })
    const base = { id: 'x', name: 'x', heights: { topHeight: 0, bottomHeight: -3 } }
    expect(arrow.stockPlanOf({ ...base, type: 'pocket_2d', params: {} } as unknown as Operation, reauthorsOnCard)?.wall).toBe('outward')
    expect(arrow.stockPlanOf({ ...base, type: 'adaptive_clearing_2d', params: {} } as unknown as Operation, reauthorsOnCard)?.wall).toBe('outward')
    stored('contour_2d', 'flat', ['sq'], { ...ROUGH, 'params.side': 'inner' })
    expect(arrow.stockPlanOf(ops()[2], reauthorsOnCard)?.wall, 'an inside Contour').toBe('outward')
    expect(arrow.stockPlanOf({ ...base, type: 'contour_2d', params: { pathType: 'open' } } as unknown as Operation, reauthorsOnCard)).toBeNull()
    expect(arrow.stockPlanOf({ ...base, type: 'drill', params: {} } as unknown as Operation, reauthorsOnCard)).toBeNull()
  })

  it('finds the wall the last level cuts: the cutter path less (radius + stock) along its normal', () => {
    // outside Contour: farthest point is an arc end (a corner); its wall is the square's corner
    const out = arrow.wallFoot(RING, 3, 0.5, 'inward')!
    expect(Math.hypot(out.at[0] - 20, out.at[1] - 20)).toBeCloseTo(Math.hypot(10, 10), 6)
    expect(out.at[2]).toBe(-4)
    // the arrow runs from the wall toward the cutter, square to the wall
    expect(Math.hypot(out.toward[0], out.toward[1])).toBeCloseTo(1, 9)
    // a square path without arcs: the farthest straight move's middle, and the wall 3.5 inward
    const square: ToolpathMove[] = [
      { type: 'feed', x: 6.5, y: 6.5, z: -4 }, { type: 'feed', x: 33.5, y: 6.5, z: -4 }, { type: 'feed', x: 33.5, y: 33.5, z: -4 },
      { type: 'feed', x: 6.5, y: 33.5, z: -4 }, { type: 'feed', x: 6.5, y: 6.5, z: -4 },
    ] as ToolpathMove[]
    const mid = arrow.wallFoot(square, 3, 0.5, 'inward')!
    close(mid.at, [20, 10, -4])
    close(mid.toward, [0, -1, 0])
    // the same path cut from inside (a pocket's wall pass): the wall is 3.5 outward
    const pocket = arrow.wallFoot(square, 3, 0.5, 'outward')!
    close(pocket.at, [20, 3, -4])
    close(pocket.toward, [0, 1, 0])
    expect(arrow.wallFoot([{ type: 'rapid', x: 0, y: 0, z: -4 }] as ToolpathMove[], 3, 0.5, 'inward')).toBeNull()
  })

  it('the arrow is as long as the stock to leave, from the wall', () => {
    const spec = arrow.stockHandle({ at: [20, 10, -4], toward: [0, -1, 0] }, { key: 'passes.stockToLeave', labelKey: 'x', min: 0, value: 0.5 }, 'Stock to leave')
    expect(spec).toMatchObject({ fieldId: 'stock', anchor: [20, 10, -4], dir: [0, -1, 0], value: 0.5, min: 0, scale: 1 })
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


describe('G2 and G9: the arrows in the Toolpath view', () => {
  function show(id: string, moves: ToolpathMove[]) {
    useCamStore.setState(st => ({ project: { ...st.project, activeOperationId: id, setups: st.project.setups.map(su => ({ ...su,
      operations: su.operations.map(o => ({ ...o, toolpathMoves: moves, status: 'ready' }) as Operation) })) } }))
    fakeViewport()
  }
  const typeInto = (field: string, v: string) => {
    const input = screen.getByTestId(`inview-box-${field}`).querySelector('input')!
    fireEvent.focus(input); fireEvent.change(input, { target: { value: v } }); fireEvent.keyDown(input, { key: 'Enter' })
  }

  it('a Contour shows Target end, Stepdown and Stock to leave, each in a kit box, and no Material start', () => {
    const id = stored('contour_2d', 'flat', ['sq'], ROUGH)
    show(id, RING)
    render(<ToolpathDepthArrow />)
    for (const f of ['depth', 'stepdown', 'stock']) expect(screen.getByTestId(`inview-value-${f}`).getAttribute('data-kit')).toBe('NumberField')
    expect(screen.queryByTestId('inview-box-start')).toBeNull()
    expect(screen.getByTestId('inview-box-stepdown').textContent).toMatch(/Stepdown/i)
    expect(screen.getByTestId('toolpath-depth-arrow').querySelectorAll('.inview-grip').length).toBe(3)
  })

  it('typing a Stepdown is one card edit of the Stepdown row and one undo step', () => {
    const id = stored('contour_2d', 'flat', ['sq'])
    show(id, RING)
    render(<ToolpathDepthArrow />)
    const history = useCamStore.getState().projectHistory.length
    typeInto('stepdown', '0.75')
    expect(value(ops()[0], 'passes.stepdown')).toBe(0.75)
    expect(useCamStore.getState().projectHistory.length).toBe(history + 1)
    expect(ops()[0].status).toBe('pending')
  })

  it('typing a Stock to leave is one card edit; the arrow stays on the wall after the toolpath clears', () => {
    const id = stored('contour_2d', 'flat', ['sq'], ROUGH)
    show(id, RING)
    render(<ToolpathDepthArrow />)
    const history = useCamStore.getState().projectHistory.length
    typeInto('stock', '0.3')
    expect(value(ops()[0], 'passes.stockToLeave')).toBe(0.3)
    expect(useCamStore.getState().projectHistory.length).toBe(history + 1)
    expect(ops()[0].toolpathMoves).toBeUndefined()
    expect(screen.getByTestId('inview-box-stock').querySelector('input')!.value).toMatch(/^0\.3/)
  })

  it('a Drill shows Target end and Material start; typing a start is one edit', () => {
    const id = stored('drill', 'drill', ['hole'])
    show(id, [{ type: 'rapid', x: 60, y: 40, z: 5 }, { type: 'feed', x: 60, y: 40, z: -6 }] as ToolpathMove[])
    render(<ToolpathDepthArrow />)
    expect(screen.getByTestId('inview-box-start')).toBeTruthy()
    expect(screen.queryByTestId('inview-box-stock')).toBeNull()
    const history = useCamStore.getState().projectHistory.length
    typeInto('start', '1')
    expect(value(ops()[0], 'heightPlan.explicitStartWcsMm')).toBe(1)
    expect(useCamStore.getState().projectHistory.length).toBe(history + 1)
  })

  it('a refused edit leaves the operation as it was and tells the console why', () => {
    const id = stored('drill', 'drill', ['hole'])
    show(id, [{ type: 'rapid', x: 60, y: 40, z: 5 }, { type: 'feed', x: 60, y: 40, z: -6 }] as ToolpathMove[])
    render(<ToolpathDepthArrow />)
    const before = JSON.stringify(ops()[0].smartHeight)
    const events = () => useCamStore.getState().consoleEvents.length
    const n = events()
    // a start below the end: the card refuses it
    typeInto('start', '-50')
    expect(JSON.stringify(ops()[0].smartHeight), 'unchanged').toBe(before)
    expect(events()).toBe(n + 1)
    // rule 11: the card's own reason, on the operation
    expect(useCamStore.getState().consoleEvents.at(-1)).toMatchObject({ severity: 'warning', source: 'toolpath', message: 'Explicit Drill/Bore Material Start must be above Target End.', entityRef: { kind: 'op', id } })
  })
})
