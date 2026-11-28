import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { viewportSceneStub } from '../support/viewportSceneStub'
// @vitest-environment jsdom
// WO-2694: a Face's smart bottom is the model top; the operator can override it.
//
// The operator 2026-10-09: "smart height should be model top, but user over ridable."
//
// The project is the 10-09 newcomer journey's scratch part (origin
// cloud/journey-1009, out/scratch-pocket/Untitled_Project.camproject, saved
// toolpaths stripped): a 100 x 60 x 15 extruded block, Auto Stock 1 with a 1 mm
// Z top allowance, so the part top is WCS Z-1 (WCS Z0 = stock top).
//
//   production New Operation (2D Face, the 6 mm flat, defaults) -> Create
//   -> store.computeOperationToolpath -> REAL toolpathWorker -> postProject(UCCNC)
//
// The only stand-in is the Worker thread (node has none): the stub hands each
// request to the real worker module in-process (WO-2516's harness).
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { profileCutDigest } from '../helpers/profileLinkReplay'
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling'
import { PLANAR_FIT_DEFAULT_TOLERANCE_MM, PLANAR_FIT_SHARE } from '../../cam3d/rough/smoothPath'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { Operation } from '../../types'
import { validatePersistedSmartHeightState } from '../../lib/cam/smartHeights/authority'
import { shown } from '../support/oneOpenSection'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}), loadCachedSTL: vi.fn(async () => null), removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}), loadCachedStep: vi.fn(async () => null), removeCachedStep: vi.fn(async () => {}),
}))

const memory = new Map<string, string>()
const storage: Storage = {
  get length() { return memory.size }, clear: () => memory.clear(),
  getItem: key => memory.get(key) ?? null, key: index => Array.from(memory.keys())[index] ?? null,
  removeItem: key => { memory.delete(key) }, setItem: (key, value) => { memory.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

const { OperationCreateCard, OperationPropertiesCard: PropertiesPanel, requestOperationCreate, cancelOperationCreate } = await import('../../ui2/operation-card')
const { editOperationField, revealOperationDetails } = await import('../support/newUiOperation')
const { useCamStore } = await import('../../store')
const { UCCNC_CONFIG } = await import('../../lib/post')
const { postProject } = await import('../../lib/post/postProject')
const { ensureClipperReady } = await import('../../lib/cam/face2d/clipperOffset')
const { selectStartingHeightPolicy } = await import('../../lib/cam/newOperationHeightDefaults')
const { smartHeightStockBounds, setupProvenStockId } = await import('../../store')
const { remainingStockBefore } = await import('../../store/toolReachInputs')

// The Face's stock footprint is read through the viewport's stock box in the
// app; here the same first-class stock evidence stands in (WO-2051's shim).
;(window as unknown as Record<string, unknown>).__cncViewport = viewportSceneStub({
  getStockBounds: (stockId?: string) => {
    const project = useCamStore.getState().project
    return smartHeightStockBounds(project, stockId ?? setupProvenStockId(project.setups[0], project)!)
  },
})

type WorkerSelf = {
  postMessage: (msg: WorkerResponseMsg) => void
  onmessage: ((event: { data: WorkerRequestMsg }) => Promise<void>) | null
  location: Location
}
let deliver: ((msg: WorkerResponseMsg) => void) | null = null
const workerSelf: WorkerSelf = {
  postMessage: (msg) => { deliver?.(msg) }, onmessage: null, location: window.location,
}
class InProcessToolpathWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  constructor(_url: unknown, _opts?: unknown) { /* the real module is already loaded */ }
  postMessage(request: WorkerRequestMsg): void {
    deliver = (msg) => this.onmessage?.({ data: msg })
    void workerSelf.onmessage!({ data: request })
  }
  terminate(): void { /* no thread to stop */ }
}

const FIXTURE = join(process.cwd(), 'src/tests/fixtures/WO-2694/journey-1009-scratch.camproject')
const STOCK_ID = 'stock-derived-migrated'
const TOOL_NAME = '6mm Flat End Mill'
const PART_TOP_MACHINE = 15
const JOURNEY_FACE_ID = 'b1da9442-70d3-44d9-b3c0-b162b9ea69dd'
const OTHER_OPS = {
  adaptive: '21e5509b-da6b-4ed3-91ce-abe93b28dbff',
  contour: '1262da61-9c53-4e7f-b1bc-648ab7fe740f',
  pocket: '89d9ca05-1fa9-442f-a609-6c743a2c3988',
}
const JOURNEY_DRILL_ID = 'de01b595-7de7-4ec4-8317-0adffc1a660a'

/** The journey's saved project, opened through the store's file open. With a
 *  different Z top allowance the file is the one the same journey saves when
 *  the allowance is typed before the setup is added: stock box and the
 *  stock-corner WCS origin both sit that far above the part top. */
async function openJourneyProject(topAllowanceMm: number, savedOperations: 'kept' | 'off' = 'kept'): Promise<void> {
  const file = JSON.parse(readFileSync(fixturePath(FIXTURE), 'utf8'))
  if (topAllowanceMm !== 1) {
    const top = PART_TOP_MACHINE + topAllowanceMm
    file.sceneStock.autoStocks.find((item: { id: string }) => item.id === STOCK_ID).autoOffsetZTop = topAllowanceMm
    const stock = file.stocks.find((item: { id: string }) => item.id === STOCK_ID)
    stock.bounds.max.z = top
    stock.bounds.size.z = top - stock.bounds.min.z
    stock.bounds.center.z = (top + stock.bounds.min.z) / 2
    file.setups[0].wcs.origin.z = top
  }
  // WO-2953 (bd1f42edde): a Face reads the remaining stock every enabled
  // earlier operation leaves, so each must compute first. The journey's Drill
  // derives its profile from the modeled body through the geometry worker,
  // which node does not have ("unsupported ... ep.addEventListener is not a
  // function"), and would hold every new Face's preflight on "'Drill' is
  // unsupported". The Drill is not what this file proves; it is switched off.
  file.setups[0].operations.find((op: { id: string }) => op.id === JOURNEY_DRILL_ID).enabled = false
  // The journey's own saved Face (10-09, before WO-2694) faces the whole stock
  // to WCS Z-5, through the part top. Since WO-2953 a new Face meets the
  // material that Face left, so a new Face to the model top would cut air and
  // is refused. The new-Face cases put the new Face on the uncut stock - the
  // operator's case WO-2694 is about - by switching the saved operations off.
  if (savedOperations === 'off') {
    for (const op of file.setups[0].operations as { enabled: boolean }[]) op.enabled = false
  }
  await act(async () => {
    await useCamStore.getState().loadProjectFromFile(JSON.stringify(file))
  })
  act(() => useCamStore.getState().closeModal())
  expect(wcsOriginZ()).toBeCloseTo(PART_TOP_MACHINE + topAllowanceMm, 6)
  expect(smartHeightStockBounds(useCamStore.getState().project, STOCK_ID)!.max.z)
    .toBeCloseTo(PART_TOP_MACHINE + topAllowanceMm, 6)
}

/** Auto Stock 1 > Offset Z top, as the Properties panel edits it. */
function setTopAllowance(mm: number): void {
  act(() => useCamStore.getState().updateAutoStock(STOCK_ID, { autoOffsetZTop: mm }))
  expect(smartHeightStockBounds(useCamStore.getState().project, STOCK_ID)!.max.z)
    .toBeCloseTo(PART_TOP_MACHINE + mm, 6)
}

const setup = () => useCamStore.getState().project.setups[0]
const wcsOriginZ = () => setup().wcs.origin.z
const modelTopWcs = () => PART_TOP_MACHINE - wcsOriginZ()

/** The production New UI Face card, with the journey's 6 mm cutter. */
function openFaceCard(): void {
  act(() => requestOperationCreate('face'))
  render(createElement(OperationCreateCard))
  const tool = useCamStore.getState().toolLibrary.find(tool => tool.name === TOOL_NAME)!
  fireEvent.change(shown('operation-card-tool-select').querySelector('select')!, { target: { value: tool.id } })
  revealOperationDetails()
}

async function newFace(userBottomWcs?: number): Promise<Operation> {
  openFaceCard()
  if (userBottomWcs !== undefined) {
    editOperationField('face', 'heightPlan.mode', 'explicit_depth')
    editOperationField('face', 'heightPlan.explicitTargetWcsMm', userBottomWcs)
  }
  const create = screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement
  await waitFor(() => expect(create.getAttribute('aria-disabled') ?? String(create.disabled),
    screen.queryByTestId('operation-card-create-reason')?.textContent ?? '').toBe('false'), { timeout: 60_000 })
  const before = setup().operations.length
  fireEvent.click(create)
  const operations = setup().operations
  expect(operations.length).toBe(before + 1)
  cleanup()
  return operations.at(-1)!
}

async function compute(opId: string): Promise<void> {
  await act(async () => { await useCamStore.getState().computeOperationToolpath(setup().id, opId) })
  const op = setup().operations.find(candidate => candidate.id === opId)!
  expect(op.status, op.errorMessage).toBe('ready')
}

/** Post through the real post and return each kept operation's own lines. */
function post(opIds: string[]): Record<string, string[]> {
  const project = useCamStore.getState().project
  const posted = postProject(project, [project.setups[0]], UCCNC_CONFIG, {
    mode: 'separate', pauseBetweenSetups: false, baseName: 'wo2694', ext: 'nc',
    selectedOpIds: { [project.setups[0].id]: opIds },
  })
  expect(posted.diagnostics.filter(d => d.level === 'error')).toEqual([])
  const result = posted.files![0].result
  const lines = result.gcode.split('\n')
  return Object.fromEntries(opIds.map(opId => {
    // WO-2870: an operation with nothing left to cut posts one line and no span.
    const span = result.operationSpans!.find(s => s.opId === opId)
    return [opId, span ? lines.slice(span.startLine - 1, span.endLine) : lines.filter(l => /: nothing left to cut /.test(l))]
  }))
}

/** Lowest Z any posted feed move of the operation reaches (WCS). */
function deepestFeedZ(lines: readonly string[]): number {
  let modal = ''
  let deepest = Infinity
  for (const raw of lines) {
    const line = raw.replace(/\(.*?\)/g, '').trim()
    const g = /\bG0?([0-3])\b/.exec(line)
    if (g) modal = g[1]
    const z = /\bZ(-?[\d.]+)/.exec(line)
    if (z && modal !== '0') deepest = Math.min(deepest, Number(z[1]))
  }
  return deepest
}

const results: Record<string, unknown> = {}
const ORIGINAL_WORKER = globalThis.Worker
const ORIGINAL_SELF = globalThis.self

beforeAll(async () => {
  ;(globalThis as { Worker: unknown }).Worker = InProcessToolpathWorker
  ;(globalThis as { self: unknown }).self = workerSelf
  await import('../../lib/cam/toolpathWorker')
  await ensureClipperReady()
}, 120_000)
afterAll(() => {
  ;(globalThis as { Worker: unknown }).Worker = ORIGINAL_WORKER
  ;(globalThis as { self: unknown }).self = ORIGINAL_SELF
  console.info('[WO-2694] results', JSON.stringify(results))
})
afterEach(() => { cleanup(); cancelOperationCreate() })

describe('WO-2694: a new Face with smart heights stops at the model top', () => {
  it('(a) Auto Stock top allowance 1 mm: the posted Face never goes below the part top', async () => {
    await openJourneyProject(1, 'off')
    expect(modelTopWcs()).toBeCloseTo(-1, 6)
    const face = await newFace()
    await compute(face.id)
    const deepest = deepestFeedZ(post([face.id])[face.id])
    results.a = deepest
    expect(deepest).toBeCloseTo(-1, 3)
    // The bottom is the model top the policy owns (re-read on every compute),
    // not a number written into the operation.
    expect(face.smartHeight).toMatchObject({ kind: 'smart_v2', intent: { machining: { end: {
      owner: { kind: 'operation_policy' },
      value: { kind: 'bounded_plane', plane: { reference: 'model_top', offsetMm: 0 } },
    } } } })
  }, 300_000)

  it('(b) the default allowance (5 mm): the Face ends at the model top, and still does after the allowance is edited', async () => {
    await openJourneyProject(5, 'off')
    expect(modelTopWcs()).toBeCloseTo(-5, 6)
    const face = await newFace()
    await compute(face.id)
    const deepest = deepestFeedZ(post([face.id])[face.id])
    results.b = deepest
    expect(deepest).toBeCloseTo(-5, 3)

    // The operator lowers the allowance afterwards and regenerates: the Face
    // still ends at the model top in whatever WCS the setup now has.
    setTopAllowance(1)
    await compute(face.id)
    const after = deepestFeedZ(post([face.id])[face.id])
    results.bAfterAllowance1 = { deepest: after, modelTopWcs: modelTopWcs() }
    expect(after).toBeCloseTo(modelTopWcs(), 3)
  }, 300_000)

  it('starting policy: a model in the stock makes the smart end ready; no model still asks', () => {
    expect(selectStartingHeightPolicy('face', { hasSetupStock: true, hasModelTop: true }))
      .toEqual({ operationType: 'face', variant: 'explicit_depth', ready: true, basis: 'geometry' })
    expect(selectStartingHeightPolicy('face', { hasSetupStock: true }))
      .toEqual({ operationType: 'face', variant: 'explicit_depth', ready: false, basis: 'explicit' })
  })

  it('(c) a Face bottom the operator sets below the model top is honoured exactly', async () => {
    await openJourneyProject(1, 'off')
    const face = await newFace(-3)
    await compute(face.id)
    const deepest = deepestFeedZ(post([face.id])[face.id])
    results.c = deepest
    expect(deepest).toBeCloseTo(-3, 3)

    // The journey's own Face, saved with its bottom as an operator plane at
    // WCS -5, keeps exactly that plane on load and regenerate (switched back
    // on: it is the setup's first operation, so nothing earlier feeds it).
    act(() => useCamStore.getState().updateOperation(setup().id, JOURNEY_FACE_ID, { enabled: true }))
    await compute(JOURNEY_FACE_ID)
    const saved = deepestFeedZ(post([JOURNEY_FACE_ID])[JOURNEY_FACE_ID])
    results.cSavedFace = saved
    expect(saved).toBeCloseTo(-5, 3)
  }, 300_000)

  it('(e) Properties and the editor name Model top and show the resolved plane; a typed plane can go back', async () => {
    await openJourneyProject(1, 'off')
    // ADR-0040: the create card and stored-operation card share the live schema.
    openFaceCard()
    expect(shown('opschema-heightPlan.mode').textContent).toContain('Model top')
    await waitFor(() => expect(screen.getByTestId('opschema-group-heights').textContent).toContain('bottom -1'), { timeout: 60_000 })
    cleanup()
    act(() => cancelOperationCreate())

    const face = await newFace()
    await compute(face.id)
    act(() => useCamStore.setState(s => ({ project: { ...s.project, activeOperationId: face.id } })))
    render(createElement(PropertiesPanel))
    expect(shown('opschema-heightPlan.mode').textContent).toContain('Model top')
    editOperationField('face', 'heightPlan.mode', 'explicit_depth')
    editOperationField('face', 'heightPlan.explicitTargetWcsMm', -3)
    const current = () => setup().operations.find(candidate => candidate.id === face.id)!
    await waitFor(() => expect(current().smartHeight).toMatchObject({ intent: { machining: { end: {
      owner: { kind: 'user_override' },
      value: { plane: { reference: 'wcs_plane', offsetMm: -3 } },
    } } } }))
    // ... and the row offers the way back to the smart Model top.
    editOperationField('face', 'heightPlan.mode', 'model_top')
    expect(current().smartHeight).toMatchObject({ intent: { machining: { end: {
      owner: { kind: 'operation_policy' },
      value: { plane: { reference: 'model_top', offsetMm: 0 } },
    } } } })
    cleanup()
    await compute(face.id)
    expect(deepestFeedZ(post([face.id])[face.id])).toBeCloseTo(-1, 3)
  }, 300_000)

  it('(d) smart and explicit Face at model top leave identical Adaptive, Contour and Pocket programs', async () => {
    await openJourneyProject(1)
    // Re-pin: 047cac2c76 (#1760) seeds Adaptive from prior cleared stock.
    // Face at -1 leaves real hole stock; the old -5 Face emptied its whole depth.
    const savedFace = setup().operations.find(op => op.id === JOURNEY_FACE_ID)!
    const explicitState = validatePersistedSmartHeightState(savedFace.smartHeight)
    if (!explicitState.ok) throw new Error(explicitState.message)
    const smartHeight = structuredClone(explicitState.state)
    const end = smartHeight.intent.machining.end
    if (end.value.kind !== 'bounded_plane') throw new Error('Expected bounded Face plane')
    end.value.plane.offsetMm = modelTopWcs()
    act(() => useCamStore.getState().updateOperation(setup().id, JOURNEY_FACE_ID, { smartHeight }))
    await compute(JOURNEY_FACE_ID)
    for (const opId of Object.values(OTHER_OPS)) await compute(opId)
    const spans = post(Object.values(OTHER_OPS))
    const digests = Object.fromEntries(Object.entries(OTHER_OPS).map(([name, opId]) => [
      name,
      createHash('sha256').update(spans[opId].join('\n')).digest('hex'),
    ]))
    const moves = setup().operations.find(o => o.id === OTHER_OPS.adaptive)!.toolpathMoves!
    // This Adaptive now cuts real material below the Face, instead of pinning
    // WO-2713's old recut of a hole already emptied to this exact floor.
    const cuts = moves.flatMap((to, i) => i > 0 && to.role === 'cut' ? [{ from: moves[i - 1], to }] : [])
    expect(Math.min(...cuts.map(c => c.to.z)) - wcsOriginZ()).toBeCloseTo(-5, 3)
    expect(cuts.reduce((mm, c) => mm + Math.hypot(c.to.x - c.from.x, c.to.y - c.from.y), 0)).toBeGreaterThan(200)
    expect(setup().operations.find(o => o.id === OTHER_OPS.adaptive)!.reachShortfall).toBeUndefined()
    results.d = digests
    // LK9 applies to complete level returns between cuts. A level departure
    // before a floor hop is part of that longer flight, not its own stay-down.
    const adaptiveFeeds = spans[OTHER_OPS.adaptive].flatMap(line => {
      const match = /\bF([\d.]+)/.exec(line)
      return match ? [Number(match[1])] : []
    })
    const feedChanges = adaptiveFeeds.slice(1).filter((feed, i) => feed !== adaptiveFeeds[i]).length
    // Re-pin: 047cac2c76 (#1760), Face at -1 leaves material for the new cut set;
    // measured 18 feed changes replace the old cleared-air input's budget of 11.
    expect(feedChanges).toBeLessThanOrEqual(18)
    // LK9 / ADP2D-STEADY-FEED: judge whole physical returns, including duplicate
    // endpoints, rather than treating each sampled segment as a short run.
    const shortReturns: { start: number; lengthMm: number; feeds: (number | undefined)[]; cutFeed: number | undefined }[] = []
    for (let start = 1; start < moves.length;) {
      const travel = (i: number) => moves[i]?.type === 'feed' && ['link', 'fast_traverse'].includes(moves[i].role ?? '')
      if (!travel(start)) { start++; continue }
      let end = start, lengthMm = 0, level = true
      while (travel(end)) {
        lengthMm += Math.hypot(moves[end].x - moves[end - 1].x, moves[end].y - moves[end - 1].y)
        level &&= moves[end].z === moves[start - 1].z
        end++
      }
      const cut = (i: number) => moves[i]?.type !== 'rapid' && ['cut', 'wall_follow', 'finish'].includes(moves[i]?.role ?? '')
      if (level && lengthMm < 2 && cut(start - 1) && cut(end)) shortReturns.push({ start, lengthMm,
        feeds: moves.slice(start, end).map(m => m.feed), cutFeed: moves[start - 1].feed })
      start = end
    }
    if (process.env.ADP2D_STEADY_EVIDENCE) {
      const state = useCamStore.getState(), active = setup()
      const operation = active.operations.find(o => o.id === OTHER_OPS.adaptive)!
      writeFileSync(process.env.ADP2D_STEADY_EVIDENCE, JSON.stringify({
        feedChanges, shortReturns, digests, moves, posted: spans[OTHER_OPS.adaptive],
        cycleMs: operation.estimatedCutTimeMs, operation, machine: state.project.machine,
        tool: state.toolLibrary.find(t => t.id === operation.toolId),
        prior: active.operations.slice(0, active.operations.indexOf(operation)).filter(o => o.enabled).map(o => ({
          moves: o.toolpathMoves, tool: state.toolLibrary.find(t => t.id === o.toolId),
        })),
      }))
    }
    for (const run of shortReturns) expect(run.feeds, `short return at ${run.start}`).toEqual(run.feeds.map(() => run.cutFeed))
    results.adaptiveFeedChanges = feedChanges
    // Captured from origin/main c60f2308. A low link must never cause the later
    // reach guard to insert a new plunge or change an original cut's start.
    // D6 repin (Architect 11-12, TEST-WRONG): Contour now crosses stretches the earlier
    // operations emptied at rapid, so the byte pin of origin/main c60f2308 (601 records,
    // c27a592b) moves. Kept instead: every approved cut that meets standing stock is still
    // cut, feed-blind at identical XYZ, and every new rapid is clear of standing stock.
    const contourMoves=setup().operations.find(o=>o.id===OTHER_OPS.contour)!.toolpathMoves!
    const historical=(JSON.parse(readFileSync(fixturePath('src/tests/fixtures/link-contour/smart-bottom-after.json'),'utf8')) as {moves:NonNullable<Operation['toolpathMoves']>}).moves
    expect(profileCutDigest(historical)).toEqual({cutRecords:601,
      cutSha256:'c27a592b0b844adaa32a5dacb1efd47212dfee7a93634c043f997d7f785332be'})
    // #1073 / 74961505f3 removed this final abandoned automatic plunge:
    // Z31 -> 14.922546, then only rapids, with no following cutting pass.
    // E2 does not require preserving its unwanted mark in the finished part.
    const abandonedEntry = historical.findLastIndex(m => m.role === 'plunge')
    expect(abandonedEntry).toBe(606)
    expect(historical.slice(abandonedEntry + 1).every(m => m.type === 'rapid')).toBe(true)
    const approved = historical.filter((_, i) => i !== abandonedEntry)
    {
      const state=useCamStore.getState(),active=setup()
      const contourOp=active.operations.find(o=>o.id===OTHER_OPS.contour)!
      const contourTool=state.toolLibrary.find(t=>t.id===contourOp.toolId)!
      const index=active.operations.indexOf(contourOp)
      const box=smartHeightStockBounds(state.project,setupProvenStockId(active,state.project)!)!
      const rest=remainingStockBefore(active.operations.slice(0,index).map(o=>({enabled:o.enabled,status:o.status,
        operationType:o.type,toolpathMoves:o.toolpathMoves,tool:state.toolLibrary.find(t=>t.id===o.toolId)})),box)!
      expect(rest,'earlier operations replayed').toBeDefined()
      const r=contourTool.diameter/2,stock=rest.stock,cell=stock.resolutionMm
      // Highest standing column whose centre the cutter disc (grown by `pad`) covers.
      const standing=(x:number,y:number,pad:number)=>{
        let top=-Infinity
        for(let j=Math.max(0,Math.floor((y-r-pad-stock.bounds.minY)/cell));j<Math.min(stock.ny,Math.ceil((y+r+pad-stock.bounds.minY)/cell));j++)
          for(let i=Math.max(0,Math.floor((x-r-pad-stock.bounds.minX)/cell));i<Math.min(stock.nx,Math.ceil((x+r+pad-stock.bounds.minX)/cell));i++) {
            const cx=stock.bounds.minX+(i+.5)*cell,cy=stock.bounds.minY+(j+.5)*cell
            if(Math.hypot(cx-x,cy-y)<=r+pad)top=Math.max(top,stock.topZ[j*stock.nx+i])
          }
        return top
      }
      const along=(a:{x:number;y:number;z:number},b:{x:number;y:number;z:number},z:number,pad:number)=>{
        const n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/0.1))
        let top=-Infinity
        for(let k=0;k<=n;k++)top=Math.max(top,standing(a.x+(b.x-a.x)*k/n,a.y+(b.y-a.y)*k/n,pad)-z)
        return top
      }
      const key=(a:{x:number;y:number;z:number},b:{x:number;y:number;z:number})=>[a.x,a.y,a.z,b.x,b.y,b.z].map(v=>v.toFixed(6)).join(',')
      // F2-2D: Contour's cutting runs are fitted to lines and arcs within PLANAR_FIT_SHARE of the 0.05 mm
      // tolerance, so an approved cut is "still cut" when every point of it lies that close to a fed move.
      const fedMoves=sampleArcMovesForLinearConsumers(contourMoves,{maxChordMm:0.05})
      const fedSegs=fedMoves.slice(1).flatMap((m,i)=>m.type==='rapid'?[]:[[fedMoves[i],m] as const])
      const fed=new Set(fedSegs.map(([a,b])=>key(a,b)))
      const fitReach=PLANAR_FIT_DEFAULT_TOLERANCE_MM*PLANAR_FIT_SHARE+1e-3
      const near=(p:{x:number;y:number;z:number})=>fedSegs.some(([a,b])=>{
        if(Math.abs(a.z-p.z)>1e-6||Math.abs(b.z-p.z)>1e-6)return false
        const dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy,t=l2>0?Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l2)):0
        return Math.hypot(a.x+dx*t-p.x,a.y+dy*t-p.y)<=fitReach
      })
      const traced=(a:{x:number;y:number;z:number},b:{x:number;y:number;z:number})=>{
        if(Math.abs(a.z-b.z)>1e-6)return false
        const n=Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/0.25))
        for(let k=0;k<=n;k++)if(!near({x:a.x+(b.x-a.x)*k/n,y:a.y+(b.y-a.y)*k/n,z:a.z}))return false
        return true
      }
      // P1-33 (TEST-WRONG): an approved entry RAMP is where the cutter goes down, not a wall the part needs;
      // #1267 (merge aa880ab08f, commit 199cb14f3b "Contour: ramp at the set angle, then cut at cutting feed")
      // shortened every ramp to the set 3 degrees, so the 11-08 approved ramps (36 moves, all role 'ramp') are no longer
      // retraced. Ramps are proven by material instead: replaying the earlier operations and then this
      // Contour leaves no column higher than the same replay with the approved Contour.
      const lost=approved.slice(1).flatMap((m,i)=>m.type!=='rapid'&&m.role!=='ramp'&&!fed.has(key(approved[i],m))&&!traced(approved[i],m)
        &&along(approved[i],m,Math.min(approved[i].z,m.z),0)>1e-3?[i+1]:[])
      expect(lost,'approved cuts into standing stock that are no longer fed').toEqual([])
      const before=active.operations.slice(0,index).map(o=>({enabled:o.enabled,status:o.status,
        operationType:o.type,toolpathMoves:o.toolpathMoves,tool:state.toolLibrary.find(t=>t.id===o.toolId)}))
      const withContour=(toolpathMoves:NonNullable<Operation['toolpathMoves']>)=>remainingStockBefore([...before,{enabled:contourOp.enabled,
        status:contourOp.status,operationType:contourOp.type,toolpathMoves,tool:contourTool}],box)!.stock.topZ
      const approvedLeft=withContour(approved),nowLeft=withContour(contourMoves)
      const leftStanding=Array.from(nowLeft).flatMap((z,q)=>z-approvedLeft[q]>1e-3?[q]:[])
      expect(leftStanding,'stock columns the approved Contour cut that this Contour leaves standing').toEqual([])
      const unsafe=contourMoves.slice(1).flatMap((m,i)=>m.type==='rapid'&&(m.x!==contourMoves[i].x||m.y!==contourMoves[i].y)
        &&m.z<box.max.z&&along(contourMoves[i],m,Math.min(contourMoves[i].z,m.z),0)>1e-3?[i+1]:[])
      expect(unsafe,'rapids through standing stock').toEqual([])
    }
    if (process.env.CONTOUR_SMART_EVIDENCE) {
      const state=useCamStore.getState(),active=setup(),op=active.operations.find(o=>o.id===OTHER_OPS.contour)!
      const box=smartHeightStockBounds(state.project,setupProvenStockId(active,state.project)!)!
      const bounds={minX:box.min.x,minY:box.min.y,minZ:box.min.z,maxX:box.max.x,maxY:box.max.y,maxZ:box.max.z}
      const moves=op.toolpathMoves!
      writeFileSync(process.env.CONTOUR_SMART_EVIDENCE,JSON.stringify({digests,bounds,moves,cuts:profileCutDigest(moves),gcode:spans[OTHER_OPS.contour],cycleMs:op.estimatedCutTimeMs},null,2)+'\n')
      const {buildProjectFileSnapshot}=await import('../../store')
      writeFileSync(process.env.CONTOUR_SMART_EVIDENCE.replace(/\.json$/,'.camproject'),
        JSON.stringify(await buildProjectFileSnapshot(state.project,state.toolLibrary,state.toolLibraries,state.holders)))
    }
    if (process.env.FACE_MAIN_RED_EVIDENCE_DIR) writeFileSync(`${process.env.FACE_MAIN_RED_EVIDENCE_DIR}/face-post.json`, JSON.stringify({
      digests, spans, operations: setup().operations.filter(o => Object.values(OTHER_OPS).includes(o.id)),
    }))
    const explicitMoves = structuredClone(Object.fromEntries(Object.values(OTHER_OPS).map(id => [
      id, setup().operations.find(o => o.id === id)!.toolpathMoves,
    ])))
    // Same resolved Face depth via its production smart policy. Generate the
    // whole chain again: downstream motion and post must equal the explicit plane.
    await openJourneyProject(1)
    const policyFace = setup().operations.find(op => op.id === JOURNEY_FACE_ID)!
    const policyState = validatePersistedSmartHeightState(policyFace.smartHeight)
    if (!policyState.ok) throw new Error(policyState.message)
    const policy = structuredClone(policyState.state)
    policy.intent.machining.end = { owner: { kind: 'operation_policy' },
      value: { kind: 'bounded_plane', plane: { reference: 'model_top', offsetMm: 0, owner: { kind: 'operation_policy' } } } }
    act(() => useCamStore.getState().updateOperation(setup().id, JOURNEY_FACE_ID, { smartHeight: policy }))
    await compute(JOURNEY_FACE_ID)
    for (const opId of Object.values(OTHER_OPS)) await compute(opId)
    expect(post(Object.values(OTHER_OPS))).toEqual(spans)
    for (const id of Object.values(OTHER_OPS)) {
      expect(setup().operations.find(o => o.id === id)!.toolpathMoves, id).toEqual(explicitMoves[id])
    }
  }, 600_000)
})
