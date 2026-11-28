// @vitest-environment jsdom
// WO-3388 slice 5, Architect condition 3: a stored Chamfer, Engrave or V-carve re-authored on the
// card (its loops picked again) keeps the height choices its stored formula carries, as the window's
// edit reads them back:
// - Chamfer: a datum the person chose stays 'user'; a datum nobody chose stays the policy's.
// - Engrave: an explicit depth stays explicit (the same depth), a depth from the line width stays
//   so, and Follow the surface stays on.
// - V-carve: an explicit flat depth stays explicit (the same depth), the bit's own limit stays so.
// Each case picks fewer loops, so the re-author is seen in the stored selection as well.
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, PhysicalStock, Setup, Tool } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { buildOperationFromDraft, editDraftValue, editStoredLoops, newOperationDraft } = await import('../../store/slices/toolpaths')
const { HEIGHT_PLAN } = await import('../../lib/opschema/schemas/2d/heightPlan')

const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
  position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const shank = { fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2,
  feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, spindleSpeed: 12000 } } }
const tools = [
  { ...shank, id: 'vbit', name: 'V-bit 60', type: 'v_bit', diameter: 6, angleFromAxisDeg: 30, tipDiameter: 0 },
  { ...shank, id: 'chamfer', name: 'Chamfer 90', type: 'chamfer_mill', diameter: 6, angleFromAxisDeg: 45, tipDiameter: 0 },
] as unknown as Tool[]
const square = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
const part = { id: 'part-1', name: 'Part.svg', filename: 'Part.svg', loaded: true, type: 'curves_2d', format: 'svg', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  loops: [
    { id: 'a', layerId: 'outline', closed: true, type: 'contour', area: 400, points: square(10, 10, 20) },
    { id: 'b', layerId: 'outline', closed: true, type: 'contour', area: 400, points: square(50, 30, 20) },
  ],
  layers2d: [{ id: 'outline', name: 'Outline', visible: true }] } as unknown as ImportedGeometry

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: tools, computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })
})

type Draft = Record<string, unknown>
/** A stored operation of `type` on both loops, built from the card draft with `edits` and `plan`. */
function stored(type: string, toolId: string, edits: Record<string, unknown>, plan?: Record<string, unknown>): Operation {
  let draft = newOperationDraft('setup-1', type) as Draft
  for (const [key, value] of Object.entries({ toolId, 'params.geometryId': part.id, ...edits })) draft = editDraftValue(draft as never, key, value as never) as Draft
  if (plan) draft = { ...draft, [HEIGHT_PLAN]: { ...(draft[HEIGHT_PLAN] as object ?? {}), ...plan } }
  const op = buildOperationFromDraft('setup-1', draft as never, `${type}-1`).op
  useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: [op] })) } }))
  return op
}
/** The stored operation after the card picks only loop `a` again. */
function reauthored(op: Operation): Operation {
  expect(editStoredLoops('setup-1', op.id, ['a']), 'the card re-authors it').toBeUndefined()
  const after = useCamStore.getState().project.setups[0].operations[0]
  expect(after.geometrySelections, 'the picked loop is stored').toEqual(['a'])
  return after
}
const formula = (op: Operation) => {
  const end = (op.smartHeight as { intent: { machining: { end: { value: { kind: string; formula: Record<string, unknown> } } } } }).intent.machining.end.value
  return end.formula
}
const variant = (op: Operation) => (op.smartHeight as { intent: { policy: { variant: string } } }).intent.policy.variant

describe('WO-3388 slice 5: a card re-author keeps the stored height choices', () => {
  it('Chamfer: a chosen datum stays the person\'s, an unchosen one stays the policy\'s', () => {
    const chosen = stored('chamfer', 'chamfer', { 'params.planeOffset': -1.5 })
    expect((formula(chosen).datumPlane as { owner: { kind: string } }).owner.kind, 'set on the card: the person\'s').toBe('user_override')
    const after = reauthored(chosen)
    expect(formula(after).datumPlane, 'still the person\'s datum, at the same offset').toEqual(formula(chosen).datumPlane)

    const unchosen = stored('chamfer', 'chamfer', {})
    expect((formula(unchosen).datumPlane as { owner: { kind: string } }).owner.kind, 'nobody chose it').toBe('operation_policy')
    expect(formula(reauthored(unchosen)).datumPlane, 'still the policy\'s').toEqual(formula(unchosen).datumPlane)
  })

  it('Engrave: an explicit depth, a depth from the line width and Follow the surface each stay', () => {
    const explicit = stored('engrave', 'vbit', { 'draft.engraveDepth': 2.5 })
    expect(formula(explicit).depth).toEqual({ kind: 'explicit', depthMm: 2.5 })
    expect(formula(reauthored(explicit)).depth, 'the same explicit depth').toEqual({ kind: 'explicit', depthMm: 2.5 })

    const width = stored('engrave', 'vbit', { 'params.mode': 'engrave', 'params.useWidthForDepth': true, 'params.targetLineWidth': 1.2 })
    expect((formula(width).depth as { kind: string }).kind).toBe('line_width')
    expect(formula(reauthored(width)).depth, 'still from the line width').toEqual(formula(width).depth)

    const follow = stored('engrave', 'vbit', { 'draft.engraveDepth': 0.8 }, { followSurface: true })
    expect(variant(follow)).toBe('surface_following')
    const after = reauthored(follow)
    expect(variant(after), 'still follows the surface').toBe('surface_following')
    expect(formula(after).depth).toEqual({ kind: 'explicit', depthMm: 0.8 })
  })

  it('V-carve: an explicit flat depth and the bit\'s own limit each stay', () => {
    const flat = stored('vcarve', 'vbit', { 'params.flatDepthMm': 1.5 })
    expect(variant(flat)).toBe('flat_depth')
    const after = reauthored(flat)
    expect(variant(after)).toBe('flat_depth')
    expect(formula(after).flatDepth, 'the same flat depth').toEqual(formula(flat).flatDepth)

    const limit = stored('vcarve', 'vbit', {})
    expect(variant(limit)).toBe('tool_limit')
    expect(variant(reauthored(limit)), 'still the bit\'s own limit').toBe('tool_limit')
  })
})
