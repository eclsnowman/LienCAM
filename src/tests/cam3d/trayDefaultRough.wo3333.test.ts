// WO-3333 probe: the default Adaptive Rough (3D) on examples/12-tray/Tray.step.
// Production compute route (store computeOperationToolpath); only the browser
// transports are replaced (heightScenario.ts, "WO-1606").
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'

vi.mock('../../lib/stepCache', async (importOriginal) => typedMock<typeof import('../../lib/stepCache')>({
  ...(await importOriginal<typeof import('../../lib/stepCache')>()),
  loadCachedStep: async (geoId: string) => (await import('../helpers/heightScenario')).solidStepBytes(geoId),
}))
vi.mock('../../cam3d/integration/parallel3dOperation', async (importOriginal) =>
  typedMock<typeof import('../../cam3d/integration/parallel3dOperation')>({
    ...(await importOriginal<typeof import('../../cam3d/integration/parallel3dOperation')>()),
    acquirePartMesh: async (source, tolerance) =>
      (await import('../helpers/heightScenario')).tessellateSolid(source, tolerance),
  }))
vi.mock('../../cam3d/integration/appClient', async (importOriginal) =>
  typedMock<typeof import('../../cam3d/integration/appClient')>({
    ...(await importOriginal<typeof import('../../cam3d/integration/appClient')>()),
    getCam3dClient: () => scenarioModule.inProcessCam3dClient(),
    disposeCam3dClient: () => {},
  }))

// Optional observation of the real planner's undersized entries; no pass is changed.
vi.mock('../../cam3d/rough/engineEntry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/rough/engineEntry')>()
  const { writeFileSync } = await import('node:fs')
  return typedMock<typeof import('../../cam3d/rough/engineEntry')>({ ...actual, processFeature: (...args: Parameters<typeof actual.processFeature>) => {
    let result: ReturnType<typeof actual.processFeature>
    try { result = actual.processFeature(...args) } catch (error) {
      if (process.env.WO3333_DIAG) writeFileSync(process.env.WO3333_DIAG, JSON.stringify({
        feature:args[0],params:args[1],error:error instanceof Error?error.stack:String(error),
      }))
      throw error
    }
    if (process.env.WO3333_DIAG && result.entries.some(e => e.mode !== 'side' && e.radius < 0.2)) {
      writeFileSync(process.env.WO3333_DIAG, JSON.stringify({ feature: args[0], params: args[1], result }, null, 2))
    }
    return result
  } })
})

import * as scenarioModule from '../helpers/heightScenario'
import { installRealToolpathWorker, runSolidScenario } from '../helpers/heightScenario'

installRealToolpathWorker()

// Pack v4 evidence: TRAY_FEATURE_CAPTURE=<dir> saves every planner request (one per level and region) for offline profiling.
if (process.env.TRAY_FEATURE_CAPTURE) {
  const { setProcessFeatureRequestRecorder } = await import('../../lib/cam/adaptiveClearing2d/engine/processFeature')
  let count = 0
  setProcessFeatureRequestRecorder(request => {
    const points = request.feature.boundary.length + (request.feature.holes ?? []).reduce((n, h) => n + h.length, 0)
    writeFileSync(`${process.env.TRAY_FEATURE_CAPTURE}/request-${String(count++).padStart(3, '0')}-${points}pts.json`, JSON.stringify(request))
  })
}

// Pack v4 evidence: TRAY_FIT_CAPTURE=<dir> saves each dense block exactly as the line/arc fit receives it.
if (process.env.TRAY_FIT_CAPTURE) {
  let block = 0;
  (globalThis as { __adaptiveFitCapture?: (c: never) => void }).__adaptiveFitCapture = (c: { moves: unknown[]; tolerance: number; straightened: boolean; raw?: number }) => {
    if (c.moves.length < 20_000) return
    writeFileSync(`${process.env.TRAY_FIT_CAPTURE}/fit-input-${block++}.json`, JSON.stringify(c))
    console.log('[fit-capture] saved', c.moves.length, 'moves, raw', c.raw ?? c.moves.length)
  }
}
// Pack v4 evidence: TRAY_REPROOF_CAPTURE=<dir> saves the inputs of the published-path traverse re-proof.
if (process.env.TRAY_REPROOF_CAPTURE) {
  (globalThis as { __adaptiveReproofCapture?: (c: never) => void }).__adaptiveReproofCapture = (c: { moves: unknown[]; stock: { top: Float32Array; bottom: Float32Array; nx: number; ny: number; cell: number; originX: number; originY: number }; cutter: unknown; clearanceZ: number; materialTopZ: number; stockProven: unknown }) => {
    if (c.moves.length < 100_000) return
    const dir = process.env.TRAY_REPROOF_CAPTURE!
    writeFileSync(`${dir}/moves.json`, JSON.stringify(c.moves))
    writeFileSync(`${dir}/top.f32`, new Uint8Array(c.stock.top.buffer, c.stock.top.byteOffset, c.stock.top.byteLength))
    writeFileSync(`${dir}/bottom.f32`, new Uint8Array(c.stock.bottom.buffer, c.stock.bottom.byteOffset, c.stock.bottom.byteLength))
    writeFileSync(`${dir}/meta.json`, JSON.stringify({ nx: c.stock.nx, ny: c.stock.ny, cell: c.stock.cell, originX: c.stock.originX, originY: c.stock.originY,
      cutter: c.cutter, clearanceZ: c.clearanceZ, materialTopZ: c.materialTopZ, stockProven: c.stockProven, moves: c.moves.length }))
    console.log('[reproof-capture] saved', c.moves.length, 'moves')
  }
  (globalThis as { __adaptiveThirdProofCapture?: (c: never) => void }).__adaptiveThirdProofCapture = (c: { moves: unknown[]; cutter: unknown; clearanceZ: number; materialTopZ: number; stockProven: unknown; motion: unknown; stockBounds: unknown;
    stock: { top: Float32Array; bottom: Float32Array; nx: number; ny: number; cell: number; originX: number; originY: number };
    retainedPart: { top: Float32Array; bottom: Float32Array; nx: number; ny: number; cell: number; originX: number; originY: number };
    finishedPart?: { positions: Float32Array | Float64Array; indices: Uint32Array } }) => {
    if (c.moves.length < 100_000) return
    const dir = process.env.TRAY_REPROOF_CAPTURE!
    const bytes = (a: { buffer: ArrayBufferLike; byteOffset: number; byteLength: number }) => new Uint8Array(a.buffer as ArrayBuffer, a.byteOffset, a.byteLength)
    const frame = (g: { nx: number; ny: number; cell: number; originX: number; originY: number }) => ({ nx: g.nx, ny: g.ny, cell: g.cell, originX: g.originX, originY: g.originY })
    writeFileSync(`${dir}/third-moves.json`, JSON.stringify(c.moves))
    writeFileSync(`${dir}/third-retained-top.f32`, bytes(c.retainedPart.top))
    writeFileSync(`${dir}/third-retained-bottom.f32`, bytes(c.retainedPart.bottom))
    if (c.finishedPart) {
      writeFileSync(`${dir}/third-part-positions.bin`, bytes(c.finishedPart.positions))
      writeFileSync(`${dir}/third-part-indices.u32`, bytes(c.finishedPart.indices))
    }
    writeFileSync(`${dir}/third-meta.json`, JSON.stringify({ stock: { ...frame(c.stock), top: c.stock.top[0], bottom: c.stock.bottom[0] }, retained: frame(c.retainedPart),
      cutter: c.cutter, clearanceZ: c.clearanceZ, materialTopZ: c.materialTopZ, stockProven: c.stockProven, motion: c.motion, stockBounds: c.stockBounds,
      part: c.finishedPart ? { positionsType: c.finishedPart.positions.constructor.name, keys: Object.keys(c.finishedPart) } : null, moves: c.moves.length }))
    console.log('[third-proof-capture] saved', c.moves.length, 'moves')
  }
}

beforeEach(async () => {
  const { useCamStore } = await import('../../store')
  for (const tool of useCamStore.getState().toolLibrary.filter(t => /^tool-\d+$/.test(t.id))) {
    useCamStore.getState().removeTool(tool.id)
  }
})

describe('WO-3333 default 3D rough on the Tray', () => {
  it('generates with defaults on auto stock', async () => {
    const t0 = performance.now()
    const [r] = await runSolidScenario({
      part: 'tray', z: 0, stock: { kind: 'auto', offsetXY: 5, offsetZTop: 5, offsetZBottom: 0 },
      // TRAY_OP_PARAMS='{"stepover":0.4}' runs other settings on this route (evidence runs only).
      operations: [{ kind: 'adaptive_3d', source: 'current_material', toolDiameter: 6,
        ...(process.env.TRAY_OP_PARAMS ? { params: JSON.parse(process.env.TRAY_OP_PARAMS) as Record<string, unknown> } : {}) }],
    })
    const ms = performance.now() - t0
    if(process.env.X64_R3_TRAY_CAPTURE) {
      writeFileSync(process.env.X64_R3_TRAY_CAPTURE,JSON.stringify(r.worldMoves))
      console.log('[round3 tray capture]',r.worldMoves.length,createHash('sha256').update(JSON.stringify(r.worldMoves)).digest('hex'))
    }
    console.log(`[WO-3333] status ${r.status} in ${(ms / 1000).toFixed(1)} s, ${r.worldMoves.length} moves; error ${r.errorMessage ?? ''}`)
    for (const line of r.consoleMessages) console.log(`[WO-3333] console: ${line}`)
    expect(r.status, r.errorMessage).toBe('ready')
    // Pack v4: TRAY_ACCEPT_OUT=<file> grades the generated path with the acceptance oracle (same inputs the bench hands it).
    if (process.env.TRAY_ACCEPT_OUT) {
      try {
        const { useCamStore } = await import('../../store')
        const state = useCamStore.getState()
        const setup = state.project.setups.find(s => s.operations.some(o => o.type === 'adaptive_3d'))!
        const op = setup.operations.find(o => o.type === 'adaptive_3d')!
        const { setupStock, stockBox } = await import('../../lib/workholding/stockSeat')
        const { min, max } = stockBox(setupStock(state.project, setup.id)!)
        const geometry = state.project.geometry.find(g => g.format === 'step')!
        const { createRequire } = await import('node:module')
        const { readFileSync } = await import('node:fs')
        Object.assign(globalThis, { require: createRequire(import.meta.url), __dirname: process.cwd(), __filename: import.meta.url })
        const { loadOcctModel } = await import('../../lib/cam/geometry/occt/model/loader')
        const { makeOcctCoreTessellator } = await import('../../cam3d/input/occtCoreTessellator')
        const { stepQualitySafetyMesh } = await import('../../lib/analysis/toolpathQualityMesh')
        const { measureAcceptance } = await import('../../lib/analysis/toolpathAcceptance')
        const oc = await loadOcctModel({ wasmBinary: readFileSync('src/lib/cam/geometry/occt/model/vendor/occt-model.wasm') })
        const bytes = await scenarioModule.solidStepBytes(geometry.id)
        const part = await stepQualitySafetyMesh(bytes as ArrayBuffer, (op.params as { tolerance?: number }).tolerance ?? 0.05, geometry, null, makeOcctCoreTessellator(oc))
        const measurement = await measureAcceptance({ operation: op, tool: state.toolLibrary.find(t => t.id === op.toolId)!, machine: state.project.machine,
          stockBounds: { minX: min.x, minY: min.y, minZ: min.z, maxX: max.x, maxY: max.y, maxZ: max.z }, part, family: 'adaptive_3d' })
        writeFileSync(process.env.TRAY_ACCEPT_OUT, JSON.stringify({ generateS: ms / 1000, measurement }, null, 2))
        console.log('[tray-accept]', JSON.stringify(measurement))
      } catch (error) { console.log('[tray-accept] FAILED', error instanceof Error ? error.stack : String(error)) }
    }
  }, Number(process.env.TRAY_TIMEOUT_MS ?? 1_800_000))
})


describe('WO-3333 existing successful rough path', () => {
  it('preserves the closed-box production route', async () => {
    const [result] = await runSolidScenario({
      part: 'closed_box', z: 0,
      stock: { kind: 'auto', offsetXY: 5, offsetZTop: 3, offsetZBottom: 0 },
      operations: [{ kind: 'adaptive_3d', source: 'current_material', toolDiameter: 6, axialStockToLeave: 0.5,
        params: { useStockBoundary: true } }],
    })
    expect(result.status, result.errorMessage).toBe('ready')
    const hash = createHash('sha256').update(JSON.stringify(result.worldMoves)).digest('hex')
    console.log(`[WO-3333 stable] ${result.worldMoves.length} moves, sha256 ${hash}`)
    expect(result.worldMoves.length).toBeGreaterThan(0)
  }, 120_000)
})
