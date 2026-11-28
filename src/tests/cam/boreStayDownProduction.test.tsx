// @vitest-environment jsdom
// Owner 2026-11-10: imported circle -> New UI Bore -> UCCNC must stay down.
import { mkdirSync, writeFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { Tool } from '../../types'
import { ZDexelField } from '../../cam3d/stock'
import { scoreToolpath } from '../../lib/analysis/toolpathQuality'
import { UCCNC_CONFIG, postProject } from '../../lib/post'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/geometry2dCache', () => typedMock<typeof import('../../lib/geometry2dCache')>({ cache2DGeometry: vi.fn(async () => {}) }))
const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return memory.size }, key: (i: number) => [...memory.keys()][i] ?? null,
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v) },
  removeItem: (k: string) => { memory.delete(k) }, clear: () => memory.clear(),
} })
const scope = { onmessage: null as ((e: { data: WorkerRequestMsg }) => unknown) | null,
  postMessage: (data: WorkerResponseMsg) => active?.onmessage?.({ data }), location: window.location }
let active: InProcessWorker | undefined
vi.stubGlobal('self', scope)
await import('../../lib/cam/toolpathWorker')
class InProcessWorker {
  onmessage: ((e: { data: WorkerResponseMsg }) => void) | null = null
  // eslint-disable-next-line @typescript-eslint/no-this-alias -- reply to the Worker instance that submitted this request
  postMessage(data: WorkerRequestMsg) { active = this; void scope.onmessage!({ data }) }
  terminate() { active = undefined }
}
const { useCamStore: store } = await import('../../store')
const { importGeometryFile } = await import('../../lib/import/importGeometryFile')
const card = await import('../../ui2/operation-card')
const { newSetupAroundParts } = await import('../../ui2/setup/setupWorkflow')
const { remainingStockBefore } = await import('../../store/toolReachInputs')
const tool: Tool = {
  id: 'flat3', name: '3 mm flat', type: 'flat_end_mill', diameter: 3, fluteLength: 20,
  shankDiameter: 3, overallLength: 50, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 12000, feedRate: 900, plungeRate: 250,
    rampFeedrate: 350, finishFeedrate: 700, depthOfCut: 2, stepover: 2 } },
}
const dxf = '0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n8\nCut\n10\n0\n20\n0\n40\n6.25\n0\nENDSEC\n0\nEOF\n'
afterEach(() => { cleanup(); card.cancelOperationCreate(); vi.unstubAllGlobals() })

it('imports a circle, creates Bore on the New UI and posts one continuous descent with safe rapids', async () => {
  vi.stubGlobal('Worker', InProcessWorker)
  act(() => { store.getState().newProject() })
  store.setState({ toolLibrary: [tool] })
  const file = new File([dxf], 'circle-12.5.dxf', { type: 'application/dxf' })
  Object.defineProperty(file, 'text', { value: async () => dxf })
  Object.defineProperty(file, 'arrayBuffer', { value: async () => new TextEncoder().encode(dxf).buffer })
  let importDone = false
  const imported = importGeometryFile(file, { importBrepGeometry: async () => {}, addGeometry: store.getState().addGeometry }).then(() => { importDone = true })
  await waitFor(() => expect(importDone || store.getState().importStockChoice !== null).toBe(true))
  const choice = store.getState().importStockChoice
  if (choice) store.getState().resolveImportStockChoice({ kind: 'stock', stockId: choice.stocks[0].id })
  await imported
  const geometry = store.getState().project.geometry[0]
  expect(geometry, JSON.stringify(store.getState().consoleEvents)).toBeDefined()
  expect(geometry.loops).toHaveLength(1)
  act(() => { newSetupAroundParts([{ partId: geometry.id, partKind: 'geometry' }]) })
  expect(store.getState().project.setups).toHaveLength(1)
  act(() => { store.getState().setSelectedGeometry(geometry.id); card.requestOperationCreate('bore') })
  render(<card.OperationCreateCard />)
  fireEvent.change(screen.getByTestId('operation-card-tool-select').querySelector('select')!, { target: { value: tool.id } })
  act(() => {
    let target = card.useOperationCreateTarget.getState()!
    target = card.editDraft(target, 'params.geometryId', geometry.id)
    target = card.editDraft(target, 'params.targetDiameter', 12.5)
    target = card.selectDraftLoops(target, geometry.loops!.map(l => l.id))
    card.useOperationCreateTarget.setState(target, true)
    expect(card.createFromDraft(target)).toEqual({ ok: true, id: expect.any(String) })
  })
  await waitFor(() => expect(store.getState().project.setups[0].operations[0]?.status).toBe('ready'), { timeout: 20_000 })
  const state = store.getState(), op = state.project.setups[0].operations[0]
  const moves = op.toolpathMoves!
  const originZ = state.project.setups[0].wcs.origin.z
  const posted = postProject({ ...state.project, toolLibrary: state.toolLibrary }, state.project.setups,
    UCCNC_CONFIG, { mode: 'separate', pauseBetweenSetups: false, baseName: 'bore', ext: 'nc' })
  expect(posted.ok).toBe(true)
  const program = posted.ok ? posted.files![0].result.gcode : ''
  expect(program).toMatch(/G3/)
  const stock = ZDexelField.fromBox({ minX: -10, minY: -10, minZ: -5, maxX: 10, maxY: 10, maxZ: 0 }, .1)
  const model = stock.clone()
  for (let j = 0; j < model.ny; j++) for (let i = 0; i < model.nx; i++) {
    if (Math.hypot(model.centerX(i), model.centerY(j)) < 6.25) model.top[j * model.nx + i] = -5
  }
  const score = scoreToolpath({ moves: moves.map(m => ({ ...m, z: m.z - originZ })), stock, model, tool, radialLimitMm: 3, requestedStepoverMm: 2,
    requestedScallopMm: null, radialLeaveMm: 0, axialLeaveMm: 0,
    motion: { axisAccelerations: { x: 500, y: 500, z: 500 } }, rapidRate: 3000,
    fastTraverseRate: 900, finishRate: 700, context: { fixture: 'circle-12.5.dxf', tool: 'flat3', depth: 5 },
    engagementLimitApplies: false })
  if (process.env.BORE_EVIDENCE) {
    const dir = '.test-scratch/src/tests/evidence/bore-stay-down'
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${dir}/${process.env.BORE_EVIDENCE}.nc`, program)
    writeFileSync(`${dir}/circle-12.5.dxf`, dxf)
    writeFileSync(`${dir}/${process.env.BORE_EVIDENCE}-quality.json`, JSON.stringify(score, null, 2) + '\n')
    writeFileSync(`${dir}/${process.env.BORE_EVIDENCE}-moves.json`, JSON.stringify(moves) + '\n')
  }
  const first = moves.findIndex(m => m.role === 'helix')
  const last = moves.findLastIndex(m => m.role === 'finish')
  expect(first).toBeGreaterThan(0)
  expect(last).toBeGreaterThan(first)
  expect(moves.slice(first, last + 1).filter(m => m.type === 'rapid'), 'no internal retract or rapid re-entry').toEqual([])
  expect(program.slice(program.indexOf('G3'), program.lastIndexOf('G3') + 2)).not.toMatch(/\bG0\b/)
  let descent = 0
  for (let i = first + 1; i <= last; i++) expect(moves[i].z).toBeLessThanOrEqual(moves[i - 1].z + 1e-6)
  for (let i = first; i <= last; i++) {
    const m = moves[i], previous = moves[i - 1]
    descent += previous.z - m.z
    // Owner 2026-11-11: later levels must helix, never ramp straight into the floor.
    if (m.z < previous.z - 1e-6) {
      expect(m.type, `descent to ${m.z - originZ}`).toBe('arc_ccw')
      expect(m.role).toBe('helix')
    }
    if (m.role !== 'helix' || m.type !== 'arc_ccw') continue
    let sweep = Math.atan2(m.y - m.cy!, m.x - m.cx!) - Math.atan2(previous.y - m.cy!, previous.x - m.cx!)
    while (sweep <= 1e-9) sweep += 2 * Math.PI
    expect((previous.z - m.z) * 2 * Math.PI / sweep).toBeGreaterThanOrEqual(1.5 - 1e-6)
  }
  expect(descent, 'one descent from material + 1 to the 5 mm floor').toBeCloseTo(6, 6)
  expect(moves.filter(m => m.role === 'plunge'), 'no second descent through the finished rough hole').toEqual([])
  for (const m of moves.filter(m => m.role === 'finish')) expect(m.z - originZ).toBeCloseTo(-5, 6)
  expect(score.metrics.maxGougeMm).toBe(0)
  expect(score.metrics.partContactMoves).toBe(0)
  expect(score.metrics.rapidBelowClearedMoves).toBe(0)
  // A following operation must see the whole circular bore, independently of
  // the starting phase of its circles. The stock guard retains its clearance.
  const remaining = remainingStockBefore([{ enabled: true, status: 'ready', tool, operationType: 'bore',
    toolpathMoves: moves.map(m => ({ ...m, z: m.z - originZ })) }],
  { min: { x: -10, y: -10, z: -5 }, max: { x: 10, y: 10, z: 0 } })!.stock
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++) {
    const x = remaining.bounds.minX + (i + .5) * remaining.resolutionMm
    const y = remaining.bounds.minY + (j + .5) * remaining.resolutionMm
    // Import tessellation's fitted centre is within 0.003 mm of the DXF origin.
    if (Math.hypot(x, y) < 6.24) expect(remaining.topZ[j * remaining.nx + i], `stock at ${x},${y}`).toBeCloseTo(-5, 6)
  }
}, 60_000)
