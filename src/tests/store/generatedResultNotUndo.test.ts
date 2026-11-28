// Simulate: redo was lost after an undo. Undo brings operations back without their toolpaths, the
// view regenerates them, and every generated result was published as an undo step, which emptied
// the redo stack (the app bar's Redo and Ctrl+Y both had nothing left). A generated toolpath is
// derived from the operation, so publishing it is never an undo step. The one shared rule is the
// kernel's isAuthoredOperationUpdate (src/kernel/camCommands.ts): a patch of only result fields is
// not authored. The ready publication of every family carries the reach trim's reachShortfall,
// which was missing from that list, so each ready result counted as an edit (WO-3169 had worked
// around it for Bore alone).
// An operator edit is still exactly one undo step.
//
// The store runs as in generateStale.m3b7.test.ts: the REAL toolpathWorker.ts runs each 2D
// operation in-process (node has no Worker thread).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { useCamStore } from '../../store'
import { Cam3dClient } from '../../cam3d/worker/client'
import type { PartMesh } from '../../cam3d/kernel/types'
import { smartHeightAuthorityFixture } from '../helpers/smartHeightAuthorityFixture'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type {
  BoundingBox, HeightParams, ImportedGeometry, LinkingParams, Operation, PassParams, PhysicalStock,
  Project, SceneStock, Setup, Tool, ToolpathMove, Vec3, WCS,
} from '../../types'

const engine = vi.hoisted(() => ({
  acquirePartMesh: vi.fn(),
  computeParallel3dMoves: vi.fn(),
  loadCachedSTL: vi.fn(),
}))

vi.mock('../../cam3d/integration/parallel3dOperation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/integration/parallel3dOperation')>()
  return typedMock<typeof import('../../cam3d/integration/parallel3dOperation')>({
    ...actual,
    acquirePartMesh: engine.acquirePartMesh,
    computeParallel3dMoves: engine.computeParallel3dMoves,
  })
})

vi.mock('../../lib/stlCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/stlCache')>()
  return typedMock<typeof import('../../lib/stlCache')>({ ...actual, loadCachedSTL: engine.loadCachedSTL })
})

vi.mock('../../cam3d/integration/appClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/integration/appClient')>()
  return typedMock<typeof import('../../cam3d/integration/appClient')>({
    ...actual,
    getCam3dClient: () => new Cam3dClient({
      postMessage: () => {}, terminate: () => {}, onmessage: null, onerror: null,
    }),
    disposeCam3dClient: vi.fn(),
  })
})

const SETUP_ID = 'setup-1'
const STOCK_ID = 'stock-1'
const PLATE_TOP = 20

function bbox(min: Vec3, max: Vec3): BoundingBox {
  return {
    min: { ...min }, max: { ...max },
    size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
    center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
  }
}

function rect(x0: number, y0: number, x1: number, y1: number) {
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
}

function circle(cx: number, cy: number, r: number) {
  return Array.from({ length: 32 }, (_, i) => {
    const t = (2 * Math.PI * i) / 32
    return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }
  })
}

/** The part outline, a pocket and a hole, drawn on the plate top. */
function sketch(): ImportedGeometry {
  return {
    id: 'sketch', name: 'Journey sketch', filename: 'journey.dxf', type: 'curves_2d', format: 'dxf',
    boundingBox: bbox({ x: 10, y: 10, z: PLATE_TOP }, { x: 70, y: 50, z: PLATE_TOP }),
    position: { x: 0, y: 0, z: PLATE_TOP }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    stockId: STOCK_ID, stockIdLocked: true,
    loops: [
      { id: 'outline', closed: true, type: 'contour', layerId: 'L1', area: 2400, points: rect(10, 10, 70, 50) },
      { id: 'pocket', closed: true, type: 'contour', layerId: 'L1', area: 200, points: rect(20, 20, 40, 30) },
      { id: 'hole', closed: true, type: 'hole', layerId: 'L1', area: Math.PI * 9, points: circle(55, 30, 3) },
    ],
    layers2d: [{ id: 'L1', name: 'Layer', color: '#00e5ff', visible: true }],
  } as unknown as ImportedGeometry
}

/** The model the 3D Finish runs over. */
function model(): ImportedGeometry {
  return {
    id: 'model', name: 'Journey model', filename: 'model.stl', type: 'mesh', format: 'stl',
    boundingBox: bbox({ x: 0, y: 0, z: 0 }, { x: 60, y: 40, z: 15 }),
    position: { x: 10, y: 10, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    stockId: STOCK_ID,
  } as unknown as ImportedGeometry
}

const mesh: PartMesh = {
  positions: new Float32Array([0, 0, 0, 60, 0, 0, 0, 40, 15]),
  indices: new Uint32Array([0, 1, 2]),
  bounds: { min: [0, 0, 0], max: [60, 40, 15] },
  source: 'stl',
}

function tool(overrides: Partial<Tool>): Tool {
  return {
    id: 'tool', name: 'tool', type: 'flat_end_mill',
    diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 70,
    numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: { default: { rpm: 10000, feedRate: 1000, plungeRate: 300, depthOfCut: 2, stepover: 1.5 } },
    ...overrides,
  } as unknown as Tool
}

const END_MILL = tool({ id: 'end-mill', name: 'Journey 6mm end mill' })
const DRILL = tool({ id: 'drill', name: 'Journey 5mm drill', type: 'drill', diameter: 5 })
const BALL = tool({ id: 'ball', name: 'Journey 6mm ball', type: 'ball_end_mill' })

const LINKING: LinkingParams = {
  entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0,

}

const HEIGHTS: HeightParams = {
  clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 10, feedHeight: 5,
  topHeight: 0, topHeightMode: 'absolute', bottomHeight: -3, bottomHeightMode: 'absolute',
}

const PASSES: PassParams = { stepdown: 2, stepover: 3, stockToLeave: 0, finishPasses: 0, springPasses: 0 }

function op(
  id: string, name: string, type: Operation['type'], toolId: string, params: Record<string, unknown>,
  depthMm = 3,
): Operation {
  const geometryIds = [type === 'parallel_3d' ? 'model' : 'sketch']
  return {
    id, name, type, enabled: true, status: 'pending', toolId,
    geometrySelections: type === 'parallel_3d' ? ['model'] : [],
    heights: HEIGHTS, passes: PASSES, linking: LINKING, params,
    smartHeight: smartHeightAuthorityFixture(type, {
      setupId: SETUP_ID, heights: HEIGHTS, params, geometryIds, stockId: STOCK_ID, explicitDepthMm: depthMm,
    }),
  } as unknown as Operation
}

/** The journey's six operations, in its order. */
function journeyOperations(): Operation[] {
  return [
    op('face', 'Journey Face', 'face', END_MILL.id, { boundarySource: 'stock', stepover: 4, direction: 'climb' }, 1),
    op('adaptive', 'Journey Adaptive', 'adaptive_clearing_2d', END_MILL.id, {
      geometryId: 'sketch', loopIds: ['pocket'], optimalLoad: 1, direction: 'climb',
    }),
    { ...op('contour', 'Journey Contour', 'contour_2d', END_MILL.id, {
      geometryId: 'sketch', loopIds: ['outline'], side: 'outer', direction: 'climb', tabs: false,
    }), passes: { ...PASSES, finishPasses: 1 } },
    op('drill', 'Journey Drill', 'drill', DRILL.id, {
      geometryId: 'sketch', loopIds: ['hole'], cycleType: 'simple', peckDepth: 2, chipBreakRetract: 1,
      dwell: 0, retractMode: 'retract', sortStrategy: 'none', perHoleDepth: false,
    }),
    op('pocket', 'Journey Pocket', 'pocket_2d', END_MILL.id, {
      geometryId: 'sketch', loopIds: ['pocket'], stepover: 3, direction: 'climb',
    }),
  ]
}

/** An empty setup on an explicit 80 x 60 x 20 plate (world Z 0..20, G54 on its top). */
function installEmptySetup(): void {
  const stock = {
    id: STOCK_ID, name: 'Stock', mode: 'explicit',
    bounds: bbox({ x: 0, y: 0, z: 0 }, { x: 80, y: 60, z: PLATE_TOP }),
    position: { x: 0, y: 0, z: 0 },
  } as unknown as PhysicalStock
  const setup = {
    id: SETUP_ID, name: 'Setup 1',
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: PLATE_TOP },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      stockId: STOCK_ID,
    } as WCS,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
    operations: [], notes: '',
  } as unknown as Setup
  const sceneStock = {
    mode: 'fixed', autoOffsetXY: 0, autoOffsetZTop: 0, fixedWidth: 80, fixedHeight: 60, fixedDepth: PLATE_TOP,
    fixedStocks: [],
  } as unknown as SceneStock
  useCamStore.setState((s) => ({
    toolLibrary: [END_MILL, DRILL, BALL],
    toolpathBatch: null,
    consoleEvents: [],
    project: {
      ...s.project, id: 'project-m3b7-p5', geometry: [sketch(), model()], stocks: [stock], setups: [setup],
      sceneStock, activeSetupId: SETUP_ID, activeOperationId: null, nests: [], modelItemPlacements: [],
    } as Project,
  }))
}

// ── The worker wire: real toolpathWorker.ts, in-process, one request at a time ──

let workerSelf: { onmessage: ((e: { data: WorkerRequestMsg }) => Promise<void>) | null }
let activeShim: { onmessage: ((e: { data: WorkerResponseMsg }) => void) | null } | null = null
let workerQueue: Promise<void> = Promise.resolve()
/** While set, the worker holds every request: the operation stays computing with a live worker. */
let workerGate: Promise<void> | null = null

beforeAll(async () => {
  const g = globalThis as unknown as { window?: Record<string, unknown> }
  if (g.window === undefined) g.window = {}
  ;(globalThis as { self?: unknown }).self = {
    postMessage: (m: WorkerResponseMsg) => { activeShim?.onmessage?.({ data: m }) },
    onmessage: null,
  }
  await import('../../lib/cam/toolpathWorker')
  workerSelf = (globalThis as unknown as { self: typeof workerSelf }).self
})

afterAll(() => {
  delete (globalThis as { self?: unknown }).self
})

/** A 3D result over the model top that starts and ends at Clearance, as the
 *  real strategies do (CAM-17: Post checks that anchor). */
function finishMoves(input: { resolvedHeights: { clearanceZ: number } }): ToolpathMove[] {
  const clearance = input.resolvedHeights.clearanceZ
  return [
    { type: 'rapid', x: 0, y: 0, z: clearance, role: 'rapid' },
    { type: 'feed', x: 0, y: 0, z: 15, feed: 500, role: 'cut' },
    { type: 'feed', x: 60, y: 0, z: 15, feed: 500, role: 'cut' },
    { type: 'feed', x: 60, y: 40, z: 15, feed: 500, role: 'cut' },
    { type: 'rapid', x: 60, y: 40, z: clearance, role: 'rapid' },
  ] as ToolpathMove[]
}

beforeEach(() => {
  workerQueue = Promise.resolve()
  workerGate = null
  activeShim = null
  vi.stubGlobal('Worker', class {
    onmessage: ((e: { data: WorkerResponseMsg }) => void) | null = null
    onerror: ((e: unknown) => void) | null = null
    postMessage(data: WorkerRequestMsg): void {
      const gate = workerGate
      workerQueue = workerQueue.then(async () => {
        if (gate) await gate
        activeShim = this
        await workerSelf.onmessage!({ data })
      })
    }
    terminate(): void { /* no thread */ }
  })
  engine.loadCachedSTL.mockResolvedValue(new ArrayBuffer(8))
  engine.acquirePartMesh.mockResolvedValue(mesh)
  engine.computeParallel3dMoves.mockImplementation(async (input) => ({ moves: finishMoves(input), computeTimeMs: 1 }))
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  installEmptySetup()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useCamStore.setState({ toolpathBatch: null })
})

const { stepActiveHistory } = await import('../../ui2/home/commands')
const { isAuthoredOperationUpdate } = await import('../../kernel/camCommands')

const operations = () => useCamStore.getState().project.setups[0].operations
const pocket = () => operations().find((o) => o.id === 'pocket')!
const undoCount = () => useCamStore.getState().projectHistory.length
const redoCount = () => useCamStore.getState().projectFuture.length
/** The next JS turn: the legacy updateOperation wrapper joins writes made in one turn into one step. */
const nextTurn = () => new Promise<void>((resolve) => { setTimeout(resolve, 0) })
const generate = (id = 'pocket') => useCamStore.getState().computeOperationToolpath(SETUP_ID, id)

/** A pocket, made and generated. */
async function readyPocket(): Promise<void> {
  const made = journeyOperations().find((o) => o.id === 'pocket')!
  useCamStore.getState().addOperation(SETUP_ID, made)
  await generate()
  expect(pocket().status).toBe('ready')
}

describe('a generated toolpath is never an undo step', () => {
  it('Generate alone adds no undo step and leaves Redo alone', async () => {
    const made = journeyOperations().find((o) => o.id === 'pocket')!
    useCamStore.getState().addOperation(SETUP_ID, made)
    const afterAdd = undoCount()
    await generate()
    expect(pocket().status).toBe('ready')
    expect(undoCount(), 'Generate is not an undo step').toBe(afterAdd)
    // regenerate a second time (an outdated result): still nothing
    useCamStore.getState().updateOperation(SETUP_ID, 'pocket', { status: 'outdated', toolpathMoves: undefined })
    await generate()
    expect(undoCount()).toBe(afterAdd)
  })

  it('edit, generate, Undo (the view regenerates), Redo: the edit comes back and its moves match', async () => {
    await readyPocket()
    const base = { stepover: pocket().passes.stepover, fingerprint: pocket().generationFingerprint }
    useCamStore.getState().updateOperation(SETUP_ID, 'pocket', { passes: { ...pocket().passes, stepover: 2 } })
    await generate()
    const edited = { fingerprint: pocket().generationFingerprint, moves: JSON.stringify(pocket().toolpathMoves) }
    expect(edited.fingerprint).not.toBe(base.fingerprint)

    stepActiveHistory('undo')
    expect(pocket().passes.stepover).toBe(base.stepover)
    expect(redoCount(), 'the undone edit waits to be redone').toBe(1)
    // Simulate regenerates what the undo brought back without its toolpath
    await generate()
    expect(pocket().status).toBe('ready')
    expect(pocket().generationFingerprint).toBe(base.fingerprint)
    expect(redoCount(), 'regenerating keeps the redo').toBe(1)
    expect(useCamStore.getState().canRedo).toBe(true)

    stepActiveHistory('redo')
    expect(pocket().passes.stepover).toBe(2)
    await generate()
    expect(pocket().status).toBe('ready')
    expect(pocket().generationFingerprint, 'the same generation as before the undo').toBe(edited.fingerprint)
    expect(JSON.stringify(pocket().toolpathMoves)).toBe(edited.moves)
  })

  it('an operator edit is still exactly one undo step, and Undo takes it back', async () => {
    await readyPocket()
    const before = undoCount()
    useCamStore.getState().updateOperation(SETUP_ID, 'pocket', { passes: { ...pocket().passes, stepover: 2 } })
    expect(undoCount()).toBe(before + 1)
    await nextTurn()
    // an edit that mixes an input with a result field is an edit
    useCamStore.getState().updateOperation(SETUP_ID, 'pocket', { name: 'Renamed', status: 'outdated' })
    expect(undoCount()).toBe(before + 2)
    stepActiveHistory('undo')
    expect(pocket().name).toBe('Journey Pocket')
  })

  it('a computing, error or progress publication is not an undo step either (each in its own turn, as a worker sends them)', async () => {
    const made = journeyOperations().find((o) => o.id === 'pocket')!
    useCamStore.getState().addOperation(SETUP_ID, made)
    await nextTurn()
    const before = undoCount()
    useCamStore.getState().updateOperation(SETUP_ID, 'pocket', { status: 'computing', errorMessage: undefined, progress: 0, progressPhase: undefined, estimatedCutTimeMs: undefined })
    await nextTurn()
    useCamStore.getState().updateOperation(SETUP_ID, 'pocket', { progress: 50 })
    await nextTurn()
    useCamStore.getState().updateOperation(SETUP_ID, 'pocket', { status: 'error', errorMessage: 'x', progress: undefined, progressPhase: undefined, estimatedCutTimeMs: undefined })
    expect(undoCount()).toBe(before)
  })

  it('the shared rule: a ready publication (with its reach shortfall) is a result; any input is an edit', () => {
    const ready = { status: 'ready', toolpathMoves: [], computeTimeMs: 1, estimatedCutTimeMs: 1, estimatedCutTimeMsError: undefined,
      resolvedHeights: undefined, resolvedHeightPlan: undefined, generationFingerprint: 'f', dependsOnPredecessors: undefined,
      reachShortfall: undefined, progress: undefined, progressPhase: undefined } as unknown as Partial<Operation>
    expect(isAuthoredOperationUpdate(ready)).toBe(false)
    for (const input of ['name', 'enabled', 'toolId', 'params', 'heights', 'passes', 'linking', 'geometrySelections', 'smartHeight', 'feedrateOverride', 'folderId']) {
      expect(isAuthoredOperationUpdate({ ...ready, [input]: 1 } as Partial<Operation>), input).toBe(true)
    }
  })
})

// Undo after a capture mid-compute. An unrelated edit made while an operation computes snapshots
// that operation as "computing", and Undo brought it back that way with no worker left to finish it
// (it never settled, and the Simulate view waited on it forever). WO-3169 healed this for Bore alone.
// The history restore now heals every family with one rule: an operation restored as computing
// with no compute of it running is stale (outdated, no moves, no fingerprint), so the normal
// regenerate picks it up. A real compute with a live worker is left to finish.

const THREAD_MILL = tool({
  id: 'thread-mill', name: 'Journey 3mm thread mill', type: 'thread_mill', diameter: 3, threadPitch: 1,
} as Partial<Tool>)

function threadMill(): Operation {
  return op('thread', 'Journey Thread Mill', 'thread_mill', THREAD_MILL.id, {
    geometryId: 'sketch', loopIds: ['hole'], threadKind: 'internal', externalReference: 'top',
    majorDiameter: 8, pitch: 1, handedness: 'right', cutDirection: 'climb', roughingPasses: 1,
    radialStepover: 1, springPasses: 0, leadInOut: 'arc', compensation: 'computer',
    heightReference: 'geometry_face', planeOffset: 0, threadDepth: 3, geometrySource: 'loop',
  })
}

const byId = (id: string) => operations().find((o) => o.id === id)!
const MID = ['thread', 'contour'] as const

/** Thread Mill and Contour, each generated once (their ready fingerprints), plus a pocket to edit. */
async function threeOperations(): Promise<Record<string, string>> {
  useCamStore.setState((s) => ({ toolLibrary: [...s.toolLibrary, THREAD_MILL] }))
  const contour = journeyOperations().find((o) => o.id === 'contour')!
  const pocketOp = journeyOperations().find((o) => o.id === 'pocket')!
  for (const made of [threadMill(), contour, pocketOp]) useCamStore.getState().addOperation(SETUP_ID, made)
  const ready: Record<string, string> = {}
  for (const id of MID) {
    await generate(id)
    expect(byId(id).status, `${id} ${byId(id).errorMessage ?? ''}`).toBe('ready')
    ready[id] = byId(id).generationFingerprint!
  }
  await nextTurn()
  return ready
}

async function until(test: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !test(); i++) await nextTurn()
  expect(test()).toBe(true)
}

/** Regenerate both (out of date after the restore, as Simulate does) and wait for each. */
async function regenerateBoth(): Promise<void> {
  for (const id of MID) {
    expect(byId(id).status, `${id} is waiting for a regenerate`).toBe('outdated')
    await generate(id)
  }
}

describe('Undo after an edit made while operations computed', () => {
  it('Thread Mill and Contour captured mid-compute come back stale, not computing; they regenerate, and Redo still works', async () => {
    const ready = await threeOperations()
    // both start computing again, held in the worker
    for (const id of MID) useCamStore.getState().updateOperation(SETUP_ID, id, { status: 'outdated', toolpathMoves: undefined })
    let release!: () => void
    workerGate = new Promise<void>((resolve) => { release = resolve })
    const computes = MID.map((id) => generate(id))
    await until(() => MID.every((id) => byId(id).status === 'computing'))
    workerGate = null
    // an unrelated edit while they compute: its undo step snapshots both as computing
    await nextTurn()
    const before = undoCount()
    useCamStore.getState().updateOperation(SETUP_ID, 'pocket', { name: 'Renamed pocket' })
    expect(undoCount()).toBe(before + 1)
    release()
    await Promise.all(computes)
    expect(byId('thread').status).toBe('ready')
    // Spec H1/S1, #873: a follower computed while its predecessor was still
    // computing must regenerate against the published stock, not stay current.
    expect(byId('contour').status).toBe('outdated')

    stepActiveHistory('undo')
    expect(pocket().name).toBe('Journey Pocket')
    for (const id of MID) {
      const o = byId(id)
      expect(o.status, `${id} is not computing with no worker`).toBe('outdated')
      expect(o.toolpathMoves, id).toBeUndefined()
      expect(o.generationFingerprint, id).toBeUndefined()
    }
    expect(undoCount(), 'the heal is not an undo step').toBe(before)
    expect(redoCount(), 'the rename waits to be redone').toBe(1)

    await regenerateBoth()
    for (const id of MID) {
      expect(byId(id).status, id).toBe('ready')
      expect(byId(id).generationFingerprint, `${id} regenerates for the restored inputs`).toBe(ready[id])
    }
    expect(redoCount(), 'regenerating keeps the redo').toBe(1)

    stepActiveHistory('redo')
    expect(pocket().name).toBe('Renamed pocket')
    for (const id of MID) expect(byId(id).status, `${id} after Redo`).not.toBe('computing')
    for (const id of MID) if (byId(id).status !== 'ready') await generate(id)
    for (const id of MID) expect(byId(id).generationFingerprint, `${id} after Redo`).toBe(ready[id])
  })

  it('a compute still running at the Undo is left alone and finishes ready for the restored inputs', async () => {
    const ready = await threeOperations()
    useCamStore.getState().updateOperation(SETUP_ID, 'thread', { status: 'outdated', toolpathMoves: undefined })
    let release!: () => void
    workerGate = new Promise<void>((resolve) => { release = resolve })
    const compute = generate('thread')
    await until(() => byId('thread').status === 'computing')
    workerGate = null
    await nextTurn()
    useCamStore.getState().updateOperation(SETUP_ID, 'pocket', { name: 'Renamed pocket' })
    stepActiveHistory('undo')
    expect(byId('thread').status, 'its worker is live').toBe('computing')
    release()
    await compute
    expect(byId('thread').status).toBe('ready')
    expect(byId('thread').generationFingerprint).toBe(ready.thread)
    expect(redoCount()).toBe(1)
  })
})
