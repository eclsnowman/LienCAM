// P1 D10 (TOOLPATH-SPEC H3, audit #910): toolpath settings that refused or did nothing now do
// what their labels say. Each case failed before the fix.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Loop2D, Operation, PassParams, PhysicalStock, Setup, Tool, LinkingParams } from '../../types'
import type { PocketParams, PocketWorkerPayload } from '../../lib/cam/types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { buildOperationFromDraft, editDraftValue, editStoredOperation, newOperationDraft } = await import('../../store/slices/toolpaths')
const { applyEdit } = await import('../../lib/opschema')
const { PARALLEL_3D_SCHEMA } = await import('../../lib/opschema/schemas/3d/parallel')
const { SCALLOP_3D_SCHEMA } = await import('../../lib/opschema/schemas/3d/scallop')
const { PENCIL_3D_SCHEMA } = await import('../../lib/opschema/schemas/3d/pencil')
const { WATERLINE_3D_SCHEMA } = await import('../../lib/opschema/schemas/3d/waterline')
const { STEEP_SHALLOW_3D_SCHEMA } = await import('../../lib/opschema/schemas/3d/steepShallow')
const smart = await import('../../lib/cam/smartHeights')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const { buildPocketToolpath } = await import('../../lib/cam/pocket2d')
const { buildFaceToolpath } = await import('../../lib/cam/face2d')
const { ensureClipperReady } = await import('../../lib/cam/face2d/clipperOffset')

const scopeOf = (op: unknown): Record<string, unknown> =>
  ((op as { smartHeight: { intent: { machining: { scope: { value: Record<string, unknown> } } } } }).smartHeight.intent.machining.scope.value)

describe('Engrave Open paths / Closed paths filter the picked paths', () => {
  const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit',
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } },
    position: { x: 0, y: 0, z: 0 } } as PhysicalStock
  const tools = [{ id: 'vbit', name: 'V-bit 60', type: 'v_bit', diameter: 6, angleFromAxisDeg: 30, tipDiameter: 0,
    fluteLength: 25, shankDiameter: 6, overallLength: 60, numberOfFlutes: 2 }] as unknown as Tool[]
  const part = { id: 'part-1', name: 'Part.svg', filename: 'Part.svg', loaded: true, type: 'curves_2d', format: 'svg', stockId: stock.id,
    boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    loops: [
      { id: 'closed', layerId: 'outline', closed: true, type: 'contour', area: 400, points: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }] },
      { id: 'open', layerId: 'outline', closed: false, type: 'contour', area: 0, points: [{ x: 40, y: 10 }, { x: 50, y: 20 }, { x: 60, y: 10 }] },
    ],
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
  const now = () => useCamStore.getState().project.setups[0].operations[0]

  it('turning a filter off keeps the picks but scopes the cut to the paths it leaves', () => {
    let draft = newOperationDraft('setup-1', 'engrave') as Record<string, unknown>
    for (const [k, v] of Object.entries({ toolId: 'vbit', 'params.geometryId': part.id })) draft = editDraftValue(draft as never, k, v as never) as Record<string, unknown>
    const op = buildOperationFromDraft('setup-1', { ...draft, params: { ...(draft.params as object), loopIds: ['closed', 'open'] } } as never, 'engrave-1').op
    useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(x => ({ ...x, operations: [op] })) } }))
    expect(scopeOf(op).loopIds).toEqual(['closed', 'open'])

    expect(editStoredOperation('setup-1', op.id, 'params.includeOpen', false)).toBeUndefined()
    expect(scopeOf(now()).loopIds, 'Open paths off: only the closed path is cut').toEqual(['closed'])
    expect((now().params as { loopIds: string[] }).loopIds, 'the picks stay stored').toEqual(['closed', 'open'])

    expect(editStoredOperation('setup-1', op.id, 'params.includeOpen', true)).toBeUndefined()
    expect(editStoredOperation('setup-1', op.id, 'params.includeClosed', false)).toBeUndefined()
    expect(scopeOf(now()).loopIds, 'Closed paths off: only the open path is cut').toEqual(['open'])
  })
})

describe('3D finishing Source solid re-authors the height scope', () => {
  const cases = [
    [PARALLEL_3D_SCHEMA, smart.buildParallel3dSmartIntent],
    [SCALLOP_3D_SCHEMA, smart.buildScallop3dSmartIntent],
    [PENCIL_3D_SCHEMA, smart.buildPencil3dSmartIntent],
    [WATERLINE_3D_SCHEMA, smart.buildWaterline3dSmartIntent],
    [STEEP_SHALLOW_3D_SCHEMA, smart.buildSteepShallow3dSmartIntent],
  ] as const
  it.each(cases.map(([schema, build]) => [schema.opType, schema, build] as const))('%s', (_type, schema, build) => {
    const safetyIntent = defaultHeightIntent()
    const op = { id: 'op', type: schema.opType, params: { finishDepth: 0.5 }, geometrySelections: ['solid-a'],
      smartHeight: { kind: 'smart_v2', intent: build({ setupId: 'setup-1', geometryIds: ['solid-a'], safetyIntent, finishDepthMm: 0.5 }) } }
    const patch = applyEdit(schema, op as never, 'geometrySelections', 'solid-b' as never, { setupId: 'setup-1', setup: { id: 'setup-1' } } as never)
    expect(patch.geometrySelections).toEqual(['solid-b'])
    const next = { ...op, ...patch } as unknown as Operation
    expect(scopeOf(next).geometryIds, 'the height scope follows the picked solid').toEqual(['solid-b'])
  })
})

describe('Pocket order By depth cuts each level in every region first', () => {
  beforeAll(async () => { await ensureClipperReady() })
  const square = (id: string, x: number): Loop2D => ({ id, closed: true, type: 'contour', layerId: 'L', area: 400,
    points: [{ x, y: 0 }, { x: x + 20, y: 0 }, { x: x + 20, y: 20 }, { x, y: 20 }] })
  const tool = { id: 't', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 50,
    numberOfFlutes: 2, feedsAndSpeeds: { default: { rpm: 10000, feedRate: 800, plungeRate: 200, depthOfCut: 1, stepover: 2 } } } as unknown as Tool
  const passes: PassParams = { stepdown: 1, stepover: 2, stockToLeave: 0, finishPasses: 0, springPasses: 0 }
  const linking = { entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0 } as LinkingParams
  const levelsInOrder = (orderStrategy: PocketParams['orderStrategy']) => {
    const params = { geometryId: 'g', loopIds: [], direction: 'climb', orderStrategy, fillStrategy: 'outside_in', floorStockToLeave: 0,
      finishContour: false, helixDiameter: 90, overlapMm: 0, stepoverLeadIn: 'none', stayDown: false, stayDownLift: 1 } as PocketParams
    const payload = { opId: 'p', setupId: 's', params, passes, linking, tool, loops: [square('a', 0), square('b', 40)], wcsOrigin: { x: 0, y: 0, z: 0 },
      heights: { clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
        topHeight: 0, topHeightMode: 'absolute', bottomHeight: -3, bottomHeightMode: 'absolute' } } as unknown as PocketWorkerPayload
    const blocks: string[] = []
    for (const m of buildPocketToolpath(payload)) {
      if (m.type === 'rapid' || m.z >= 0) continue
      const block = `${m.x < 30 ? 'a' : 'b'}@${m.z.toFixed(0)}`
      if (blocks.at(-1) !== block) blocks.push(block)
    }
    return blocks
  }
  it('By depth: level 1 in both regions, then level 2, then level 3', () => {
    const blocks = levelsInOrder('by_depth')
    const depths = blocks.map(b => Number(b.split('@')[1]))
    expect(depths, blocks.join(' ')).toEqual([...depths].sort((x, y) => y - x))
    expect(new Set(blocks.slice(0, 2).map(b => b[0])), blocks.join(' ')).toEqual(new Set(['a', 'b']))
  })
  it('By region (default) still finishes a region before the next', () => {
    const blocks = levelsInOrder('by_region')
    expect(blocks.map(b => b[0]).join(''), blocks.join(' ')).toMatch(/^a+b+$/)
  })
})

describe('Face Pass angle 5° generates; level starts in material honour the Entry type', () => {
  beforeAll(async () => { await ensureClipperReady() })
  // The #910 audit case: a 3 mm cutter facing a 30 x 20 block 4 mm deep in two levels.
  // Its zigzag turns at the overrun end graze the standing corners the 5° rows leave.
  const tool = { id: 't', name: '3 mm flat', type: 'flat_end_mill', diameter: 3, fluteLength: 60, shankDiameter: 3, overallLength: 80, numberOfFlutes: 3,
    feedsAndSpeeds: { default: { rpm: 12000, feedRate: 1200, plungeRate: 420, depthOfCut: 3, stepover: 2.4 } } }
  const block = { x0: 0, y0: 0, x1: 30, y1: 20 }
  const face = (entryType: LinkingParams['entryType'], over: { containment?: string; loop?: [number, number, number, number]; angle?: number } = {}) => buildFaceToolpath({ opId: 'f', setupId: 's',
    params: { boundarySource: 'stock', geometryId: '__stock__', loopIds: [], stockOffset: 0, boundaryContainment: over.containment ?? 'outside', avoidanceLoopIds: [],
      pattern: 'zigzag', passAngle: over.angle ?? 5, direction: 'both_ways', fromOtherSide: false, passExtension: 0, chipThinning: false, bothSidesPerLevel: true,
      floorStockToLeave: 0, finishPass: false, entryType: 'plunge', leadInRadius: 0, leadOutRadius: 0, keepToolDown: true, maxStayDownDistance: 50,
      extendBeforeRetract: true, transition: 'straight', tolerance: 0.01 },
    heights: { clearanceHeight: 28.5, clearanceHeightMode: 'absolute', retractHeight: 18.5, feedHeight: 15,
      topHeight: 13.5, topHeightMode: 'absolute', bottomHeight: 9.5, bottomHeightMode: 'absolute' },
    passes: { stepdown: 2, stepover: 3, stockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: { entryType, rampAngle: 3, rampLength: 10, leadInRadius: 0, leadOutRadius: 0, floorHopMm: 0.3 }, tool,
    loops: [(([x0, y0, x1, y1]) => ({ id: 'r', closed: true, type: 'contour',
      points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] }))(over.loop ?? [0, 0, 30, 20])],
    wcsOrigin: { x: 0, y: 0, z: 0 }, stockBlock: { min: { x: 0, y: 0, z: 0 }, max: { x: 30, y: 20, z: 13.5 } }, machineRapidRate: 5000 } as never)
  // The cutter at a plunge stands over the block (material) rather than beside it.
  const plungesIntoBlock = (moves: ReturnType<typeof face>) => moves.filter(m => m.role === 'plunge' &&
    Math.hypot(Math.max(block.x0 - m.x, 0, m.x - block.x1), Math.max(block.y0 - m.y, 0, m.y - block.y1)) < 1.5 - 1e-6)
  it.each(['plunge', 'ramp_linear'] as const)('Entry type %s', entryType => {
    const moves = face(entryType)
    expect(moves.filter(m => m.role === 'cut').length).toBeGreaterThan(0)
    // A plunge is a plain descent only in the overrun: the cutter clear of the block.
    expect(plungesIntoBlock(moves)).toEqual([])
  })
  // E2: a level start in material enters from the side out of open air reached through
  // the faced region, otherwise by the chosen Entry type. Inside at the stock edge has
  // no such air (the centre never leaves the inset), so it ramps without overhanging.
  it('Inside at the stock edge ramps in without leaving its boundary', () => {
    const moves = face('ramp_linear', { containment: 'inside', angle: 0 })
    expect(plungesIntoBlock(moves)).toEqual([])
    expect(moves.filter(m => m.role === 'ramp').length).toBeGreaterThan(0)
    for (const m of moves) if (m.type !== 'rapid' && m.z < 13.5) {
      expect(m.x).toBeGreaterThanOrEqual(1.5 - 1e-6); expect(m.x).toBeLessThanOrEqual(28.5 + 1e-6)
      expect(m.y).toBeGreaterThanOrEqual(1.5 - 1e-6); expect(m.y).toBeLessThanOrEqual(18.5 + 1e-6)
    }
  })
  it('a boundary inside the stock ramps in at the Ramp angle', () => {
    const moves = face('ramp_linear', { loop: [5, 5, 25, 15], angle: 0 })
    expect(plungesIntoBlock(moves)).toEqual([])
    const ramp = moves.filter(m => m.role === 'ramp')
    expect(ramp.length).toBeGreaterThan(0)
    for (let i = 1; i < moves.length; i++) if (moves[i].role === 'ramp') {
      const a = moves[i - 1], b = moves[i], run = Math.hypot(b.x - a.x, b.y - a.y)
      expect(Math.atan2(Math.abs(b.z - a.z), run) * 180 / Math.PI).toBeLessThanOrEqual(3 + 1e-6)
    }
  })
})
