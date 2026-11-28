// WO-3388 quick fix: a stored Engrave's card read its Depth as empty (the depth lived only in a new
// operation's draft). It now reads the stored formula's explicit depth back, as the window's edit
// does; a depth from the line width stays empty, and a new draft still starts empty.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, Setup, Tool } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { buildOperationFromDraft, editDraftValue, editStoredOperation, newOperationDraft } = await import('../../store/slices/toolpaths')
const { ENGRAVE_DEPTH_KEY, ENGRAVE_SCHEMA } = await import('../../lib/opschema/schemas/2d/engrave')
const { readValues } = await import('../../lib/opschema')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const tools = [{ id: 'vbit', name: 'V-bit 60', type: 'v_bit', diameter: 6, angleFromAxisDeg: 30, tipDiameter: 0,
  fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2 }] as unknown as Tool[]
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const part = { id: 'part-1', name: 'Part.svg', filename: 'Part.svg', loaded: true, type: 'curves_2d', format: 'svg', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [{ id: 'a', layerId: 'outline', closed: true, type: 'contour', area: 400, points: square(10, 10, 20) }],
  layers2d: [{ id: 'outline', name: 'Outline', visible: true }] } as unknown as ImportedGeometry

beforeEach(() => {
  useCamStore.getState().newProject()
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: tools, computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })
})

function stored(edits: Record<string, unknown>): Operation {
  let draft = newOperationDraft('setup-1', 'engrave') as Record<string, unknown>
  for (const [k, v] of Object.entries({ toolId: 'vbit', 'params.geometryId': part.id, ...edits })) draft = editDraftValue(draft as never, k, v as never) as Record<string, unknown>
  const op = buildOperationFromDraft('setup-1', draft as never, 'engrave-1').op
  useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: [op] })) } }))
  return op
}
const depthOf = (op: unknown) => readValues(ENGRAVE_SCHEMA, op as never)[ENGRAVE_DEPTH_KEY]
const now = () => useCamStore.getState().project.setups[0].operations[0]

describe('WO-3388 quick fix: a stored Engrave shows its depth', () => {
  it('reads the stored explicit depth, and a card edit of it re-authors and reads back', () => {
    const op = stored({ [ENGRAVE_DEPTH_KEY]: 2.5 })
    expect(op).not.toHaveProperty('draft')
    expect(depthOf(op), 'the stored depth').toBe(2.5)
    expect(editStoredOperation('setup-1', op.id, ENGRAVE_DEPTH_KEY, 1.2)).toBeUndefined()
    expect(depthOf(now()), 'the edited depth').toBe(1.2)
  })

  it('a depth from the line width reads empty, and a new draft starts empty', () => {
    expect(depthOf(stored({ 'params.mode': 'engrave', 'params.useWidthForDepth': true, 'params.targetLineWidth': 1.2 }))).toBeNull()
    expect(depthOf(newOperationDraft('setup-1', 'engrave'))).toBeNull()
  })
})
